import type { Reading } from "../kana/types.ts"
import type { HeardCorrection, ReplyBody } from "../types.ts"

export type Difficulty = "n5" | "n4"

/** `translate`: only the faithful Chinese of the other side's line, no suggested reply. */
export type ReplyMode = "reply" | "translate"

/** One earlier turn of the call, for the model's context. */
export interface ReplyTurn {
  speaker: "other" | "me"
  /** Japanese for the other party, the user's own Chinese (or spoken Japanese when `spoken`) for `me`. */
  text: string
  /** True when `me` came from speech recognition rather than typed Chinese intent. */
  spoken?: boolean
  /** What the model took the other party to have really said, when the recognised `text` was off. */
  heard?: string
  /** The Japanese reply that was suggested after this turn. */
  replyJa?: string
}

export type ReplyTarget =
  /** `zh`: the Chinese the recogniser already showed; the model then only answers. `skipZh`: the Chinese is not wanted from the model either. `earlier`: the other side's lines just before `text`, said in one go and not answered yet. */
  | { kind: "other"; text: string; zh?: string; skipZh?: boolean; earlier?: string[] }
  | { kind: "intent"; text: string }

export interface ReplyInput {
  topic?: string
  /** The opening the user prepared at tidy time, Japanese only. */
  opening?: string
  keyterms?: string[]
  turns: ReplyTurn[]
  target: ReplyTarget
  difficulty?: Difficulty
}

export interface ReplyResult {
  their_zh: string
  /** What the model took the other party to have really said, when the recognised line was clearly off. */
  heard?: HeardCorrection
  /** Absent in translate mode. */
  reply?: ReplyBody
}

export interface PrepWord {
  ja: string
  zh: string
  reading: Reading
}

export interface PrepPhrase extends PrepWord {
  /** When in the call the phrase is useful. */
  when: string
}

/** Words and phrases to read before the call; suggestions for the user, never part of the model's context for replies. */
export interface TidyPrep {
  words: PrepWord[]
  phrases: PrepPhrase[]
}

export interface OpeningSentence {
  ja: string
  zh: string
  reading: Reading
}

/** What the user reads out first when the other side has to be told the situation; absent when a call needs no such telling. */
export interface TidyOpening {
  sentences: OpeningSentence[]
  /** E.g. what the user still has to fill in. */
  note?: string
}

export interface TidyResult {
  tidy: string
  prep: TidyPrep
  opening?: TidyOpening
}

/** What the user said in Chinese and wants said in Japanese, with the call so far for the details. */
export interface SpeakInput {
  text: string
  topic?: string
  keyterms?: string[]
  turns: ReplyTurn[]
  difficulty?: Difficulty
  /** False leaves back_zh out; the page does not show it, so the model need not write it. */
  backTranslate?: boolean
}

export interface SpeakTranslation {
  ja: string
  /** The Japanese read back into Chinese, so the user can check the meaning that will be said. */
  zh: string
  note?: string
  /** The reading, computed by code, never taken from the model. */
  reading: Reading
  long?: boolean
  model?: string
  durationMs?: number
}
