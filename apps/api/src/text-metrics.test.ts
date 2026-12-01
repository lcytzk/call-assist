import { beforeAll, describe, expect, it } from "vitest"
import { initAnalyzer } from "./kana/index.ts"
import { resample } from "./resample.ts"
import { characterErrorRate, editDistance, kanaErrorRate, normalizeText } from "./text-metrics.ts"

beforeAll(() => initAnalyzer())

describe("text metrics", () => {
  it("normalizes width, case, spaces and punctuation", () => {
    expect(normalizeText("３,５００円です。 ABC ")).toBe("3500円ですabc")
    expect(normalizeText("ｱｲｳ、えお!")).toBe("アイウえお")
  })

  it("counts edits", () => {
    expect(editDistance([..."kitten"], [..."sitting"])).toBe(3)
    expect(editDistance([], [..."ab"])).toBe(2)
  })

  it("character error rate against a reference, ignoring punctuation and spaces", () => {
    expect(characterErrorRate("予約金は不要です。", "予約金は 不要です").rate).toBe(0)
    const result = characterErrorRate("予約金は不要です", "予約金は必要です")
    expect(result).toMatchObject({ distance: 1, length: 8 })
    expect(result.rate).toBeCloseTo(1 / 8)
  })

  it("an empty reference is 0 for an empty answer and 1 for anything else", () => {
    expect(characterErrorRate("", "").rate).toBe(0)
    expect(characterErrorRate("", "あ").rate).toBe(1)
  })

  it("kana error rate does not count kanji against kana writing", () => {
    expect(kanaErrorRate("予約金は不要です", "よやくきんはふようです").rate).toBe(0)
    expect(characterErrorRate("予約金は不要です", "よやくきんはふようです").rate).toBeGreaterThan(0.5)
    expect(kanaErrorRate("予約金は不要です", "予約金は必要です").rate).toBeGreaterThan(0)
  })
})

describe("resample", () => {
  it("keeps the length ratio and a low tone's level when going 8 kHz to 16 kHz and 44.1 kHz to 16 kHz", () => {
    const tone = (rate: number, seconds: number) => Int16Array.from({ length: rate * seconds }, (_, i) => Math.round(10000 * Math.sin((2 * Math.PI * 300 * i) / rate)))
    for (const rate of [8000, 44100, 48000]) {
      const out = resample(tone(rate, 1), rate, 16000)
      expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(1)
      const peak = out.slice(2000, 14000).reduce((max, value) => Math.max(max, Math.abs(value)), 0)
      expect(peak).toBeGreaterThan(9500)
      expect(peak).toBeLessThan(10500)
    }
  })
})
