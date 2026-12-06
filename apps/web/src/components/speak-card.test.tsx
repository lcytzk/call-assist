import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SpeakCard } from "./speak-card"
import type { SpeakFlow, SpeakFlowSnapshot } from "@/lib/speak-flow"

const card = (byMic: boolean, lines: SpeakFlowSnapshot["lines"] = []) => renderToStaticMarkup(<SpeakCard snapshot={{ lines }} flow={{} as SpeakFlow} synthesize backTranslate byMic={byMic} modelLabel="DeepSeek" />)

describe("SpeakCard hint", () => {
  it("mentions the microphone only when it listens for Chinese", () => {
    expect(card(true)).toContain("对着麦克风说中文")
    expect(card(false)).not.toContain("麦克风")
    expect(card(false)).toContain("在下面输入中文")
  })

  it("no longer points to a switch", () => {
    expect(card(true)).not.toContain("切到")
  })
})

describe("SpeakCard line sources", () => {
  const line = { id: "a", zh: "两位", state: "translated" as const, ja: "ふたりです。", back: "两个人。", reading: { chunks: [], kana: "ふたりです。" }, said: false }

  it("names the model that made the line, and explains where the back-translation comes from", () => {
    const deepseek = card(true, [{ ...line, engine: "deepseek" }])
    expect(deepseek).toMatch(/回译 · DeepSeek<\/span>两个人。/)
    expect(deepseek).toContain("和日语是同一次调用生成的")
    const plamo = card(true, [{ ...line, engine: "plamo" }])
    expect(plamo).toContain("回译 · PLaMo")
    expect(plamo).toContain("由 PLaMo 另跑一次日译中")
    expect(plamo).toContain(">PLaMo</span>")
    expect(card(true, [line])).not.toContain("回译 · ")
  })

  it("tells the user's own words from the back-translation, and explains the latter", () => {
    const html = card(true, [line])
    expect(html).toMatch(/原话<\/span>两位/)
    expect(html).toMatch(/回译<\/span>两个人。/)
    expect(html).toContain("把译出的日语再翻回中文，用来核对意思有没有偏")
  })
})

describe("SpeakCard original line", () => {
  const line = { id: "a", zh: "两位", state: "played" as const, ja: "ふたりです。", reading: { chunks: [], kana: "ふたりです。" }, said: true }

  it("keeps the Chinese with a pencil beside it, even after the line was said", () => {
    const html = card(true, [line])
    expect(html).toContain("两位")
    expect(html).toContain('aria-label="编辑原话"')
    expect(html).not.toContain("<input")
  })

  it("greys the pencil while the line is being worked on", () => {
    expect(card(true, [{ ...line, state: "translating" as const }])).toMatch(/aria-label="编辑原话"[^>]*disabled|disabled[^>]*aria-label="编辑原话"/)
  })
})

describe("SpeakCard mute button", () => {
  const render = (micCall?: Parameters<typeof SpeakCard>[0]["micCall"]) =>
    renderToStaticMarkup(<SpeakCard snapshot={{ lines: [] }} flow={{} as SpeakFlow} synthesize backTranslate byMic={false} modelLabel="DeepSeek" micCall={micCall} />)

  it("is in the header next to the speech controls when the microphone is in the call, and absent otherwise", () => {
    expect(render()).not.toContain("电脑麦克风：开")
    const html = render({ muted: false, onToggle: () => {}, injection: { kind: "connected" } })
    expect(html).toContain("电脑麦克风：开")
    expect(html).toContain("已接入")
  })
})

describe("SpeakCard played text", () => {
  const played = (extra: object) => card(false, [{ id: "1", zh: "你好", ja: "こんにちは", state: "played", said: true, output: "phone", ...extra } as never])

  it("says it was said to the other party, or only played on the Mac when no call was on", () => {
    expect(played({})).toContain("已念给对方")
    expect(played({ output: "mac" })).toContain("已在 Mac 上放")
    const macOnly = played({ said: false, macOnly: true })
    expect(macOnly).toContain("未在通话，只在 Mac 上放了")
    expect(macOnly).not.toContain("已念给对方")
  })
})
