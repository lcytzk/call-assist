import { describe, expect, it } from "vitest"
import { savedPinned, savedSwitchPanelOpen, savedTidyOriginal } from "./preferences"

describe("savedPinned", () => {
  it("is off unless it was saved as on", () => {
    expect(savedPinned({})).toBe(false)
    expect(savedPinned({ conversationPinned: false })).toBe(false)
    expect(savedPinned({ conversationPinned: true })).toBe(true)
  })
})

describe("savedTidyOriginal", () => {
  it("is only a non-empty saved text", () => {
    expect(savedTidyOriginal({ tidyOriginal: "明天7点" })).toBe("明天7点")
    expect(savedTidyOriginal({ tidyOriginal: "  " })).toBeUndefined()
    expect(savedTidyOriginal({})).toBeUndefined()
    expect(savedTidyOriginal({ tidyOriginal: 3 as unknown as string })).toBeUndefined()
  })
})

describe("savedSwitchPanelOpen", () => {
  it("is folded until the user opened it", () => {
    expect(savedSwitchPanelOpen({})).toBe(false)
    expect(savedSwitchPanelOpen({ switchPanelOpen: false })).toBe(false)
    expect(savedSwitchPanelOpen({ switchPanelOpen: true })).toBe(true)
  })
})
