import { describe, expect, it } from "vitest"
import { defaultRecognizer, resolveRecognize, resolveRecognizer } from "./recognizers"

describe("migrating the saved scheme", () => {
  it("keeps the recogniser of an old scheme and recognition on", () => {
    expect(resolveRecognizer({ scheme: "soniox" })).toBe("soniox")
    expect(resolveRecognize({ scheme: "soniox" })).toBe(true)
  })

  it("turns recognition off for the old 只要建议回复, leaving the recogniser to the default", () => {
    expect(resolveRecognizer({ scheme: "manual" })).toBeUndefined()
    expect(resolveRecognize({ scheme: "manual" })).toBe(false)
    expect(resolveRecognize({ sttProvider: "" })).toBe(false)
  })

  it("prefers what was saved after the split, and starts a fresh page with recognition on", () => {
    expect(resolveRecognizer({ recognizer: "qwen", scheme: "soniox" })).toBe("qwen")
    expect(resolveRecognize({ recognize: false, scheme: "soniox" })).toBe(false)
    expect(resolveRecognize({})).toBe(true)
  })

  it("defaults to the recogniser whose key is set, else ElevenLabs", () => {
    expect(defaultRecognizer({ DASHSCOPE_API_KEY: true })).toBe("qwen")
    expect(defaultRecognizer({ DASHSCOPE_API_KEY: false })).toBe("elevenlabs")
    expect(defaultRecognizer(undefined)).toBe("elevenlabs")
  })
})
