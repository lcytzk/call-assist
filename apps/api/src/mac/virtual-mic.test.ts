import { describe, expect, it } from "vitest"
import { fakeSpawn } from "./fake-child.ts"
import { VirtualMic } from "./virtual-mic.ts"

const devices = [
  { uid: "mic", name: "USB Mic", inputs: 1, outputs: 0, sampleRate: 48000 },
  { uid: "bh", name: "BlackHole 2ch", inputs: 2, outputs: 2, sampleRate: 48000 },
]
const run = async () => JSON.stringify(devices)

function setup(list = run) {
  const { spawned, spawnFn } = fakeSpawn()
  return { spawned, mic: new VirtualMic({ helper: "/h", run: list, spawnFn }) }
}

describe("VirtualMic", () => {
  it("says BlackHole is needed, with the install command, when no output device is chosen or found", async () => {
    const { mic } = setup(async () => JSON.stringify([devices[0]]))
    mic.configure({ micUid: "mic" })
    const status = await mic.start()
    expect(status).toMatchObject({ state: "error", message: "需要安装 BlackHole", installCommand: "brew install --cask blackhole-2ch" })
  })

  it("needs a microphone to be chosen", async () => {
    const { mic } = setup()
    expect((await mic.start()).message).toBe("还没有选麦克风")
  })

  it("starts the mixer on BlackHole by default and feeds it mono speech", async () => {
    const { spawned, mic } = setup()
    mic.configure({ micUid: "mic" })
    await mic.start()
    expect(spawned[0].args).toEqual(["mix", "--mic", "mic", "--out", "bh"])
    spawned[0].child.stderr.write("mixing\n")
    await new Promise((resolve) => setImmediate(resolve))
    expect(mic.status.state).toBe("running")

    const stereo = Buffer.alloc(8)
    stereo.writeInt16LE(1000, 0)
    stereo.writeInt16LE(3000, 2)
    stereo.writeInt16LE(-100, 4)
    stereo.writeInt16LE(-300, 6)
    expect(mic.write(stereo)).toBe(true)
    expect(spawned[0].child.stdin.read()).toEqual(Buffer.from(new Int16Array([2000, -200]).buffer))
  })

  it("reports the helper's error and refuses speech while it is not running", async () => {
    const { spawned, mic } = setup()
    mic.configure({ micUid: "mic" })
    expect(mic.write(Buffer.alloc(4))).toBe(false)
    await mic.start()
    spawned[0].child.stderr.write("error: 找不到输入设备 mic\n")
    spawned[0].child.emit("close", 1)
    expect(mic.status).toMatchObject({ state: "error", message: "找不到输入设备 mic" })
    expect(mic.write(Buffer.alloc(4))).toBe(false)
  })

  it("restarts with the new device after a change and ends cleanly on stop", async () => {
    const { spawned, mic } = setup()
    mic.configure({ micUid: "mic" })
    await mic.start()
    mic.configure({ micUid: "other" })
    await new Promise((resolve) => setImmediate(resolve))
    expect(spawned[0].child.signals).toEqual(["SIGTERM"])
    expect(mic.status.state).toBe("off")
    await mic.start()
    expect(spawned[1].args).toContain("other")
  })
})
