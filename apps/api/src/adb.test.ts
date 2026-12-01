import { describe, expect, it } from "vitest"
import { parseAdbDevices, parsePhoneProps } from "./adb.ts"

describe("parseAdbDevices", () => {
  it("parses authorized, unauthorized and offline devices", () => {
    const output = [
      "List of devices attached",
      "R5CT1234ABC            device usb:1-1 product:b0qxxx model:SM_S908B device:b0q transport_id:3",
      "emulator-5554          unauthorized usb:2-1 transport_id:4",
      "192.168.1.8:5555       offline transport_id:5",
      "",
    ].join("\n")
    expect(parseAdbDevices(output)).toEqual([
      { serial: "R5CT1234ABC", state: "device", model: "SM S908B" },
      { serial: "emulator-5554", state: "unauthorized" },
      { serial: "192.168.1.8:5555", state: "offline" },
    ])
  })

  it("ignores the daemon start banner and an empty list", () => {
    const output = "* daemon not running; starting now at tcp:5037\n* daemon started successfully\nList of devices attached\n\n"
    expect(parseAdbDevices(output)).toEqual([])
  })
})

describe("parsePhoneProps", () => {
  it("reads model, release and sdk", () => {
    expect(parsePhoneProps("Pixel 8\n14\n34\n")).toEqual({ model: "Pixel 8", androidVersion: "14", sdk: 34 })
  })

  it("leaves out what is missing", () => {
    expect(parsePhoneProps("\n\nabc\n")).toEqual({})
  })
})
