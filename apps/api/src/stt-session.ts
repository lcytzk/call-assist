import { Decimator48to16 } from "./downsample.ts"
import { analyzerReady, initAnalyzer, readJapanese } from "./kana/index.ts"
import type { Reading } from "./kana/types.ts"
import type { SecretReader } from "./secrets.ts"
import { SpeechGate, type GateRun, type SpeechGateOptions } from "./speech-gate.ts"
import { PROVIDERS, providerStatuses, startProvider } from "./stt/registry.ts"
import { type Language, type ProviderId, STT_SAMPLE_RATE, type SttEvent, type SttStream } from "./stt/types.ts"
import type { ServerMessage, TranscriptEntry } from "./types.ts"
import { segmentLatency, type SpeechSpan } from "./utterance-metrics.ts"

export interface SttSessionConfig {
  provider?: ProviderId
  topic?: string
  keyterms: string[]
  translate: boolean
  speaker?: "other" | "me"
  /** What is spoken on this channel; Japanese unless the user speaks Chinese to have it said in Japanese. */
  language?: Language
  /** Input PCM rate pushed to `push()`; 48 kHz is decimated to 16 kHz, 16 kHz is forwarded as-is. */
  sampleRate?: 48000 | 16000
  idPrefix?: string
  /** Sends the recogniser audio only around speech; it is billed by the time streamed. */
  gate?: SpeechGateOptions
}

/** Below the shortest idle timeout of any provider (ElevenLabs closes after 15 s). */
export const KEEPALIVE_INTERVAL_MS = 5000

interface TimelineSegment {
  streamMs: number
  realMs: number
}

export interface GateSummary {
  receivedSeconds: number
  sentSeconds: number
}

export interface SttSessionDependencies {
  secrets: SecretReader
  send(message: ServerMessage): void
  spans(): readonly SpeechSpan[]
  /** Replaced in tests. */
  start?: typeof startProvider
}

export function readingOf(text: string): Reading | undefined {
  try {
    if (!analyzerReady()) initAnalyzer()
    return readJapanese(text)
  } catch (error) {
    console.error("kana reading failed:", error)
    return undefined
  }
}

export const PAGE_FIELDS = ["speaker", "source", "kind", "text", "reading", "zh", "heard", "reply", "replyMs", "zhMs", "replyError", "startMs", "endMs", "timing", "translation", "said", "fromZh", "engine"] as const

/** One recording's speech recognition: the provider stream, and the entries that come out of it. */
export class SttSession {
  readonly entries: TranscriptEntry[] = []
  private stream?: SttStream
  private readonly decimator = new Decimator48to16()
  private firstPartialAt?: number
  private readonly finalReceivedAt = new Map<number, number>()
  private pushedSamples = 0
  private forwardedSamples = 0
  private forwardedEnd?: number
  private readonly gate?: SpeechGate
  private readonly segments: TimelineSegment[] = []
  private keepAliveTimer?: NodeJS.Timeout
  private fatal = false

  constructor(
    readonly config: SttSessionConfig,
    private readonly deps: SttSessionDependencies,
  ) {
    if (config.gate) this.gate = new SpeechGate(config.gate)
  }

  get reconnects(): number {
    return this.stream?.reconnects ?? 0
  }

  private get language(): Language {
    return this.config.language ?? "ja"
  }

  private get speaker(): "other" | "me" {
    return this.config.speaker ?? "other"
  }

  private entryId(segmentId: number): string {
    return `${this.config.idPrefix ?? "s"}${segmentId}`
  }

  private tagSpeaker<T extends object>(message: T): T & { speaker?: "other" | "me" } {
    return this.speaker === "me" ? { ...message, speaker: "me" } : message
  }

  /** Audio received so far: the call's real timeline, whatever was held back from the provider. */
  get streamMs(): number {
    return samplesToMs(this.pushedSamples)
  }

  /** What was and was not sent to the provider; undefined when nothing is held back. */
  get gateSummary(): GateSummary | undefined {
    return this.gate && { receivedSeconds: this.pushedSamples / STT_SAMPLE_RATE, sentSeconds: this.forwardedSamples / STT_SAMPLE_RATE }
  }

  start(): void {
    const { provider } = this.config
    if (!provider) return this.deps.send(this.tagSpeaker({ type: "stt_status", state: "off" }))
    const start = this.deps.start ?? startProvider
    const stream = start(
      provider,
      { sampleRate: STT_SAMPLE_RATE, language: this.language, keyterms: this.config.keyterms, topic: this.config.topic, translate: this.config.translate && provider === "soniox" },
      (event) => this.onEvent(event),
      this.deps.secrets,
    )
    if (!stream) {
      const status = providerStatuses(this.deps.secrets).find((candidate) => candidate.id === provider)
      this.deps.send(this.tagSpeaker({ type: "stt_status", provider, state: "unconfigured", message: `未配置：在 .env.local 里填 ${status?.keyName ?? PROVIDERS[provider].keyName}` }))
      return
    }
    this.stream = stream
    if (this.gate) {
      this.keepAliveTimer = setInterval(() => this.keepAlive(), KEEPALIVE_INTERVAL_MS)
      this.keepAliveTimer.unref()
    }
  }

  private keepAlive(): void {
    if (this.gate?.sending || this.fatal) return
    this.forwardedSamples += this.stream?.keepAlive?.() ?? 0
  }

  /** Post-gain 48 kHz mono (or 16 kHz when `sampleRate: 16000`), the same timeline the recording gets. */
  push(samplesIn: Int16Array): void {
    const samples = this.config.sampleRate === 16000 ? samplesIn : this.decimator.push(samplesIn)
    this.pushedSamples += samples.length
    if (!this.gate) return this.forward(samples)
    for (const run of this.gate.push(samples)) this.forwardRun(run)
  }

  private forwardRun(run: GateRun): void {
    if (run.startSample !== this.forwardedEnd) this.segments.push({ streamMs: samplesToMs(this.forwardedSamples), realMs: samplesToMs(run.startSample) })
    this.forwardedEnd = run.startSample + run.pcm.length
    this.forward(run.pcm)
  }

  private forward(samples: Int16Array): void {
    this.forwardedSamples += samples.length
    if (!this.fatal) this.stream?.push(samples)
  }

  /** Provider times count only what was sent; entries belong on the call's real timeline. */
  private realMs(streamMs: number): number {
    if (!this.gate) return streamMs
    const segment = [...this.segments].reverse().find((candidate) => candidate.streamMs <= streamMs)
    return segment ? segment.realMs + streamMs - segment.streamMs : streamMs
  }

  async stop(): Promise<TranscriptEntry[]> {
    clearInterval(this.keepAliveTimer)
    await this.stream?.stop()
    this.stream = undefined
    return this.entries
  }

  abort(): void {
    clearInterval(this.keepAliveTimer)
    void this.stream?.stop()
    this.stream = undefined
  }

  /** The page adds its own turns and the model's answers; ids from the page are taken as given. */
  upsert(patch: Partial<TranscriptEntry> & { id: string }): void {
    let entry = this.entries.find((candidate) => candidate.id === patch.id)
    if (!entry) {
      const now = this.streamMs
      entry = { id: patch.id, speaker: "other", source: "manual", text: "", startMs: now, endMs: now, timing: "manual" }
      this.entries.push(entry)
    }
    for (const field of PAGE_FIELDS) if (field in patch) Object.assign(entry, { [field]: patch[field] })
  }

  private onEvent(event: SttEvent): void {
    const { provider } = this.config
    switch (event.type) {
      case "partial":
        this.firstPartialAt ??= event.receivedAt
        this.deps.send(this.tagSpeaker({ type: "partial", text: event.text }))
        return
      case "final": {
        const latency = segmentLatency(this.firstPartialAt, event.receivedAt, this.deps.spans())
        this.firstPartialAt = undefined
        this.finalReceivedAt.set(event.segmentId, event.receivedAt)
        if (this.finalReceivedAt.size > 100) this.finalReceivedAt.delete(this.finalReceivedAt.keys().next().value!)
        const entry: TranscriptEntry = {
          id: this.entryId(event.segmentId),
          speaker: this.speaker,
          source: "stt",
          provider,
          text: event.text,
          reading: this.language === "ja" ? readingOf(event.text) : undefined,
          ...(this.language === "zh" ? { lang: "zh" as const } : {}),
          startMs: this.realMs(event.startMs),
          endMs: this.realMs(event.endMs),
          timing: event.timing,
          ...latency,
        }
        this.entries.push(entry)
        this.deps.send({ type: "final", entry })
        return
      }
      case "timing":
        return this.patch(this.entryId(event.segmentId), { startMs: this.realMs(event.startMs), endMs: this.realMs(event.endMs), timing: "provider" })
      case "translation": {
        const finalAt = this.finalReceivedAt.get(event.segmentId)
        const zhMs = finalAt !== undefined ? Math.max(0, Date.now() - finalAt) : undefined
        return this.patch(this.entryId(event.segmentId), zhMs !== undefined ? { translation: event.text, zhMs } : { translation: event.text })
      }
      case "status":
        return this.deps.send(this.tagSpeaker({ type: "stt_status", provider, state: event.state, message: event.reason, reconnects: this.reconnects }))
      case "reconnect":
        return this.deps.send(this.tagSpeaker({ type: "stt_status", provider, state: "reconnecting", message: event.reason, reconnects: event.count }))
      case "notice":
        return this.deps.send({ type: "log", line: event.message })
      case "error":
        if (event.fatal) {
          this.fatal = true
          this.deps.send(this.tagSpeaker({ type: "stt_status", provider, state: "error", message: event.message }))
        }
        return this.deps.send(this.tagSpeaker({ type: "stt_error", message: event.message, fatal: event.fatal }))
    }
  }

  private patch(id: string, patch: Partial<TranscriptEntry>): void {
    const entry = this.entries.find((candidate) => candidate.id === id)
    if (!entry) return
    Object.assign(entry, patch)
    this.deps.send({ type: "entry_update", id, patch })
  }
}

function samplesToMs(samples: number): number {
  return (samples * 1000) / STT_SAMPLE_RATE
}
