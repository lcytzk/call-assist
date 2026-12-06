import { describe, expect, it } from "vitest"
import { cleanSpeakOptions, MAX_EXAMPLES, MAX_GLOSSARY } from "./options.ts"

describe("cleanSpeakOptions", () => {
  it("passes what the template accepts", () => {
    const glossary = [{ source: "预约", target: "予約" }]
    const examples = [["我想预约", "予約をお願いします。"]]
    expect(cleanSpeakOptions({ form: "plain", glossary, examples })).toEqual({ form: "plain", glossary, examples })
  })

  it("drops the form with ja-easy, and a form that is not polite or plain", () => {
    expect(cleanSpeakOptions({ form: "polite", easy: true })).toEqual({ easy: true })
    expect(cleanSpeakOptions({ form: "casual" })).toEqual({})
  })

  it("drops glossary entries and examples that are malformed, empty, too long or hold reserved tokens", () => {
    const glossary = [{ source: "好", target: "<|plamo:tag|>" }, { source: "", target: "x" }, { source: 1, target: "x" }, { source: "a", target: "b", extra: 1 }, "x", { source: "长".repeat(81), target: "x" }]
    const examples = [["中", "<|plamo:bos|>"], ["中"], "x", ["", "あ"], ["中文", "日本語"]]
    expect(cleanSpeakOptions({ glossary, examples })).toEqual({ glossary: [{ source: "a", target: "b" }], examples: [["中文", "日本語"]] })
  })

  it("caps the glossary and the examples", () => {
    const glossary = Array.from({ length: MAX_GLOSSARY + 5 }, (_, i) => ({ source: `s${i}`, target: `t${i}` }))
    const examples = Array.from({ length: MAX_EXAMPLES + 3 }, (_, i) => [`s${i}`, `t${i}`])
    const clean = cleanSpeakOptions({ glossary, examples })
    expect(clean.glossary).toHaveLength(MAX_GLOSSARY)
    expect(clean.examples).toHaveLength(MAX_EXAMPLES)
  })

  it("is empty when nothing is given", () => {
    expect(cleanSpeakOptions({})).toEqual({})
    expect(cleanSpeakOptions({ glossary: "x", examples: 3 })).toEqual({})
  })
})
