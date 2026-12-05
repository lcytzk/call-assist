import { describe, expect, it } from "vitest"
import { DEFAULT_SPEAK_SETTINGS, savedSpeakSettings } from "./speak-settings"

describe("savedSpeakSettings", () => {
  it("defaults to sending to the phone, playing only when asked, and auto-detecting the call", () => {
    expect(savedSpeakSettings({})).toEqual(DEFAULT_SPEAK_SETTINGS)
    expect(DEFAULT_SPEAK_SETTINGS).toMatchObject({ output: "phone", playTiming: "manual", synthTiming: "auto", strategy: "keep-open", autoInject: true, prewarm: true, synthesize: true })
  })

  it("translates a finished Chinese line by itself, shows the back-translation, and types as 生成回复 until changed", () => {
    expect(DEFAULT_SPEAK_SETTINGS).toMatchObject({ autoTranslate: true, backTranslate: true, typedMode: "reply" })
    expect(savedSpeakSettings({ speak: { autoTranslate: false, typedMode: "speak" } })).toMatchObject({ autoTranslate: false, typedMode: "speak" })
    expect(savedSpeakSettings({ speak: { typedMode: "other" as never } }).typedMode).toBe("reply")
  })

  it("keeps valid saved values and drops anything else", () => {
    const saved = savedSpeakSettings({ speak: { output: "mac", playTiming: "auto", strategy: "bogus" as never, autoInject: false } })
    expect(saved).toMatchObject({ output: "mac", playTiming: "auto", strategy: "keep-open", autoInject: false })
  })
})
