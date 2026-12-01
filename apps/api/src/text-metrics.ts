import { plainReading } from "./kana/index.ts"

/** For comparing a transcript with a reference: width, case, spaces and punctuation do not count. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
}

export function editDistance(a: readonly string[], b: readonly string[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    previous = current
  }
  return previous[b.length]
}

export interface ErrorRate {
  distance: number
  length: number
  rate: number
}

function rateOf(reference: string, hypothesis: string): ErrorRate {
  const ref = [...reference]
  const distance = editDistance(ref, [...hypothesis])
  return { distance, length: ref.length, rate: ref.length ? distance / ref.length : hypothesis ? 1 : 0 }
}

export function characterErrorRate(reference: string, hypothesis: string): ErrorRate {
  return rateOf(normalizeText(reference), normalizeText(hypothesis))
}

/** The same on readings, so 予約 against よやく (writing differences) does not count as an error. */
export function kanaErrorRate(reference: string, hypothesis: string): ErrorRate {
  return rateOf(normalizeText(plainReading(reference)), normalizeText(plainReading(hypothesis)))
}
