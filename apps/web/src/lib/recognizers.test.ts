import { describe, expect, it } from "vitest"
import { CHOICE_GROUPS, choiceKey, DEFAULT_RECOGNIZER, effectiveMicMode, parseChoice, recognizerById, RECOGNIZERS, resolveRecognize, resolveRecognizer, suppliesChinese } from "./recognizers"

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
    expect(resolveRecognizer({ recognizer: "elevenlabs", scheme: "soniox" })).toBe("elevenlabs")
    expect(resolveRecognize({ recognize: false, scheme: "soniox" })).toBe(false)
    expect(resolveRecognize({})).toBe(true)
  })

  it("moves a saved Alibaba recogniser, from any generation of the saved shape, to the local one", () => {
    expect(resolveRecognizer({ recognizer: "qwen" })).toBe("qwen-local")
    expect(resolveRecognizer({ recognizer: "qwen-livetranslate", scheme: "soniox" })).toBe("qwen-local")
    expect(resolveRecognizer({ scheme: "qwen" })).toBe("qwen-local")
    expect(resolveRecognizer({ sttProvider: "qwen-livetranslate" })).toBe("qwen-local")
  })

  it("starts with ElevenLabs and never with the local one", () => {
    expect(DEFAULT_RECOGNIZER).toBe("elevenlabs")
  })
})

describe("which recognisers supply the Chinese", () => {
  it("only Soniox does, and only when its switch is on", () => {
    expect(RECOGNIZERS.map((recognizer) => recognizer.id)).toEqual(["elevenlabs", "soniox", "qwen-local"])
    expect(suppliesChinese(recognizerById("soniox"), false)).toBe(false)
    expect(suppliesChinese(recognizerById("soniox"), true)).toBe(true)
    expect(suppliesChinese(recognizerById("elevenlabs"), true)).toBe(false)
  })
})

describe("the 同传 / 非同传 choice", () => {
  it("counts Soniox with its Chinese as 同传 and every other one as 非同传", () => {
    expect(choiceKey({ recognizer: "soniox", translate: true })).toBe("soniox+zh")
    expect(choiceKey({ recognizer: "soniox", translate: false })).toBe("soniox")
    expect(choiceKey({ recognizer: "elevenlabs", translate: true })).toBe("elevenlabs")
    expect(CHOICE_GROUPS.map((group) => group.options.map((option) => option.key))).toEqual([["soniox+zh"], ["elevenlabs", "soniox", "qwen-local"]])
  })

  it("switches the Chinese of Soniox with the choice and leaves it alone elsewhere", () => {
    expect(parseChoice("soniox+zh", false)).toEqual({ recognizer: "soniox", translate: true })
    expect(parseChoice("soniox", true)).toEqual({ recognizer: "soniox", translate: false })
    expect(parseChoice("elevenlabs", true)).toEqual({ recognizer: "elevenlabs", translate: true })
  })
})

describe("effectiveMicMode", () => {
  it("is realtime unless utterance mode was chosen", () => {
    for (const recognizer of RECOGNIZERS.filter((candidate) => !candidate.local)) {
      expect(effectiveMicMode(undefined, recognizer)).toBe("realtime")
      expect(effectiveMicMode("realtime", recognizer)).toBe("realtime")
      expect(effectiveMicMode("utterance", recognizer)).toBe("utterance")
    }
  })

  it("is always utterance mode for the local recogniser, which is never a default", () => {
    expect(effectiveMicMode("realtime", recognizerById("qwen-local"))).toBe("utterance")
    expect(effectiveMicMode(undefined, recognizerById("qwen-local"))).toBe("utterance")
    expect(DEFAULT_RECOGNIZER).not.toBe("qwen-local")
  })

  it("falls back to realtime for a recogniser without a batch API", () => {
    expect(effectiveMicMode("utterance", { ...recognizerById("soniox"), utterance: false })).toBe("realtime")
  })
})
