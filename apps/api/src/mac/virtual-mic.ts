import { type ChildProcess, spawn } from "node:child_process"
import { StereoS16leDownmixer, int16ToBuffer } from "../pcm.ts"
import { type AudioDevice, BLACKHOLE_INSTALL_COMMAND, isBlackHole, type RunHelper, listAudioDevices } from "./helper.ts"

export interface VirtualMicConfig {
  micUid?: string
  outUid?: string
}

export type VirtualMicState = "off" | "starting" | "running" | "error"

export interface VirtualMicStatus {
  state: VirtualMicState
  config: VirtualMicConfig
  message?: string
  installCommand?: string
}

export interface VirtualMicDeps {
  helper: string
  run: RunHelper
  spawnFn?: typeof spawn
}

/**
 * The call app's microphone is the virtual device, so the helper keeps feeding it the user's real microphone
 * and mixes whatever speech is written to it on top.
 */
export class VirtualMic {
  private config: VirtualMicConfig = {}
  private child?: ChildProcess
  private state: VirtualMicState = "off"
  private message?: string
  private downmix = new StereoS16leDownmixer()
  private stoppedByUs = false

  constructor(private readonly deps: VirtualMicDeps) {}

  get status(): VirtualMicStatus {
    return {
      state: this.state,
      config: this.config,
      message: this.message,
      installCommand: this.message?.includes("BlackHole") ? BLACKHOLE_INSTALL_COMMAND : undefined,
    }
  }

  configure(change: VirtualMicConfig): void {
    const before = JSON.stringify(this.config)
    this.config = { ...this.config, ...change }
    if (this.child && JSON.stringify(this.config) !== before) this.stop()
  }

  async start(): Promise<VirtualMicStatus> {
    if (this.child) return this.status
    const devices = await listAudioDevices(this.deps.run).catch(() => [] as AudioDevice[])
    const outUid = this.config.outUid ?? devices.find(isBlackHole)?.uid
    if (!outUid) return this.fail("需要安装 BlackHole")
    const micUid = this.config.micUid
    if (!micUid) return this.fail("还没有选麦克风")

    this.stoppedByUs = false
    this.state = "starting"
    this.message = undefined
    const child = (this.deps.spawnFn ?? spawn)(this.deps.helper, ["mix", "--mic", micUid, "--out", outUid], { stdio: ["pipe", "ignore", "pipe"] })
    this.child = child
    const lines: string[] = []
    child.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n").filter(Boolean)) {
        lines.push(line)
        if (line === "mixing") this.state = "running"
      }
    })
    child.stdin?.on("error", () => {})
    child.once("error", (error) => this.ended(child, `无法启动 mac-tap：${error.message}`))
    child.once("close", (code) => {
      const reason = lines.filter((line) => line.startsWith("error:")).pop()?.replace(/^error:\s*/, "")
      this.ended(child, reason ?? (this.stoppedByUs ? undefined : `mac-tap 退出（${code}）`))
    })
    return this.status
  }

  /** Stereo 48 kHz s16le, the format the speak service already has. */
  write(stereo: Buffer): boolean {
    const stdin = this.child?.stdin
    if (!stdin || stdin.destroyed) return false
    stdin.write(int16ToBuffer(this.downmix.push(stereo)))
    return true
  }

  stop(): void {
    this.stoppedByUs = true
    const child = this.child
    if (!child) return
    child.stdin?.end()
    child.kill("SIGTERM")
  }

  killNow(): void {
    this.stop()
  }

  private fail(message: string): VirtualMicStatus {
    this.state = "error"
    this.message = message
    return this.status
  }

  private ended(child: ChildProcess, message?: string): void {
    if (this.child !== child) return
    this.child = undefined
    this.state = message ? "error" : "off"
    this.message = message
    this.downmix = new StereoS16leDownmixer()
  }
}
