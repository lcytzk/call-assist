import { beforeAll, describe, expect, it } from "vitest"
import { initAnalyzer } from "./kana/index.ts"
import { SttSession } from "./stt-session.ts"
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
