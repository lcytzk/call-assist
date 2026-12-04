import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { initAnalyzer } from "../kana/index.ts"
import { SessionStore } from "../session-store.ts"
import { CaptureLink } from "../sessions.ts"
import type { ServerMessage } from "../types.ts"
import { UtteranceSegmenter, type Utterance } from "../utterance-segmenter.ts"
import { LocalAsrEngine } from "./engine.ts"
import { localUtteranceSession, LOCAL_TUNING } from "./session.ts"

beforeAll(() => initAnalyzer())

const worker = join(import.meta.dirname, "..", "..", "scripts", "fake-asr-worker.cjs")
const samples = (ms: number, rate = 16000) => (rate * ms) / 1000
const silence = (ms: number, rate = 16000) => new Int16Array(samples(ms, rate))
const tone = (ms: number, amplitude = 8000, rate = 16000) => Int16Array.from({ length: samples(ms, rate) }, (_, i) => Math.round(Math.sin(i * 0.3) * amplitude))
const feed = (target: { push(pcm: Int16Array): void }, parts: Int16Array[], step = 320) => {
  for (const part of parts) for (let at = 0; at < part.length; at += step) target.push(part.subarray(at, at + step))
}
async function until(check: () => boolean) {
  const end = Date.now() + 4000
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

let engine: LocalAsrEngine
let directory: string
beforeEach(() => {
  engine = new LocalAsrEngine({ command: process.execPath, args: [worker] })
  directory = mkdtempSync(join(tmpdir(), "local-asr-"))
})
afterEach(() => {
  engine.killNow()
  rmSync(directory, { recursive: true, force: true })
})

function other() {
  const sent: ServerMessage[] = []
  engine.hold("test")
  const session = localUtteranceSession(engine, { speaker: "other", sampleRate: 16000, keyterms: [] }, { secrets: { get: () => undefined }, send: (message) => void sent.push(message) })
  session.start()
  return { session, sent }
}
const finals = (sent: ServerMessage[]) => sent.flatMap((message) => (message.type === "final" ? [message.entry] : []))

describe("the other party's audio with the local recogniser", () => {
  it("ends a sentence at half a second of silence and keeps the order, also when spoken before the model is ready", async () => {
    const { session, sent } = other()
    feed(session, [silence(1000), tone(800), silence(700), tone(600), silence(700)])
    await until(() => finals(sent).length === 2)
    expect(sent.filter((message) => message.type === "utterance_pending")).toMatchObject([{ id: "s-u1", speaker: "other" }, { id: "s-u2", speaker: "other" }])
    expect(finals(sent).map((entry) => [entry.id, entry.speaker, entry.provider])).toEqual([["s-u1", "other", "qwen-local"], ["s-u2", "other", "qwen-local"]])
    expect(finals(sent)[0].startMs).toBeLessThan(finals(sent)[1].startMs)
  })

  it("segments quiet phone audio too", async () => {
    const { session, sent } = other()
    feed(session, [silence(1000), tone(800, 40), silence(800)])
    await until(() => finals(sent).length === 1)
  })

  it("drops a click without asking the model", () => {
    const { session, sent } = other()
    feed(session, [silence(1000), tone(80), silence(800)])
    expect(sent.map((message) => message.type)).toEqual(["utterance_pending", "utterance_discard"])
  })

  it("keeps the page's own lines for the other party's transcript", () => {
    const { session } = other()
    session.upsert({ id: "m1", speaker: "other", source: "manual", text: "はい" })
    expect(session.entries).toMatchObject([{ id: "m1", text: "はい" }])
  })

  it("hears a pause in room noise that is far above the quietest moment", async () => {
    const { session, sent } = other()
    feed(session, [silence(1000), tone(1500), tone(800, 200), tone(1500), tone(800, 200)])
    await until(() => finals(sent).length === 2)
  })

  it("cuts long speech at a quiet point, losing nothing", () => {
    const cuts: Utterance[] = []
    const segmenter = new UtteranceSegmenter({ onStart: () => {}, onUtterance: (utterance) => void cuts.push(utterance) }, { preRollMs: 300, hangoverMs: 500 }, LOCAL_TUNING.maxMs, "quiet")
    feed(segmenter, [silence(500), tone(15_000), tone(300, 800), tone(8000), silence(800)])
    segmenter.flush()
    expect(cuts).toHaveLength(2)
    expect(cuts[0].endSample).toBeGreaterThan(samples(15_500))
    expect(cuts[0].endSample).toBeLessThan(samples(15_800))
    expect(cuts[1].startSample).toBe(cuts[0].endSample)
  })
})

describe("CaptureLink with the local recogniser", () => {
  it("holds the process for the call, sends neither channel to a cloud recogniser and saves the transcript", async () => {
    const sent: ServerMessage[] = []
    const store = new SessionStore(directory)
    const link = new CaptureLink(
      "test-tone",
      undefined,
      { sendJson: (message) => void sent.push(message), sendPcm: () => {}, bufferedBytes: () => 0, close: () => {} },
      {
        store,
        devices: { stateOf: () => undefined, onChange: () => () => {} },
        secrets: { get: () => "KEY" },
        localAsr: engine,
        startProvider: () => {
          throw new Error("cloud recogniser started")
        },
        utteranceCall: () => {
          throw new Error("cloud batch call made")
        },
      },
      { autoGain: false, record: false },
    )
    link.begin({ provider: "qwen-local", mic: true, micMode: "realtime" })
    const forward = (pcm: Int16Array) => (link as unknown as { forward(pcm: Int16Array): void }).forward(pcm)
    feed({ push: forward }, [silence(1000, 48000), tone(900, 8000, 48000), silence(800, 48000)], 960)
    for (const part of [silence(1000), tone(900), silence(800)]) link.pushMicPcm(Buffer.from(part.buffer))
    await until(() => finals(sent).length === 2)
    expect(finals(sent).map((entry) => entry.speaker).sort()).toEqual(["me", "other"])
    expect(sent).toContainEqual(expect.objectContaining({ type: "stt_status", provider: "qwen-local", state: "live" }))
    await link.endRecording()
    expect(engine.status.state).toBe("off")
    const [session] = store.list()
    expect(session).toMatchObject({ provider: "qwen-local", transcript: { count: 2 } })
  })
})
