import { afterEach, describe, expect, it } from "vitest"
import { collectEvents, type FakeServer, fakeServer, frame, waitFor } from "./fake-server.ts"
import { SonioxStream } from "./soniox.ts"
import type { SttStartOptions } from "./types.ts"

const OPTIONS: SttStartOptions = { sampleRate: 16000, language: "ja", topic: "预约", keyterms: ["予約金"] }
let server: FakeServer | undefined
afterEach(async () => void (await server?.close()))

const send = (connection: { ws: { send(data: string): void } }, message: object) => connection.ws.send(JSON.stringify(message))
const settings = (url: string) => ({ apiKey: "SONIOX-KEY", url, backoffMs: [20], flushTimeoutMs: 300 })
const token = (text: string, isFinal: boolean, start?: number, end?: number, status?: string) => ({ text, is_final: isFinal, start_ms: start, end_ms: end, ...(status ? { translation_status: status } : {}) })

describe("Soniox real-time", () => {
  it("sends the start message first (model, raw s16le 16 kHz mono, ja hint, endpoint detection, context) and then binary audio", async () => {
    server = await fakeServer(() => {})
    const stream = new SonioxStream({ ...OPTIONS, translate: true }, collectEvents().emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections[0]?.received.length === 2)
    const connection = server.connections[0]
    expect(connection.request.headers.authorization).toBe("Bearer SONIOX-KEY")
    const config = JSON.parse(connection.received[0] as string)
    expect(config).toMatchObject({
      model: "stt-rt-v6",
      audio_format: "s16le",
      sample_rate: 16000,
      num_channels: 1,
      language_hints: ["ja"],
      enable_endpoint_detection: true,
      context: { text: "预约", terms: ["予約金"] },
      translation: { type: "one_way", target_language: "zh" },
    })
    expect(config.api_key).toBeUndefined()
    expect(Buffer.isBuffer(connection.received[1])).toBe(true)
    expect((connection.received[1] as Buffer).length).toBe(3200)
    await stream.stop()
  })

  it("has no translation field unless asked for", async () => {
    server = await fakeServer(() => {})
    const stream = new SonioxStream(OPTIONS, collectEvents().emit, settings(server.url)).open()
    await waitFor(() => server!.connections[0]?.received.length === 1)
    expect(JSON.parse(server.connections[0].received[0] as string).translation).toBeUndefined()
    await stream.stop()
  })

  it("builds partials from final plus non-final tokens and emits a final at <end>, with the tokens' times", async () => {
    server = await fakeServer((connection) => {
      let sent = false
      connection.ws.on("message", () => {
        if (sent || connection.received.length < 2) return
        sent = true
        send(connection, { tokens: [token("予約", true, 400, 900), token("金は", false)], final_audio_proc_ms: 900, total_audio_proc_ms: 1000 })
        send(connection, { tokens: [token("金は", true, 900, 1300), token("不要", false)] })
        send(connection, { tokens: [token("不要です", true, 1300, 2000), token("<end>", true)] })
      })
    })
    const events = collectEvents()
    const stream = new SonioxStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => events.of("final").length === 1)
    expect(events.of("partial").map((event) => event.text)).toEqual(["予約金は", "予約金は不要"])
    expect(events.of("final")[0]).toMatchObject({ text: "予約金は不要です", startMs: 400, endMs: 2000, timing: "provider" })
    await stream.stop()
  })

  it("attaches translated tokens to their segment, before or after <end>", async () => {
    server = await fakeServer((connection) => {
      let step = 0
      connection.ws.on("message", () => {
        if (connection.received.length < 2 || step++) return
        send(connection, { tokens: [token("はい", true, 0, 300), token("好的", true, undefined, undefined, "translation"), token("<end>", true)] })
        send(connection, { tokens: [token("二人です", true, 800, 1500), token("<end>", true)] })
        send(connection, { tokens: [token("两个人", true, undefined, undefined, "translation")] })
      })
    })
    const events = collectEvents()
    const stream = new SonioxStream({ ...OPTIONS, translate: true }, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => events.of("translation").length === 2)
    const finals = events.of("final")
    expect(events.of("translation")).toEqual([
      { type: "translation", segmentId: finals[0].segmentId, text: "好的" },
      { type: "translation", segmentId: finals[1].segmentId, text: "两个人" },
    ])
    await stream.stop()
  })

  it("ends the stream with an empty text frame and takes the last tokens before `finished`", async () => {
    server = await fakeServer((connection) => {
      connection.ws.on("message", (data, isBinary) => {
        if (!isBinary && data.toString() === "") {
          send(connection, { tokens: [token("最後", true, 100, 400)] })
          send(connection, { tokens: [], finished: true })
        }
      })
    })
    const events = collectEvents()
    const stream = new SonioxStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections[0]?.received.length === 2)
    await stream.stop()
    expect(events.of("final").map((event) => event.text)).toEqual(["最後"])
  })

  it("shows errors verbatim: 401 fatal, 429 retried, 413 max duration reconnects quietly", async () => {
    server = await fakeServer((connection) => {
      connection.ws.on("message", () => {
        if (connection.received.length !== 2) return
        if (connection.index === 0) send(connection, { error_code: 413, error_type: "max_duration_reached", error_message: "Stream duration limit" })
        if (connection.index === 1) send(connection, { error_code: 429, error_type: "rate_limit", error_message: "Too many requests" })
        if (connection.index === 2) send(connection, { error_code: 401, error_type: "unauthorized", error_message: "Invalid API key" })
      })
    })
    const events = collectEvents()
    const stream = new SonioxStream(OPTIONS, events.emit, settings(server.url)).open()
    const feeder = setInterval(() => stream.push(frame(100)), 20)
    await waitFor(() => events.of("error").some((event) => event.fatal), 8000)
    const errors = events.of("error")
    expect(errors.map((error) => error.message)).toEqual(["Soniox 429 rate_limit：Too many requests", "Soniox 401 unauthorized：Invalid API key"])
    expect(errors[0].fatal).toBe(false)
    expect(errors[1].fatal).toBe(true)
    expect(stream.reconnects).toBe(1)
    clearInterval(feeder)
    await stream.stop()
  }, 15000)

  it("keeps an idle connection open with the keepalive message and adds nothing to the audio", async () => {
    server = await fakeServer(() => {})
    const events = collectEvents()
    const stream = new SonioxStream(OPTIONS, events.emit, settings(server.url)).open()
    await waitFor(() => events.of("status").some((event) => event.state === "live"))
    expect(stream.keepAlive()).toBe(0)
    await waitFor(() => server!.connections[0].received.length === 2)
    expect(JSON.parse(server.connections[0].received[1] as string)).toEqual({ type: "keepalive" })
    await stream.stop()
  })
})
