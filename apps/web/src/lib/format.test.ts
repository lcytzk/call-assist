import { describe, expect, it } from "vitest"
import { formatClock, formatDb, formatDuration, formatGainDb, formatKilobytes, formatLevelDb } from "./format"

describe("format", () => {
  it("formats elapsed time as mm:ss", () => {
    expect(formatClock(0)).toBe("00:00")
    expect(formatClock(75_900)).toBe("01:15")
  })

  it("shows silence as minus infinity", () => {
    expect(formatDb(-90)).toBe("-∞")
    expect(formatDb(-6.021)).toBe("-6.0")
  })

  it("switches to MB for large sizes", () => {
    expect(formatKilobytes(96_000)).toBe("96.0 kB")
    expect(formatKilobytes(5_760_044)).toBe("5.8 MB")
  })

  it("shows real levels and signed gain", () => {
    expect(formatLevelDb(-93.04)).toBe("-93.0")
    expect(formatLevelDb(-120)).toBe("-∞")
    expect(formatGainDb(38.14)).toBe("+38.1")
    expect(formatGainDb(-3.2)).toBe("-3.2")
    expect(formatGainDb(0)).toBe("+0.0")
  })

  it("formats saved durations", () => {
    expect(formatDuration(59.6)).toBe("01:00")
    expect(formatDuration(125)).toBe("02:05")
  })
})
