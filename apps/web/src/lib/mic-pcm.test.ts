import { describe, expect, it } from "vitest"
import { Downsampler, LevelStore, meterFraction, micError, retriesOnDeviceChange, toInt16 } from "./mic-pcm"

const named = (name: string) => Object.assign(new Error("x"), { name })

describe("Downsampler", () => {
  it("turns 48 kHz into 16 kHz by averaging each three samples", () => {
    const out = new Downsampler(48_000).process(new Float32Array([0.3, 0.6, 0.9, -0.3, -0.3, -0.3]))
    expect([...out]).toEqual([toInt16(0.6), toInt16(-0.3)])
  })

  it("keeps a constant level and the output length for 44.1 kHz", () => {
    const sampler = new Downsampler(44_100)
    const total = [...sampler.process(new Float32Array(441).fill(0.5)), ...sampler.process(new Float32Array(441).fill(0.5))]
    expect(total.length).toBeGreaterThanOrEqual(319)
    expect(total.length).toBeLessThanOrEqual(321)
    for (const value of total) expect(Math.abs(value - toInt16(0.5))).toBeLessThanOrEqual(1)
  })

  it("gives the same samples however the input is cut into blocks", () => {
    const input = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 7) * 0.8)
    const whole = [...new Downsampler(44_100).process(input)]
    const sampler = new Downsampler(44_100)
    const pieces = [...sampler.process(input.slice(0, 128)), ...sampler.process(input.slice(128, 700)), ...sampler.process(input.slice(700))]
    expect(pieces).toEqual(whole)
  })

  it("passes 16 kHz through unchanged", () => {
    const out = new Downsampler(16_000).process(new Float32Array([0.25, -0.5]))
    expect([...out]).toEqual([toInt16(0.25), toInt16(-0.5)])
  })
})

describe("toInt16", () => {
  it("clamps and scales", () => {
    expect(toInt16(2)).toBe(32767)
    expect(toInt16(-2)).toBe(-32768)
    expect(toInt16(0)).toBe(0)
  })
})

describe("meterFraction", () => {
  it("is 0 for silence and near 1 for a full-scale signal", () => {
    expect(meterFraction(new Int16Array(100))).toBe(0)
    expect(meterFraction(new Int16Array(100).fill(32767))).toBeGreaterThan(0.99)
    expect(meterFraction(new Int16Array(100).fill(328))).toBeCloseTo(0.33, 1)
  })
})

describe("micError", () => {
  it("maps the browser errors to what the user should read", () => {
    expect(micError(named("NotFoundError"))).toMatchObject({ code: "not-found", message: "没有找到麦克风" })
    expect(micError(named("NotAllowedError"))).toMatchObject({ code: "denied", message: "麦克风权限被拒绝" })
    expect(micError(named("NotReadableError")).code).toBe("busy")
    expect(micError(new Error("boom")).message).toContain("boom")
  })

  it("retries on a device change only when no microphone was found", () => {
    expect(retriesOnDeviceChange(micError(named("NotFoundError")))).toBe(true)
    expect(retriesOnDeviceChange(micError(named("NotAllowedError")))).toBe(false)
  })
})

describe("LevelStore", () => {
  it("notifies at most every 80 ms, holds the peak and decays", () => {
    const store = new LevelStore()
    let notified = 0
    store.subscribe(() => notified++)
    store.push(0.8, 0)
    store.push(0.1, 20)
    store.push(0.1, 40)
    expect(notified).toBe(1)
    store.push(0.1, 100)
    expect(notified).toBe(2)
    expect(store.getSnapshot()).toBeLessThan(0.8)
    expect(store.getSnapshot()).toBeGreaterThan(0.1)
  })
})
