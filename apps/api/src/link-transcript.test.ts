import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { initAnalyzer } from "./kana/index.ts"
import { CaptureLink } from "./sessions.ts"
import { SessionStore } from "./session-store.ts"
import type { SttEvent } from "./stt/types.ts"
import type { ServerMessage } from "./types.ts"

beforeAll(() => initAnalyzer())

let root: string
let store: SessionStore
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "call-assist-link-"))
  store = new SessionStore(root)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function makeLink(options: { key?: string; onProvider?: (emit: (event: SttEvent) => void) => void }) {
  const messages: ServerMessage[] = []
  const sink = { sendJson: (message: ServerMessage) => void messages.push(message), sendPcm: () => {}, bufferedBytes: () => 0, close: () => {} }
  const pushedSamples = { count: 0 }
  const pushedPerStream: number[] = []
  const link = new CaptureLink("test-tone", undefined, sink, {
    store,
    devices: { stateOf: () => "device", onChange: () => () => {} },
    secrets: { get: (name) => (name === "SONIOX_API_KEY" ? options.key : undefined) },
    startProvider: (_id, _options, emit) => {
      if (!options.key) return undefined
      options.onProvider?.(emit)
      const index = pushedPerStream.push(0) - 1
      return { push: (pcm) => void ((pushedSamples.count += pcm.length), (pushedPerStream[index] += pcm.length)), stop: async () => {}, reconnects: 0 }
    },
  }, { autoGain: true, record: false })
  return { link, messages, pushedSamples, pushedPerStream }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("recording with speech recognition", () => {
  it("streams the recorded audio to the provider, keeps entries (including the page's own), and saves transcript.jsonl next to the audio", async () => {
    let emit: (event: SttEvent) => void = () => {}
    const { link, messages, pushedSamples } = makeLink({ key: "K", onProvider: (fn) => (emit = fn) })
    void link.start()
    await wait(300)
    link.begin({ topic: "预约", keyterms: ["予約金"], provider: "soniox" })
    await wait(1500)
    emit({ type: "partial", text: "予約", receivedAt: Date.now() })
    emit({ type: "final", segmentId: 1, text: "予約金は不要です", startMs: 200, endMs: 1200, timing: "provider", receivedAt: Date.now() })
    link.upsertEntry({ id: "s1", zh: "不需要预约金", replyMs: 1800, reply: { ja: "はい。", zh: "好。", reading: { chunks: [], kana: "はい。" } } })
    link.upsertEntry({ id: "m1", speaker: "me", source: "typed", kind: "intent", text: "晚10分" })
    await link.endRecording()

    expect(pushedSamples.count).toBeGreaterThan(16000)
    const recorded = messages.find((message) => message.type === "recorded") as Extract<ServerMessage, { type: "recorded" }>
    expect(recorded.session).toMatchObject({ topic: "预约", keyterms: ["予約金"], provider: "soniox", transcript: { count: 2 } })
    expect(messages.some((message) => message.type === "partial")).toBe(true)
    expect(messages.some((message) => message.type === "final")).toBe(true)

    const lines = readFileSync(join(root, recorded.session.id, "transcript.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line))
    expect(lines).toHaveLength(2)
    const offsetMs = (recorded.session.trim?.startSec ?? 0) * 1000
    const final = lines.find((line) => line.id === "s1")
    expect(final).toMatchObject({ provider: "soniox", text: "予約金は不要です", zh: "不需要预约金", replyMs: 1800 })
    expect(final.startMs).toBe(Math.max(0, Math.round(200 - offsetMs)))
    expect(final.reading.kana).toBe("よやくきん は ふよう です")
    expect(lines.find((line) => line.id === "m1")).toMatchObject({ speaker: "me", text: "晚10分", kind: "intent" })
    expect(store.transcript(recorded.session.id)).toHaveLength(2)
  })

  it("with mic on, starts a second recogniser for the page's microphone and tags its messages speaker me", async () => {
    const emits: ((event: SttEvent) => void)[] = []
    const { link, messages, pushedPerStream } = makeLink({ key: "K", onProvider: (fn) => emits.push(fn) })
    void link.start()
    await wait(300)
    link.begin({ provider: "soniox", mic: true })
    expect(emits).toHaveLength(2)
    link.pushMicPcm(Buffer.alloc(3200))
    expect(pushedPerStream[1]).toBe(1600)

    emits[1]({ type: "partial", text: "はい", receivedAt: Date.now() })
    emits[1]({ type: "final", segmentId: 1, text: "はい、お願いします", startMs: 100, endMs: 900, timing: "provider", receivedAt: Date.now() })
    expect(messages).toContainEqual(expect.objectContaining({ type: "partial", speaker: "me", text: "はい" }))
    expect(messages).toContainEqual(expect.objectContaining({ type: "final", entry: expect.objectContaining({ id: "me1", speaker: "me", source: "stt" }) }))
    await link.endRecording()
  })

  it("ignores microphone audio and starts one recogniser when mic is off", async () => {
    const emits: ((event: SttEvent) => void)[] = []
    const { link, pushedPerStream } = makeLink({ key: "K", onProvider: (fn) => emits.push(fn) })
    void link.start()
    await wait(300)
    link.begin({ provider: "soniox" })
    link.pushMicPcm(Buffer.alloc(3200))
    expect(emits).toHaveLength(1)
    expect(pushedPerStream).toHaveLength(1)
    await link.endRecording()
  })

  it("keeps the topic as edited during the call in session.json, while it records", async () => {
    const { link, messages } = makeLink({ key: undefined })
    void link.start()
    await wait(300)
    link.begin({ topic: "预约" })
    link.setTopic("  预约，再问有没有包间  ")
    expect(JSON.parse(readFileSync(join(root, store.list()[0].id, "session.json"), "utf8")).topic).toBe("预约，再问有没有包间")
    await wait(1200)
    await link.endRecording()
    const recorded = messages.find((message) => message.type === "recorded") as Extract<ServerMessage, { type: "recorded" }>
    expect(recorded.session.topic).toBe("预约，再问有没有包间")
  })

  it("records without speech recognition when nothing is configured, and says 未配置", async () => {
    const { link, messages, pushedSamples } = makeLink({ key: undefined })
    void link.start()
    await wait(300)
    link.begin({ provider: "elevenlabs" })
    await wait(1200)
    await link.endRecording()
    const recorded = messages.find((message) => message.type === "recorded") as Extract<ServerMessage, { type: "recorded" }> | undefined
    expect(recorded).toBeDefined()
    expect(recorded?.session.transcript).toBeUndefined()
    expect(messages).toContainEqual(expect.objectContaining({ type: "stt_status", state: "unconfigured" }))
    expect(pushedSamples.count).toBe(0)
  })

  it("a recording with no provider chosen is transcription off, still recorded", async () => {
    const { link, messages } = makeLink({})
    void link.start()
    await wait(300)
    link.begin({})
    await wait(1000)
    await link.endRecording()
    expect(messages).toContainEqual(expect.objectContaining({ type: "stt_status", state: "off" }))
    expect(messages.some((message) => message.type === "recorded")).toBe(true)
  })
})
