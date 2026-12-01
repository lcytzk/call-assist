import { isAllKana, toHiragana } from "./kana-utils.ts"

function trailingKana(text: string): string {
  let tail = ""
  for (const char of [...text].reverse()) {
    if (!isAllKana(char)) break
    tail = char + tail
  }
  return tail
}

/**
 * The other readings of an inflected form, from the dictionary-form readings of its lemma: the
 * stem's reading with the endings as they stand in the text (空い from 空く: あく → あ, すく → す, so あい and すい).
 */
export function inflectedAlternatives(lemma: string, lemmaReadings: readonly string[], surface: string): string[] {
  const lemmaTail = trailingKana(lemma)
  const lemmaStem = lemma.slice(0, lemma.length - lemmaTail.length)
  const surfaceTail = trailingKana(surface)
  if (!lemmaStem || surface.slice(0, surface.length - surfaceTail.length) !== lemmaStem) return []
  const alternatives: string[] = []
  for (const reading of lemmaReadings) {
    const hira = toHiragana(reading)
    if (!hira.endsWith(toHiragana(lemmaTail))) continue
    alternatives.push(hira.slice(0, hira.length - lemmaTail.length) + toHiragana(surfaceTail))
  }
  return alternatives
}
