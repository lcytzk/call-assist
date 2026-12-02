import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { initAnalyzer } from "./kana/index.ts"
import { CaptureLink } from "./sessions.ts"
import { SessionStore } from "./session-store.ts"
import { BatchError, type UtteranceResult } from "./stt/batch/index.ts"
import type { SttEvent } from "./stt/types.ts"
import type { ServerMessage } from "./types.ts"
import { MAX_CONCURRENT_REQUESTS, UtteranceSession } from "./utterance-session.ts"

beforeAll(() => initAnalyzer())

const RATE = 16000
const samplesOf = (ms: number) => (RATE * ms) / 1000
const silence = (ms: number) => new Int16Array(samplesOf(ms))
const tone = (ms: number) => Int16Array.from({ length: samplesOf(ms) }, (_, i) => Math.round(Math.sin(i * 0.3) * 8000))
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function feed(target: { push(samples: Int16Array): void }, ...parts: Int16Array[]) {
  const signal = Int16Array.from(parts.flatMap((part) => [...part]))
  const step = samplesOf(20)
  for (let at = 0; at < signal.length; at += step) target.push(signal.subarray(at, at + step))
}

interface Deferred {
  wav: Buffer
  resolve(result: UtteranceResult): void
  reject(error: unknown): void
}

function setup(options: { configured?: boolean } = {}) {
  const sent: ServerMessage[] = []
  const requests: Deferred[] = []
  const session = new UtteranceSession(
    { provider: "soniox", keyterms: ["予約金"], topic: "预约", translate: false },
    {
      secrets: { get: () => "KEY" },
      send: (message) => void sent.push(message),
      call: () => (options.configured === false ? undefined : (wav) => new Promise<UtteranceResult>((resolve, reject) => requests.push({ wav, resolve, reject }))),
    },
  )
  session.start()
  return { session, sent, requests }
}

const SPEECH = [silence(2000), tone(800), silence(1500)] as const
const typed = (sent: ServerMessage[], type: ServerMessage["type"]) => sent.filter((message) => message.type === type)

describe("UtteranceSession", () => {
  it("says 未配置 with the key's name when the provider has no key", () => {
    const { sent } = setup({ configured: false })
    expect(sent[0]).toMatchObject({ type: "stt_status", speaker: "me", state: "unconfigured" })
    expect((sent[0] as { message: string }).message).toContain("SONIOX_API_KEY")
  })

  it("announces the utterance when speech starts, then replaces it with a final of the same id and the gate's times", async () => {
    const { session, sent, requests } = setup()
    expect(sent[0]).toMatchObject({ type: "stt_status", speaker: "me", state: "live" })
    feed(session, silence(2000), tone(400))
    const pending = typed(sent, "utterance_pending") as Extract<ServerMessage, { type: "utterance_pending" }>[]
    expect(pending).toHaveLength(1)
    expect(pending[0].id).toBe("me-u1")
    expect(pending[0].startMs).toBeGreaterThan(1900)
    expect(pending[0].startMs).toBeLessThan(2100)
    expect(requests).toHaveLength(0)

    feed(session, tone(400), silence(1500))
    expect(requests).toHaveLength(1)
    expect(requests[0].wav.subarray(0, 4).toString()).toBe("RIFF")
    requests[0].resolve({ text: "はい、お願いします" })
    await tick()

    const finals = typed(sent, "final") as Extract<ServerMessage, { type: "final" }>[]
    expect(finals).toHaveLength(1)
    expect(finals[0].entry).toMatchObject({ id: "me-u1", speaker: "me", source: "stt", provider: "soniox", text: "はい、お願いします", timing: "estimated" })
    expect(finals[0].entry.startMs).toBe(pending[0].startMs)
    expect(finals[0].entry.endMs).toBeGreaterThan(2700)
    expect(finals[0].entry.endMs).toBeLessThan(3000)
    expect(finals[0].entry.reading?.kana).toBeTruthy()
    expect(session.entries.map((entry) => entry.id)).toEqual(["me-u1"])
  })

  it("passes along the translation the service returned", async () => {
    const { session, sent, requests } = setup()
    feed(session, ...SPEECH)
    requests[0].resolve({ text: "はい", translation: "好的" })
    await tick()
    expect((typed(sent, "final")[0] as { entry: { translation?: string } }).entry.translation).toBe("好的")
  })

  it("discards the placeholder when nothing was recognised", async () => {
    const { session, sent, requests } = setup()
    feed(session, ...SPEECH)
    requests[0].resolve({ text: "" })
    await tick()
    expect(typed(sent, "utterance_discard")).toEqual([{ type: "utterance_discard", id: "me-u1" }])
    expect(typed(sent, "final")).toHaveLength(0)
    expect(session.entries).toEqual([])
  })

  it("keeps the placeholder with the error when a request fails, and the next utterance is still tried", async () => {
    const { session, sent, requests } = setup()
    feed(session, ...SPEECH, tone(600), silence(1500))
    requests[0].reject(new BatchError("Soniox 请求太频繁或超出限额（429）", false, 429))
    requests[1].resolve({ text: "二つ目" })
    await tick()
    expect(typed(sent, "utterance_error")).toEqual([{ type: "utterance_error", id: "me-u1", message: "Soniox 请求太频繁或超出限额（429）" }])
    expect(typed(sent, "stt_status").filter((message) => (message as { state: string }).state === "error")).toHaveLength(0)
    expect((typed(sent, "final")[0] as { entry: { id: string } }).entry.id).toBe("me-u2")
    expect(session.entries.map((entry) => entry.id)).toEqual(["me-u2"])
  })

  it("after a key or account error says so once and stops sending audio for the rest of the call", async () => {
    const { session, sent, requests } = setup()
    feed(session, ...SPEECH)
    requests[0].reject(new BatchError("Soniox 拒绝了密钥（401）", true, 401))
    await tick()
    expect(typed(sent, "stt_error")).toEqual([{ type: "stt_error", speaker: "me", message: "Soniox 拒绝了密钥（401）", fatal: true }])
    expect(typed(sent, "stt_status").at(-1)).toMatchObject({ speaker: "me", state: "error" })
    feed(session, tone(600), silence(1500))
    expect(requests).toHaveLength(1)
    expect(typed(sent, "utterance_pending")).toHaveLength(1)
  })

  it("has at most two requests in flight and applies results by id whatever order they arrive in", async () => {
    const { session, sent, requests } = setup()
    for (let i = 0; i < 3; i++) feed(session, tone(600), silence(1500))
    expect(MAX_CONCURRENT_REQUESTS).toBe(2)
    expect(requests).toHaveLength(2)
    requests[1].resolve({ text: "二つ目" })
    await tick()
    expect(requests).toHaveLength(3)
    requests[2].resolve({ text: "三つ目" })
    requests[0].resolve({ text: "一つ目" })
    await tick()
    const finals = (typed(sent, "final") as Extract<ServerMessage, { type: "final" }>[]).map((message) => [message.entry.id, message.entry.text])
    expect(finals).toEqual([
      ["me-u2", "二つ目"],
      ["me-u3", "三つ目"],
      ["me-u1", "一つ目"],
    ])
  })

  it("keeps the saved entries in the order of speech start, not of arrival, once the page has added to them", async () => {
    const { session, requests } = setup()
    feed(session, ...SPEECH, tone(600), silence(1500))
    requests[1].resolve({ text: "二つ目" })
    requests[0].resolve({ text: "一つ目" })
    await tick()
    session.upsert({ id: "me-u1", zh: "第一句", replyMs: 100 })
    const saved = [...session.entries].sort((a, b) => a.startMs - b.startMs)
    expect(saved.map((entry) => entry.text)).toEqual(["一つ目", "二つ目"])
    expect(saved[0]).toMatchObject({ zh: "第一句", replyMs: 100 })
  })

  it("on stop sends the utterance still being spoken and waits for the answers", async () => {
    const { session, requests } = setup()
    feed(session, silence(2000), tone(800))
    const stopping = session.stop()
    await tick()
    expect(requests).toHaveLength(1)
    requests[0].resolve({ text: "さようなら" })
    expect((await stopping).map((entry) => entry.text)).toEqual(["さようなら"])
  })

  it("reports what it received against what it sent for recognition", () => {
    const { session } = setup()
    feed(session, ...SPEECH)
    const { receivedSeconds, sentSeconds } = session.gateSummary
    expect(receivedSeconds).toBeCloseTo(4.3, 1)
    expect(sentSeconds).toBeGreaterThan(1.5)
    expect(sentSeconds).toBeLessThan(2.4)
  })
})

describe("the microphone channel of a recording", () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "call-assist-utterance-"))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function makeLink() {
    const messages: ServerMessage[] = []
    const sink = { sendJson: (message: ServerMessage) => void messages.push(message), sendPcm: () => {}, bufferedBytes: () => 0, close: () => {} }
    const realtimeStarts: { speaker: string }[] = []
    const utteranceCalls: string[] = []
    const link = new CaptureLink(
      "test-tone",
      undefined,
      sink,
      {
        store: new SessionStore(root),
        devices: { stateOf: () => "device", onChange: () => () => {} },
        secrets: { get: (name) => (name === "SONIOX_API_KEY" ? "K" : undefined) },
        startProvider: (_id, options: { sampleRate: number }, _emit: (event: SttEvent) => void) => {
          realtimeStarts.push({ speaker: realtimeStarts.length === 0 ? "other" : "me" })
          return { push: () => {}, stop: async () => {}, reconnects: 0 }
        },
        utteranceCall: (provider) => {
          utteranceCalls.push(provider)
          return async () => ({ text: "はい" })
        },
      },
      { autoGain: true, record: false },
    )
    return { link, messages, realtimeStarts, utteranceCalls }
  }

  it("with the default config is the realtime session, exactly as before", async () => {
    const { link, messages, realtimeStarts, utteranceCalls } = makeLink()
    link.begin({ provider: "soniox", mic: true })
    expect(realtimeStarts).toHaveLength(2)
    expect(utteranceCalls).toEqual([])
    link.pushMicPcm(Buffer.alloc(3200))
    expect(messages.some((message) => message.type === "utterance_pending")).toBe(false)
    await link.close("test")
  })

  it("treats micMode realtime like the default", async () => {
    const { link, realtimeStarts, utteranceCalls } = makeLink()
    link.begin({ provider: "soniox", mic: true, micMode: "realtime" })
    expect(realtimeStarts).toHaveLength(2)
    expect(utteranceCalls).toEqual([])
    await link.close("test")
  })

  it("in utterance mode recognises the microphone one utterance at a time and leaves the other channel realtime", async () => {
    const { link, messages, realtimeStarts, utteranceCalls } = makeLink()
    link.begin({ provider: "soniox", mic: true, micMode: "utterance" })
    expect(realtimeStarts).toHaveLength(1)
    expect(utteranceCalls).toEqual(["soniox"])
    const pcm = Buffer.concat([silence(2000), tone(800), silence(1500)].map((part) => Buffer.from(part.buffer)))
    for (let at = 0; at < pcm.length; at += 640) link.pushMicPcm(pcm.subarray(at, at + 640))
    await tick()
    await tick()
    const kinds = messages.map((message) => message.type).filter((type) => type === "utterance_pending" || type === "final")
    expect(kinds).toEqual(["utterance_pending", "final"])
    await link.close("test")
  })

  it("does not use utterance mode when the recogniser is off", () => {
    const { link, utteranceCalls } = makeLink()
    link.begin({ mic: true, micMode: "utterance" })
    expect(utteranceCalls).toEqual([])
  })
})
