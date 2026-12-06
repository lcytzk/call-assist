import { describe, expect, it } from "vitest"
import { DEFAULT_PLAMO_SPEAK, glossaryFromWords, MAX_EXAMPLES, MAX_GLOSSARY, parseExamples, plamoSpeakRequest, savedPlamoSpeak } from "./plamo-speak"

const word = (ja: string, zh: string) => ({ ja, zh })

describe("savedPlamoSpeak", () => {
  it("defaults to polite, the topic and the glossary on, easy Japanese off, no examples", () => {
    expect(savedPlamoSpeak(undefined)).toEqual({ form: "polite", easy: false, useTopic: true, useGlossary: true, examples: "" })
    expect(savedPlamoSpeak({ form: "bogus" as never, easy: "yes" as never })).toEqual(DEFAULT_PLAMO_SPEAK)
  })

  it("keeps valid saved values", () => {
    expect(savedPlamoSpeak({ form: "default", easy: true, useTopic: false, useGlossary: false, examples: "a = b" })).toEqual({ form: "default", easy: true, useTopic: false, useGlossary: false, examples: "a = b" })
  })
})

describe("glossaryFromWords", () => {
  it("splits a Chinese meaning on the usual separators, each part pointing at the plain Japanese", () => {
    expect(glossaryFromWords([word("書類", "文件、材料"), word("予約", "预约, 订位/订座")])).toEqual([
      { source: "文件", target: "書類" },
      { source: "材料", target: "書類" },
      { source: "预约", target: "予約" },
      { source: "订位", target: "予約" },
      { source: "订座", target: "予約" },
    ])
  })

  it("drops duplicates and empties, and is capped", () => {
    expect(glossaryFromWords([word("書類", "文件、、文件"), word(" ", "空"), word("予約", " ")])).toEqual([{ source: "文件", target: "書類" }])
    expect(glossaryFromWords(Array.from({ length: MAX_GLOSSARY + 10 }, (_, i) => word(`語${i}`, `词${i}`)))).toHaveLength(MAX_GLOSSARY)
    expect(glossaryFromWords(undefined)).toEqual([])
  })
})

describe("parseExamples", () => {
  it("reads 中文 = 日语 lines and ignores malformed ones", () => {
    expect(parseExamples("我想预约 = 予約をお願いします。\n没有等号\n = 日本語\n中文 =\n两边 = 都有 = 等号\n")).toEqual([
      ["我想预约", "予約をお願いします。"],
      ["两边", "都有 = 等号"],
    ])
  })

  it("keeps at most eight pairs", () => {
    const text = Array.from({ length: MAX_EXAMPLES + 4 }, (_, i) => `中${i} = 日${i}`).join("\n")
    expect(parseExamples(text)).toHaveLength(MAX_EXAMPLES)
  })
})

describe("plamoSpeakRequest", () => {
  const words = [word("予約", "预约")]

  it("sends the form, the glossary and the examples", () => {
    expect(plamoSpeakRequest({ ...DEFAULT_PLAMO_SPEAK, examples: "你好 = こんにちは。" }, words)).toEqual({
      form: "polite",
      glossary: [{ source: "预约", target: "予約" }],
      examples: [["你好", "こんにちは。"]],
    })
  })

  it("leaves the form out for 默认 and for easy Japanese, which takes none", () => {
    expect(plamoSpeakRequest({ ...DEFAULT_PLAMO_SPEAK, form: "default" }, undefined)).toEqual({})
    expect(plamoSpeakRequest({ ...DEFAULT_PLAMO_SPEAK, form: "plain", easy: true }, undefined)).toEqual({ easy: true })
    expect(plamoSpeakRequest({ ...DEFAULT_PLAMO_SPEAK, form: "plain" }, undefined)).toEqual({ form: "plain" })
  })

  it("leaves the glossary out when it is switched off", () => {
    expect(plamoSpeakRequest({ ...DEFAULT_PLAMO_SPEAK, useGlossary: false }, words)).toEqual({ form: "polite" })
  })
})
