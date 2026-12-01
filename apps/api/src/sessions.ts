import { AndroidCapture } from "./android-capture.ts"
import type { Capture } from "./capture.ts"
import { FRAME_SAMPLES } from "./capture.ts"
import { int16ToBuffer } from "./pcm.ts"
import { SCRCPY_AUDIO_SOURCES } from "./scrcpy.ts"
import { ToneCapture } from "./test-tone.ts"
import { locateAdb, locateScrcpy } from "./tools.ts"
import { type BackendSourceId, SAMPLE_RATE, type ServerMessage } from "./types.ts"

const STALL_MS = 250
const MAX_BUFFERED_BYTES = 1024 * 1024

export interface SessionSink {
  sendJson(message: ServerMessage): void
  sendPcm(data: Buffer): void
  bufferedBytes(): number
  close(): void
}

export class CaptureSession {
  private capture?: Capture
  private statsTimer?: NodeJS.Timeout
  private ended = false
  private startedAt = Date.now()
  private totalBytes = 0
  private bytesThisSecond = 0
  private stalls = 0
  private lastFrameAt = 0
  private droppedFrames = 0

  constructor(
    private readonly source: BackendSourceId,
    private readonly serial: string | undefined,
    private readonly sink: SessionSink,
  ) {}

  async start(): Promise<void> {
    this.status("starting")
    try {
      this.capture = await this.createCapture()
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error), [])
      return
    }
    if (this.ended) return
    this.statsTimer = setInterval(() => this.sendStats(), 1000)
    await this.capture.start({
      onPcm: (samples) => this.forward(samples),
      onLog: (line) => {
        console.log(`[${this.source}] ${line}`)
        if (!this.ended) this.sink.sendJson({ type: "log", line })
      },
      onError: (message, details) => this.fail(message, details),
      onStreaming: () => {
        this.startedAt = Date.now()
        this.status("streaming")
      },
    })
  }

  private async createCapture(): Promise<Capture> {
    if (this.source === "test-tone") return new ToneCapture()

    const { info: adbInfo, adb } = await locateAdb()
    if (!adb) throw new Error(adbInfo.error ?? "adb 不可用")
    const scrcpy = await locateScrcpy()
    if (!scrcpy.version || !scrcpy.serverPath) throw new Error(scrcpy.info.error ?? "scrcpy 不可用")
    if (!this.serial) throw new Error("没有指定手机序列号（serial）")

    return new AndroidCapture({
      adb,
      serial: this.serial,
      serverJarPath: scrcpy.serverPath,
      serverVersion: scrcpy.version,
      source: SCRCPY_AUDIO_SOURCES[this.source],
    })
  }

  private forward(samples: Int16Array): void {
    if (this.ended) return
    const now = performance.now()
    if (this.lastFrameAt && now - this.lastFrameAt > STALL_MS + (FRAME_SAMPLES / SAMPLE_RATE) * 1000) this.stalls++
    this.lastFrameAt = now

    if (this.sink.bufferedBytes() > MAX_BUFFERED_BYTES) {
      this.droppedFrames++
      return
    }
    const data = int16ToBuffer(samples)
    this.totalBytes += data.length
    this.bytesThisSecond += data.length
    this.sink.sendPcm(data)
  }

  private status(state: "starting" | "streaming" | "stopped", reason?: string): void {
    this.sink.sendJson({ type: "status", state, source: this.source, serial: this.serial, sampleRate: SAMPLE_RATE, reason })
  }

  private sendStats(): void {
    this.sink.sendJson({
      type: "stats",
      totalBytes: this.totalBytes,
      bytesPerSec: this.bytesThisSecond,
      stalls: this.stalls + this.droppedFrames,
      uptimeMs: Date.now() - this.startedAt,
    })
    this.bytesThisSecond = 0
  }

  private fail(message: string, details: string[]): void {
    if (this.ended) return
    console.error(`[${this.source}] ${message}`, details.length ? `\n${details.join("\n")}` : "")
    this.sink.sendJson({ type: "error", message, details })
    void this.end("error")
  }

  async end(reason: string): Promise<void> {
    if (this.ended) return
    this.ended = true
    clearInterval(this.statsTimer)
    await this.capture?.stop()
    this.sink.sendJson({ type: "status", state: "stopped", source: this.source, serial: this.serial, sampleRate: SAMPLE_RATE, reason })
    this.sink.close()
  }

  endNow(): void {
    this.ended = true
    clearInterval(this.statsTimer)
    this.capture?.stopNow()
  }
}

export class SessionManager {
  private active?: CaptureSession

  async start(source: BackendSourceId, serial: string | undefined, sink: SessionSink): Promise<CaptureSession> {
    const previous = this.active
    const session = new CaptureSession(source, serial, sink)
    this.active = session
    await previous?.end("replaced")
    if (this.active === session) await session.start()
    return session
  }

  release(session: CaptureSession): void {
    if (this.active === session) this.active = undefined
  }

  endAllNow(): void {
    this.active?.endNow()
    this.active = undefined
  }
}
