import { describe, expect, it } from "vitest"
import { DEFAULT_SPEAK_SETTINGS, savedSpeakSettings } from "./speak-settings"

describe("savedSpeakSettings", () => {
  it("defaults to sending to the phone, playing only when asked, and auto-detecting the call", () => {
    expect(savedSpeakSettings({})).toEqual(DEFAULT_SPEAK_SETTINGS)
    expect(DEFAULT_SPEAK_SETTINGS).toMatchObject({ playTiming: "manual", synthTiming: "auto", strategy: "keep-open", autoInject: true, prewarm: true, synthesize: true, leadIn: 0.3 })
  })

  it("translates a finished Chinese line by itself, shows the back-translation", () => {
    expect(DEFAULT_SPEAK_SETTINGS).toMatchObject({ autoTranslate: true, backTranslate: true })
    expect(savedSpeakSettings({ speak: { autoTranslate: false } })).toMatchObject({ autoTranslate: false })
  })

  it("keeps valid saved values and drops anything else", () => {
    const saved = savedSpeakSettings({ speak: { output: "mac", playTiming: "auto", strategy: "bogus" as never, autoInject: false } as never })
    expect(saved).toMatchObject({ playTiming: "auto", strategy: "keep-open", autoInject: false })
    expect(saved).not.toHaveProperty("output")
    expect(saved.toPhone).toBe(false)
    expect(savedSpeakSettings({ speak: { output: "phone" } as never }).toPhone).toBe(true)
    expect(savedSpeakSettings({ speak: { toPhone: false } }).toPhone).toBe(false)
    expect(DEFAULT_SPEAK_SETTINGS.toPhone).toBe(true)
  })
})
