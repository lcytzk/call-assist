const KATAKANA_START = 0x30a1
const KATAKANA_END = 0x30f6
const KATAKANA_TO_HIRAGANA_OFFSET = 0x60

export function toHiragana(text: string): string {
  let out = ""
  for (const char of text) {
    const code = char.codePointAt(0)!
    out += code >= KATAKANA_START && code <= KATAKANA_END ? String.fromCodePoint(code - KATAKANA_TO_HIRAGANA_OFFSET) : char
  }
  return out
}

const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/
const KANA = /^[ぁ-ゖァ-ヺー・ー]+$/
const DIGIT = /[0-9０-９]/

export const hasKanji = (text: string): boolean => KANJI.test(text)
export const hasDigit = (text: string): boolean => DIGIT.test(text)
export const isAllKana = (text: string): boolean => KANA.test(text)
export const needsReading = (text: string): boolean => hasKanji(text) || hasDigit(text)

const VOWEL_OF: Record<string, string> = {}
for (const [vowel, row] of Object.entries({
  あ: "ぁあかがさざただなはばぱまゃやらゎわ",
  い: "ぃいきぎしじちぢにひびぴみり",
  う: "ぅうくぐすずっつづぬふぶぷむゅゆる",
  え: "ぇえけげせぜてでねへべぺめれ",
  お: "ぉおこごそぞとどのほぼぽもょよろをん",
})) for (const char of row) VOWEL_OF[char] = vowel

/** Reads of the same word differ in how long vowels are written (とうきょう / とーきょー); this folds them for comparing only. */
export function foldReading(reading: string): string {
  const hira = toHiragana(reading).replace(/[\s・、。,.]/g, "")
  let out = ""
  for (const char of hira) {
    const prev = out[out.length - 1]
    if (char === "ー" && prev) out += VOWEL_OF[prev] ?? prev
    else if (char === "う" && prev && VOWEL_OF[prev] === "お" && prev !== "ん") out += "お"
    else if (char === "い" && prev && VOWEL_OF[prev] === "え") out += "え"
    else if (char === "ぢ") out += "じ"
    else if (char === "づ") out += "ず"
    else if (char === "を") out += "お"
    else out += char
  }
  return out
}

const LONG_VOWEL: Record<string, string> = { あ: "あ", い: "い", う: "う", え: "い", お: "う" }

/** Spoken form (キョー) to the kana a person writes (きょう): a fallback for words whose written reading cannot be had. */
export function pronunciationToKana(pron: string): string {
  const hira = toHiragana(pron)
  let out = ""
  for (const char of hira) {
    const prev = out[out.length - 1]
    if (char === "ー" && prev) out += LONG_VOWEL[VOWEL_OF[prev] ?? "あ"]
    else out += char
  }
  return out
}
