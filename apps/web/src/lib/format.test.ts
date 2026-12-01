import { describe, expect, it } from "vitest"
import { formatClock, formatDb, formatKilobytes } from "./format"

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
})
