import { Decimator48to16 } from "./downsample.ts"
import { analyzerReady, initAnalyzer, readJapanese } from "./kana/index.ts"
import type { Reading } from "./kana/types.ts"
import type { SecretReader } from "./secrets.ts"
import { PROVIDERS, providerStatuses, startProvider } from "./stt/registry.ts"
import { type ProviderId, STT_SAMPLE_RATE, type SttEvent, type SttStream } from "./stt/types.ts"
import type { ServerMessage, TranscriptEntry } from "./types.ts"
import { segmentLatency, type SpeechSpan } from "./utterance-metrics.ts"

export interface SttSessionConfig {
  provider?: ProviderId
  topic?: string
  keyterms: string[]
  translate: boolean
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

const PAGE_FIELDS = ["speaker", "source", "kind", "text", "reading", "zh", "reply", "replyMs", "zhMs", "replyError", "startMs", "endMs", "timing", "translation"] as const

/** One recording's speech recognition: the provider stream, and the entries that come out of it. */
export class SttSession {
  readonly entries: TranscriptEntry[] = []
  private stream?: SttStream
  private readonly decimator = new Decimator48to16()
  private firstPartialAt?: number
  private pushedSamples = 0
  private fatal = false

  constructor(
    readonly config: SttSessionConfig,
    private readonly deps: SttSessionDependencies,
  ) {}

  get reconnects(): number {
    return this.stream?.reconnects ?? 0
  }

  get streamMs(): number {
    return (this.pushedSamples * 1000) / STT_SAMPLE_RATE
  }

  start(): void {
    const { provider } = this.config
    if (!provider) return this.deps.send({ type: "stt_status", state: "off" })
    const start = this.deps.start ?? startProvider
    const stream = start(
      provider,
      { sampleRate: STT_SAMPLE_RATE, language: "ja", keyterms: this.config.keyterms, topic: this.config.topic, translate: this.config.translate && provider === "soniox" },
      (event) => this.onEvent(event),
      this.deps.secrets,
    )
    if (!stream) {
      const status = providerStatuses(this.deps.secrets).find((candidate) => candidate.id === provider)
      this.deps.send({ type: "stt_status", provider, state: "unconfigured", message: `未配置：在 .env.local 里填 ${status?.keyName ?? PROVIDERS[provider].keyName}` })
      return
    }
    this.stream = stream
  }

  /** Post-gain 48 kHz mono, the same frames the recording gets. */
  push(samples48k: Int16Array): void {
    const samples = this.decimator.push(samples48k)
    this.pushedSamples += samples.length
    if (!this.fatal) this.stream?.push(samples)
  }

  async stop(): Promise<TranscriptEntry[]> {
    await this.stream?.stop()
    this.stream = undefined
    return this.entries
  }

  abort(): void {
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
        this.deps.send({ type: "partial", text: event.text })
        return
      case "final": {
        const latency = segmentLatency(this.firstPartialAt, event.receivedAt, this.deps.spans())
        this.firstPartialAt = undefined
        const entry: TranscriptEntry = {
          id: `s${event.segmentId}`,
          speaker: "other",
          source: "stt",
          provider,
          text: event.text,
          reading: readingOf(event.text),
          startMs: event.startMs,
          endMs: event.endMs,
          timing: event.timing,
          ...latency,
        }
        this.entries.push(entry)
        this.deps.send({ type: "final", entry })
        return
      }
      case "timing":
        return this.patch(`s${event.segmentId}`, { startMs: event.startMs, endMs: event.endMs, timing: "provider" })
      case "translation":
        return this.patch(`s${event.segmentId}`, { translation: event.text })
      case "status":
        return this.deps.send({ type: "stt_status", provider, state: event.state, message: event.reason, reconnects: this.reconnects })
      case "reconnect":
        return this.deps.send({ type: "stt_status", provider, state: "reconnecting", message: event.reason, reconnects: event.count })
      case "notice":
        return this.deps.send({ type: "log", line: event.message })
      case "error":
        if (event.fatal) {
          this.fatal = true
          this.deps.send({ type: "stt_status", provider, state: "error", message: event.message })
        }
        return this.deps.send({ type: "stt_error", message: event.message, fatal: event.fatal })
    }
  }

  private patch(id: string, patch: Partial<TranscriptEntry>): void {
    const entry = this.entries.find((candidate) => candidate.id === id)
    if (!entry) return
    Object.assign(entry, patch)
    this.deps.send({ type: "entry_update", id, patch })
  }
}
