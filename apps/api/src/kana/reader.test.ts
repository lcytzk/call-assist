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

  it("reads the slang 鬼 before a loanword as おに but keeps き in compounds", () => {
    expect(plainReading("坂本龍一鬼リスペクトなんで")).toBe("さかもとりゅういちおにりすぺくとなんで")
    expect(plainReading("鬼かわいい")).toBe("おにかわいい")
    expect(plainReading("殺人鬼がいる")).toBe("さつじんきがいる")
    expect(plainReading("餓鬼大将")).toBe("がきたいしょう")
    expect(plainReading("鬼門")).toBe("きもん")
  })

  it("writes long お sounds with お when the dictionary form does, also inside inflected compounds", () => {
    expect(plainReading("大きい")).toBe("おおきい")
    expect(plainReading("遠くへ通る")).toBe("とおくへとおる")
    expect(plainReading("氷")).toBe("こおり")
    expect(plainReading("もうマクロ通り越して")).toBe("もうまくろとおりこして")
    expect(plainReading("通り過ぎた")).toBe("とおりすぎた")
    expect(plainReading("通り抜けて")).toBe("とおりぬけて")
    expect(plainReading("通りません")).toBe("とおりません")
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

describe("heteronyms never cut into a longer word", () => {
  const WHOLE_WORDS: [string, string][] = [
    ["土曜日", "どようび"], ["日曜日", "にちようび"], ["月曜日", "げつようび"], ["火曜日", "かようび"], ["水曜日", "すいようび"], ["木曜日", "もくようび"], ["金曜日", "きんようび"], ["何曜日", "なんようび"],
    ["毎日", "まいにち"], ["休日", "きゅうじつ"], ["祝日", "しゅくじつ"], ["平日", "へいじつ"], ["本日", "ほんじつ"], ["翌日", "よくじつ"], ["前日", "ぜんじつ"], ["当日", "とうじつ"], ["先日", "せんじつ"], ["後日", "ごじつ"], ["誕生日", "たんじょうび"], ["日曜", "にちよう"],
    ["営業中", "えいぎょうちゅう"], ["午前中", "ごぜんちゅう"], ["午後", "ごご"], ["最後", "さいご"], ["時間", "じかん"], ["期間", "きかん"], ["夕方", "ゆうがた"], ["味方", "みかた"], ["自分", "じぶん"], ["半分", "はんぶん"],
    ["先生", "せんせい"], ["天気", "てんき"], ["元気", "げんき"], ["何人", "なんにん"], ["外国人", "がいこくにん"], ["空席", "くうせき"], ["空港", "くうこう"], ["入口", "いりぐち"], ["出口", "でぐち"], ["道路", "どうろ"], ["内容", "ないよう"], ["本店", "ほんてん"], ["本当", "ほんとう"], ["気分", "きぶん"],
  ]

  it.each(WHOLE_WORDS)("%s is read %s and no part of it is marked as a heteronym", (word, expected) => {
    expect(plainReading(word)).toBe(expected)
    expect(marked(word)).toEqual([])
  })

  it("the day that closes a compound is voiced and marked, the others offered", () => {
    const [day] = marked("営業日")
    expect(day).toMatchObject({ t: "日", k: "び", mark: "heteronym" })
    expect(day.alts).toEqual(["にち", "じつ", "ひ"])
    expect(readJapanese("営業日").kana).toBe("えいぎょうび")
  })

  it("a day standing alone is still a heteronym, one after の is not a compound", () => {
    expect(marked("日が暮れる")[0]).toMatchObject({ t: "日", mark: "heteronym", k: "ひ" })
    expect(marked("文化の日")[0]).toMatchObject({ t: "日", k: "ひ" })
  })

  it("a surface in the table only applies when it is a morpheme (or morphemes) on its own", () => {
    expect(marked("日本の方ですか").map((chunk) => chunk.t)).toEqual(["日本", "方"])
    expect(marked("今日は休みです").map((chunk) => chunk.t)).toEqual(["今日"])
  })
})

describe("verbs and adjectives are matched by lemma, with the endings carried over", () => {
  it.each([
    ["席は空いていますか", "空い", "あい", "すい"],
    ["お腹が空きました", "空き", "あき", "すき"],
    ["席が空く", "空く", "あく", "すく"],
    ["ドアが開いています", "開い", "ひらい", "あい"],
    ["店は10時に開きます", "開き", "ひらき", "あき"],
    ["窓を開けてください", "開け", "あけ", "ひらけ"],
    ["このカレーは辛いです", "辛い", "つらい", "からい"],
    ["辛くないですか", "辛く", "つらく", "からく"],
    ["仕事が辛かったです", "辛かっ", "つらかっ", "からかっ"],
    ["中に入ってください", "入っ", "はいっ", "いっ"],
    ["気に入りました", "入り", "はいり", "いり"],
    ["部屋に入れますか", "入れ", "いれ", "はいれ"],
    ["山を上ります", "上り", "のぼり", "あがり"],
  ])("%s: %s is marked with the other reading", (text, surface, _analyzerReading, other) => {
    const chunk = marked(text).find((candidate) => candidate.t === surface)
    expect(chunk, `${surface} in ${text}`).toBeDefined()
    expect(chunk!.mark).toBe("heteronym")
    expect([chunk!.k, ...(chunk!.alts ?? [])]).toContain(other)
  })

  it("does not mark a verb written in kana, and keeps 空席 and 開店 whole", () => {
    expect(marked("あいています")).toEqual([])
    expect(marked("開店時間")).toEqual([])
  })

  it("marks a destination 行き with ゆき", () => {
    expect(marked("東京行きの電車")[0]).toMatchObject({ t: "行き", alts: ["ゆき"] })
  })
})

interface GoldRow {
  sentence: string
  gold: string
}
function loadRows(file: string): GoldRow[] {
  return readFileSync(join(import.meta.dirname, "..", "..", "test", "fixtures", file), "utf8")
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => {
      const [sentence, gold] = line.split("\t")
      return { sentence, gold }
    })
}
const goldRows = loadRows("kana-gold.tsv")
const holdoutRows = loadRows("kana-holdout.tsv")

function scoreSet(rows: GoldRow[]) {
  let exact = 0
  let uncertain = 0
  const unmarkedWrong: string[] = []
  for (const { sentence, gold } of rows) {
    const hasMarker = readJapanese(sentence).chunks.some((chunk) => chunk.mark)
    if (hasMarker) uncertain++
    if (plainReading(sentence) === gold) exact++
    else if (!hasMarker) unmarkedWrong.push(`${sentence}: ${plainReading(sentence)} / ${gold}`)
  }
  return { exact, uncertain, unmarkedWrong }
}

describe("gold set", () => {
  it("has at least 80 sentences", () => {
    expect(goldRows.length).toBeGreaterThanOrEqual(80)
  })

  it("never shows a wrong reading without a marker, and reports its accuracy", () => {
    const { exact, uncertain, unmarkedWrong } = scoreSet(goldRows)
    console.log(`kana gold: ${exact}/${goldRows.length} exact (${((exact / goldRows.length) * 100).toFixed(1)}%), ${uncertain} sentences carry a marker (${((uncertain / goldRows.length) * 100).toFixed(1)}%)`)
    expect(unmarkedWrong).toEqual([])
    expect(exact / goldRows.length).toBeGreaterThan(0.9)
  })
})

describe("hold-out set (written separately, not used to build the dictionaries)", () => {
  it("has at least 60 sentences", () => {
    expect(holdoutRows.length).toBeGreaterThanOrEqual(60)
  })

  it("never shows a wrong reading without a marker, and reports its accuracy apart from the gold set", () => {
    const { exact, uncertain, unmarkedWrong } = scoreSet(holdoutRows)
    console.log(`kana holdout: ${exact}/${holdoutRows.length} exact (${((exact / holdoutRows.length) * 100).toFixed(1)}%), ${uncertain} sentences carry a marker (${((uncertain / holdoutRows.length) * 100).toFixed(1)}%)`)
    expect(unmarkedWrong).toEqual([])
    expect(exact / holdoutRows.length).toBeGreaterThan(0.85)
  })

  it("the sentences found by review read right, or carry a marker where the choice is real", () => {
    expect(readJapanese("土曜日の午後3時から6名様でご予約ですね。").kana).toBe("どようび の ごご さんじ から ろくめいさま で ごよやく ですね。")
    expect(marked("1階は満席ですが、2階でしたら空いております。").map((chunk) => chunk.t)).toEqual(["空い"])
    expect(plainReading("この辺りは人通りが多いので、お気を付けください。")).toBe("このあたりはひとどおりがおおいのでおきをつけください")
  })
})
