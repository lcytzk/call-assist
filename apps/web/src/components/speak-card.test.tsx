import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SpeakCard } from "./speak-card"
import type { SpeakFlow } from "@/lib/speak-flow"

const card = (byMic: boolean) => renderToStaticMarkup(<SpeakCard snapshot={{ lines: [] }} flow={{} as SpeakFlow} synthesize backTranslate byMic={byMic} modelLabel="DeepSeek" />)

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
