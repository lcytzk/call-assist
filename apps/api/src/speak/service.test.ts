import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Adb } from "../adb.ts"
import type { LocalTtsEngine } from "../local-tts/engine.ts"
import type { InjectTransport } from "./inject-transport.ts"
import { CallInjector } from "./injector.ts"
import type { MacPlayer } from "./mac-player.ts"
import type { PacketFramer } from "./opus-framing.ts"
import { speakRoutes } from "./routes.ts"
import { SpeakService } from "./service.ts"
import { stereoToWav } from "./wav-pcm.ts"

const CALL = "12-05 21:55:43:958 rec start riid:24935 uid:10356 session:21905 src:VOICE_COMMUNICATION not silenced pack:jp.co.rakuten.mobile.rcs"
const NO_CALL = "12-05 21:52:28:951 rec start riid:24847 uid:10304 session:21817 src:MIC not silenced pack:com.coloros.soundrecorder"
const SENTENCE_WAV = stereoToWav(Buffer.alloc(48_000 * 4 * 0.1))

class FakeEngine {
  state = "stopped"
  starts = 0
  synthesized: string[] = []
  leadIns: (number | undefined)[] = []
  get status() {
    return { state: this.state }
  }
  start() {
    this.starts++
    this.state = "ready"
  }
  stop() {
    this.state = "stopped"
  }
  killNow() {}
  async synthesize(text: string, leadIn?: number) {
    this.synthesized.push(text)
    this.leadIns.push(leadIn)
    return SENTENCE_WAV
  }
}

const framer: PacketFramer = { silence: Buffer.from("S"), encode: (pcm) => Array.from({ length: pcm.length / 3840 }, () => Buffer.from("P")) }

let dump: string
let engine: FakeEngine
let transports: (InjectTransport & { sent: Buffer[] })[]
let played: Buffer[]
let service: SpeakService

beforeEach(() => {
  vi.useFakeTimers()
  dump = NO_CALL
  engine = new FakeEngine()
  transports = []
  played = []
  const injector = new CallInjector(() => service.createTransport(), framer, framer)
  const player: MacPlayer = { play: async (wav) => (played.push(wav), { startMs: 3 }), killNow() {} }
  const adb = { path: "adb", run: async () => ({ stdout: dump, stderr: "" }) } as unknown as Adb
  service = new SpeakService({
    engine: engine as unknown as LocalTtsEngine,
    injector,
    player,
    adb: async () => adb,
    devices: () => [{ serial: "PHONE1", state: "device" }],
    injectServerPath: new URL(import.meta.url).pathname,
  })
  service.createTransport = () => {
    const transport = { sent: [] as Buffer[], open: async () => {}, send(data: Buffer) { this.sent.push(data) }, close: async () => {} }
    transports.push(transport)
    return transport
  }
})
afterEach(() => {
  service.configure({ enabled: false })
  vi.useRealTimers()
})

const settle = (ms = 100) => vi.advanceTimersByTimeAsync(ms)

describe("SpeakService", () => {
  it("does nothing while off: no engine, no polling, no speech", async () => {
    await settle(3000)
    expect(engine.starts).toBe(0)
    expect(service.status.call.state).toBe("off")
    await expect(service.synthesize("こんにちは")).rejects.toThrow("没有开启")
  })

  it("starts the engine when turned on, and stops it when turned off", () => {
    service.configure({ enabled: true })
    expect(engine.state).toBe("ready")
    service.configure({ enabled: false })
    expect(engine.state).toBe("stopped")
  })

  it("keeps the engine off when speech is off, and until first use when warm-up is off", async () => {
    service.configure({ enabled: true, synthesize: false })
    expect(engine.starts).toBe(0)
    await expect(service.synthesize("x")).rejects.toThrow("生成语音已关闭")
    service.configure({ synthesize: true, prewarm: false })
    expect(engine.starts).toBe(0)
    await service.synthesize("こんにちは")
    expect(engine.starts).toBe(1)
  })

  it("hands the lead-in of the request on to the engine, clamped on the route", async () => {
    service.configure({ enabled: true })
    const post = (body: object) => speakRoutes(service).request("/synthesize", { method: "POST", body: JSON.stringify(body) })
    await post({ text: "はい", leadIn: 0.5 })
    await post({ text: "はい" })
    await post({ text: "はい", leadIn: 9 })
    expect(engine.leadIns).toEqual([0.5, 0.3, 1])
  })

  it("plays on the Mac alone, and says so, when no call is on", async () => {
    service.configure({ enabled: true })
    await settle(1100)
    const { id } = await service.synthesize("もしもし")
    expect(await service.play(id, "phone")).toMatchObject({ status: "playing", to: "mac-only", startMs: 3 })
    expect(played).toHaveLength(1)
    expect(transports).toEqual([])
    expect(await service.play(id, "mac")).toMatchObject({ status: "playing", startMs: 3 })
    expect(played).toHaveLength(2)
  })

  it("injects into the call once the call recording shows, and stops when it ends", async () => {
    service.configure({ enabled: true })
    dump = CALL
    await settle(1100)
    expect(service.status.call).toMatchObject({ state: "in-call", pack: "jp.co.rakuten.mobile.rcs" })
    expect(service.status.injection.state).toBe("registered")
    const speaking = service.speak("もしもし", "phone")
    await settle(50)
    const spoken = await speaking
    expect(spoken.play).toMatchObject({ status: "playing", durationMs: 100, to: "phone" })
    expect(played).toHaveLength(1)
    await settle(500)
    expect(transports[0].sent.filter((data) => String(data) === "P")).toHaveLength(5)
    dump = NO_CALL
    await settle(3000)
    expect(service.status.call.state).toBe("idle")
    expect(service.status.injection.state).toBe("off")
  })

  it("leaves injection to the user when detection is off", async () => {
    service.configure({ enabled: true, autoInject: false })
    dump = CALL
    await settle(1100)
    expect(service.status.injection.state).toBe("off")
    const { id } = await service.synthesize("もしもし")
    expect(await service.play(id, "phone")).toMatchObject({ status: "playing", to: "mac-only" })
    expect(played).toHaveLength(1)
    service.setInjection(true)
    await settle(100)
    expect(service.status.injection.state).toBe("registered")
    const playing = service.play(id, "phone")
    await settle(50)
    expect(await playing).toMatchObject({ status: "playing", to: "phone" })
    expect(played).toHaveLength(2)
    service.setInjection(false)
    expect(service.status.injection.state).toBe("off")
  })

  it("plays an id that is gone as not-found", async () => {
    service.configure({ enabled: true })
    expect(await service.play("nope", "mac")).toMatchObject({ status: "not-found" })
  })
})

describe("speak routes", () => {
  it("drives the steps over HTTP", async () => {
    const app = speakRoutes(service)
    const json = (path: string, method: string, body: object) =>
      app.request(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    expect((await json("/synthesize", "POST", { text: "x" })).status).toBe(409)
    expect((await json("/config", "PUT", { enabled: true, strategy: "per-utterance", bogus: 1 })).status).toBe(200)
    expect(service.status.config).toMatchObject({ enabled: true, strategy: "per-utterance", autoInject: true })
    expect((await json("/synthesize", "POST", { text: "  " })).status).toBe(400)
    const made = (await (await json("/synthesize", "POST", { text: "もしもし" })).json()) as { id: string; durationMs: number }
    expect(made.durationMs).toBe(100)
    const audio = await app.request(`/audio/${made.id}`)
    expect(audio.headers.get("content-type")).toBe("audio/wav")
    expect(Buffer.from(await audio.arrayBuffer())).toEqual(SENTENCE_WAV)
    const macOnly = await json("/play", "POST", { id: made.id, output: "phone" })
    expect(macOnly.status).toBe(200)
    expect(await macOnly.json()).toMatchObject({ status: "playing", to: "mac-only" })
    expect((await json("/play", "POST", { id: made.id, output: "mac" })).status).toBe(200)
    const both = await json("/", "POST", { text: "もう一度", output: "phone" })
    expect(both.status).toBe(200)
    expect(await both.json()).toMatchObject({ id: expect.any(String), play: { status: "playing", to: "mac-only" } })
  })
})

describe("SpeakService with the microphone in the call", () => {
  it("watches the call and injects even with 代我说日语 off, and stops when the microphone mode ends", async () => {
    service.setMicToCall(true, false, "PHONE1")
    dump = CALL
    await settle(1100)
    expect(service.status.config.enabled).toBe(false)
    expect(service.status.call.state).toBe("in-call")
    expect(service.status.injection.state).toBe("registered")
    service.setMicToCall(false, false)
    await settle(100)
    expect(service.status.call.state).toBe("off")
    expect(service.status.injection.state).toBe("off")
  })

  it("keeps injecting when only 代我说日语 is turned off while the microphone is in the call", async () => {
    service.configure({ enabled: true })
    service.setMicToCall(true, false, "PHONE1")
    dump = CALL
    await settle(1100)
    service.configure({ enabled: false })
    expect(service.status.injection.state).toBe("registered")
  })

  it("uses the keep-open strategy while the microphone is in the call, whatever was chosen", async () => {
    service.configure({ enabled: true, strategy: "per-utterance" })
    service.setMicToCall(true, false, "PHONE1")
    dump = CALL
    await settle(1100)
    await settle(1000)
    expect(service.status.injection.state).toBe("registered")
  })
})

describe("SpeakService playing to the other party", () => {
  it("starts the Mac copy and the injection together, and the result is the phone's even if the copy fails", async () => {
    service.configure({ enabled: true })
    dump = CALL
    await settle(1100)
    const { id } = await service.synthesize("もしもし")
    const playing = service.play(id, "phone")
    await settle(50)
    expect(played).toHaveLength(1)
    expect(await playing).toMatchObject({ status: "playing", to: "phone" })
    expect(played[0]).toEqual(SENTENCE_WAV)
  })
})

describe("SpeakService with the engine loaded on demand", () => {
  it("keeps today's behaviour without a hold: 预热引擎 decides", () => {
    service.configure({ enabled: true, prewarm: false })
    expect(engine.starts).toBe(0)
    service.configure({ prewarm: true })
    expect(engine.starts).toBe(1)
  })

  it("loads the engine when held and lets it go when not, whatever 预热引擎 says", () => {
    service.configure({ enabled: true, prewarm: false, hold: true })
    expect(engine.state).toBe("ready")
    service.configure({ prewarm: true, hold: false })
    expect(engine.state).toBe("stopped")
    service.configure({ hold: undefined })
    expect(engine.state).toBe("ready")
  })

  it("lets the engine go 20 s after a sentence made outside a call", async () => {
    service.configure({ enabled: true, hold: false })
    await service.synthesize("こんにちは")
    expect(engine.state).toBe("ready")
    await settle(19_000)
    expect(engine.state).toBe("ready")
    await settle(1500)
    expect(engine.state).toBe("stopped")
  })

  it("accepts hold over HTTP, and null to go back to the old behaviour", async () => {
    const put = (body: object) => speakRoutes(service).request("/config", { method: "PUT", body: JSON.stringify(body) })
    await put({ enabled: true, hold: true })
    expect(service.status.config.hold).toBe(true)
    await put({ hold: null })
    expect(service.status.config.hold).toBeUndefined()
  })
})
