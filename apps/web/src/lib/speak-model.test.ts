import type { SpeakTranslation } from "@api/reply/types"
import { describe, expect, it } from "vitest"
import type { LocalSentence } from "./conversation"
import { DEFAULT_PLAMO_SPEAK } from "./plamo-speak"
import { cloudProvider, savedSpeakModel, translateSpeakLocal } from "./speak-model"

describe("savedSpeakModel", () => {
  it("starts as the reply model so the first load changes nothing", () => {
    expect(savedSpeakModel({})).toBe("deepseek")
    expect(savedSpeakModel({ replyProvider: "deepseek" })).toBe("deepseek")
    expect(savedSpeakModel({ replyProvider: "claude-os" })).toBe("claude")
  })

  it("keeps its own choice afterwards, whatever the reply model is", () => {
    expect(savedSpeakModel({ speakModel: "plamo", replyProvider: "claude-os" })).toBe("plamo")
    expect(savedSpeakModel({ speakModel: "deepseek", replyProvider: "claude-os" })).toBe("deepseek")
    expect(savedSpeakModel({ speakModel: "bogus" as never, replyProvider: "claude-os" })).toBe("claude")
  })

  it("has a cloud provider only for the cloud models", () => {
    expect([cloudProvider("deepseek"), cloudProvider("claude"), cloudProvider("plamo")]).toEqual(["deepseek", "claude-os", undefined])
  })
})

describe("translateSpeakLocal", () => {
  function setup() {
    const sent: LocalSentence[] = []
    const translate = async (sentence: LocalSentence) => (sent.push(sentence), sentence.direction === "zh-ja" ? "ふたりです。" : "两位。")
    const finalized: { raw: { ja: string; back_zh: string }; backTranslate: boolean }[] = []
    const finalize = async (raw: { ja: string; back_zh: string }, backTranslate: boolean) => {
      finalized.push({ raw, backTranslate })
      return { ja: raw.ja, zh: raw.back_zh } as SpeakTranslation
    }
    return { sent, finalized, run: (input: Parameters<typeof translateSpeakLocal>[2], settings = DEFAULT_PLAMO_SPEAK, words?: { ja: string; zh: string }[]) => translateSpeakLocal(translate, finalize, input, settings, words) }
  }

  it("asks zh to ja without history, with the topic as context, then back-translates standalone", async () => {
    const { sent, finalized, run } = setup()
    const result = await run({ text: " 我们两个人 ", topic: " 预约晚餐 ", turns: [{ speaker: "other", text: "何名様ですか" }] })
    expect(sent).toEqual([
      { conversation: 0, text: "我们两个人", context: "预约晚餐", direction: "zh-ja", standalone: true, speak: { form: "polite" } },
      { conversation: 0, text: "ふたりです。", context: undefined, direction: "ja-zh", standalone: true },
    ])
    expect(finalized).toEqual([{ raw: { ja: "ふたりです。", back_zh: "两位。" }, backTranslate: true }])
    expect(result.zh).toBe("两位。")
  })

  it("sends the topic only when it is a background, and the glossary from the prepared words", async () => {
    const { sent, run } = setup()
    await run({ text: "预约", topic: "餐厅", turns: [], backTranslate: false }, { ...DEFAULT_PLAMO_SPEAK, useTopic: false, easy: true }, [{ ja: "予約", zh: "预约" }])
    expect(sent[0]).toMatchObject({ context: undefined, speak: { easy: true, glossary: [{ source: "预约", target: "予約" }] } })
  })

  it("keeps the back-translation free of the zh-ja parameters", async () => {
    const { sent, run } = setup()
    await run({ text: "两个人", turns: [] }, { ...DEFAULT_PLAMO_SPEAK, examples: "a = b" })
    expect(sent[1].speak).toBeUndefined()
  })

  it("makes the second call only when 回译中文 is on", async () => {
    const { sent, finalized, run } = setup()
    await run({ text: "两个人", turns: [], backTranslate: false })
    expect(sent.map((sentence) => sentence.direction)).toEqual(["zh-ja"])
    expect(finalized).toEqual([{ raw: { ja: "ふたりです。", back_zh: "" }, backTranslate: false }])
  })
})
