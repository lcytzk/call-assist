export type ChunkSource = "user" | "number" | "analyzer" | "kana" | "symbol" | "latin"

export interface ReadingChunk {
  /** The text as written; the chunks of a line put together are the line. */
  t: string
  /** Hiragana reading; empty when it is unknown. */
  k: string
  source: ChunkSource
  /** heteronym: the reading depends on context, so the others in `alts` are possible; unknown: the dictionary has none. */
  mark?: "heteronym" | "unknown"
  alts?: string[]
  /** A space goes before this chunk in the kana line. */
  space?: boolean
}

export interface Reading {
  chunks: ReadingChunk[]
  /** The kana line: hiragana with spaces between words (an unknown word stays as written). */
  kana: string
}
