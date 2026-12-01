import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { foldReading, pronunciationToKana } from "./kana-utils.ts"
import { heteronyms, userDictionary } from "./lexicon.ts"
import { initAnalyzer, plainReading, readJapanese } from "./reader.ts"

beforeAll(() => initAnalyzer())

const marked = (text: string) => readJapanese(text).chunks.filter((chunk) => chunk.mark)

describe("reader", () => {
  it("reads 予約金は不要です with spaces between words", () => {
    expect(readJapanese("予約金は不要です").kana).toBe("よやくきん は ふよう です")
  })

  it("keeps the number reader's reading inside a sentence and the chunks put together are the line", () => {
    const text = "明日の十七時半から、4名様で3,500円です。"
    const reading = readJapanese(text)
    expect(reading.chunks.map((chunk) => chunk.t).join("")).toBe(text)
    expect(reading.kana).toContain("じゅうしちじはん")
    expect(reading.kana).toContain("よんめいさま")
    expect(reading.kana).toContain("さんぜんごひゃくえん")
  })

  it("applies the user dictionary over the analyzer", () => {
    expect(readJapanese("二日酔いです").chunks[0]).toMatchObject({ t: "二日酔い", k: "ふつかよい", source: "user" })
    expect(readJapanese("一人暮らし").chunks[0].k).toBe("ひとりぐらし")
  })

  it("marks heteronyms with the analyzer's reading and the others", () => {
    const [today] = marked("今日は休みです")
    expect(today).toMatchObject({ t: "今日", mark: "heteronym", k: "きょう" })
    expect(today.alts).toContain("こんにち")
    expect(marked("行った").at(0)).toMatchObject({ t: "行った", alts: ["おこなった"] })
  })

  it("marks 明日 instead of choosing silently", () => {
    const [tomorrow] = marked("明日です")
    expect([tomorrow.k, ...tomorrow.alts!]).toEqual(expect.arrayContaining(["あした", "あす", "みょうにち"]))
  })

  it("shows a word the dictionary cannot read as its surface, never a guess", () => {
    const reading = readJapanese("iPhoneです")
    expect(reading.chunks[0]).toMatchObject({ t: "iPhone", k: "", mark: "unknown" })
    expect(reading.kana.startsWith("iPhone")).toBe(true)
  })

  it("rebuilds inflected words from the stem and the endings as written", () => {
    expect(plainReading("言っています")).toBe("いっています")
    expect(plainReading("来ました")).toBe("きました")
    expect(plainReading("来ない")).toBe("こない")
    expect(plainReading("高かった")).toBe("たかかった")
  })

  it("attaches punctuation to the word before it", () => {
    expect(readJapanese("はい、ありがとう。").kana).toBe("はい、 ありがとう。")
  })
})

describe("lexicons", () => {
  it("has at least 60 heteronyms, each with two or more readings", () => {
    expect(heteronyms.size).toBeGreaterThanOrEqual(60)
    for (const [surface, readings] of heteronyms) expect(readings.length, surface).toBeGreaterThanOrEqual(2)
  })

  it("has the heteronyms the user named", () => {
    for (const surface of ["今日", "一日", "何", "方", "生", "行った", "上手", "大人", "日本", "中", "後", "間", "明日", "一人", "角", "人気", "最中", "市場", "分"]) expect(heteronyms.has(surface), surface).toBe(true)
  })

  it("keeps only hiragana readings", () => {
    for (const [surface, reading] of userDictionary) expect(/^[ぁ-ゖー]+$/.test(reading), surface).toBe(true)
    for (const [surface, readings] of heteronyms) for (const reading of readings) expect(/^[ぁ-ゖー]+$/.test(reading), `${surface} ${reading}`).toBe(true)
  })
})

describe("reading helpers", () => {
  it("folds long vowels so とうきょう and とーきょー compare equal", () => {
    expect(foldReading("トウキョウ")).toBe(foldReading("とーきょー"))
  })
  it("turns spoken forms back to written kana", () => {
    expect(pronunciationToKana("キョー")).toBe("きょう")
  })
})

interface GoldRow {
  sentence: string
  gold: string
}
const goldRows: GoldRow[] = readFileSync(join(import.meta.dirname, "..", "..", "test", "fixtures", "kana-gold.tsv"), "utf8")
  .split("\n")
  .filter((line) => line.trim() && !line.startsWith("#"))
  .map((line) => {
    const [sentence, gold] = line.split("\t")
    return { sentence, gold }
  })

describe("gold set", () => {
  it("has at least 80 sentences", () => {
    expect(goldRows.length).toBeGreaterThanOrEqual(80)
  })

  it("never shows a wrong reading without a marker, and reports its accuracy", () => {
    let exact = 0
    let uncertain = 0
    const unmarkedWrong: string[] = []
    for (const { sentence, gold } of goldRows) {
      const reading = readJapanese(sentence)
      const hasMarker = reading.chunks.some((chunk) => chunk.mark)
      if (hasMarker) uncertain++
      if (plainReading(sentence) === gold) exact++
      else if (!hasMarker) unmarkedWrong.push(`${sentence}: ${plainReading(sentence)} / ${gold}`)
    }
    console.log(`kana gold: ${exact}/${goldRows.length} exact (${((exact / goldRows.length) * 100).toFixed(1)}%), ${uncertain} sentences carry a marker (${((uncertain / goldRows.length) * 100).toFixed(1)}%)`)
    expect(unmarkedWrong).toEqual([])
    expect(exact / goldRows.length).toBeGreaterThan(0.9)
  })
})
