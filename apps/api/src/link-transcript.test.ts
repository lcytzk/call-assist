import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { initAnalyzer } from "./kana/index.ts"
import { GpuGate } from "./gpu-gate.ts"
import { macPlayback } from "./speak/mac-playback.ts"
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

function makeLink(options: { key?: string; onProvider?: (emit: (event: SttEvent) => void) => void; onStart?: (language: string) => void }) {
  const messages: ServerMessage[] = []
  const sink = { sendJson: (message: ServerMessage) => void messages.push(message), sendPcm: () => {}, bufferedBytes: () => 0, close: () => {} }
  const pushedSamples = { count: 0 }
  const pushedPerStream: number[] = []
  const link = new CaptureLink("test-tone", undefined, sink, {
    store,
    devices: { stateOf: () => "device", onChange: () => () => {} },
    secrets: { get: (name) => (name === "SONIOX_API_KEY" ? options.key : undefined) },
    startProvider: (_id, startOptions, emit) => {
      if (!options.key) return undefined
      options.onStart?.(startOptions.language)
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

  describe("holding silence back from the recognisers", () => {
    const silence48k = () => new Int16Array(960)
    const tone16k = (ms: number) => {
      const samples = Int16Array.from({ length: (16 * ms), }, (_, i) => Math.round(Math.sin(i * 0.3) * 8000))
      return Buffer.from(samples.buffer)
    }
    const feedOther = (link: CaptureLink, seconds: number) => {
      for (let i = 0; i < seconds * 50; i++) (link as unknown as { forward(samples: Int16Array): void }).forward(silence48k())
    }
    const logs = (messages: ServerMessage[]) => messages.filter((message) => message.type === "log").map((message) => (message as { line: string }).line)

    it("sends the microphone's recogniser nothing while the user is silent, and says how much was saved at the end", async () => {
      const { link, messages, pushedPerStream } = makeLink({ key: "K" })
      link.begin({ provider: "soniox", mic: true, micGate: true })
      for (let i = 0; i < 4; i++) link.pushMicPcm(Buffer.alloc(32000))
      expect(pushedPerStream[1]).toBe(0)
      link.pushMicPcm(tone16k(1000))
      expect(pushedPerStream[1]).toBeGreaterThan(8000)
      await link.endRecording()
      expect(logs(messages).find((line) => line.startsWith("我的声音"))).toMatch(/收到 5 秒，上传识别 \d+ 秒（省 \d+%）/)
    })

    it("sends the other party's recogniser nothing while the phone is silent, and by default streams everything as before", async () => {
      const gated = makeLink({ key: "K" })
      gated.link.begin({ provider: "soniox", otherGate: true })
      feedOther(gated.link, 3)
      expect(gated.pushedSamples.count).toBe(0)
      await gated.link.endRecording()
      expect(logs(gated.messages).find((line) => line.startsWith("对方的声音"))).toMatch(/收到 3 秒，上传识别 0 秒（省 100%）/)

      const open = makeLink({ key: "K" })
      open.link.begin({ provider: "soniox" })
      feedOther(open.link, 3)
      expect(open.pushedSamples.count).toBeGreaterThan(47000)
      await open.link.endRecording()
      expect(logs(open.messages).some((line) => line.includes("上传识别"))).toBe(false)
    })

    it("with micGate off the microphone is streamed as before", async () => {
      const { link, pushedPerStream } = makeLink({ key: "K" })
      link.begin({ provider: "soniox", mic: true })
      for (let i = 0; i < 2; i++) link.pushMicPcm(Buffer.alloc(32000))
      expect(pushedPerStream[1]).toBe(32000)
      await link.endRecording()
    })

    it("saves the lines of both channels in the order they were spoken although the microphone skipped its silence", async () => {
      const emits: ((event: SttEvent) => void)[] = []
      const { link, messages } = makeLink({ key: "K", onProvider: (fn) => emits.push(fn) })
      void link.start()
      await wait(300)
      link.begin({ provider: "soniox", mic: true, micGate: true })
      for (let i = 0; i < 6; i++) link.pushMicPcm(Buffer.alloc(32000))
      link.pushMicPcm(tone16k(1000))
      // the user spoke at 6 s of the call; the recogniser saw its stream start 520 ms into the first sent block
      const final = (emit: (event: SttEvent) => void, segmentId: number, text: string, startMs: number) =>
        emit({ type: "final", segmentId, text, startMs, endMs: startMs + 800, timing: "provider", receivedAt: Date.now() })
      final(emits[0], 1, "もしもし", 2000)
      final(emits[1], 1, "はい", 520)
      final(emits[0], 2, "予約をお願いします", 9000)
      await wait(1200)
      await link.endRecording()
      const recorded = messages.find((message) => message.type === "recorded") as Extract<ServerMessage, { type: "recorded" }>
      expect(store.transcript(recorded.session.id)?.map((entry) => entry.text)).toEqual(["もしもし", "はい", "予約をお願いします"])
    })
  })
  describe("keeping the phone's speaker out of the user's line", () => {
    const speech = (sampleRate: number, ms: number) => Int16Array.from({ length: (sampleRate * ms) / 1000 }, (_, i) => Math.round(Math.sin(i * 0.05) * 9000))
    const feedOtherFrames = (link: CaptureLink, ms: number) => {
      const frames = speech(48000, ms)
      for (let at = 0; at < frames.length; at += 960) (link as unknown as { forward(samples: Int16Array): void }).forward(frames.slice(at, at + 960))
    }
    const feedMic = (link: CaptureLink, ms: number) => {
      const pcm = speech(16000, ms)
      for (let at = 0; at < pcm.length; at += 800) link.pushMicPcm(Buffer.from(pcm.slice(at, at + 800).buffer))
    }

    function twoChannels(config: Parameters<CaptureLink["begin"]>[0]) {
      const received: Int16Array[] = []
      const emits: ((event: SttEvent) => void)[] = []
      const messages: ServerMessage[] = []
      const sink = { sendJson: (message: ServerMessage) => void messages.push(message), sendPcm: () => {}, bufferedBytes: () => 0, close: () => {} }
      let streams = 0
      const link = new CaptureLink("test-tone", undefined, sink, {
        store,
        devices: { stateOf: () => "device", onChange: () => () => {} },
        secrets: { get: () => "K" },
        startProvider: (_id, _options, emit) => {
          const mine = streams++ === 1
          emits.push(emit)
          return { push: (pcm) => void (mine && received.push(pcm.slice())), stop: async () => {}, reconnects: 0 }
        },
      }, { autoGain: false, record: false })
      link.begin({ provider: "soniox", mic: true, ...config })
      return { link, received, emits, messages }
    }

    it("sends the user's recogniser only silence when the same speech arrives on both channels", async () => {
      const { link, received } = twoChannels({ muteMicWhileOther: true })
      feedOtherFrames(link, 1500)
      feedMic(link, 1500)
      await link.endRecording()
      const samples = received.flatMap((chunk) => [...chunk])
      expect(samples).toHaveLength(24000)
      expect(samples.every((sample) => sample === 0)).toBe(true)
    })

    it("streams the microphone unchanged with the switch off", async () => {
      const { link, received } = twoChannels({})
      feedOtherFrames(link, 1500)
      feedMic(link, 1500)
      await link.endRecording()
      expect(received.some((chunk) => chunk.some((sample) => sample !== 0))).toBe(true)
    })

    it("drops the user's line that repeats the other party's, keeps the rest, and clears the partial", async () => {
      const filtered = twoChannels({ dropEchoLines: true })
      void filtered.link.start()
      await wait(1500)
      const final = (emit: (event: SttEvent) => void, segmentId: number, text: string) =>
        emit({ type: "final", segmentId, text, startMs: 0, endMs: 900, timing: "provider", receivedAt: Date.now() })
      final(filtered.emits[0], 1, "ご予約は何名様でしょうか")
      final(filtered.emits[1], 1, "ご予約は何名様でしょうか")
      final(filtered.emits[1], 2, "二名でお願いします")
      const finals = filtered.messages.filter((message) => message.type === "final").map((message) => (message as Extract<ServerMessage, { type: "final" }>).entry)
      expect(finals.map((entry) => entry.text)).toEqual(["ご予約は何名様でしょうか", "二名でお願いします"])
      expect(filtered.messages).toContainEqual({ type: "utterance_discard", id: "me1" })
      await filtered.link.endRecording()
      const recorded = filtered.messages.find((message) => message.type === "recorded") as Extract<ServerMessage, { type: "recorded" }>
      expect(store.transcript(recorded.session.id)?.map((entry) => entry.text)).toEqual(["ご予約は何名様でしょうか", "二名でお願いします"])
    })
  })
})

describe("the microphone in Chinese, for 代我说日语", () => {
  it("recognises the user's channel in Chinese and the other party's in Japanese", async () => {
    const languages: string[] = []
    const { link } = makeLink({ key: "K", onStart: (language) => languages.push(language) })
    void link.start()
    await wait(300)
    link.begin({ provider: "soniox", mic: true, micLanguage: "zh" })
    await link.endRecording()
    await link.close("test")
    expect(languages).toEqual(["ja", "zh"])
  })

  it("keeps Japanese for the microphone unless Chinese is asked for", async () => {
    const languages: string[] = []
    const { link } = makeLink({ key: "K", onStart: (language) => languages.push(language) })
    void link.start()
    await wait(300)
    link.begin({ provider: "soniox", mic: true })
    await link.endRecording()
    await link.close("test")
    expect(languages).toEqual(["ja", "ja"])
  })

  it("sends the recogniser silence while this Mac plays the user's line aloud", async () => {
    const pushed: Int16Array[] = []
    const messages: ServerMessage[] = []
    const link = new CaptureLink("test-tone", undefined, { sendJson: (message) => void messages.push(message), sendPcm: () => {}, bufferedBytes: () => 0, close: () => {} }, {
      store,
      devices: { stateOf: () => "device", onChange: () => () => {} },
      secrets: { get: () => "K" },
      startProvider: (_id, options) => ({ push: (pcm) => void (options.language === "zh" && pushed.push(pcm)), stop: async () => {}, reconnects: 0 }),
    }, { autoGain: true, record: false })
    void link.start()
    await wait(300)
    link.begin({ provider: "soniox", mic: true, micLanguage: "zh" })
    const loud = Buffer.alloc(3200, 0x40)
    macPlayback.begin()
    link.pushMicPcm(loud)
    macPlayback.end()
    await wait(400)
    link.pushMicPcm(loud)
    await link.endRecording()
    await link.close("test")
    const energy = pushed.map((chunk) => chunk.reduce((sum, sample) => sum + Math.abs(sample), 0))
    expect(energy[0]).toBe(0)
    expect(energy.at(-1)).toBeGreaterThan(0)
  })
})

describe("the shared gate for the local workers", () => {
  const linkWith = (gpuGate: GpuGate) => {
    const sink = { sendJson: () => {}, sendPcm: () => {}, bufferedBytes: () => 0, close: () => {} }
    return new CaptureLink("test-tone", undefined, sink, {
      store,
      devices: { stateOf: () => "device", onChange: () => () => {} },
      secrets: { get: () => "K" },
      startProvider: () => ({ push: () => {}, stop: async () => {}, reconnects: 0 }),
      gpuGate,
    }, { autoGain: false, record: false })
  }

  it("is switched on by the begin config and off again when the recording ends", async () => {
    const gate = new GpuGate()
    const link = linkWith(gate)
    link.begin({ provider: "soniox", serialLocal: true })
    expect(gate.enabled).toBe(true)
    await link.endRecording()
    expect(gate.enabled).toBe(false)
  })

  it("stays off unless asked", () => {
    const gate = new GpuGate()
    linkWith(gate).begin({ provider: "soniox" })
    expect(gate.enabled).toBe(false)
  })
})
