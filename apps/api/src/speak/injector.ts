import type { InjectTransport } from "./inject-transport.ts"
import { MicFeed } from "./mic-feed.ts"
import { PACKET_MS, type PacketFramer } from "./opus-framing.ts"
import type { InjectionStatus, InjectStrategy } from "./types.ts"

export type { InjectionState, InjectionStatus, InjectStrategy } from "./types.ts"

export interface Played {
  durationMs: number
  /** From the request until its first packet was sent, which includes opening the session when it was closed. */
  startMs: number
}

export class NotActiveError extends Error {
  constructor() {
    super("没有在注入")
  }
}

interface Item {
  packets: Buffer[]
  sent: number
  queuedAt: number
  started: (played: Played) => void
  failed: (error: Error) => void
}

const RETRY_AFTER_MS = 3000
const TAIL_PACKETS = 15

/**
 * Feeds a real-time paced stream to the phone while injection is wanted: speech when there is some, silence otherwise,
 * so the phone's microphone input never stalls. Sentences queue in the order given.
 * With the Mac's microphone wanted in the call (`setMic`), its audio takes the place of the silence, except while speech is sent.
 */
export class CallInjector {
  private active = false
  private strategy: InjectStrategy = "keep-open"
  private transport?: InjectTransport
  private opening?: Promise<void>
  private readonly queue: Item[] = []
  private timer?: NodeJS.Timeout
  private nextAt = 0
  private idlePackets = 0
  private error?: string
  private failedAt = 0

  constructor(
    private readonly createTransport: () => InjectTransport,
    private readonly framer: PacketFramer,
    /** Encodes the microphone; apart from `framer` so the two voices do not share encoder state. */
    private readonly micFramer?: PacketFramer,
  ) {}

  private readonly mic = new MicFeed()

  /** The microphone goes into the call while it is on and not muted. */
  setMic(on: boolean, muted: boolean): void {
    this.mic.enabled = on && !muted && Boolean(this.micFramer)
    if (!this.mic.enabled) this.mic.clear()
  }

  pushMic(pcm16k: Buffer): void {
    this.mic.push(pcm16k)
  }

  get status(): InjectionStatus {
    if (!this.active) return { state: "off" }
    if (this.error) return { state: "error", message: this.error }
    if (!this.transport) return { state: "ready" }
    return { state: this.queue.length ? "sending" : "registered" }
  }

  setStrategy(strategy: InjectStrategy): void {
    if (strategy === this.strategy) return
    this.strategy = strategy
    void this.closeSession()
    this.ensure()
  }

  /** Whether injection is wanted now; also the retry hook, so it is safe to call on every poll. */
  setActive(active: boolean): void {
    if (!active) {
      this.active = false
      this.error = undefined
      this.failQueue(new NotActiveError())
      void this.closeSession()
      return
    }
    this.active = true
    this.ensure()
  }

  play(pcm: Buffer): Promise<Played> {
    if (!this.active) return Promise.reject(new NotActiveError())
    const packets = this.framer.encode(pcm)
    const played = new Promise<Played>((started, failed) => this.queue.push({ packets, sent: 0, queuedAt: Date.now(), started, failed }))
    if (!this.transport) this.open()
    return played
  }

  /** Synchronous, for the process's own exit. */
  closeNow(): void {
    this.transport?.closeNow?.()
  }

  private ensure(): void {
    if (this.strategy !== "keep-open" || this.transport || this.opening) return
    if (this.error && Date.now() - this.failedAt < RETRY_AFTER_MS) return
    this.open()
  }

  private open(): void {
    if (this.opening || this.transport) return
    let transport: InjectTransport
    try {
      transport = this.createTransport()
    } catch (error) {
      return this.lose((error as Error).message)
    }
    this.error = undefined
    const opening = transport
      .open((reason) => {
        if (this.transport === transport) this.lose(reason)
      })
      .then(() => {
        if (this.opening !== opening) return void transport.close()
        this.transport = transport
        this.opening = undefined
        this.idlePackets = 0
        this.nextAt = Date.now()
        this.tick()
      })
      .catch((error: Error) => {
        if (this.opening !== opening) return
        this.opening = undefined
        void transport.close()
        this.lose(error.message)
      })
    this.opening = opening
  }

  private lose(message: string): void {
    this.error = message
    this.failedAt = Date.now()
    this.failQueue(new Error(message))
    void this.closeSession()
  }

  private async closeSession(): Promise<void> {
    clearTimeout(this.timer)
    const transport = this.transport
    this.transport = undefined
    this.opening = undefined
    await transport?.close()
  }

  private failQueue(error: Error): void {
    for (const item of this.queue.splice(0)) item.failed(error)
  }

  private tick(): void {
    const transport = this.transport
    if (!transport) return
    const item = this.queue[0]
    if (item) {
      this.idlePackets = 0
      if (item.sent === 0) item.started({ durationMs: item.packets.length * PACKET_MS, startMs: Date.now() - item.queuedAt })
      transport.send(item.packets[item.sent++])
      if (item.sent === item.packets.length) this.queue.shift()
      this.mic.skip()
      if (!this.queue.length) this.mic.clear()
    } else {
      const voice = this.mic.take()
      transport.send(voice && this.micFramer ? this.micFramer.encode(voice)[0] : this.framer.silence)
      if (this.strategy === "per-utterance" && ++this.idlePackets >= TAIL_PACKETS) return void this.closeSession()
    }
    this.nextAt += PACKET_MS
    const late = Date.now() - this.nextAt
    if (late > 5 * PACKET_MS) this.nextAt += late
    this.timer = setTimeout(() => this.tick(), Math.max(0, this.nextAt - Date.now()))
  }
}
