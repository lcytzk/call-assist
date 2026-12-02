import type { TidyPrep, TidyResult } from "@api/reply/types"
import { describe, expect, it } from "vitest"
import { TopicTidy } from "./topic-tidy"

const RAW = "明天7点 两个人 想坐包间"
const TIDY = "要办的事\n- 预约明天 7 点，两个人\n- 想坐包间"

const reading = { chunks: [{ t: "予約", k: "よやく", source: "analyzer" as const }], kana: "よやく" }
const PREP: TidyPrep = { words: [{ ja: "予約", zh: "预约", reading }], phrases: [{ ja: "予約をお願いします。", zh: "我想预约。", when: "说明来意", reading }] }
const NO_PREP: TidyPrep = { words: [], phrases: [] }
const RESULT: TidyResult = { tidy: TIDY, prep: PREP }

function deferred() {
  let resolve!: (value: TidyResult) => void
  let reject!: (error: Error) => void
  const promise = new Promise<TidyResult>((ok, fail) => ((resolve = ok), (reject = fail)))
  return { promise, resolve, reject }
}

describe("topic tidy", () => {
  it("shows the tidy text for review and hands nothing back until accepted", async () => {
    const tidy = new TopicTidy(async () => RESULT)
    await tidy.run(RAW)
    expect(tidy.getSnapshot().phase).toEqual({ name: "review", original: RAW, draft: TIDY })
    tidy.discard()
    expect(tidy.getSnapshot().phase).toEqual({ name: "idle" })
    expect(tidy.undo()).toBeUndefined()
  })

  it("asks the model once per run and not at all for an empty topic", async () => {
    let calls = 0
    const tidy = new TopicTidy(async () => (calls++, RESULT))
    await tidy.run("   ")
    expect(calls).toBe(0)
    await tidy.run(RAW)
    expect(calls).toBe(1)
  })

  it("accepts the draft the user edited, and undo gives back the topic as it was", async () => {
    const tidy = new TopicTidy(async () => RESULT)
    await tidy.run(RAW)
    tidy.editDraft(`${TIDY}\n- 订金`)
    expect(tidy.accept(RAW)).toBe(`${TIDY}\n- 订金`)
    expect(tidy.getSnapshot()).toEqual({ phase: { name: "idle" }, undoable: true, original: RAW, prep: PREP })
    expect(tidy.undo()).toBe(RAW)
    expect(tidy.getSnapshot()).toMatchObject({ undoable: false, original: undefined })
    expect(tidy.undo()).toBeUndefined()
  })

  it("forgets the undo once the topic is edited", async () => {
    const tidy = new TopicTidy(async () => RESULT)
    await tidy.run(RAW)
    tidy.accept(RAW)
    tidy.topicEdited()
    expect(tidy.getSnapshot().undoable).toBe(false)
    expect(tidy.undo()).toBeUndefined()
  })

  it("does not accept an empty draft or when there is nothing to review", async () => {
    const tidy = new TopicTidy(async () => RESULT)
    expect(tidy.accept(RAW)).toBeUndefined()
    await tidy.run(RAW)
    tidy.editDraft("  ")
    expect(tidy.accept(RAW)).toBeUndefined()
  })

  it("a cancelled request cannot show up later", async () => {
    const pending = deferred()
    const tidy = new TopicTidy(() => pending.promise)
    const running = tidy.run(RAW)
    expect(tidy.getSnapshot().phase).toEqual({ name: "working" })
    tidy.cancel()
    pending.resolve(RESULT)
    await running
    expect(tidy.getSnapshot().phase).toEqual({ name: "idle" })
  })

  it("keeps the failure message and lets the user try again", async () => {
    let fail = true
    const tidy = new TopicTidy(async () => {
      if (fail) throw new Error("DeepSeek 402（余额不足）")
      return RESULT
    })
    await tidy.run(RAW)
    expect(tidy.getSnapshot().phase).toEqual({ name: "failed", message: "DeepSeek 402（余额不足）" })
    fail = false
    await tidy.run(RAW)
    expect(tidy.getSnapshot().phase.name).toBe("review")
  })

  it("ignores a second run while one is working", async () => {
    const pending = deferred()
    let calls = 0
    const tidy = new TopicTidy(() => (calls++, pending.promise))
    const first = tidy.run(RAW)
    await tidy.run(RAW)
    pending.resolve(RESULT)
    await first
    expect(calls).toBe(1)
  })

  describe("prep", () => {
    it("is there as soon as the result arrives, before the tidy text is accepted or discarded", async () => {
      const tidy = new TopicTidy(async () => RESULT)
      expect(tidy.getSnapshot().prep).toBeUndefined()
      await tidy.run(RAW)
      expect(tidy.getSnapshot().phase.name).toBe("review")
      expect(tidy.getSnapshot().prep).toEqual(PREP)
      tidy.discard()
      expect(tidy.getSnapshot().prep).toEqual(PREP)
      tidy.accept(RAW)
      tidy.undo()
      expect(tidy.getSnapshot().prep).toEqual(PREP)
    })

    it("is replaced by the next tidy and cleared when the answer has none", async () => {
      const second: TidyPrep = { words: [{ ja: "個室", zh: "包间", reading }], phrases: [] }
      const answers = [RESULT, { tidy: TIDY, prep: second }, { tidy: TIDY, prep: NO_PREP }]
      const tidy = new TopicTidy(async () => answers.shift()!)
      await tidy.run(RAW)
      tidy.discard()
      await tidy.run(RAW)
      expect(tidy.getSnapshot().prep).toEqual(second)
      tidy.discard()
      await tidy.run(RAW)
      expect(tidy.getSnapshot().prep).toBeUndefined()
    })

    it("stays while a new tidy is working or fails, and a cancelled one does not replace it", async () => {
      const pending = deferred()
      let fail = false
      const tidy = new TopicTidy(() => (fail ? Promise.reject(new Error("没网")) : pending.promise), PREP)
      const running = tidy.run(RAW)
      expect(tidy.getSnapshot().prep).toEqual(PREP)
      tidy.cancel()
      pending.resolve({ tidy: TIDY, prep: { words: [], phrases: [{ ...PREP.phrases[0], ja: "別" }] } })
      await running
      expect(tidy.getSnapshot().prep).toEqual(PREP)
      fail = true
      await tidy.run(RAW)
      expect(tidy.getSnapshot().phase.name).toBe("failed")
      expect(tidy.getSnapshot().prep).toEqual(PREP)
    })

    it("starts from what was saved and clears on request, telling listeners", () => {
      const tidy = new TopicTidy(async () => RESULT, PREP)
      expect(tidy.getSnapshot().prep).toEqual(PREP)
      let notified = 0
      tidy.subscribe(() => notified++)
      tidy.clearPrep()
      expect(tidy.getSnapshot().prep).toBeUndefined()
      expect(notified).toBe(1)
    })
  })
})
