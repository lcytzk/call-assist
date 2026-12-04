import { describe, expect, it } from "vitest"
import { defaultRecognizer, effectiveMicMode, recognizerById, RECOGNIZERS, resolveRecognize, resolveRecognizer, suppliesChinese } from "./recognizers"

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
    expect(defaultRecognizer({ DASHSCOPE_API_KEY: true })).toBe("qwen-livetranslate")
    expect(defaultRecognizer({ DASHSCOPE_API_KEY: false })).toBe("elevenlabs")
    expect(defaultRecognizer(undefined)).toBe("elevenlabs")
  })
})

describe("which recognisers supply the Chinese", () => {
  it("lists 阿里同传 first and has it always translate, while Soniox follows its switch", () => {
    expect(RECOGNIZERS[0].id).toBe("qwen-livetranslate")
    expect(suppliesChinese(recognizerById("qwen-livetranslate"), false)).toBe(true)
    expect(suppliesChinese(recognizerById("soniox"), false)).toBe(false)
    expect(suppliesChinese(recognizerById("soniox"), true)).toBe(true)
    expect(suppliesChinese(recognizerById("qwen"), true)).toBe(false)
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
    for (const configured of [undefined, { DASHSCOPE_API_KEY: false }, { DASHSCOPE_API_KEY: true }]) expect(defaultRecognizer(configured)).not.toBe("qwen-local")
  })

  it("falls back to realtime for a recogniser without a batch API", () => {
    expect(effectiveMicMode("utterance", { ...recognizerById("soniox"), utterance: false })).toBe("realtime")
  })
})
