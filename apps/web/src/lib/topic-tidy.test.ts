import type { TidyOpening, TidyPrep, TidyResult } from "@api/reply/types"
import { describe, expect, it } from "vitest"
import { TopicTidy } from "./topic-tidy"

const RAW = "明天7点 两个人 想坐包间"
const TIDY = "要办的事\n- 预约明天 7 点，两个人\n- 想坐包间"

const reading = { chunks: [{ t: "予約", k: "よやく", source: "analyzer" as const }], kana: "よやく" }
const PREP: TidyPrep = { words: [{ ja: "予約", zh: "预约", reading }], phrases: [{ ja: "予約をお願いします。", zh: "我想预约。", when: "说明来意", reading }] }
const NO_PREP: TidyPrep = { words: [], phrases: [] }
const OPENING: TidyOpening = { sentences: [{ ja: "せんしゅう、もうしこみしょをゆうそうしました。", zh: "上周我邮寄了申请表。", reading }], note: "名字要自己补上" }
const RESULT: TidyResult = { tidy: TIDY, prep: PREP }
const WITH_OPENING: TidyResult = { ...RESULT, opening: OPENING }

function deferred() {
  let resolve!: (value: TidyResult) => void
  let reject!: (error: Error) => void
  const promise = new Promise<TidyResult>((ok, fail) => ((resolve = ok), (reject = fail)))
  return { promise, resolve, reject }
}

describe("topic tidy", () => {
  it("hands the tidied text back at once and keeps the original for undo", async () => {
    const tidy = new TopicTidy(async () => RESULT)
    expect(await tidy.run(RAW)).toBe(TIDY)
    expect(tidy.getSnapshot()).toEqual({ phase: { name: "idle" }, undoable: true, original: RAW, prep: PREP, invented: [] })
    expect(tidy.undo()).toBe(RAW)
    expect(tidy.getSnapshot()).toMatchObject({ undoable: false, original: undefined })
    expect(tidy.undo()).toBeUndefined()
  })

  describe("opening", () => {
    it("is kept from the tidy, replaced by the next tidy, and gone when that tidy has none", async () => {
      let result = WITH_OPENING
      const tidy = new TopicTidy(async () => result)
      expect(tidy.getSnapshot().opening).toBeUndefined()
      await tidy.run(RAW)
      expect(tidy.getSnapshot().opening).toEqual(OPENING)
      result = RESULT
      await tidy.run(RAW)
      expect(tidy.getSnapshot().opening).toBeUndefined()
    })

    it("goes with 撤销整理 but stays when only the preview is cleared or the topic is edited", async () => {
      const tidy = new TopicTidy(async () => WITH_OPENING)
      await tidy.run(RAW)
      tidy.clearWords()
      tidy.clearPhrases()
      tidy.topicEdited()
      expect(tidy.getSnapshot()).toMatchObject({ opening: OPENING, prep: undefined })
      await tidy.run(RAW)
      tidy.undo()
      expect(tidy.getSnapshot().opening).toBeUndefined()
    })

    it("starts from a saved opening, so it is there after a reload", () => {
      expect(new TopicTidy(async () => RESULT, { opening: OPENING }).getSnapshot().opening).toEqual(OPENING)
    })

    it("a failed or empty tidy leaves the earlier opening alone", async () => {
      const tidy = new TopicTidy(async () => ({ tidy: " ", prep: PREP, opening: undefined }), { opening: OPENING })
      await tidy.run(RAW)
      expect(tidy.getSnapshot().opening).toEqual(OPENING)
    })
  })

  it("asks the model once per run and not at all for an empty topic", async () => {
    let calls = 0
    const tidy = new TopicTidy(async () => (calls++, RESULT))
    expect(await tidy.run("   ")).toBeUndefined()
    expect(calls).toBe(0)
    await tidy.run(RAW)
    expect(calls).toBe(1)
  })

  it("forgets the undo once the topic is edited", async () => {
    const tidy = new TopicTidy(async () => RESULT)
    await tidy.run(RAW)
    tidy.topicEdited()
    expect(tidy.getSnapshot().undoable).toBe(false)
    expect(tidy.undo()).toBeUndefined()
  })

  it("starts from a saved original, so it can still be shown and undone after a reload", () => {
    const tidy = new TopicTidy(async () => RESULT, { original: RAW })
    expect(tidy.getSnapshot()).toMatchObject({ undoable: true, original: RAW })
    tidy.topicEdited()
    expect(tidy.getSnapshot()).toMatchObject({ undoable: false, original: undefined })
    expect(new TopicTidy(async () => RESULT, { original: "  " }).getSnapshot().undoable).toBe(false)
  })

  it("an empty answer is a failure and leaves the original alone", async () => {
    const tidy = new TopicTidy(async () => ({ tidy: "  ", prep: PREP }))
    expect(await tidy.run(RAW)).toBeUndefined()
    expect(tidy.getSnapshot().phase.name).toBe("failed")
    expect(tidy.getSnapshot().undoable).toBe(false)
  })

  describe("invented numbers", () => {
    it("are reported once the tidy is applied, until dismissed, undone or the topic is edited", async () => {
      const withNumber: TidyResult = { tidy: `${TIDY}\n- 订金 5000 日元`, prep: NO_PREP }
      const tidy = new TopicTidy(async () => withNumber)
      await tidy.run(RAW)
      expect(tidy.getSnapshot().invented).toEqual(["5000"])
      tidy.dismissInvented()
      expect(tidy.getSnapshot().invented).toEqual([])
      await tidy.run(RAW)
      tidy.undo()
      expect(tidy.getSnapshot().invented).toEqual([])
      await tidy.run(RAW)
      tidy.topicEdited()
      expect(tidy.getSnapshot().invented).toEqual([])
    })

    it("are absent when the tidy only reuses the original's numbers", async () => {
      const tidy = new TopicTidy(async () => RESULT)
      await tidy.run(RAW)
      expect(tidy.getSnapshot().invented).toEqual([])
    })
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
    expect(tidy.getSnapshot().phase.name).toBe("idle")
    expect(tidy.getSnapshot().undoable).toBe(true)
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
    it("is there as soon as the result arrives and survives undoing the tidy text", async () => {
      const tidy = new TopicTidy(async () => RESULT)
      expect(tidy.getSnapshot().prep).toBeUndefined()
      await tidy.run(RAW)
      expect(tidy.getSnapshot().prep).toEqual(PREP)
      tidy.undo()
      expect(tidy.getSnapshot().prep).toEqual(PREP)
    })

    it("is replaced by the next tidy and cleared when the answer has none", async () => {
      const second: TidyPrep = { words: [{ ja: "個室", zh: "包间", reading }], phrases: [] }
      const answers = [RESULT, { tidy: TIDY, prep: second }, { tidy: TIDY, prep: NO_PREP }]
      const tidy = new TopicTidy(async () => answers.shift()!)
      await tidy.run(RAW)
      await tidy.run(RAW)
      expect(tidy.getSnapshot().prep).toEqual(second)
      await tidy.run(RAW)
      expect(tidy.getSnapshot().prep).toBeUndefined()
    })

    it("stays while a new tidy is working or fails, and a cancelled one does not replace it", async () => {
      const pending = deferred()
      let fail = false
      const tidy = new TopicTidy(() => (fail ? Promise.reject(new Error("没网")) : pending.promise), { prep: PREP })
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
      const tidy = new TopicTidy(async () => RESULT, { prep: PREP })
      expect(tidy.getSnapshot().prep).toEqual(PREP)
      let notified = 0
      tidy.subscribe(() => notified++)
      tidy.clearWords()
      expect(tidy.getSnapshot().prep).toEqual({ words: [], phrases: PREP.phrases })
      tidy.clearPhrases()
      expect(tidy.getSnapshot().prep).toBeUndefined()
      expect(notified).toBe(2)
    })

    it("clears words, phrases and the opening one at a time", async () => {
      const tidy = new TopicTidy(async () => WITH_OPENING)
      await tidy.run(RAW)
      tidy.clearPhrases()
      expect(tidy.getSnapshot()).toMatchObject({ prep: { words: PREP.words, phrases: [] }, opening: OPENING })
      tidy.clearOpening()
      expect(tidy.getSnapshot()).toMatchObject({ prep: { words: PREP.words, phrases: [] }, opening: undefined })
      tidy.clearWords()
      expect(tidy.getSnapshot().prep).toBeUndefined()
    })

    it("clears everything of a tidy, the undo text too, and stops a tidy that is running", async () => {
      const pending = deferred()
      const tidy = new TopicTidy(async () => WITH_OPENING, { prep: PREP, opening: OPENING, original: RAW })
      tidy.clearAll()
      expect(tidy.getSnapshot()).toEqual({ phase: { name: "idle" }, undoable: false, original: undefined, prep: undefined, opening: undefined, invented: [] })
      const running = new TopicTidy(() => pending.promise)
      const result = running.run(RAW)
      running.clearAll()
      pending.resolve(WITH_OPENING)
      expect(await result).toBeUndefined()
      expect(running.getSnapshot()).toMatchObject({ phase: { name: "idle" }, prep: undefined, opening: undefined })
    })
  })
})
