import type { PrepPhrase, PrepWord, TidyOpening, TidyPrep } from "@api/reply/types"

function isReading(value: unknown): boolean {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    Array.isArray((value as { chunks?: unknown }).chunks) &&
    typeof (value as { kana?: unknown }).kana === "string"
  )
}

function isWord(value: unknown): value is PrepWord {
  const item = value as Partial<PrepWord> | null
  return Boolean(item) && typeof item!.ja === "string" && typeof item!.zh === "string" && isReading(item!.reading)
}

function isPhrase(value: unknown): value is PrepPhrase {
  return isWord(value) && typeof (value as Partial<PrepPhrase>).when === "string"
}

/** What was saved in the browser, if it still has the shape the card draws; anything else is forgotten. */
export function savedPrep(value: unknown): TidyPrep | undefined {
  const record = value as { words?: unknown; phrases?: unknown } | null
  if (!record || typeof record !== "object") return undefined
  const words = Array.isArray(record.words) ? record.words.filter(isWord) : []
  const phrases = Array.isArray(record.phrases) ? record.phrases.filter(isPhrase) : []
  return words.length || phrases.length ? { words, phrases } : undefined
}

/** The opening saved in the browser, if every sentence still has the shape the card draws. */
export function savedOpening(value: unknown): TidyOpening | undefined {
  const record = value as { sentences?: unknown; note?: unknown } | null
  if (!record || typeof record !== "object" || !Array.isArray(record.sentences)) return undefined
  const sentences = record.sentences.filter(isWord)
  if (!sentences.length) return undefined
  return { sentences, ...(typeof record.note === "string" && record.note ? { note: record.note } : {}) }
}
