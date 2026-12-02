import { describe, expect, it } from "vitest"
import { refusesTakeover } from "./sessions.ts"

describe("refusesTakeover", () => {
  it("keeps the phone with the page that is recording against a page that merely loaded", () => {
    expect(refusesTakeover(true, false)).toBe(true)
  })

  it("lets a page that presses 开始 take it, and any page take it when nobody records", () => {
    expect(refusesTakeover(true, true)).toBe(false)
    expect(refusesTakeover(false, false)).toBe(false)
    expect(refusesTakeover(false, true)).toBe(false)
  })
})
