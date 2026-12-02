import { afterEach, describe, expect, it } from "vitest"
import { collectEvents, type FakeServer, fakeServer, frame, waitFor } from "./fake-server.ts"
import { QwenStream } from "./qwen.ts"
import { DASHSCOPE_REGIONS } from "./dashscope.ts"
import type { ProviderSettings, SttStartOptions } from "./types.ts"

const OPTIONS: SttStartOptions = { sampleRate: 16000, language: "ja", topic: "预约明天晚上", keyterms: ["ヤマダ電機"] }
let server: FakeServer | undefined
afterEach(async () => void (await server?.close()))

const send = (connection: { ws: { send(data: string): void } }, message: object) => connection.ws.send(JSON.stringify(message))
const settings = (url: string) => ({ apiKey: "DASH-KEY", url, backoffMs: [20], flushTimeoutMs: 300 })

function qwenServer(extra?: (connection: Parameters<Parameters<typeof fakeServer>[0]>[0], message: { type: string }) => void) {
  return fakeServer((connection) => {
    send(connection, { event_id: "e0", type: "session.created", session: { id: "sess", model: "qwen3-asr-flash-realtime" } })
    connection.ws.on("message", (data) => {
      const message = JSON.parse(data.toString())
      extra?.(connection, message)
      if (message.type === "session.update") send(connection, { event_id: "e1", type: "session.updated", session: {} })
      if (message.type === "session.finish") send(connection, { event_id: "e9", type: "session.finished" })
    })
  })
}


describe("Qwen3-ASR-Flash-Realtime", () => {
  it("sends session.update with Japanese, the corpus text and server VAD, then audio only after session.updated", async () => {
    server = await qwenServer()
    const stream = new QwenStream(OPTIONS, collectEvents().emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections[0]?.received.length === 2)
    const connection = server.connections[0]
    expect(new URL(connection.request.url!, "http://x").searchParams.get("model")).toBe("qwen3-asr-flash-realtime")
    expect(connection.request.headers.authorization).toBe("Bearer DASH-KEY")
    const update = JSON.parse(connection.received[0] as string)
    expect(update).toMatchObject({
      type: "session.update",
      session: { input_audio_format: "pcm", sample_rate: 16000, input_audio_transcription: { language: "ja" }, turn_detection: { type: "server_vad", threshold: 0.2 } },
    })
    expect(update.session.input_audio_transcription.corpus.text).toBe("预约明天晚上\nヤマダ電機")
    const append = JSON.parse(connection.received[1] as string)
    expect(append.type).toBe("input_audio_buffer.append")
    expect(Buffer.from(append.audio, "base64").length).toBe(3200)
    await stream.stop()
  })

  it("turns text/stash events into partials and completed into a final with the speech times", async () => {
    server = await qwenServer((connection, message) => {
      if (message.type !== "input_audio_buffer.append") return
      send(connection, { type: "input_audio_buffer.speech_started", event_id: "a", audio_start_ms: 300, item_id: "item_1" })
      send(connection, { type: "conversation.item.input_audio_transcription.text", item_id: "item_1", content_index: 0, language: "ja", text: "予約金", stash: "は" })
      send(connection, { type: "input_audio_buffer.speech_stopped", event_id: "b", audio_end_ms: 2100, item_id: "item_1" })
      send(connection, { type: "conversation.item.input_audio_transcription.completed", item_id: "item_1", content_index: 0, language: "ja", transcript: "予約金は不要です。" })
    })
    const events = collectEvents()
    const stream = new QwenStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => events.of("final").length === 1)
    expect(events.of("partial")[0]).toMatchObject({ text: "予約金は" })
    expect(events.of("final")[0]).toMatchObject({ text: "予約金は不要です。", startMs: 300, endMs: 2100, timing: "provider" })
    await stream.stop()
  })

  it("shows an error event verbatim and keeps streaming; a bad key is fatal", async () => {
    server = await qwenServer((connection, message) => {
      if (message.type === "input_audio_buffer.append") send(connection, { type: "error", event_id: "x", error: { type: "invalid_request_error", code: "InvalidApiKey", message: "Incorrect API key provided." } })
    })
    const events = collectEvents()
    const stream = new QwenStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => events.of("error").length === 1)
    expect(events.of("error")[0]).toMatchObject({ fatal: true, message: "阿里云拒绝了请求（InvalidApiKey）：Incorrect API key provided." })
    await stream.stop()
  })

  it("flushes with session.finish and waits for session.finished", async () => {
    server = await qwenServer((connection, message) => {
      if (message.type === "session.finish") send(connection, { type: "conversation.item.input_audio_transcription.completed", item_id: "i", transcript: "最後" })
    })
    const events = collectEvents()
    const stream = new QwenStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections[0]?.received.length === 2)
    await stream.stop()
    expect(events.of("final").map((event) => event.text)).toEqual(["最後"])
    expect(server.connections[0].received.map((message) => JSON.parse(message as string).type)).toContain("session.finish")
  })

  it("reconnects after the server drops the session and starts again with a fresh session.update", async () => {
    server = await qwenServer((connection) => {
      if (connection.index === 0 && connection.received.length === 2) connection.ws.terminate()
    })
    const events = collectEvents()
    const stream = new QwenStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections.length === 2 && server!.connections[1].received.length >= 1)
    expect(stream.reconnects).toBe(1)
    expect(JSON.parse(server.connections[1].received[0] as string).type).toBe("session.update")
    await stream.stop()
  })
})

class RegionProbe extends QwenStream {
  constructor(settings: ProviderSettings, private readonly fakeUrl?: string) {
    super(OPTIONS, () => {}, settings)
  }
  protected override url(): string {
    return this.fakeUrl ?? super.url()
  }
  endpoint = () => super.url()
  reject = (status: number) => this.classifyHandshake(status, "")
}

describe("Qwen region", () => {
  const key = { apiKey: "DASH-KEY" }
  const modelQuery = "?model=qwen3-asr-flash-realtime"

  it("uses the stored region, and DASHSCOPE_WS_URL over it", () => {
    expect(new RegionProbe({ ...key, extra: { DASHSCOPE_REGION: "cn" } }).endpoint()).toBe(`${DASHSCOPE_REGIONS.cn.url}${modelQuery}`)
    expect(new RegionProbe(key).endpoint()).toBe(`${DASHSCOPE_REGIONS.intl.url}${modelQuery}`)
    expect(new RegionProbe({ ...key, url: "wss://example.test/realtime", extra: { DASHSCOPE_REGION: "cn" } }).endpoint()).toBe(`wss://example.test/realtime${modelQuery}`)
  })

  it("with no known region, a 401 on the international site switches to China mainland once", () => {
    const probe = new RegionProbe(key)
    expect(probe.reject(401).verdict).toBe("retry")
    expect(probe.endpoint()).toBe(`${DASHSCOPE_REGIONS.cn.url}${modelQuery}`)
    expect(probe.reject(401).verdict).toBe("fatal")
  })

  it("does not switch when the region is known", () => {
    const probe = new RegionProbe({ ...key, extra: { DASHSCOPE_REGION: "intl" } })
    expect(probe.reject(401).verdict).toBe("fatal")
    expect(probe.endpoint()).toBe(`${DASHSCOPE_REGIONS.intl.url}${modelQuery}`)
  })

  it("remembers China mainland once the fallback connection starts a session", async () => {
    server = await qwenServer()
    server.rejectNext(401, '{"code":"InvalidApiKey"}')
    const remembered: string[] = []
    const stream = new RegionProbe({ ...key, backoffMs: [20], flushTimeoutMs: 300, rememberRegion: (region) => remembered.push(region) }, server.url)
    stream.open()
    await waitFor(() => remembered.length === 1)
    expect(remembered).toEqual(["cn"])
    await stream.stop()
  })

  it("keeps an idle connection open with 100 ms of silent audio", async () => {
    server = await qwenServer()
    const events = collectEvents()
    const stream = new QwenStream(OPTIONS, events.emit, settings(server.url)).open()
    await waitFor(() => events.of("status").some((event) => event.state === "live"))
    expect(stream.keepAlive()).toBe(1600)
    await waitFor(() => server!.connections[0].received.length === 2)
    const append = JSON.parse(server.connections[0].received[1] as string)
    expect(append.type).toBe("input_audio_buffer.append")
    expect(Buffer.from(append.audio, "base64")).toEqual(Buffer.alloc(3200))
    await stream.stop()
  })
})
