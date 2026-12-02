import { afterEach, describe, expect, it } from "vitest"
import { collectEvents, type FakeConnection, type FakeServer, fakeServer, frame, waitFor } from "./fake-server.ts"
import { QwenLiveTranslateStream } from "./qwen-livetranslate.ts"
import type { SttStartOptions } from "./types.ts"

const OPTIONS: SttStartOptions = { sampleRate: 16000, language: "ja", topic: "预约明天晚上", keyterms: ["ヤマダ電機"] }
let server: FakeServer | undefined
afterEach(async () => void (await server?.close()))

const send = (connection: FakeConnection, message: object) => connection.ws.send(JSON.stringify(message))
const settings = (url: string) => ({ apiKey: "DASH-KEY", url, backoffMs: [20], flushTimeoutMs: 300 })

const sourceItem = (connection: FakeConnection, id: string, previous?: string) =>
  send(connection, { type: "conversation.item.created", event_id: "c", previous_item_id: previous, item: { id, role: "user", type: "message" } })
const translationItem = (connection: FakeConnection, id: string, sourceId: string) =>
  send(connection, { type: "conversation.item.created", event_id: "c", previous_item_id: sourceId, item: { id, role: "assistant", type: "message" } })

/** What the model really sends for one utterance, from the verified run; `translationFirst` swaps the two finals. */
function utterance(connection: FakeConnection, n: number, japanese: string, chinese: string, translationFirst: boolean) {
  const source = `src_${n}`
  const translation = `tr_${n}`
  send(connection, { type: "input_audio_buffer.speech_started", item_id: source, audio_start_ms: 300 })
  send(connection, { type: "input_audio_buffer.speech_stopped", item_id: source, audio_end_ms: 2100 })
  sourceItem(connection, source)
  translationItem(connection, translation, source)
  send(connection, { type: "conversation.item.input_audio_transcription.delta", item_id: source, delta: japanese.slice(0, 3) })
  send(connection, { type: "conversation.item.input_audio_transcription.delta", item_id: source, delta: japanese.slice(3, 6) })
  const sourceDone = () => send(connection, { type: "conversation.item.input_audio_transcription.completed", item_id: source, transcript: japanese })
  const translationDone = () => {
    send(connection, { type: "response.text.delta", item_id: translation, delta: chinese.slice(0, 4) })
    send(connection, { type: "response.text.delta", item_id: translation, delta: chinese.slice(4) })
    send(connection, { type: "response.text.done", item_id: translation, text: chinese })
    send(connection, { type: "response.done", response: { status: "completed" } })
  }
  if (translationFirst) {
    translationDone()
    sourceDone()
  } else {
    sourceDone()
    translationDone()
  }
}

function liveTranslateServer(onAudio: (connection: FakeConnection) => void, onFinish?: (connection: FakeConnection) => void) {
  return fakeServer((connection) => {
    send(connection, { type: "session.created", event_id: "e0", session: { id: "s" } })
    let answered = false
    connection.ws.on("message", (data) => {
      const message = JSON.parse(data.toString())
      if (message.type === "session.update") send(connection, { type: "session.updated", event_id: "e1", session: {} })
      if (message.type === "input_audio_buffer.append" && !answered) {
        answered = true
        onAudio(connection)
      }
      if (message.type === "session.finish") {
        onFinish?.(connection)
        send(connection, { type: "session.finished", event_id: "e9" })
      }
    })
  })
}

describe("Qwen3.8 LiveTranslate", () => {
  it("asks for Chinese text only, with no hint or corpus the model does not document", async () => {
    server = await liveTranslateServer(() => {})
    const stream = new QwenLiveTranslateStream(OPTIONS, collectEvents().emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections[0]?.received.length === 2)
    const update = JSON.parse(server.connections[0].received[0] as string)
    expect(update).toMatchObject({ type: "session.update", session: { output_modalities: ["text"], modalities: ["text"], input_audio_format: "pcm", translation: { language: "zh" } } })
    expect(JSON.stringify(update)).not.toContain("ヤマダ")
    expect(new URL(server.connections[0].request.url!, "http://x").searchParams.get("model")).toBe("qwen3.8-livetranslate-flash-realtime")
    expect(JSON.parse(server.connections[0].received[1] as string).type).toBe("input_audio_buffer.append")
    await stream.stop()
  })

  it.each([
    ["the source text first", false],
    ["the translation first", true],
  ])("pairs the translation with its segment when it comes after %s", async (_name, translationFirst) => {
    server = await liveTranslateServer((connection) => {
      utterance(connection, 1, "これでもまだ疑うかね", "这样还不够吗？你还怀疑吗？", translationFirst)
      utterance(connection, 2, "予約は結構です", "不用预约了。", translationFirst)
    })
    const events = collectEvents()
    const stream = new QwenLiveTranslateStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => events.of("final").length === 2 && events.of("translation").some((event) => event.text === "不用预约了。"))

    expect(events.of("partial")[0]).toMatchObject({ text: "これで", startMs: 300 })
    expect(events.of("partial")[1]).toMatchObject({ text: "これでもまだ" })
    expect(events.of("final").map((event) => ({ id: event.segmentId, text: event.text, startMs: event.startMs, endMs: event.endMs, timing: event.timing }))).toEqual([
      { id: 1, text: "これでもまだ疑うかね", startMs: 300, endMs: 2100, timing: "provider" },
      { id: 2, text: "予約は結構です", startMs: 300, endMs: 2100, timing: "provider" },
    ])
    const lastOf = (segmentId: number) => events.of("translation").filter((event) => event.segmentId === segmentId).at(-1)?.text
    expect(lastOf(1)).toBe("这样还不够吗？你还怀疑吗？")
    expect(lastOf(2)).toBe("不用预约了。")
    expect(events.of("error")).toEqual([])
    await stream.stop()
  })

  it("never shows a translation before its segment exists", async () => {
    server = await liveTranslateServer((connection) => utterance(connection, 1, "もしもし", "喂喂。", true))
    const events = collectEvents()
    const stream = new QwenLiveTranslateStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => events.of("translation").length > 0)
    const firstTranslation = events.events.findIndex((event) => event.type === "translation")
    const finalAt = events.events.findIndex((event) => event.type === "final")
    expect(finalAt).toBeGreaterThanOrEqual(0)
    expect(finalAt).toBeLessThan(firstTranslation)
    await stream.stop()
  })

  it("flushes with session.finish and takes what arrives before session.finished", async () => {
    server = await liveTranslateServer(() => {}, (connection) => utterance(connection, 9, "最後です", "最后了。", false))
    const events = collectEvents()
    const stream = new QwenLiveTranslateStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections[0]?.received.length === 2)
    await stream.stop()
    expect(events.of("final").map((event) => event.text)).toEqual(["最後です"])
    expect(events.of("translation").at(-1)?.text).toBe("最后了。")
  })

  it("renews quietly when the server ends a session that heard nothing for 60 s", async () => {
    server = await liveTranslateServer((connection) => {
      if (connection.index === 0) send(connection, { code: "InvalidParameter", message: "no semantic result after merged audio exceeded 60s" })
    })
    const events = collectEvents()
    const stream = new QwenLiveTranslateStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections.length === 2, 5000)
    expect(events.of("error")).toEqual([])
    await stream.stop()
  })

  it("keeps an idle connection open with 100 ms of silent audio", async () => {
    server = await liveTranslateServer(() => {})
    const events = collectEvents()
    const stream = new QwenLiveTranslateStream(OPTIONS, events.emit, settings(server.url)).open()
    await waitFor(() => events.of("status").some((event) => event.state === "live"))
    expect(stream.keepAlive()).toBe(1600)
    await waitFor(() => server!.connections[0].received.length === 2)
    const append = JSON.parse(server.connections[0].received[1] as string)
    expect(append.type).toBe("input_audio_buffer.append")
    expect(Buffer.from(append.audio, "base64")).toEqual(Buffer.alloc(3200))
    await stream.stop()
  })
})
