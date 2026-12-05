import { normalizeText } from "./text-metrics.ts"

/** The microphone's line comes out a little after the same sentence on the other channel, or before it. */
export const ECHO_WINDOW_MS = 6000
/** 0.6 keeps a user's own confirmation of a sentence (二名様ですね -> 二名ですね, 0.5) and drops a recogniser's two readings of one sound. */
export const ECHO_SIMILARITY = 0.6
/** Bigrams of anything shorter say nothing; はい must never be dropped for matching はい. */
const MIN_CHARS = 3

export interface Spoken {
  text: string
  kana?: string
}

function bigrams(text: string): Set<string> {
  const chars = [...normalizeText(text)]
  return new Set(chars.slice(1).map((char, index) => chars[index] + char))
}

export function bigramJaccard(a: string, b: string): number {
  const left = bigrams(a)
  const right = bigrams(b)
  if (!left.size || !right.size) return 0
  let shared = 0
  for (const gram of left) if (right.has(gram)) shared++
  return shared / (left.size + right.size - shared)
}

/** Writing and reading are both compared, so one sound written in kanji by one recogniser and in kana by the other still matches. */
export function similarity(a: Spoken, b: Spoken): number {
  const text = bigramJaccard(a.text, b.text)
  return a.kana && b.kana ? Math.max(text, bigramJaccard(a.kana, b.kana)) : text
}

export class EchoFilter {
  private recent: { atMs: number; spoken: Spoken }[] = []

  constructor(
    private readonly windowMs = ECHO_WINDOW_MS,
    private readonly threshold = ECHO_SIMILARITY,
  ) {}

  noteOther(spoken: Spoken, atMs: number): void {
    this.recent.push({ atMs, spoken })
    this.recent = this.recent.filter((item) => item.atMs >= atMs - this.windowMs)
  }

  /** The best match among the other party's recent lines, when it is close enough to call the line an echo. */
  echoOf(spoken: Spoken, atMs: number): { other: Spoken; score: number } | undefined {
    if ([...normalizeText(spoken.text)].length < MIN_CHARS) return undefined
    let best: { other: Spoken; score: number } | undefined
    for (const item of this.recent) {
      if (item.atMs < atMs - this.windowMs) continue
      const score = similarity(spoken, item.spoken)
      if (score >= this.threshold && (!best || score > best.score)) best = { other: item.spoken, score }
    }
    return best
  }
}
