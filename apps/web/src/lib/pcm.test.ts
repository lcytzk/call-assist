import { describe, expect, it } from "vitest"
import { computeLevels, floatToInt16, int16ToFloat, PcmBus, toDbfs } from "./pcm"
import { SampleRing } from "./ring-buffer"
import { WaveformBuffer } from "./waveform"

describe("float/int16 conversion", () => {
  it("maps the full scale and clamps beyond it", () => {
    expect([...floatToInt16(Float32Array.from([0, 1, -1, 0.5, 2, -2]))]).toEqual([0, 32767, -32768, 16384, 32767, -32768])
  })

  it("round-trips within one step", () => {
    const original = Int16Array.from([0, 1000, -1000, 32767, -32768])
    const back = floatToInt16(int16ToFloat(original))
    original.forEach((value, i) => expect(Math.abs(back[i] - value)).toBeLessThanOrEqual(1))
  })
})

describe("levels", () => {
  it("reports rms and peak of a full-scale square wave", () => {
    const { rms, peak } = computeLevels(Int16Array.from([-32768, 32767, -32768, 32767]))
    expect(peak).toBe(1)
    expect(rms).toBeCloseTo(1, 3)
  })

  it("converts to dBFS and floors silence", () => {
    expect(toDbfs(1)).toBe(0)
    expect(toDbfs(0.5)).toBeCloseTo(-6.02, 2)
    expect(toDbfs(0)).toBe(-90)
    expect(computeLevels(new Int16Array(0))).toEqual({ rms: 0, peak: 0 })
  })
})

describe("PcmBus", () => {
  it("fans out to consumers until they unsubscribe", () => {
    const bus = new PcmBus()
    const seen: number[] = []
    const off = bus.add({ onPcm: (samples, rate) => seen.push(samples.length * rate) })
    bus.push(new Int16Array(2), 10)
    off()
    bus.push(new Int16Array(2), 10)
    expect(seen).toEqual([20])
  })
})

describe("SampleRing", () => {
  it("returns what was written while below capacity", () => {
    const ring = new SampleRing(5)
    ring.push(Int16Array.from([1, 2, 3]))
    expect([...ring.snapshot()]).toEqual([1, 2, 3])
  })

  it("keeps only the newest samples, oldest first, across wraps", () => {
    const ring = new SampleRing(5)
    ring.push(Int16Array.from([1, 2, 3, 4]))
    ring.push(Int16Array.from([5, 6, 7]))
    expect([...ring.snapshot()]).toEqual([3, 4, 5, 6, 7])
    ring.push(Int16Array.from([8, 9, 10, 11, 12, 13, 14]))
    expect([...ring.snapshot()]).toEqual([10, 11, 12, 13, 14])
  })

  it("clears", () => {
    const ring = new SampleRing(3)
    ring.push(Int16Array.from([1, 2]))
    ring.clear()
    expect(ring.snapshot().length).toBe(0)
  })
})

describe("WaveformBuffer", () => {
  it("collapses samples into min/max columns and scrolls", () => {
    const wave = new WaveformBuffer(2, 2)
    wave.push(Int16Array.from([0, 16384, -16384, 0]))
    expect(wave.column(0)).toEqual({ min: 0, max: 0.5 })
    expect(wave.column(1)).toEqual({ min: -0.5, max: 0 })
    wave.push(Int16Array.from([8192, 8192]))
    expect(wave.column(0)).toEqual({ min: -0.5, max: 0 })
    expect(wave.column(1)).toEqual({ min: 0.25, max: 0.25 })
    expect(wave.column(2)).toBeUndefined()
  })
})
