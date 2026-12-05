import { describe, expect, it } from "vitest"
import { streamQuery } from "./capture-client"

describe("streamQuery", () => {
  it("names the phone by serial, as before", () => {
    const query = streamQuery({ source: "android-media-dup", serial: "ABC123", autoGain: true, record: false })
    expect(query.toString()).toBe("source=android-media-dup&agc=1&serial=ABC123")
  })

  it("names a Mac app by app", () => {
    const query = streamQuery({ source: "mac-app", serial: "jp.co.rakuten.link", autoGain: false, record: false })
    expect(query.get("source")).toBe("mac-app")
    expect(query.get("app")).toBe("jp.co.rakuten.link")
    expect(query.has("serial")).toBe(false)
    expect(query.get("agc")).toBe("0")
  })

  it("carries the begin config only when recording at once", () => {
    const config = { topic: "予約" }
    expect(JSON.parse(streamQuery({ source: "mac-app", serial: "x", autoGain: true, record: true, config }).get("config") ?? "")).toEqual(config)
    expect(streamQuery({ source: "mac-app", serial: "x", autoGain: true, record: false, config }).has("config")).toBe(false)
  })
})
