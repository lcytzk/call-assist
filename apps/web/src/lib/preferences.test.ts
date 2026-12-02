import { describe, expect, it } from "vitest"
import { savedPinned } from "./preferences"

describe("savedPinned", () => {
  it("is off unless it was saved as on", () => {
    expect(savedPinned({})).toBe(false)
    expect(savedPinned({ conversationPinned: false })).toBe(false)
    expect(savedPinned({ conversationPinned: true })).toBe(true)
  })
})
