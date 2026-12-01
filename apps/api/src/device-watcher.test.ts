import { chmodSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Adb } from "./adb.ts"
import { DeviceWatcher, TrackFrameParser } from "./device-watcher.ts"

const frame = (payload: string) => payload.length.toString(16).padStart(4, "0") + payload

describe("TrackFrameParser", () => {
  it("reads length-prefixed frames, including empty ones and ones split across chunks", () => {
    const parser = new TrackFrameParser()
    const text = frame("ABC\tdevice product:x model:Phone_1\n") + frame("") + frame("ABC\toffline\n")
    expect(parser.push(text.slice(0, 10))).toEqual([])
    const frames = parser.push(text.slice(10))
    expect(frames).toEqual(["ABC\tdevice product:x model:Phone_1\n", "", "ABC\toffline\n"])
  })
})

describe("DeviceWatcher", () => {
  function watcher() {
    const dir = mkdtempSync(join(tmpdir(), "call-assist-watcher-"))
    const path = join(dir, "adb")
    writeFileSync(path, '#!/bin/sh\ncase "$*" in *getprop*) printf "Phone\\n17\\n37\\n";; esac\n')
    chmodSync(path, 0o755)
    return new DeviceWatcher(new Adb(path))
  }

  it("announces changes once and reads model and Android version once per phone", async () => {
    const w = watcher()
    const calls: string[] = []
    w.onChange(() => calls.push(JSON.stringify(w.devices())))

    w.apply([{ serial: "S1", state: "unauthorized" }])
    expect(w.stateOf("S1")).toBe("unauthorized")
    w.apply([{ serial: "S1", state: "unauthorized" }])
    expect(calls).toHaveLength(1)

    w.apply([{ serial: "S1", state: "device" }])
    for (let i = 0; i < 300 && !w.devices()[0].model; i++) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(w.devices()[0]).toMatchObject({ serial: "S1", state: "device", model: "Phone", androidVersion: "17", sdk: 37 })

    w.apply([])
    expect(w.stateOf("S1")).toBeUndefined()
    w.apply([{ serial: "S1", state: "device" }])
    expect(w.devices()[0].model).toBe("Phone")
  })
})
