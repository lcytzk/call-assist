import { createRequire } from "node:module"
import { hasKanji, isAllKana, pronunciationToKana, toHiragana } from "./kana-utils.ts"

/**
 * UniDic through lindera (`lindera-wasm-nodejs-unidic`, embedded UniDic): a lattice with
 * connection costs, so 今日は and 一日中 are resolved the way the dictionary's costs say.
 */
export interface Morpheme {
  surface: string
  /** Hiragana reading of this surface form as written (inflection applied); undefined when the dictionary has none. */
  reading?: string
  pos: string
  pos1: string
  conjugationType: string
  lexeme: string
  unknown: boolean
  start: number
  end: number
}

interface RawToken {
  surface: string
  reading?: string
  phonologicalSurfaceForm?: string
  partOfSpeech?: string
  partOfSpeechSubcategory1?: string
  conjugationType?: string
  orthographicBaseForm?: string
  lexeme?: string
  wordType?: string
  byteStart: number
  byteEnd: number
}

interface RawTokenizer {
  tokenize(text: string): RawToken[]
}

let tokenizer: RawTokenizer | undefined

export function analyzerReady(): boolean {
  return Boolean(tokenizer)
}

export function initAnalyzer(): void {
  if (tokenizer) return
  const { TokenizerBuilder } = createRequire(import.meta.url)("lindera-wasm-nodejs-unidic") as {
    TokenizerBuilder: new () => { setDictionary(uri: string): void; setMode(mode: string): void; build(): RawTokenizer }
  }
  const builder = new TokenizerBuilder()
  builder.setDictionary("embedded://unidic")
  builder.setMode("normal")
  tokenizer = builder.build()
}

const MISSING = new Set(["", "*"])
const present = (value: string | undefined): value is string => value !== undefined && !MISSING.has(value)

function trailingKana(text: string): string {
  let tail = ""
  for (const char of [...text].reverse()) {
    if (!isAllKana(char)) break
    tail = char + tail
  }
  return tail
}

/**
 * The dictionary's reading is the dictionary form (言う → イウ). For an inflected word the written
 * reading is rebuilt from it: the stem's reading plus the endings as they appear in the text.
 */
function surfaceReading(raw: RawToken): string | undefined {
  const surface = raw.surface
  if (isAllKana(surface)) return toHiragana(surface)
  const lemmaReading = present(raw.reading) ? toHiragana(raw.reading) : undefined
  const inflected = present(raw.conjugationType)
  if (!lemmaReading) return undefined
  if (!inflected) return lemmaReading

  const lemma = raw.orthographicBaseForm ?? raw.lexeme ?? surface
  const lemmaTail = trailingKana(lemma)
  const stemReading = lemmaTail && lemmaReading.endsWith(toHiragana(lemmaTail)) ? lemmaReading.slice(0, lemmaReading.length - lemmaTail.length) : undefined
  const surfaceTail = trailingKana(surface)
  const surfaceStem = surface.slice(0, surface.length - surfaceTail.length)
  const irregularStem = lemma === "来る" || lemma === "為る"
  if (stemReading !== undefined && surfaceStem === lemma.slice(0, lemma.length - lemmaTail.length) && hasKanji(surfaceStem) && !irregularStem) {
    return stemReading + toHiragana(surfaceTail)
  }
  if (present(raw.phonologicalSurfaceForm)) return pronunciationToKana(raw.phonologicalSurfaceForm)
  return undefined
}

const KATAKANA_START = /^[ァ-ヶ]/

/** Slang 鬼 (鬼リスペクト, 鬼ウケる) is おに; the dictionary takes it for the suffix き of 殺人鬼 when a name or word comes before it. */
function slangDemon(morphemes: Morpheme[], text: string): Morpheme[] {
  return morphemes.map((morpheme, index) => {
    const next = morphemes[index + 1]
    const slang = morpheme.surface === "鬼" && morpheme.pos === "接尾辞" && next && next.start === morpheme.end && KATAKANA_START.test(text.slice(next.start))
    return slang ? { ...morpheme, reading: "おに", pos: "名詞", pos1: "普通名詞" } : morpheme
  })
}

export function analyze(text: string): Morpheme[] {
  if (!tokenizer) throw new Error("kana analyzer is not initialised")
  const encoder = new TextEncoder()
  const byteToIndex = new Map<number, number>()
  let bytes = 0
  let index = 0
  for (const char of text) {
    byteToIndex.set(bytes, index)
    bytes += encoder.encode(char).length
    index += char.length
  }
  byteToIndex.set(bytes, index)

  const morphemes = tokenizer.tokenize(text).map((token) => {
    const raw = token
    const reading = surfaceReading(raw)
    return {
      surface: raw.surface,
      reading,
      pos: raw.partOfSpeech ?? "",
      pos1: raw.partOfSpeechSubcategory1 ?? "",
      conjugationType: raw.conjugationType ?? "*",
      lexeme: raw.lexeme ?? raw.surface,
      unknown: raw.wordType === "UNK" || raw.wordType === "未知語" || (reading === undefined && !isAllKana(raw.surface)),
      start: byteToIndex.get(raw.byteStart) ?? 0,
      end: byteToIndex.get(raw.byteEnd) ?? text.length,
    }
  })
  return slangDemon(morphemes, text)
}
