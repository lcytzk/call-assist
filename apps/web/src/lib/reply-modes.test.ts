import { describe, expect, it } from "vitest"
import { savedReplyModes, withSpeakForMe, withSuggestReply, typedMode } from "./reply-modes"

describe("savedReplyModes", () => {
  it("defaults to suggesting replies", () => {
    expect(savedReplyModes({})).toEqual({ suggestReply: true, speakForMe: false })
  })

  it("keeps 代我说日语 when both were stored on", () => {
    expect(savedReplyModes({ suggestReply: true, speakForMe: true })).toEqual({ suggestReply: false, speakForMe: true })
    expect(savedReplyModes({ speakForMe: true })).toEqual({ suggestReply: false, speakForMe: true })
  })

  it("keeps both off when both were stored off", () => {
    expect(savedReplyModes({ suggestReply: false, speakForMe: false })).toEqual({ suggestReply: false, speakForMe: false })
  })
})

describe("exclusivity", () => {
  it("turning 建议回复 on turns 代我说日语 off", () => {
    expect(withSuggestReply(true)).toEqual({ suggestReply: true, speakForMe: false })
  })

  it("turning 建议回复 off leaves 代我说日语 alone", () => {
    expect(withSuggestReply(false)).toEqual({ suggestReply: false, speakForMe: false })
  })

  it("turning 代我说日语 on turns 建议回复 off", () => {
    expect(withSpeakForMe({ suggestReply: true, speakForMe: false }, true)).toEqual({ suggestReply: false, speakForMe: true })
  })

  it("turning 代我说日语 off does not bring 建议回复 back", () => {
    expect(withSpeakForMe({ suggestReply: false, speakForMe: true }, false)).toEqual({ suggestReply: false, speakForMe: false })
  })
})

describe("typedMode", () => {
  it("follows whichever feature is on, and is none when neither is", () => {
    expect(typedMode({ suggestReply: true, speakForMe: false })).toBe("reply")
    expect(typedMode({ suggestReply: false, speakForMe: true })).toBe("speak")
    expect(typedMode({ suggestReply: false, speakForMe: false })).toBeUndefined()
  })
})
