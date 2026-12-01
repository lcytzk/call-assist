import { describe, expect, it } from "vitest"
import { Decimator48to16 } from "./downsample.ts"
import { measureFrame } from "./gain.ts"
import { sineFrame } from "./test-signals.ts"

function decimate(rmsDb: number, frequency: number, frames = 20): Int16Array {
  const decimator = new Decimator48to16()
  const parts = Array.from({ length: frames }, (_, i) => decimator.push(sineFrame(rmsDb, i, 960, frequency)))
  const merged = new Int16Array(parts.reduce((n, part) => n + part.length, 0))
  let offset = 0
  for (const part of parts) {
    merged.set(part, offset)
    offset += part.length
  }
  return merged.subarray(100)
}

describe("Decimator48to16", () => {
  it("produces a third of the samples", () => {
    expect(new Decimator48to16().push(new Int16Array(960)).length).toBeGreaterThanOrEqual(310)
    expect(new Decimator48to16().push(new Int16Array(960)).length).toBeLessThanOrEqual(320)
  })

  it("keeps speech-band tones at their level", () => {
    expect(measureFrame(decimate(-20, 1000)).rmsDb).toBeCloseTo(-20, 0)
    expect(measureFrame(decimate(-20, 3000)).rmsDb).toBeGreaterThan(-21)
  })

  it("removes what would fold back from above 8 kHz", () => {
    expect(measureFrame(decimate(-20, 14000)).rmsDb).toBeLessThan(-50)
  })

  it("gives the same samples however the input is chunked", () => {
    const whole = new Decimator48to16().push(sineFrame(-20, 0, 1920))
    const split = new Decimator48to16()
    const a = split.push(sineFrame(-20, 0, 1920).subarray(0, 700))
    const b = split.push(sineFrame(-20, 0, 1920).subarray(700))
    expect([...a, ...b]).toEqual([...whole])
  })
})
