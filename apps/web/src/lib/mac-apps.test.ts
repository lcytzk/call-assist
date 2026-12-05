import { describe, expect, it } from "vitest"
import { macAppName, macAppOptions, resolveMacApp, resolveMicUid } from "./mac-apps"
import type { MacApp } from "./mac-client"

const rakuten: MacApp = { bundleId: "jp.co.rakuten.link", name: "楽天 Link", pids: [1], outputting: true }
const safari: MacApp = { bundleId: "com.apple.Safari", name: "Safari", pids: [2], outputting: false }

describe("resolveMacApp", () => {
  it("prefers the user's pick, even when that app is not running", () => {
    expect(resolveMacApp("com.apple.Safari", [rakuten], "jp.co.rakuten")).toBe("com.apple.Safari")
  })

  it("falls back to the call app named by the default prefix", () => {
    expect(resolveMacApp(undefined, [safari, rakuten], "jp.co.rakuten")).toBe("jp.co.rakuten.link")
    expect(resolveMacApp(undefined, [safari], "jp.co.rakuten")).toBeUndefined()
    expect(resolveMacApp(undefined, [rakuten], undefined)).toBeUndefined()
  })
})

describe("macAppOptions", () => {
  it("marks the apps that are making sound", () => {
    expect(macAppOptions([rakuten, safari], "jp.co.rakuten.link")).toEqual([
      { value: "jp.co.rakuten.link", label: "楽天 Link · 正在出声" },
      { value: "com.apple.Safari", label: "Safari" },
    ])
  })

  it("keeps a chosen app that has quit so the select still shows it", () => {
    expect(macAppOptions([safari], "jp.co.rakuten.link")[0]).toEqual({ value: "jp.co.rakuten.link", label: "jp.co.rakuten.link · 未运行" })
  })
})

describe("macAppName", () => {
  it("is the listed name, else the bundle id", () => {
    expect(macAppName([rakuten], "jp.co.rakuten.link")).toBe("楽天 Link")
    expect(macAppName([], "jp.co.rakuten.link")).toBe("jp.co.rakuten.link")
    expect(macAppName([rakuten], undefined)).toBeUndefined()
  })
})

describe("resolveMicUid", () => {
  it("keeps a saved microphone that is still there, else takes the first, else none", () => {
    const inputs = [{ uid: "a" }, { uid: "b" }]
    expect(resolveMicUid("b", inputs)).toBe("b")
    expect(resolveMicUid("gone", inputs)).toBe("a")
    expect(resolveMicUid("a", [])).toBeUndefined()
  })
})
