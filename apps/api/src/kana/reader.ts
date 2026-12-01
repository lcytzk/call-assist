import { analyze, analyzerReady, initAnalyzer, type Morpheme } from "./analyzer.ts"
import { isAllKana, toHiragana } from "./kana-utils.ts"
import { inflectedAlternatives } from "./lemma.ts"
import { HETERONYM_SUFFIXES, heteronymLemmas, heteronyms, userDictionaryMatchAt } from "./lexicon.ts"
import { readNumberAt } from "./numbers.ts"
import type { ChunkSource, Reading, ReadingChunk } from "./types.ts"

export { initAnalyzer, analyzerReady }
export type { Reading, ReadingChunk }

const NUMBER_START = /[0-9０-９〇零一二三四五六七八九十百千万億兆何¥￥]/
const LATIN_RUN = /^[A-Za-zＡ-Ｚａ-ｚ]+/
const SYMBOL_POS = new Set(["記号", "補助記号", "空白"])
const MAX_HETERONYM_TOKENS = 4

interface Piece {
  chunk: ReadingChunk
  /** Part of speech for the spacing rule. */
  pos: string
  pos1: string
}

const piece = (chunk: ReadingChunk, pos = "名詞", pos1 = ""): Piece => ({ chunk, pos, pos1 })

function morphemeChunk(morpheme: Morpheme): Piece {
  const { surface, reading, pos, pos1 } = morpheme
  if (SYMBOL_POS.has(pos) || /^[\s\p{P}\p{S}]+$/u.test(surface)) return { chunk: { t: surface, k: surface, source: "symbol" }, pos: "記号", pos1 }
  if (isAllKana(surface)) return { chunk: { t: surface, k: toHiragana(surface), source: "kana" }, pos, pos1 }
  if (reading === undefined || morpheme.unknown) return { chunk: { t: surface, k: "", source: "analyzer", mark: "unknown" }, pos, pos1 }
  return { chunk: { t: surface, k: reading, source: "analyzer" }, pos, pos1 }
}

const COMPOUND_DAY_ALTS = ["にち", "じつ", "ひ"]

/** 日 closing a compound (誕生日, 営業日) is voiced び; the other readings are real, so it is marked. */
function compoundDay(morphemes: Morpheme[], index: number): Piece | undefined {
  const day = morphemes[index]
  const before = morphemes[index - 1]
  if (day.surface !== "日" || !before || before.pos !== "名詞" || before.pos1 === "数詞" || before.end !== day.start) return undefined
  return { chunk: { t: "日", k: "び", source: "analyzer", mark: "heteronym", alts: COMPOUND_DAY_ALTS }, pos: "接尾辞", pos1: "" }
}

function lemmaHeteronym(morpheme: Morpheme, piece: Piece): Piece | undefined {
  if ((morpheme.pos !== "動詞" && morpheme.pos !== "形容詞") || piece.chunk.mark || !piece.chunk.k) return undefined
  const lemmaReadings = heteronymLemmas.get(morpheme.lexeme)
  if (!lemmaReadings) return undefined
  const alts = inflectedAlternatives(morpheme.lexeme, lemmaReadings, morpheme.surface).filter((alt) => alt !== piece.chunk.k)
  return alts.length ? { ...piece, chunk: { ...piece.chunk, mark: "heteronym", alts } } : undefined
}

/**
 * A heteronym applies to a whole morpheme, or to a run of whole morphemes the table lists as one word;
 * it never cuts into a word the analyzer produced as one.
 */
function markHeteronyms(morphemes: Morpheme[], pieces: Piece[]): Piece[] {
  const out: Piece[] = []
  for (let i = 0; i < pieces.length; ) {
    const day = compoundDay(morphemes, i)
    if (day) {
      out.push(day)
      i++
      continue
    }
    let merged = 0
    for (let count = Math.min(MAX_HETERONYM_TOKENS, pieces.length - i); count >= 1 && !merged; count--) {
      const surface = morphemes.slice(i, i + count).map((m) => m.surface).join("")
      if (!heteronyms.has(surface)) continue
      if (count === 1 && morphemes[i].pos === "接尾辞" && !HETERONYM_SUFFIXES.has(surface)) continue
      merged = count
    }
    if (!merged) {
      out.push(lemmaHeteronym(morphemes[i], pieces[i]) ?? pieces[i])
      i++
      continue
    }
    const group = pieces.slice(i, i + merged)
    const surface = morphemes.slice(i, i + merged).map((m) => m.surface).join("")
    if (group.some((p) => p.chunk.mark === "unknown")) {
      out.push(...group)
    } else {
      const reading = group.map((p) => p.chunk.k).join("")
      const alts = heteronyms.get(surface)!.filter((alt) => alt !== reading)
      out.push({ chunk: { t: surface, k: reading, source: "analyzer", mark: "heteronym", alts }, pos: group[0].pos, pos1: group[0].pos1 })
    }
    i += merged
  }
  return out
}

type Prev = Pick<Piece, "pos" | "pos1"> & { symbol: boolean }
const VERBAL = new Set(["動詞", "形容詞", "助動詞"])

/** Words are separated by a space, except what belongs to the word before it. */
function startsNewWord(current: Piece, previous: Prev | undefined): boolean {
  if (!previous) return false
  if (current.chunk.source === "symbol") return false
  if (previous.symbol) return true
  if (previous.pos === "接頭辞") return false
  if (current.pos === "接尾辞") return false
  if (current.pos === "助動詞") return !VERBAL.has(previous.pos)
  if (current.pos === "助詞" && (current.pos1 === "接続助詞" || current.pos1 === "終助詞")) return current.pos1 === "終助詞" ? false : !VERBAL.has(previous.pos)
  if ((current.pos === "動詞" || current.pos === "形容詞") && current.pos1 === "非自立可能") return !(VERBAL.has(previous.pos) || (previous.pos === "助詞" && previous.pos1 === "接続助詞"))
  return true
}

interface Span {
  start: number
  end: number
  piece: Piece
}

function findSpans(text: string): Span[] {
  const spans: Span[] = []
  for (let i = 0; i < text.length; ) {
    const user = userDictionaryMatchAt(text, i)
    const number = NUMBER_START.test(text[i]) || /[:：]/.test(text[i + 1] ?? "") ? readNumberAt(text, i) : undefined
    const latin = LATIN_RUN.exec(text.slice(i))
    if (user && (!number || user.surface.length >= number.length)) {
      spans.push({ start: i, end: i + user.surface.length, piece: piece({ t: user.surface, k: user.reading, source: "user" }) })
      i += user.surface.length
    } else if (number) {
      const mark = number.alts.length ? { mark: "heteronym" as const, alts: number.alts } : {}
      spans.push({ start: i, end: i + number.length, piece: piece({ t: text.slice(i, i + number.length), k: number.reading, source: "number", ...mark }) })
      i += number.length
    } else if (latin && !/[A-Za-zＡ-Ｚａ-ｚ]/.test(text[i - 1] ?? "")) {
      spans.push({ start: i, end: i + latin[0].length, piece: piece({ t: latin[0], k: "", source: "latin" as ChunkSource, mark: "unknown" }) })
      i += latin[0].length
    } else {
      i++
    }
  }
  return spans
}

/** The whole line is analysed at once so a number or a dictionary phrase never cuts the context the lattice needs. */
export function readJapanese(text: string): Reading {
  const morphemes = analyze(text)
  const spans = findSpans(text).filter((span) => !morphemes.some((m) => m.start < span.start && m.end > span.start) && !morphemes.some((m) => m.start < span.end && m.end > span.end))

  const pieces: Piece[] = []
  let run: Morpheme[] = []
  const flushRun = () => {
    if (run.length) pieces.push(...markHeteronyms(run, run.map(morphemeChunk)))
    run = []
  }
  const spanStarts = new Map(spans.map((span) => [span.start, span]))
  let skipUntil = 0
  for (const morpheme of morphemes) {
    const span = spanStarts.get(morpheme.start)
    if (span) {
      flushRun()
      pieces.push(span.piece)
      skipUntil = span.end
    }
    if (morpheme.start < skipUntil) continue
    run.push(morpheme)
  }
  flushRun()

  let previous: Prev | undefined
  const chunks: ReadingChunk[] = []
  for (const current of pieces) {
    const chunk = { ...current.chunk }
    if (startsNewWord(current, previous)) chunk.space = true
    chunks.push(chunk)
    previous = { pos: current.pos, pos1: current.pos1, symbol: chunk.source === "symbol" }
  }
  return { chunks, kana: kanaLine(chunks) }
}

export function kanaLine(chunks: ReadingChunk[]): string {
  return chunks.map((chunk, index) => `${chunk.space && index > 0 ? " " : ""}${chunk.mark === "unknown" ? chunk.t : chunk.k}`).join("")
}

/** The reading without spaces or punctuation, for comparing texts. */
export function plainReading(text: string): string {
  return readJapanese(text)
    .chunks.filter((chunk) => chunk.source !== "symbol")
    .map((chunk) => (chunk.mark === "unknown" ? chunk.t : chunk.k))
    .join("")
}
