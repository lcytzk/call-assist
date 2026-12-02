import { describe, expect, it } from "vitest"
import { mayOpenLink, shouldRetakeLink, showReplacedError } from "./link-policy"

describe("link policy", () => {
  it("only a visible page opens the link by itself, but 开始 always may", () => {
    expect(mayOpenLink({ visible: true }, false)).toBe(true)
    expect(mayOpenLink({ visible: false }, false)).toBe(false)
    expect(mayOpenLink({ visible: false }, true)).toBe(true)
  })

  it("a replaced page takes the link back when it becomes visible and is not recording", () => {
    expect(shouldRetakeLink({ visible: true, recording: false, replaced: true })).toBe(true)
    expect(shouldRetakeLink({ visible: false, recording: false, replaced: true })).toBe(false)
    expect(shouldRetakeLink({ visible: true, recording: true, replaced: true })).toBe(false)
    expect(shouldRetakeLink({ visible: true, recording: false, replaced: false })).toBe(false)
  })

  it("the replaced banner only shows when the page was recording", () => {
    expect(showReplacedError(true)).toBe(true)
    expect(showReplacedError(false)).toBe(false)
  })
})
