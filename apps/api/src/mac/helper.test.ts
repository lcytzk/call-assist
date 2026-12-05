import { describe, expect, it } from "vitest"
import { audioDevicesResponse, groupMacApps } from "./helper.ts"

describe("groupMacApps", () => {
  it("merges helper processes under one bundle id and lists the ones making sound first", () => {
    const apps = groupMacApps([
      { pid: 1, bundleId: "com.apple.Safari", name: "Safari", outputting: false },
      { pid: 2, bundleId: "jp.co.rakuten.link", name: "Rakuten Link", outputting: false },
      { pid: 3, bundleId: "jp.co.rakuten.link", name: "Rakuten Link", outputting: true },
      { pid: 4, bundleId: "", name: "", outputting: true },
    ])
    expect(apps).toEqual([
      { bundleId: "jp.co.rakuten.link", name: "Rakuten Link", pids: [2, 3], outputting: true },
      { bundleId: "com.apple.Safari", name: "Safari", pids: [1], outputting: false },
    ])
  })
})

describe("audioDevicesResponse", () => {
  const speakers = { uid: "spk", name: "Mac mini Speakers", inputs: 0, outputs: 2, sampleRate: 48000 }
  const mic = { uid: "mic", name: "USB Mic", inputs: 1, outputs: 0, sampleRate: 48000 }
  const blackHole = { uid: "BlackHole2ch_UID", name: "BlackHole 2ch", inputs: 2, outputs: 2, sampleRate: 48000 }

  it("tells the user to install BlackHole, with the command, when it is missing", () => {
    const response = audioDevicesResponse([speakers, mic])
    expect(response.virtualMic).toMatchObject({ installed: false, message: "需要安装 BlackHole", installCommand: "brew install --cask blackhole-2ch" })
    expect(response.inputs).toEqual([mic])
  })

  it("finds BlackHole and does not offer it as a real microphone", () => {
    const response = audioDevicesResponse([speakers, mic, blackHole])
    expect(response.virtualMic).toMatchObject({ installed: true, uid: "BlackHole2ch_UID" })
    expect(response.inputs).toEqual([mic])
    expect(response.outputs).toContainEqual(blackHole)
  })
})
