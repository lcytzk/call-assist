import { describe, expect, it } from "vitest"
import type { Adb } from "../adb.ts"
import type { LocalTtsEngine } from "../local-tts/engine.ts"
import { fakeSpawn } from "../mac/fake-child.ts"
import { VirtualMic } from "../mac/virtual-mic.ts"
import { CallInjector } from "./injector.ts"
import { speakRoutes } from "./routes.ts"
import { SpeakService } from "./service.ts"
import { stereoToWav } from "./wav-pcm.ts"

const devices = [
  { uid: "mic", name: "USB Mic", inputs: 1, outputs: 0, sampleRate: 48000 },
  { uid: "bh", name: "BlackHole 2ch", inputs: 2, outputs: 2, sampleRate: 48000 },
]

function setup() {
  const { spawned, spawnFn } = fakeSpawn()
  const virtualMic = new VirtualMic({ helper: "/h", run: async () => JSON.stringify(devices), spawnFn })
  const played: Buffer[] = []
  const engine = { status: { state: "ready" }, start() {}, stop() {}, killNow() {}, synthesize: async () => stereoToWav(Buffer.alloc(48_000 * 4 * 0.1)) }
  const service = new SpeakService({
    engine: engine as unknown as LocalTtsEngine,
    injector: new CallInjector(() => { throw new Error("no phone") }, { silence: Buffer.alloc(0), encode: () => [] }),
    player: { play: async (wav) => (played.push(wav), { startMs: 0 }), killNow() {} },
    adb: async () => undefined as unknown as Adb,
    devices: () => [],
    injectServerPath: "",
    virtualMic,
  })
  service.configure({ enabled: true, autoInject: false })
  return { service, virtualMic, spawned, played }
}

describe("speaking into the virtual microphone", () => {
  it("writes the speech to the mixer and never to the speakers or the phone", async () => {
    const { service, virtualMic, spawned, played } = setup()
    virtualMic.configure({ micUid: "mic" })
    const made = await service.synthesize("こんにちは")
    const result = await service.play(made.id, "mac-virtual-mic")
    expect(result).toMatchObject({ status: "playing", durationMs: 100 })
    expect(spawned[0].args).toEqual(["mix", "--mic", "mic", "--out", "bh"])
    expect(spawned[0].child.stdin.read()).toHaveLength(48_000 * 2 * 0.1)
    expect(played).toEqual([])
    service.configure({ enabled: false })
  })

  it("explains what is missing instead of failing silently", async () => {
    const { service } = setup()
    const made = await service.synthesize("はい")
    expect(await service.play(made.id, "mac-virtual-mic")).toEqual({ status: "error", message: "还没有选麦克风" })
    service.configure({ enabled: false })
  })

  it("accepts the output name on the HTTP route", async () => {
    const { service, virtualMic } = setup()
    virtualMic.configure({ micUid: "mic" })
    const response = await speakRoutes(service).request("/", { method: "POST", body: JSON.stringify({ text: "はい", output: "mac-virtual-mic" }) })
    expect(response.status).toBe(200)
    expect((await response.json()).play.status).toBe("playing")
    service.configure({ enabled: false })
  })
})
