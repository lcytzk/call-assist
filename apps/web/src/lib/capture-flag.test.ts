import { describe, expect, it } from "vitest"
import { captureDisabled } from "./capture-flag"

describe("captureDisabled", () => {
  it("is on only for nocapture=1", () => {
    expect(captureDisabled("?nocapture=1")).toBe(true)
    expect(captureDisabled("?a=b&nocapture=1")).toBe(true)
    expect(captureDisabled("")).toBe(false)
    expect(captureDisabled("?nocapture=0")).toBe(false)
  })
})
