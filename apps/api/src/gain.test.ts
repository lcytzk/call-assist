import { describe, expect, it } from "vitest"
import { AutoGain, DEFAULT_AUTO_GAIN, LevelAccumulator, measureFrame, passThrough } from "./gain.ts"
import { lsbNoiseFrame, sineFrame, syllableFrame } from "./test-signals.ts"

function run(gain: AutoGain, frames: number, make: (i: number) => Int16Array) {
  let last = gain.process(make(0))
  for (let i = 1; i < frames; i++) last = gain.process(make(i))
  return last
}

describe("AutoGain", () => {
  it("brings quiet speech at -60 dBFS close to the -20 dBFS target", () => {
    const result = run(new AutoGain(), 500, (i) => sineFrame(-60, i))
    expect(result.out.rmsDb).toBeGreaterThan(-22)
    expect(result.out.rmsDb).toBeLessThan(-18)
    expect(result.gainDb).toBeLessThanOrEqual(DEFAULT_AUTO_GAIN.maxGainDb)
  })

  it("brings syllable-like speech near the target as well", () => {
    const gain = new AutoGain()
    const levels: number[] = []
    for (let i = 0; i < 600; i++) {
      const result = gain.process(syllableFrame(-50, i))
      if (i >= 400 && i % 12 < 6) levels.push(result.out.rmsDb)
    }
    const mean = levels.reduce((a, b) => a + b, 0) / levels.length
    expect(mean).toBeGreaterThan(-25)
    expect(mean).toBeLessThan(-15)
  })

  it("rises slowly: a second after speech starts the gain is only part of the way", () => {
    const gain = new AutoGain()
    run(gain, 50, (i) => sineFrame(-50, i))
    expect(gain.gainDb).toBeGreaterThan(10)
    expect(gain.gainDb).toBeLessThan(25)
  })

  it("caps the gain at +40 dB", () => {
    const gain = new AutoGain()
    run(gain, 1000, (i) => sineFrame(-75, i))
    expect(gain.gainDb).toBeCloseTo(40, 0)
  })

  it("does not pump comfort noise at -93 dBFS", () => {
    const gain = new AutoGain()
    const result = run(gain, 500, (i) => lsbNoiseFrame(i + 1))
    expect(result.raw.rmsDb).toBeLessThan(-88)
    expect(gain.gainDb).toBe(0)
    expect(result.out.rmsDb).toBeLessThan(-80)
  })

  it("keeps the gain it had when speech stops instead of raising it on the noise", () => {
    const gain = new AutoGain()
    run(gain, 300, (i) => sineFrame(-55, i))
    const before = gain.gainDb
    run(gain, 300, (i) => lsbNoiseFrame(i + 1))
    expect(gain.gainDb).toBe(before)
  })

  it("never clips a loud burst after a long quiet stretch at full gain", () => {
    const gain = new AutoGain()
    run(gain, 500, (i) => sineFrame(-70, i))
    const ceiling = 32768 * 10 ** (DEFAULT_AUTO_GAIN.ceilingDb / 20)
    for (let i = 0; i < 20; i++) {
      const result = gain.process(sineFrame(-3, i))
      const peak = Math.max(...result.samples.map(Math.abs))
      expect(peak).toBeLessThanOrEqual(Math.ceil(ceiling) + 1)
    }
    expect(gain.gainDb).toBeLessThan(0)
  })

  it("falls fast on loud input", () => {
    const gain = new AutoGain()
    run(gain, 300, (i) => sineFrame(-60, i))
    run(gain, 25, (i) => sineFrame(-8, i))
    expect(gain.gainDb).toBeLessThan(-5)
  })

  it("leaves a full-scale square wave under the ceiling", () => {
    const frame = new Int16Array(960).map((_, i) => (i % 40 < 20 ? 32767 : -32768))
    const result = new AutoGain().process(frame)
    expect(Math.max(...result.samples.map(Math.abs))).toBeLessThan(32767)
  })
})

describe("passThrough and levels", () => {
  it("passes the samples through untouched at 0 dB", () => {
    const frame = sineFrame(-30)
    const result = passThrough(frame)
    expect(result.samples).toBe(frame)
    expect(result.gainDb).toBe(0)
    expect(result.raw.rmsDb).toBeCloseTo(-30, 1)
  })

  it("measures digital silence as the floor", () => {
    expect(measureFrame(new Int16Array(960)).rmsDb).toBe(-120)
  })

  it("collapses frames into one report and resets", () => {
    const accumulator = new LevelAccumulator()
    expect(accumulator.take()).toBeUndefined()
    const gain = new AutoGain()
    for (let i = 0; i < 10; i++) accumulator.add(gain.process(sineFrame(-40, i)))
    const report = accumulator.take()!
    expect(report.rawRmsDb).toBeCloseTo(-40, 0)
    expect(report.outRmsDb).toBeGreaterThan(report.rawRmsDb)
    expect(report.gainDb).toBeGreaterThan(0)
    expect(accumulator.take()).toBeUndefined()
  })
})
