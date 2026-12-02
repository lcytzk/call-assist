const DIGIT_RUN = /\d+/g

/** Digits in the tidy text that the original lacks: the likeliest damage to a call, shown to the user to check. */
export function inventedNumbers(original: string, tidy: string): string[] {
  const source = original.normalize("NFKC")
  return [...new Set(tidy.normalize("NFKC").match(DIGIT_RUN) ?? [])].filter((run) => !source.includes(run))
}
