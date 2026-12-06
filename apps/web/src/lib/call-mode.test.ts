import { describe, expect, it } from "vitest"
import { captureTarget, savedCallMode, speakOutputFor } from "./call-mode"
import { DEFAULT_SPEAK_SETTINGS, savedSpeakSettings } from "./speak-settings"

describe("savedCallMode", () => {
  it("is the phone unless the Mac was chosen", () => {
    expect(savedCallMode({})).toBe("phone")
    expect(savedCallMode({ callMode: "phone" })).toBe("phone")
    expect(savedCallMode({ callMode: "other" as never })).toBe("phone")
    expect(savedCallMode({ callMode: "mac" })).toBe("mac")
  })
})

describe("captureTarget", () => {
  it("keeps the phone's source and serial in phone mode", () => {
    expect(captureTarget({ mode: "phone", phoneSerial: "ABC", phoneSource: "android-media-dup", macApp: "jp.co.rakuten.link" })).toEqual({ source: "android-media-dup", serial: "ABC" })
    expect(captureTarget({ mode: "phone", phoneSerial: undefined, phoneSource: "android-media-dup", macApp: "jp.co.rakuten.link" })).toBeUndefined()
  })

  it("listens to the chosen Mac app in Mac mode, whatever phone is connected", () => {
    expect(captureTarget({ mode: "mac", phoneSerial: "ABC", phoneSource: "android-media-dup", macApp: "jp.co.rakuten.link" })).toEqual({ source: "mac-app", serial: "jp.co.rakuten.link" })
    expect(captureTarget({ mode: "mac", phoneSerial: "ABC", phoneSource: "android-media-dup", macApp: undefined })).toBeUndefined()
  })
})

describe("speakOutputFor", () => {
  it("uses the phone-side choice on the phone and the Mac-side choice on the Mac", () => {
    expect(speakOutputFor("phone", DEFAULT_SPEAK_SETTINGS)).toBe("phone")
    expect(speakOutputFor("phone", { macOutput: "mac", toPhone: true })).toBe("phone")
    expect(speakOutputFor("phone", { macOutput: "mac-virtual-mic", toPhone: false })).toBe("mac")
    expect(speakOutputFor("mac", DEFAULT_SPEAK_SETTINGS)).toBe("mac-virtual-mic")
    expect(speakOutputFor("mac", { macOutput: "mac", toPhone: true })).toBe("mac")
  })

  it("defaults the Mac output to the virtual microphone and drops unknown saved values", () => {
    expect(savedSpeakSettings({}).macOutput).toBe("mac-virtual-mic")
    expect(savedSpeakSettings({ speak: { macOutput: "mac" } }).macOutput).toBe("mac")
    expect(savedSpeakSettings({ speak: { macOutput: "phone" as never } }).macOutput).toBe("mac-virtual-mic")
  })
})
