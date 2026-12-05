import { type ChildProcess, spawn } from "node:child_process"
import type { Capture, CaptureEvents } from "../capture.ts"
import { FRAME_SAMPLES } from "../capture.ts"
import { Rechunker } from "../pcm.ts"

const PERMISSION_HINT_MS = 4000

export interface MacAppCaptureOptions {
  helper: string
  /** Bundle id (prefix) of the app whose sound is wanted. */
  app: string
  spawnFn?: typeof spawn
  mute?: boolean
}

/** Mono 48 kHz s16le from the helper's stdout, cut into the 20 ms frames the rest of the pipeline expects. */
export class MacAppCapture implements Capture {
  private child?: ChildProcess
  private stopped = false

  constructor(private readonly options: MacAppCaptureOptions) {}

  async start(events: CaptureEvents): Promise<void> {
    const { helper, app, mute, spawnFn = spawn } = this.options
    const child = spawnFn(helper, ["tap", "--bundle", app, ...(mute ? ["--mute"] : [])], { stdio: ["pipe", "pipe", "pipe"] })
    this.child = child
    const rechunker = new Rechunker(FRAME_SAMPLES)
    let carry = Buffer.alloc(0)
    let streaming = false
    const lastLines: string[] = []
    const permissionHint = setTimeout(
      () => events.onLog("还没有声音数据：如果屏幕上弹出「系统音频录制」授权，请点允许（系统设置 → 隐私与安全性 → 屏幕与系统音频录制）"),
      PERMISSION_HINT_MS,
    )

    child.stdout?.on("data", (chunk: Buffer) => {
      const data = carry.length ? Buffer.concat([carry, chunk]) : chunk
      const whole = data.length - (data.length % 2)
      carry = Buffer.from(data.subarray(whole))
      const samples = new Int16Array(whole / 2)
      for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(i * 2)
      for (const frame of rechunker.push(samples)) events.onPcm(frame)
    })
    child.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n").filter(Boolean)) {
        lastLines.push(line)
        events.onLog(line)
        if (line === "streaming" && !streaming) {
          streaming = true
          clearTimeout(permissionHint)
          events.onStreaming()
        }
      }
    })
    child.once("error", (error) => {
      clearTimeout(permissionHint)
      if (!this.stopped) events.onError(`无法启动 mac-tap：${error.message}（在终端运行 app 目录下的 mac-tap/setup.sh）`, [])
    })
    child.once("close", (code) => {
      clearTimeout(permissionHint)
      if (this.stopped) return
      const reason = lastLines.filter((line) => line.startsWith("error:")).pop()?.replace(/^error:\s*/, "")
      events.onError(reason ?? `mac-tap 退出（${code}）`, lastLines.slice(-10))
    })
  }

  async stop(): Promise<void> {
    this.stopNow()
  }

  stopNow(): void {
    this.stopped = true
    const child = this.child
    if (!child || child.killed) return
    child.stdin?.end()
    child.kill("SIGTERM")
  }
}
