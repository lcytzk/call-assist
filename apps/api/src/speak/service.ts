import { existsSync } from "node:fs"
import type { Adb } from "../adb.ts"
import type { LocalTtsEngine } from "../local-tts/engine.ts"
import { AudioCache } from "./audio-cache.ts"
import { CallMonitor } from "./call-monitor.ts"
import { RECORDING_PROBE } from "./call-recording.ts"
import { type CallInjector, NotActiveError } from "./injector.ts"
import { type InjectTransport, ScrcpyInjectTransport } from "./inject-transport.ts"
import type { VirtualMic } from "../mac/virtual-mic.ts"
import type { MacPlayer } from "./mac-player.ts"
import type { PlayResult, SpeakConfig, SpeakOutput, SpeakStatus, Synthesized } from "./types.ts"
import { durationMs, stereoToWav, wavToStereo48k } from "./wav-pcm.ts"

const ENGINE_IDLE_MS = 20_000

export const DEFAULT_CONFIG: SpeakConfig = { enabled: false, synthesize: true, prewarm: true, strategy: "keep-open", autoInject: true }

export type { PlayResult, PlayStatus, SpeakConfig, SpeakOutput, SpeakStatus, Synthesized } from "./types.ts"

export class SpeakError extends Error {}

export interface SpeakDeps {
  engine: LocalTtsEngine
  injector: CallInjector
  player: MacPlayer
  adb: () => Promise<Adb | undefined>
  devices: () => { serial: string; state: string }[]
  injectServerPath: string
  cache?: AudioCache
  virtualMic?: VirtualMic
}

export class SpeakService {
  private config: SpeakConfig = { ...DEFAULT_CONFIG }
  private readonly cache: AudioCache
  private readonly monitor: CallMonitor
  private serial?: string
  private pack?: string
  private phoneMessage?: string
  private manualInject = false
  private micToCall?: { serial?: string }
  private adbPath?: Adb
  private engineIdle?: NodeJS.Timeout

  constructor(private readonly deps: SpeakDeps) {
    this.cache = deps.cache ?? new AudioCache()
    this.monitor = new CallMonitor({
      probe: () => this.probe(),
      onChange: ({ pack }) => (this.pack = pack),
      onProbeError: (error) => (this.phoneMessage = error.message),
      onPoll: () => this.syncInjection(),
    })
  }

  get status(): SpeakStatus {
    const { config } = this
    const call = !this.wanted
      ? { state: "off" as const }
      : { state: this.monitor.inCall ? ("in-call" as const) : ("idle" as const), pack: this.pack, message: this.phoneMessage }
    return { config, engine: this.deps.engine.status, call, injection: this.deps.injector.status, phone: this.serial }
  }

  configure(change: Partial<SpeakConfig>): SpeakStatus {
    const before = this.config
    this.config = { ...before, ...change }
    const { enabled, synthesize, prewarm, hold } = this.config
    clearTimeout(this.engineIdle)
    if (!enabled) {
      this.deps.engine.stop()
      this.deps.virtualMic?.stop()
    } else if (!synthesize) this.deps.engine.stop()
    else if (hold ?? prewarm) this.deps.engine.start()
    else if (hold === false) this.deps.engine.stop()
    if (before.autoInject !== this.config.autoInject) this.manualInject = false
    this.applyActivity()
    return this.status
  }

  /** The Mac's microphone goes into the call (phone mode): the call is watched and injected into even with 代我说日语 off. */
  setMicToCall(on: boolean, muted: boolean, serial?: string): SpeakStatus {
    const wasOn = this.micToCall !== undefined
    this.micToCall = on ? { serial } : undefined
    this.deps.injector.setMic(on, muted)
    if (wasOn !== on) this.applyActivity()
    return this.status
  }

  pushMic(pcm16k: Buffer): void {
    this.deps.injector.pushMic(pcm16k)
  }

  private get wanted(): boolean {
    return this.config.enabled || this.micToCall !== undefined
  }

  private applyActivity(): void {
    if (!this.wanted) {
      this.monitor.stop()
      this.manualInject = false
      this.deps.injector.setActive(false)
      this.pack = this.phoneMessage = undefined
      return
    }
    this.deps.injector.setStrategy(this.micToCall ? "keep-open" : this.config.strategy)
    this.monitor.start()
    this.syncInjection()
  }

  /** The manual start and stop for when call detection misfires. */
  setInjection(active: boolean): SpeakStatus {
    this.manualInject = active
    this.syncInjection()
    return this.status
  }

  async synthesize(text: string, leadInSec?: number): Promise<Synthesized> {
    if (!this.config.enabled) throw new SpeakError("代我说日语没有开启")
    if (!this.config.synthesize) throw new SpeakError("生成语音已关闭")
    const startedAt = Date.now()
    this.deps.engine.start()
    const wav = await this.deps.engine.synthesize(text, leadInSec)
    this.letEngineGoWhenIdle()
    const pcm = wavToStereo48k(wav)
    const synthMs = Date.now() - startedAt
    const audio = { text, pcm, wav: stereoToWav(pcm), durationMs: durationMs(pcm) }
    return { id: this.cache.put(audio), durationMs: audio.durationMs, synthMs }
  }

  /** On-demand mode: a sentence made outside a call (试一句) must not keep the engine loaded. */
  private letEngineGoWhenIdle(): void {
    clearTimeout(this.engineIdle)
    if (this.config.hold !== false) return
    this.engineIdle = setTimeout(() => this.deps.engine.stop(), ENGINE_IDLE_MS)
    this.engineIdle.unref()
  }

  audio(id: string): Buffer | undefined {
    return this.cache.get(id)?.wav
  }

  async play(id: string, output: SpeakOutput): Promise<PlayResult> {
    const audio = this.cache.get(id)
    if (!audio) return { status: "not-found", message: "这句语音已经不在了，重新生成" }
    try {
      if (output === "mac-virtual-mic") return await this.playIntoVirtualMic(audio)
      if (output === "mac") return { status: "playing", durationMs: audio.durationMs, ...(await this.deps.player.play(audio.wav)) }
      return await this.playToOtherParty(audio)
    } catch (error) {
      return { status: "error", message: (error as Error).message }
    }
  }

  /** The Mac copy starts together with the injection, so the user hears what the other party hears; it never decides the result. */
  private async playToOtherParty(audio: { pcm: Buffer; wav: Buffer; durationMs: number }): Promise<PlayResult> {
    const macOnly = async (): Promise<PlayResult> => ({ status: "playing", durationMs: audio.durationMs, to: "mac-only", ...(await this.deps.player.play(audio.wav)) })
    if (this.deps.injector.status.state === "off") return macOnly()
    const copy = this.deps.player.play(audio.wav).catch(() => undefined)
    try {
      const injected = await this.deps.injector.play(audio.pcm)
      return { status: "playing", to: "phone", ...injected }
    } catch (error) {
      if (error instanceof NotActiveError) {
        const started = await copy
        return started ? { status: "playing", durationMs: audio.durationMs, to: "mac-only", ...started } : { status: "error", message: error.message }
      }
      throw error
    }
  }

  private async playIntoVirtualMic(audio: { pcm: Buffer; durationMs: number }): Promise<PlayResult> {
    const { virtualMic } = this.deps
    if (!virtualMic) return { status: "error", message: "没有虚拟麦克风" }
    const started = await virtualMic.start()
    if (started.state === "error") return { status: "error", message: started.message }
    return virtualMic.write(audio.pcm)
      ? { status: "playing", durationMs: audio.durationMs, startMs: 0 }
      : { status: "error", message: "虚拟麦克风没有在运行" }
  }

  async speak(text: string, output: SpeakOutput): Promise<Synthesized & { play: PlayResult }> {
    const made = await this.synthesize(text)
    return { ...made, play: await this.play(made.id, output) }
  }

  /** Synchronous, for the process's own exit. */
  killNow(): void {
    this.monitor.stop()
    this.deps.injector.closeNow()
    this.deps.player.killNow()
    this.deps.engine.killNow()
    this.deps.virtualMic?.killNow()
  }

  /** The transport for the phone that is chosen now. */
  createTransport = (): InjectTransport => {
    if (!this.adbPath) throw new Error("找不到 adb")
    if (!this.serial) throw new Error("没有已连接的手机")
    if (!existsSync(this.deps.injectServerPath)) throw new Error("没有装注入服务端，在终端运行 app 目录下的 inject/setup.sh")
    return new ScrcpyInjectTransport({ adb: this.adbPath, serial: this.serial, serverJarPath: this.deps.injectServerPath })
  }

  private syncInjection(): void {
    this.deps.injector.setActive(this.wanted && (this.config.autoInject ? this.monitor.inCall : this.manualInject))
  }

  private async probe(): Promise<string> {
    this.adbPath = await this.deps.adb()
    if (!this.adbPath) throw new Error("找不到 adb")
    const serial = this.chooseSerial()
    if (serial !== this.serial) {
      this.serial = serial
      this.deps.injector.setActive(false)
    }
    if (!serial) throw new Error("没有已授权的手机")
    this.phoneMessage = undefined
    return (await this.adbPath.run(["-s", serial, "shell", RECORDING_PROBE], 5000)).stdout
  }

  private chooseSerial(): string | undefined {
    const ready = this.deps.devices().filter((device) => device.state === "device")
    return ready.find((device) => device.serial === (this.config.serial ?? this.micToCall?.serial))?.serial ?? (ready.length === 1 ? ready[0].serial : undefined)
  }
}
