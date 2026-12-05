import { describe, expect, it } from "vitest"
import { bigramJaccard, ECHO_SIMILARITY, ECHO_WINDOW_MS, EchoFilter, similarity } from "./echo-filter.ts"

describe("bigramJaccard", () => {
  it("is 1 for the same sentence whatever its punctuation and width", () => {
    expect(bigramJaccard("予約金は不要です。", "予約金は不要です")).toBe(1)
    expect(bigramJaccard("ＯＫです", "okです")).toBe(1)
  })

  it("is high for a recogniser's near miss and low for different sentences", () => {
    expect(bigramJaccard("明日の七時に二名で予約をお願いします", "明日の七時に二名で予約をおねがいします")).toBeGreaterThan(0.6)
    expect(bigramJaccard("はい、お願いします", "予約は何名様ですか")).toBeLessThan(0.1)
  })

  it("keeps the user's own confirmation of a sentence apart from the sentence", () => {
    expect(bigramJaccard("二名様ですね", "二名ですね")).toBeLessThan(ECHO_SIMILARITY)
    expect(bigramJaccard("七時からですね", "七時からでよろしいですか")).toBeLessThan(ECHO_SIMILARITY)
  })
})

describe("similarity", () => {
  it("matches one sound written in kanji and in kana through the readings", () => {
    const kanji = { text: "予約を確認します", kana: "よやくをかくにんします" }
    const kana = { text: "よやくをかくにんします", kana: "よやくをかくにんします" }
    expect(bigramJaccard(kanji.text, kana.text)).toBeLessThan(ECHO_SIMILARITY)
    expect(similarity(kanji, kana)).toBe(1)
  })
})

describe("EchoFilter", () => {
  const other = { text: "ご予約は何名様でしょうか", kana: "ごよやくはなんめいさまでしょうか" }

  it("flags a line that repeats what the other party just said, with its score", () => {
    const filter = new EchoFilter()
    filter.noteOther(other, 1000)
    const echo = filter.echoOf({ text: "ご予約は何名様でしょうか。" }, 3000)
    expect(echo?.score).toBeGreaterThanOrEqual(ECHO_SIMILARITY)
    expect(echo?.other.text).toBe(other.text)
  })

  it("lets the user's own different sentence through", () => {
    const filter = new EchoFilter()
    filter.noteOther(other, 1000)
    expect(filter.echoOf({ text: "二名でお願いします" }, 3000)).toBeUndefined()
  })

  it("forgets the other party's line after the window", () => {
    const filter = new EchoFilter()
    filter.noteOther(other, 1000)
    expect(filter.echoOf({ text: other.text }, 1000 + ECHO_WINDOW_MS - 1)).toBeDefined()
    expect(filter.echoOf({ text: other.text }, 1000 + ECHO_WINDOW_MS + 1)).toBeUndefined()
  })

  it("never drops a very short line, so a plain はい survives the other party's はい", () => {
    const filter = new EchoFilter()
    filter.noteOther({ text: "はい" }, 1000)
    expect(filter.echoOf({ text: "はい" }, 1500)).toBeUndefined()
  })
})
