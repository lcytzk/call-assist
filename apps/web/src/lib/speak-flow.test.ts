import type { Reading } from "@api/kana/types"
import type { SpeakInput } from "@api/reply/types"
import type { PlayResult } from "@api/speak/types"
import { describe, expect, it, vi } from "vitest"
import { SpeakFlow, type SpeakFlowSettings } from "./speak-flow"

const reading = (kana: string): Reading => ({ chunks: [{ t: kana, k: kana, source: "kana" }], kana })

function setup(overrides: Partial<SpeakFlowSettings> = {}, play: PlayResult = { status: "playing", durationMs: 900 }) {
  const settings: SpeakFlowSettings = { enabled: true, output: "phone", synthesize: true, synthTiming: "auto", playTiming: "manual", autoTranslate: true, backTranslate: true, ...overrides }
  const calls: string[] = []
  const inputs: SpeakInput[] = []
  const recorded: { said: boolean; ja: string; engine?: string }[] = []
  const current: { engine?: "deepseek" | "claude" | "plamo" } = { engine: "plamo" }
  const flow = new SpeakFlow({
    settings: () => settings,
    context: () => ({ topic: "预约", keyterms: [], difficulty: "n5" }),
    turns: () => [{ speaker: "other", text: "何名様ですか" }],
    translate: async (input) => (calls.push("translate"), inputs.push(input), { engine: current.engine, roundTripMs: 400, result: { ja: "ふたりです。", zh: "两位。", reading: reading("ふたりです。") } }),
    readKana: async (text) => reading(`kana:${text}`),
    synthesize: async () => (calls.push("synthesize"), { id: `audio${calls.length}`, durationMs: 800, synthMs: 300 }),
    play: vi.fn(async (_id, output) => (calls.push(`play:${output}`), play)),
    record: (line) => void recorded.push({ said: line.said, ja: line.ja, engine: line.engine }),
  })
  const states = () => flow.getSnapshot().lines.map((line) => line.state)
  return { flow, settings, current, calls, inputs, recorded, states, line: () => flow.getSnapshot().lines.at(-1)! }
}

describe("a line the user has said for them", () => {
  it("translates once, with the topic and the call so far, then makes the sound; it plays only when asked by default", async () => {
    const { flow, calls, inputs, line, recorded } = setup()
    await flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("ready"))
    expect(calls).toEqual(["translate", "synthesize"])
    expect(inputs[0]).toMatchObject({ text: "两位", topic: "预约", backTranslate: true, turns: [{ text: "何名様ですか" }] })
    expect(line()).toMatchObject({ ja: "ふたりです。", back: "两位。", said: false })
    expect(recorded).toEqual([{ said: false, ja: "ふたりです。", engine: "plamo" }])
    await flow.play(line().id)
    expect(calls.at(-1)).toBe("play:phone")
    expect(line()).toMatchObject({ state: "played", said: true, output: "phone" })
    expect(recorded.at(-1)).toEqual({ said: true, ja: "ふたりです。", engine: "plamo" })
  })

  it("keeps the model that translated a line, even when the choice changes before it is played", async () => {
    const { flow, current, line, recorded } = setup()
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("ready"))
    expect(line().engine).toBe("plamo")
    current.engine = "deepseek"
    await flow.play(line().id)
    expect(recorded.map((entry) => entry.engine)).toEqual(["plamo", "plamo"])
  })

  it("plays by itself when both timings are automatic, and on the Mac when the output says so", async () => {
    const { flow, calls, line } = setup({ playTiming: "auto", output: "mac" })
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("played"))
    expect(calls).toEqual(["translate", "synthesize", "play:mac"])
  })

  it("stops after the Japanese when the sound is manual, and after the sound when 播放 is", async () => {
    const manual = setup({ synthTiming: "manual", playTiming: "auto" })
    manual.flow.submit("两位")
    await vi.waitFor(() => expect(manual.line().state).toBe("translated"))
    expect(manual.calls).toEqual(["translate"])
    await manual.flow.synthesize(manual.line().id)
    expect(manual.calls).toEqual(["translate", "synthesize", "play:phone"])
  })

  it("makes no sound at all when 生成语音 is off", async () => {
    const { flow, calls, line } = setup({ synthesize: false, playTiming: "auto" })
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("translated"))
    expect(calls).toEqual(["translate"])
  })

  it("keeps microphone lines as drafts when 说完自动翻译 is off, and typed lines are translated at once", async () => {
    const { flow, calls, states, line } = setup({ autoTranslate: false })
    flow.hear("两位")
    expect(states()).toEqual(["draft"])
    expect(calls).toEqual([])
    await flow.translate(line().id)
    expect(calls).toEqual(["translate", "synthesize"])
    flow.submit("包间")
    await vi.waitFor(() => expect(calls.filter((call) => call === "translate")).toHaveLength(2))
  })

  it("ignores everything while 代我说日语 is off", () => {
    const { flow, calls, states } = setup({ enabled: false })
    flow.hear("两位")
    expect(flow.submit("两位")).toBeUndefined()
    expect(states()).toEqual([])
    expect(calls).toEqual([])
  })

  it("says it was only played on the Mac when no call was on, and does not count it as said", async () => {
    const { flow, line, recorded } = setup({}, { status: "playing", to: "mac-only" })
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("ready"))
    await flow.play(line().id)
    expect(line()).toMatchObject({ state: "played", said: false, macOnly: true })
    expect(recorded.at(-1)).toMatchObject({ said: false })
  })

  it("says so when the phone is not in a call, and plays again on a retry", async () => {
    const { flow, line } = setup({}, { status: "not-in-call", message: "手机上没有在通话" })
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("ready"))
    await flow.play(line().id)
    expect(line()).toMatchObject({ state: "not-in-call", message: "手机上没有在通话", said: false })
  })

  it("shows which step failed and retries just that step", async () => {
    let fail = true
    const failing = new SpeakFlow({
      settings: () => ({ enabled: true, output: "phone", synthesize: true, synthTiming: "auto", playTiming: "manual", autoTranslate: true, backTranslate: true }),
      context: () => ({}),
      turns: () => [],
      translate: async () => {
        if (fail) throw new Error("DeepSeek 超时")
        return { roundTripMs: 1, result: { ja: "はい。", zh: "好。", reading: reading("はい。") } }
      },
      readKana: async () => undefined,
      synthesize: async () => ({ id: "a", durationMs: 1, synthMs: 1 }),
      play: async () => ({ status: "playing" }),
      record: () => {},
    })
    failing.submit("好")
    await vi.waitFor(() => expect(failing.getSnapshot().lines[0].state).toBe("error"))
    expect(failing.getSnapshot().lines[0]).toMatchObject({ failedStep: "translate", message: "DeepSeek 超时" })
    fail = false
    await failing.translate(failing.getSnapshot().lines[0].id)
    expect(failing.getSnapshot().lines[0].state).toBe("ready")
  })

  it("drops the old sound when the Japanese is edited, and the back-translation with it", async () => {
    const { flow, line, recorded } = setup()
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("ready"))
    const oldSound = line().audioId
    await flow.edit(line().id, "ふたりです、おねがいします。")
    expect(line()).toMatchObject({ ja: "ふたりです、おねがいします。", back: undefined, edited: true })
    expect(line().audioId).toBeDefined()
    expect(line().audioId).not.toBe(oldSound)
    expect(recorded.at(-1)).toMatchObject({ ja: "ふたりです、おねがいします。" })
  })

  it("keeps only the last few lines", () => {
    const { flow } = setup({ autoTranslate: false })
    for (let n = 0; n < 9; n++) flow.hear(`第${n}句`)
    expect(flow.getSnapshot().lines).toHaveLength(6)
    expect(flow.getSnapshot().lines.at(-1)?.zh).toBe("第8句")
  })

  it("leaves out the back-translation request when that switch is off", async () => {
    const { flow, inputs, line } = setup({ backTranslate: false })
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("ready"))
    expect(inputs[0].backTranslate).toBe(false)
  })
})

describe("correcting the recognised Chinese", () => {
  it("translates the same line again with the new text, replacing the Japanese and the sound, then follows the timings", async () => {
    const { flow, current, inputs, line, recorded } = setup({ playTiming: "auto" })
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("played"))
    const id = line().id
    const first = line().audioId
    current.engine = "deepseek"
    await flow.editOriginal(id, "三位")
    expect(inputs.at(-1)).toMatchObject({ text: "三位" })
    expect(flow.getSnapshot().lines).toHaveLength(1)
    expect(line()).toMatchObject({ id, zh: "三位", engine: "deepseek" })
    expect(line().audioId).not.toBe(first)
    expect(recorded.at(-1)).toMatchObject({ engine: "deepseek", said: false })
  })

  it("does nothing for unchanged or empty text", async () => {
    const { flow, calls, line } = setup()
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("ready"))
    const before = calls.length
    await flow.editOriginal(line().id, " 两位 ")
    await flow.editOriginal(line().id, "  ")
    expect(calls).toHaveLength(before)
  })

  it("makes the sound again for a line that was already said but does not play it by itself", async () => {
    const { flow, calls, line } = setup({ playTiming: "auto" })
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("played"))
    const before = calls.length
    await flow.editOriginal(line().id, "三位")
    expect(calls.slice(before)).toEqual(["translate", "synthesize"])
    expect(line()).toMatchObject({ state: "ready", said: false })
  })

  it("plays by itself after a correction when the line was never said", async () => {
    const { flow, calls, line, settings } = setup({ synthTiming: "manual", playTiming: "auto" })
    flow.submit("两位")
    await vi.waitFor(() => expect(line().state).toBe("translated"))
    settings.synthTiming = "auto"
    await flow.editOriginal(line().id, "三位")
    expect(calls.at(-1)).toBe("play:phone")
  })

  it("only changes the text of a draft, and not while the line is busy", async () => {
    const { flow, calls, line } = setup({ autoTranslate: false })
    flow.hear("两位")
    await flow.editOriginal(line().id, "三位")
    expect(line()).toMatchObject({ state: "draft", zh: "三位" })
    expect(calls).toEqual([])
  })
})
