import { describe, expect, it } from "vitest"
import { toneFrame, toneSample } from "./test-tone.ts"

describe("test tone", () => {
  it("sounds for the first second and is silent for the second", () => {
    const peak = (from: number) => Math.max(...[...toneFrame(from, 4800)].map(Math.abs))
    expect(peak(24000)).toBeGreaterThan(8000)
    expect(peak(48000 + 2400)).toBe(0)
    expect(peak(96000 + 24000)).toBeGreaterThan(8000)
  })

  it("fades at the edges instead of clicking", () => {
    expect(toneSample(0)).toBe(0)
    expect(Math.abs(toneSample(47999))).toBeLessThan(500)
  })

  it("stays under the amplitude cap", () => {
    expect(Math.max(...[...toneFrame(0, 48000)].map(Math.abs))).toBeLessThanOrEqual(Math.round(0.3 * 32767))
  })
})
