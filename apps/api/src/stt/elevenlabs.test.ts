import { afterEach, describe, expect, it } from "vitest"
import { ElevenLabsStream, MAX_KEYTERM_LENGTH, usableKeyterms } from "./elevenlabs.ts"
import { collectEvents, type FakeServer, fakeServer, frame, waitFor } from "./fake-server.ts"
import type { SttStartOptions } from "./types.ts"

const OPTIONS: SttStartOptions = { sampleRate: 16000, language: "ja", keyterms: ["ヤマダ電機", "予約金", "あ".repeat(21)] }
let server: FakeServer | undefined
afterEach(async () => void (await server?.close()))

const send = (connection: { ws: { send(data: string): void } }, message: object) => connection.ws.send(JSON.stringify(message))
const settings = (url: string) => ({ apiKey: "KEY-1", url, backoffMs: [20], flushTimeoutMs: 300 })

describe("ElevenLabs Scribe v2 realtime", () => {
  it("connects with the documented query and key header, streams base64 pcm, and turns partial and committed messages into events", async () => {
    server = await fakeServer((connection) => {
      send(connection, { message_type: "session_started", session_id: "s1", config: {} })
      connection.ws.on("message", () => {
        if (connection.received.length !== 1) return
        send(connection, { message_type: "partial_transcript", text: "予約" })
        send(connection, { message_type: "partial_transcript", text: "予約金は" })
        send(connection, { message_type: "committed_transcript", text: "予約金は不要です" })
        send(connection, { message_type: "committed_transcript_with_timestamps", text: "予約金は不要です", language_code: "jpn", words: [{ text: "予約金", start: 0.4, end: 1.0, type: "word" }, { text: " ", start: 1.0, end: 1.0, type: "spacing" }, { text: "不要です", start: 1.1, end: 2.2, type: "word" }] })
      })
    })
    const events = collectEvents()
    const stream = new ElevenLabsStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => events.of("final").length === 1 && events.of("timing").length === 1)

    const request = server.connections[0].request
    const query = new URL(request.url!, "http://x").searchParams
    expect(request.headers["xi-api-key"]).toBe("KEY-1")
    expect(query.get("model_id")).toBe("scribe_v2_realtime")
    expect(query.get("audio_format")).toBe("pcm_16000")
    expect(query.get("language_code")).toBe("ja")
    expect(query.get("commit_strategy")).toBe("vad")
    expect(query.getAll("keyterms")).toEqual(["ヤマダ電機", "予約金"])
    expect(events.of("notice")[0].message).toContain("あ".repeat(21))

    const chunk = JSON.parse(server.connections[0].received[0] as string)
    expect(chunk).toMatchObject({ message_type: "input_audio_chunk", commit: false, sample_rate: 16000 })
    expect(Buffer.from(chunk.audio_base_64, "base64").length).toBe(3200)

    expect(events.of("partial").map((event) => event.text)).toEqual(["予約", "予約金は"])
    const [final] = events.of("final")
    expect(final).toMatchObject({ text: "予約金は不要です", timing: "estimated" })
    expect(events.of("timing")[0]).toMatchObject({ segmentId: final.segmentId, startMs: 400, endMs: 2200 })
    await stream.stop()
  })

  it("uses the timestamped message alone when that is all the server sends", async () => {
    server = await fakeServer((connection) => {
      send(connection, { message_type: "session_started", session_id: "s", config: {} })
      connection.ws.on("message", () => send(connection, { message_type: "committed_transcript_with_timestamps", text: "はい", words: [{ text: "はい", start: 0.2, end: 0.7, type: "word" }] }))
    })
    const events = collectEvents()
    const stream = new ElevenLabsStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame())
    await waitFor(() => events.of("final").length === 1)
    expect(events.of("final")[0]).toMatchObject({ text: "はい", startMs: 200, endMs: 700, timing: "provider" })
    await stream.stop()
  })

  it("reconnects at the session limit and carries the timeline on", async () => {
    server = await fakeServer((connection) => {
      send(connection, { message_type: "session_started", session_id: `s${connection.index}`, config: {} })
      connection.ws.on("message", () => {
        if (connection.index === 0 && connection.received.length === 1) send(connection, { message_type: "session_time_limit_exceeded", error: "limit" })
        if (connection.index === 1 && connection.received.length === 1) send(connection, { message_type: "committed_transcript_with_timestamps", text: "続き", words: [{ text: "続き", start: 0.1, end: 0.5, type: "word" }] })
      })
    })
    const events = collectEvents()
    const stream = new ElevenLabsStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => server!.connections.length === 2)
    stream.push(frame(100))
    stream.push(frame(100))
    await waitFor(() => events.of("final").length === 1)
    expect(server.connections.length).toBe(2)
    expect(events.of("error")).toEqual([])
    expect(stream.reconnects).toBe(0)
    // the second connection starts where the first one's audio ended: 100 ms in
    expect(events.of("final")[0]).toMatchObject({ startMs: 200, endMs: 600 })
    await stream.stop()
  })

  it("treats auth_error as fatal and shows the server's words", async () => {
    server = await fakeServer((connection) => send(connection, { message_type: "auth_error", error: "Invalid API key" }))
    const events = collectEvents()
    const stream = new ElevenLabsStream(OPTIONS, events.emit, settings(server.url)).open()
    await waitFor(() => events.of("error").length === 1)
    expect(events.of("error")[0]).toMatchObject({ fatal: true, message: "ElevenLabs auth_error：Invalid API key" })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(server.connections.length).toBe(1)
    await stream.stop()
  })

  it("reconnects after a dropped connection and sends the audio that waited", async () => {
    server = await fakeServer((connection) => {
      send(connection, { message_type: "session_started", session_id: "s", config: {} })
      if (connection.index === 0) setTimeout(() => connection.ws.terminate(), 30)
    })
    const events = collectEvents()
    const stream = new ElevenLabsStream(OPTIONS, events.emit, settings(server.url)).open()
    await waitFor(() => events.of("error").length === 1)
    stream.push(frame(100))
    await waitFor(() => server!.connections.length === 2 && server!.connections[1].received.length === 1)
    expect(stream.reconnects).toBe(1)
    expect(events.of("reconnect")[0].count).toBe(1)
    await stream.stop()
  })

  it("retries a rate-limited handshake and gives up on a bad key", async () => {
    server = await fakeServer((connection) => send(connection, { message_type: "session_started", session_id: "s", config: {} }))
    server.rejectNext(429, "slow down")
    const events = collectEvents()
    const stream = new ElevenLabsStream(OPTIONS, events.emit, { ...settings(server.url), backoffMs: [20], flushTimeoutMs: 300 }).open()
    await waitFor(() => events.of("error").length === 1)
    expect(events.of("error")[0]).toMatchObject({ fatal: false })
    expect(events.of("error")[0].message).toContain("429 slow down")
    await stream.stop()

    server.rejectNext(401, "bad key")
    const second = collectEvents()
    const rejected = new ElevenLabsStream(OPTIONS, second.emit, settings(server.url)).open()
    await waitFor(() => second.of("error").length === 1)
    expect(second.of("error")[0]).toMatchObject({ fatal: true })
    expect(second.of("error")[0].message).toContain("401 bad key")
    await rejected.stop()
  })

  it("flushes the open segment with a commit when stopped", async () => {
    server = await fakeServer((connection) => {
      send(connection, { message_type: "session_started", session_id: "s", config: {} })
      connection.ws.on("message", (data) => {
        const message = JSON.parse(data.toString())
        if (message.commit) send(connection, { message_type: "committed_transcript", text: "最後です" })
        else send(connection, { message_type: "partial_transcript", text: "最後" })
      })
    })
    const events = collectEvents()
    const stream = new ElevenLabsStream(OPTIONS, events.emit, settings(server.url)).open()
    stream.push(frame(100))
    await waitFor(() => events.of("partial").length === 1)
    await stream.stop()
    expect(events.of("final").map((event) => event.text)).toEqual(["最後です"])
  })
})

describe("ElevenLabs keepalive", () => {
  it("keeps an idle connection open with 100 ms of digital silence, which counts as audio sent", async () => {
    server = await fakeServer((connection) => send(connection, { message_type: "session_started", session_id: "s", config: {} }))
    const events = collectEvents()
    const stream = new ElevenLabsStream(OPTIONS, events.emit, settings(server.url)).open()
    expect(stream.keepAlive()).toBe(0)
    await waitFor(() => events.of("status").some((event) => event.state === "live"))
    expect(stream.keepAlive()).toBe(1600)
    await waitFor(() => server!.connections[0].received.length === 1)
    const chunk = JSON.parse(server.connections[0].received[0] as string)
    expect(chunk).toMatchObject({ message_type: "input_audio_chunk", commit: false })
    expect(Buffer.from(chunk.audio_base_64, "base64")).toEqual(Buffer.alloc(3200))
    await stream.stop()
  })
})

describe("keyterms", () => {
  it("keeps at most 50 terms of 20 characters", () => {
    const many = Array.from({ length: 60 }, (_, index) => `語${index}`)
    const { used, dropped } = usableKeyterms([...many, "x".repeat(MAX_KEYTERM_LENGTH + 1)])
    expect(used.length).toBe(50)
    expect(dropped.length).toBe(11)
  })
})
