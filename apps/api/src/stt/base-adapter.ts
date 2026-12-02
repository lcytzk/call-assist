import WebSocket from "ws"
import { type ProviderSettings, STT_SAMPLE_RATE, type SttEvent, type SttStartOptions, type SttStream } from "./types.ts"

const MAX_QUEUED_SECONDS = 30
const MAX_CONSECUTIVE_FAILURES = 8
const BACKOFF_MS = [500, 1000, 2000, 4000, 5000]
const HANDSHAKE_TIMEOUT_MS = 10_000
const KEEPALIVE_SILENCE_SAMPLES = 1600

type Verdict = "fatal" | "retry"

export interface FailureInfo {
  message: string
  verdict: Verdict
  /** Wait at least this long before trying again (rate limits). */
  minDelayMs?: number
}

interface QueuedChunk {
  start: number
  data: Int16Array
}

/**
 * The part every provider shares: one WebSocket that is kept alive. Audio is cut into chunks and
 * queued until the provider says it is ready, a dropped or expired connection is reopened
 * without losing the stream's timeline, and what the provider says about a failure is passed on verbatim.
 */
export abstract class WsStreamAdapter implements SttStream {
  reconnects = 0

  protected ws?: WebSocket
  protected ready = false
  protected stopping = false
  /** Position, in samples of the whole stream, of the first sample sent on the current connection. */
  protected baseSamples = 0
  protected abstract readonly chunkSamples: number
  protected readonly flushTimeoutMs: number = 3000
  /** Replace the connection after this long, if the provider limits a session. */
  protected readonly maxConnectionMs?: number

  private queue: QueuedChunk[] = []
  private accumulator: Int16Array[] = []
  private accumulatedSamples = 0
  private pushedSamples = 0
  private sentSamples = 0
  private failures = 0
  private reconnectTimer?: NodeJS.Timeout
  private rotateTimer?: NodeJS.Timeout
  private connectedAt = 0
  private rotating = false
  private flushWaiter?: () => void
  private closedWaiter?: () => void
  private fatal = false
  private providerNote?: string
  private stopped = false

  constructor(
    protected readonly options: SttStartOptions,
    protected readonly emitEvent: (event: SttEvent) => void,
    protected readonly settings: ProviderSettings,
  ) {}

  protected abstract url(): string
  protected abstract headers(): Record<string, string>
  /** Sends the provider's configuration; call `markReady()` when audio may follow. */
  protected abstract onOpen(ws: WebSocket): void
  protected abstract encodeAudio(pcm: Int16Array): string | Buffer
  protected abstract onMessage(text: string): void
  /** Asks the provider for its last results. Return true when something will arrive (then call `flushed()`). */
  protected abstract sendFinish(ws: WebSocket): boolean
  protected classifyHandshake(status: number, body: string): FailureInfo {
    const message = `${status}${body ? ` ${body}` : ""}`
    return { message: `连接被拒绝：${message}`, verdict: status === 401 || status === 403 || (status >= 400 && status < 500 && status !== 429 && status !== 408) ? "fatal" : "retry", minDelayMs: status === 429 ? 3000 : undefined }
  }
  protected canRotateNow(): boolean {
    return true
  }

  open(): this {
    this.connect()
    return this
  }

  protected now(): number {
    return Date.now()
  }

  protected emit(event: SttEvent): void {
    this.emitEvent(event)
  }

  /** Milliseconds of audio sent so far, a stand-in for "now" on the stream's timeline. */
  protected streamNowMs(): number {
    return (this.sentSamples * 1000) / STT_SAMPLE_RATE
  }

  protected samplesToMs(samples: number): number {
    return (samples * 1000) / STT_SAMPLE_RATE
  }

  protected get baseMs(): number {
    return this.samplesToMs(this.baseSamples)
  }

  push(pcm: Int16Array): void {
    if (this.stopping || this.stopped) return
    this.accumulator.push(pcm)
    this.accumulatedSamples += pcm.length
    this.pushedSamples += pcm.length
    if (this.accumulatedSamples >= this.chunkSamples) this.cutChunks(false)
    this.pump()
  }

  /** For providers without a keepalive message, a short block of silence counts as client activity. */
  keepAlive(): number {
    if (!this.ready || this.stopping || this.stopped) return 0
    this.push(new Int16Array(KEEPALIVE_SILENCE_SAMPLES))
    return KEEPALIVE_SILENCE_SAMPLES
  }

  protected sendIfOpen(data: string): boolean {
    const ws = this.ws
    if (!this.ready || !ws || ws.readyState !== WebSocket.OPEN) return false
    ws.send(data)
    return true
  }

  private cutChunks(includeRemainder: boolean): void {
    if (!this.accumulatedSamples) return
    const merged = new Int16Array(this.accumulatedSamples)
    let offset = 0
    for (const part of this.accumulator) {
      merged.set(part, offset)
      offset += part.length
    }
    let start = this.pushedSamples - merged.length
    let position = 0
    while (merged.length - position >= this.chunkSamples) {
      this.queue.push({ start, data: merged.slice(position, position + this.chunkSamples) })
      position += this.chunkSamples
      start += this.chunkSamples
    }
    const rest = merged.slice(position)
    if (includeRemainder && rest.length) {
      this.queue.push({ start, data: rest })
      this.accumulator = []
      this.accumulatedSamples = 0
    } else {
      this.accumulator = rest.length ? [rest] : []
      this.accumulatedSamples = rest.length
    }
    let queued = this.queue.reduce((sum, chunk) => sum + chunk.data.length, 0)
    while (queued > MAX_QUEUED_SECONDS * STT_SAMPLE_RATE && this.queue.length > 1) queued -= this.queue.shift()!.data.length
  }

  private pump(): void {
    const ws = this.ws
    if (!this.ready || !ws || ws.readyState !== WebSocket.OPEN) return
    while (this.queue.length) {
      const chunk = this.queue.shift()!
      this.sentSamples = chunk.start + chunk.data.length
      ws.send(this.encodeAudio(chunk.data))
    }
  }

  protected markReady(): void {
    if (this.ready || !this.ws) return
    this.ready = true
    this.failures = 0
    this.connectedAt = this.now()
    const firstUnsent = this.queue[0]?.start ?? this.pushedSamples - this.accumulatedSamples
    this.baseSamples = firstUnsent
    this.emit({ type: "status", state: "live" })
    this.pump()
    this.armRotation()
  }

  /** The adapter calls this when the provider has sent everything for the end of the stream. */
  protected flushed(): void {
    this.flushWaiter?.()
  }

  private armRotation(): void {
    clearInterval(this.rotateTimer)
    if (!this.maxConnectionMs) return
    this.rotateTimer = setInterval(() => {
      const age = this.now() - this.connectedAt
      const limit = this.maxConnectionMs!
      if (age > limit - 60_000 && (this.canRotateNow() || age > limit - 20_000)) void this.rotate()
    }, 1000)
  }

  private async rotate(): Promise<void> {
    if (this.rotating || this.stopping || !this.ws) return
    this.rotating = true
    clearInterval(this.rotateTimer)
    const ws = this.ws
    this.ws = undefined
    this.ready = false
    await this.finishConnection(ws)
    this.rotating = false
    if (!this.stopping) this.connect()
  }

  /** Expected end of a session (a provider's time limit): reconnect without calling it a failure. */
  protected renewConnection(): void {
    void this.rotate()
  }

  private async finishConnection(ws: WebSocket): Promise<void> {
    const waiting = new Promise<void>((resolve) => {
      this.flushWaiter = resolve
      ws.once("close", () => resolve())
      setTimeout(resolve, this.settings.flushTimeoutMs ?? this.flushTimeoutMs)
    })
    if (ws.readyState === WebSocket.OPEN) {
      try {
        if (!this.sendFinish(ws)) this.flushWaiter?.()
      } catch {
        this.flushWaiter?.()
      }
      await waiting
    }
    this.flushWaiter = undefined
    ws.removeAllListeners()
    ws.on("error", () => {})
    ws.close()
  }

  private connect(): void {
    if (this.stopping || this.fatal) return
    this.emit({ type: "status", state: this.failures || this.reconnects ? "reconnecting" : "connecting" })
    let ws: WebSocket
    try {
      ws = new WebSocket(this.url(), { headers: this.headers(), handshakeTimeout: HANDSHAKE_TIMEOUT_MS })
    } catch (error) {
      this.fail(undefined, { message: error instanceof Error ? error.message : String(error), verdict: "fatal" })
      return
    }
    this.ws = ws
    this.ready = false
    this.providerNote = undefined
    ws.on("open", () => {
      if (this.ws !== ws) return
      try {
        this.onOpen(ws)
      } catch (error) {
        this.fail(ws, { message: error instanceof Error ? error.message : String(error), verdict: "retry" })
      }
    })
    ws.on("message", (data: WebSocket.RawData) => {
      try {
        this.onMessage(data.toString())
      } catch (error) {
        this.emit({ type: "error", message: `无法处理识别服务的消息：${error instanceof Error ? error.message : String(error)}`, fatal: false, receivedAt: this.now() })
      }
    })
    ws.on("unexpected-response", (_request, response) => {
      const chunks: Buffer[] = []
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      const finish = () => {
        const body = Buffer.concat(chunks).toString("utf8").slice(0, 500).trim()
        this.fail(ws, this.classifyHandshake(response.statusCode ?? 0, body))
        ws.terminate()
      }
      response.on("end", finish)
      response.on("error", finish)
    })
    ws.on("error", (error: Error) => {
      if (this.ws === ws) this.fail(ws, { message: error.message, verdict: "retry" })
    })
    ws.on("close", (code: number, reason: Buffer) => {
      this.closedWaiter?.()
      if (this.ws !== ws) return
      if (this.stopping) return
      const dropped = `连接断开（${code}${reason.length ? ` ${reason.toString()}` : ""}）`
      this.fail(ws, { message: this.providerNote ? `${this.providerNote}（随后${dropped}）` : dropped, verdict: "retry" })
    })
  }

  /** A failed or lost connection: tell the page, then try again unless the failure cannot get better. */
  protected fail(ws: WebSocket | undefined, info: FailureInfo): void {
    if (ws && this.ws !== ws) return
    this.ws = undefined
    this.ready = false
    clearInterval(this.rotateTimer)
    ws?.removeAllListeners()
    ws?.on("error", () => {})
    try {
      ws?.terminate()
    } catch {
      /* already closed */
    }
    if (this.stopping) return
    this.failures++
    const exhausted = this.failures > MAX_CONSECUTIVE_FAILURES
    const fatal = info.verdict === "fatal" || exhausted
    this.emit({ type: "error", message: exhausted && info.verdict !== "fatal" ? `${info.message}（连续 ${this.failures - 1} 次重连失败，已放弃）` : info.message, fatal, receivedAt: this.now() })
    if (fatal) {
      this.fatal = true
      this.emit({ type: "status", state: "closed", reason: info.message })
      return
    }
    this.reconnects++
    this.emit({ type: "reconnect", count: this.reconnects, reason: info.message })
    const backoff = this.settings.backoffMs ?? BACKOFF_MS
    const rateLimit = this.settings.backoffMs ? 0 : (info.minDelayMs ?? 0)
    const delay = Math.max(rateLimit, backoff[Math.min(this.failures - 1, backoff.length - 1)])
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => this.connect(), delay)
  }

  /** A provider-reported error: shown verbatim; `retry` also drops the connection and starts over. */
  protected providerError(message: string, verdict: "fatal" | "retry" | "show", minDelayMs?: number): void {
    if (verdict === "show") {
      this.providerNote = message
      this.emit({ type: "error", message, fatal: false, receivedAt: this.now() })
      return
    }
    this.fail(this.ws, { message, verdict, minDelayMs })
  }

  async stop(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    clearTimeout(this.reconnectTimer)
    clearInterval(this.rotateTimer)
    this.cutChunks(true)
    const ws = this.ws
    if (ws && this.ready) {
      this.pump()
      await this.finishConnection(ws)
    } else if (ws) {
      ws.removeAllListeners()
      ws.on("error", () => {})
      ws.terminate()
    }
    this.ws = undefined
    this.stopped = true
    this.emit({ type: "status", state: "closed" })
  }
}
