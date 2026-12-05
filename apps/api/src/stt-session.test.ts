import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { initAnalyzer } from "./kana/index.ts"
import { MIC_GATE, OTHER_GATE } from "./speech-gate.ts"
import { KEEPALIVE_INTERVAL_MS, SttSession, type SttSessionConfig } from "./stt-session.ts"
import type { ProviderId, SttEvent } from "./stt/types.ts"
import type { ServerMessage } from "./types.ts"

beforeAll(() => initAnalyzer())

function setup(options: { configured?: boolean; spans?: { onsetAt: number; endAt?: number }[] } = {}) {
  const sent: ServerMessage[] = []
  let emit: (event: SttEvent) => void = () => {}
  const pushed: Int16Array[] = []
  const session = new SttSession(
    { provider: "soniox" as ProviderId, keyterms: [], topic: "预约", translate: false },
    {
      secrets: { get: () => (options.configured === false ? undefined : "KEY") },
      send: (message) => void sent.push(message),
      spans: () => options.spans ?? [],
      start: (_id, _options, onEvent) => {
        emit = onEvent
        return options.configured === false ? undefined : { push: (pcm) => void pushed.push(pcm), stop: async () => {}, reconnects: 0 }
      },
    },
  )
  return { session, sent, pushed, emit: (event: SttEvent) => emit(event) }
}

describe("SttSession", () => {
  it("shows 未配置 with the name of the key when the provider has none", () => {
    const { session, sent } = setup({ configured: false })
    session.start()
    expect(sent[0]).toMatchObject({ type: "stt_status", state: "unconfigured", provider: "soniox" })
    expect((sent[0] as { message: string }).message).toContain("SONIOX_API_KEY")
  })

  it("with no provider (识别 off) connects to nothing, takes the page's own lines, and ignores audio", async () => {
    let started = false
    const sent: ServerMessage[] = []
    const session = new SttSession(
      { provider: undefined, keyterms: [], translate: false },
      { secrets: { get: () => "KEY" }, send: (message) => void sent.push(message), spans: () => [], start: () => ((started = true), undefined) },
    )
    session.start()
    session.push(new Int16Array(480))
    session.upsert({ id: "m1", text: "もしもし", source: "manual", speaker: "other" })
    expect(started).toBe(false)
    expect(sent).toEqual([{ type: "stt_status", state: "off" }])
    expect((await session.stop()).map((entry) => entry.id)).toEqual(["m1"])
  })

  it("resamples the 48 kHz frames to 16 kHz for the provider", () => {
    const { session, pushed } = setup()
    session.start()
    for (let i = 0; i < 10; i++) session.push(new Int16Array(960).fill(500))
    const total = pushed.reduce((sum, chunk) => sum + chunk.length, 0)
    expect(total).toBeGreaterThan(3000)
    expect(total).toBeLessThanOrEqual(3200)
  })

  it("turns a final into an entry with its kana, the latencies against our own speech detector, and tells the page", () => {
    const { session, sent, emit } = setup({ spans: [{ onsetAt: 10_000, endAt: 12_000 }] })
    session.start()
    emit({ type: "partial", text: "予約", receivedAt: 10_900 })
    emit({ type: "final", segmentId: 1, text: "予約金は不要です", startMs: 500, endMs: 2500, timing: "provider", receivedAt: 12_600 })
    const final = sent.find((message) => message.type === "final")
    expect(final).toBeDefined()
    const { entry } = final as Extract<ServerMessage, { type: "final" }>
    expect(entry).toMatchObject({ id: "s1", speaker: "other", source: "stt", provider: "soniox", text: "予約金は不要です", firstPartialMs: 900, finalMs: 600, startMs: 500, endMs: 2500 })
    expect(entry.reading?.kana).toBe("よやくきん は ふよう です")
    expect(session.entries).toHaveLength(1)
  })

  it("applies later timing and translation to the entry and tells the page", () => {
    const { session, sent, emit } = setup()
    session.start()
    emit({ type: "final", segmentId: 1, text: "はい", startMs: 0, endMs: 100, timing: "estimated", receivedAt: Date.now() - 250 })
    emit({ type: "timing", segmentId: 1, startMs: 300, endMs: 800 })
    emit({ type: "translation", segmentId: 1, text: "好的" })
    expect(session.entries[0]).toMatchObject({ startMs: 300, endMs: 800, timing: "provider", translation: "好的", zhMs: expect.any(Number) })
    expect(sent.filter((message) => message.type === "entry_update")).toHaveLength(2)
  })

  it("passes provider errors on verbatim and stops sending after a fatal one", () => {
    const { session, sent, pushed, emit } = setup()
    session.start()
    emit({ type: "error", message: "Soniox 401 unauthorized：Invalid API key", fatal: true, receivedAt: 1 })
    expect(sent).toContainEqual({ type: "stt_error", message: "Soniox 401 unauthorized：Invalid API key", fatal: true })
    session.push(new Int16Array(960))
    expect(pushed).toHaveLength(0)
  })

  it("takes the page's entries and answers: new ones are added at the stream position, known ones are patched", () => {
    const { session, emit } = setup()
    session.start()
    session.upsert({ id: "m1", text: "もしもし", source: "manual", speaker: "other" })
    emit({ type: "final", segmentId: 2, text: "はい", startMs: 0, endMs: 100, timing: "estimated", receivedAt: 1 })
    session.upsert({ id: "s2", zh: "是的", replyMs: 2100, id_ignored: "x" } as never)
    expect(session.entries.map((entry) => entry.id)).toEqual(["m1", "s2"])
    expect(session.entries[1]).toMatchObject({ zh: "是的", replyMs: 2100 })
    expect((session.entries[1] as never as Record<string, unknown>).id_ignored).toBeUndefined()
  })
})

describe("SttSession with a speech gate", () => {
  afterEach(() => vi.useRealTimers())

  const RATE = 16000
  const silence = (ms: number) => new Int16Array((RATE * ms) / 1000)
  const tone = (ms: number) => Int16Array.from({ length: (RATE * ms) / 1000 }, (_, i) => Math.round(Math.sin(i * 0.3) * 8000))

  function gated(config: Partial<SttSessionConfig> = {}) {
    const sent: ServerMessage[] = []
    const pushed: Int16Array[] = []
    let keepAlives = 0
    let emit: (event: SttEvent) => void = () => {}
    const session = new SttSession(
      { provider: "soniox" as ProviderId, keyterms: [], translate: false, speaker: "me", sampleRate: 16000, idPrefix: "me", gate: MIC_GATE, ...config },
      {
        secrets: { get: () => "KEY" },
        send: (message) => void sent.push(message),
        spans: () => [],
        start: (_id, _options, onEvent) => {
          emit = onEvent
          return { push: (pcm) => void pushed.push(pcm), stop: async () => {}, reconnects: 0, keepAlive: () => (keepAlives++, 0) }
        },
      },
    )
    const feed = (signal: Int16Array, pushMs = 20) => {
      for (let at = 0; at < signal.length; at += (RATE * pushMs) / 1000) session.push(signal.slice(at, at + (RATE * pushMs) / 1000))
    }
    const sentSamples = () => pushed.reduce((sum, chunk) => sum + chunk.length, 0)
    return { session, sent, pushed, feed, sentSamples, keepAlives: () => keepAlives, emit: (event: SttEvent) => emit(event) }
  }

  it("holds silence back from the provider but still counts it as received", async () => {
    const { session, feed, sentSamples } = gated()
    session.start()
    feed(silence(4000))
    expect(sentSamples()).toBe(0)
    expect(session.streamMs).toBe(4000)
    expect(session.gateSummary).toEqual({ receivedSeconds: 4, sentSeconds: 0 })
    await session.stop()
  })

  it("without a gate everything goes through as before and there is no summary", async () => {
    const { session, feed, sentSamples } = gated({ gate: undefined })
    session.start()
    feed(silence(2000))
    expect(sentSamples()).toBe(32000)
    expect(session.gateSummary).toBeUndefined()
    await session.stop()
  })

  it("maps provider times back onto the call's real timeline across a gap", async () => {
    const { session, feed, sentSamples, emit } = gated()
    session.start()
    feed(silence(5000))
    feed(tone(1000))
    // speech began at 5000 ms; the provider has seen the 500 ms before it plus the onset, so it started at 520 ms of its stream
    emit({ type: "final", segmentId: 1, text: "はい", startMs: 520, endMs: 1520, timing: "provider", receivedAt: 1 })
    feed(silence(15_000))
    const streamAtSecondSpeech = (sentSamples() * 1000) / RATE
    feed(tone(1000))
    emit({ type: "final", segmentId: 2, text: "お願いします", startMs: streamAtSecondSpeech + 520, endMs: streamAtSecondSpeech + 1520, timing: "provider", receivedAt: 2 })
    emit({ type: "timing", segmentId: 2, startMs: streamAtSecondSpeech + 540, endMs: streamAtSecondSpeech + 1500 })
    const [first, second] = session.entries
    expect(first.startMs).toBeCloseTo(5000, -1)
    expect(first.endMs).toBeCloseTo(6000, -1)
    expect(second.startMs).toBeCloseTo(21_020, -1)
    expect(second.endMs).toBeCloseTo(21_980, -1)
    await session.stop()
  })

  it("keeps entries of both channels in order when one of them was gated", async () => {
    const me = gated()
    me.session.start()
    me.feed(silence(8000))
    me.feed(tone(1000))
    me.emit({ type: "final", segmentId: 1, text: "はい", startMs: 520, endMs: 1500, timing: "provider", receivedAt: 1 })
    const other = gated({ speaker: "other", idPrefix: "s", gate: OTHER_GATE })
    other.session.start()
    other.emit({ type: "final", segmentId: 1, text: "もしもし", startMs: 3000, endMs: 4000, timing: "provider", receivedAt: 1 })
    other.emit({ type: "final", segmentId: 2, text: "予約は？", startMs: 12_000, endMs: 13_000, timing: "provider", receivedAt: 2 })
    const merged = [...other.session.entries, ...me.session.entries].sort((a, b) => a.startMs - b.startMs)
    expect(merged.map((entry) => entry.text)).toEqual(["もしもし", "はい", "予約は？"])
    await me.session.stop()
    await other.session.stop()
  })

  it("keeps the connection alive while gated silence goes on, and not while audio is being sent", async () => {
    vi.useFakeTimers()
    const { session, feed, keepAlives } = gated()
    session.start()
    feed(silence(1000))
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS * 3)
    expect(keepAlives()).toBe(3)

    feed(tone(500))
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(keepAlives()).toBe(3)

    feed(silence(3000))
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(keepAlives()).toBe(4)
    await session.stop()
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS * 3)
    expect(keepAlives()).toBe(4)
  })

  it("counts silent audio a keepalive added to the stream as sent", async () => {
    vi.useFakeTimers()
    const sent: Int16Array[] = []
    const session = new SttSession(
      { provider: "elevenlabs", keyterms: [], translate: false, sampleRate: 16000, gate: MIC_GATE },
      { secrets: { get: () => "KEY" }, send: () => {}, spans: () => [], start: () => ({ push: (pcm) => void sent.push(pcm), stop: async () => {}, reconnects: 0, keepAlive: () => 1600 }) },
    )
    session.start()
    session.push(silence(1000))
    vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS)
    expect(session.gateSummary).toEqual({ receivedSeconds: 1, sentSeconds: 0.1 })
    await session.stop()
  })
})

describe("a channel in Chinese", () => {
  it("starts the provider in that language and gives the line no Japanese reading, marked as Chinese", () => {
    const started: string[] = []
    const sent: ServerMessage[] = []
    let emit: (event: SttEvent) => void = () => {}
    const session = new SttSession(
      { provider: "soniox", keyterms: [], translate: true, speaker: "me", language: "zh" },
      {
        secrets: { get: () => "KEY" },
        send: (message) => void sent.push(message),
        spans: () => [],
        start: (_id, options, onEvent) => (started.push(options.language), (emit = onEvent), { push: () => {}, stop: async () => {}, reconnects: 0 }),
      },
    )
    session.start()
    emit({ type: "final", segmentId: 1, text: "我想订明天晚上七点", startMs: 0, endMs: 1000, timing: "provider", receivedAt: 1 })
    expect(started).toEqual(["zh"])
    const entry = (sent.find((message) => message.type === "final") as { entry: { lang?: string; reading?: unknown; speaker: string } }).entry
    expect(entry).toMatchObject({ lang: "zh", speaker: "me" })
    expect(entry.reading).toBeUndefined()
  })

  it("defaults to Japanese", () => {
    const { session, sent, emit } = setup()
    session.start()
    emit({ type: "final", segmentId: 1, text: "予約", startMs: 0, endMs: 1, timing: "provider", receivedAt: 1 })
    const entry = (sent.find((message) => message.type === "final") as { entry: { lang?: string; reading?: unknown } }).entry
    expect(entry.lang).toBeUndefined()
    expect(entry.reading).toBeDefined()
  })
})
