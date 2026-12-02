import type { SecretReader } from "./secrets.ts"
import type { GateSummary } from "./stt-session.ts"
import { PAGE_FIELDS, readingOf } from "./stt-session.ts"
import { BatchError, type UtteranceCall, utteranceCall, wavOf } from "./stt/batch/index.ts"
import { PROVIDERS, providerStatuses } from "./stt/registry.ts"
import { type ProviderId, STT_SAMPLE_RATE } from "./stt/types.ts"
import type { ServerMessage, TranscriptEntry } from "./types.ts"
import { UTTERANCE_GATE, type Utterance, UtteranceSegmenter } from "./utterance-segmenter.ts"

export const MAX_CONCURRENT_REQUESTS = 2
/** How long ending a recording waits for the utterances still being recognised. */
export const STOP_WAIT_MS = 15_000
export const UTTERANCE_ID_PREFIX = "me-u"

export interface UtteranceSessionConfig {
  provider: ProviderId
  topic?: string
  keyterms: string[]
  translate: boolean
}

export interface UtteranceSessionDependencies {
  secrets: SecretReader
  send(message: ServerMessage): void
  /** Replaced in tests. */
  call?: (provider: ProviderId, secrets: SecretReader, config: UtteranceSessionConfig) => UtteranceCall | undefined
  now?(): number
}

/** The user's microphone recognised one utterance at a time, with the provider's non-realtime API instead of a stream. */
export class UtteranceSession {
  readonly entries: TranscriptEntry[] = []
  private readonly segmenter: UtteranceSegmenter
  private call?: UtteranceCall
  private pushedSamples = 0
  private sentSamples = 0
  private readonly queue: { utterance: Utterance; detectedAt: number }[] = []
  private readonly inFlight = new Set<Promise<void>>()
  private running = 0
  private stopping = false
  private closed = false
  private fatalMessage?: string

  constructor(
    readonly config: UtteranceSessionConfig,
    private readonly deps: UtteranceSessionDependencies,
  ) {
    this.segmenter = new UtteranceSegmenter({
      onStart: (index, startSample) => this.onStart(index, startSample),
      onUtterance: (utterance) => this.onUtterance(utterance),
    })
  }

  get gateSummary(): GateSummary {
    return { receivedSeconds: this.pushedSamples / STT_SAMPLE_RATE, sentSeconds: this.sentSamples / STT_SAMPLE_RATE }
  }

  start(): void {
    const { provider } = this.config
    this.call = (this.deps.call ?? utteranceCall)(provider, this.deps.secrets, this.config)
    if (!this.call) {
      const keyName = providerStatuses(this.deps.secrets).find((candidate) => candidate.id === provider)?.keyName ?? PROVIDERS[provider].keyName
      this.deps.send({ type: "stt_status", speaker: "me", provider, state: "unconfigured", message: `未配置：在 .env.local 里填 ${keyName}` })
      return
    }
    this.deps.send({ type: "stt_status", speaker: "me", provider, state: "live" })
  }

  push(samples: Int16Array): void {
    this.pushedSamples += samples.length
    if (this.call && !this.stopping && !this.fatalMessage) this.segmenter.push(samples)
  }

  async stop(): Promise<TranscriptEntry[]> {
    this.segmenter.flush()
    this.stopping = true
    const timer = new Promise((resolve) => setTimeout(resolve, STOP_WAIT_MS).unref())
    await Promise.race([Promise.all(this.inFlight), timer])
    this.closed = true
    return this.entries
  }

  abort(): void {
    this.stopping = this.closed = true
    this.queue.length = 0
  }

  upsert(patch: Partial<TranscriptEntry> & { id: string }): void {
    const entry = this.entries.find((candidate) => candidate.id === patch.id)
    if (!entry) return
    for (const field of PAGE_FIELDS) if (field in patch) Object.assign(entry, { [field]: patch[field] })
  }

  private idOf(index: number): string {
    return `${UTTERANCE_ID_PREFIX}${index}`
  }

  private onStart(index: number, startSample: number): void {
    if (!this.closed) this.deps.send({ type: "utterance_pending", id: this.idOf(index), startMs: samplesToMs(startSample) })
  }

  private onUtterance(utterance: Utterance): void {
    this.sentSamples += utterance.pcm.length
    this.queue.push({ utterance, detectedAt: this.now() })
    this.drain()
  }

  private drain(): void {
    while (this.running < MAX_CONCURRENT_REQUESTS && this.queue.length) {
      const item = this.queue.shift()!
      this.running++
      const task = this.recognise(item.utterance, item.detectedAt).finally(() => {
        this.running--
        this.inFlight.delete(task)
        this.drain()
      })
      this.inFlight.add(task)
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private async recognise(utterance: Utterance, detectedAt: number): Promise<void> {
    const id = this.idOf(utterance.index)
    if (this.fatalMessage) return this.deps.send({ type: "utterance_error", id, message: this.fatalMessage })
    try {
      const { text, translation } = await this.call!(wavOf(utterance.pcm))
      if (this.closed) return
      if (!text) return this.deps.send({ type: "utterance_discard", id })
      const entry: TranscriptEntry = {
        id,
        speaker: "me",
        source: "stt",
        provider: this.config.provider,
        text,
        reading: readingOf(text),
        startMs: samplesToMs(utterance.startSample),
        endMs: samplesToMs(utterance.endSample),
        timing: "estimated",
        finalMs: Math.max(0, this.now() - detectedAt + (utterance.forced ? 0 : UTTERANCE_GATE.hangoverMs)),
        ...(translation ? { translation } : {}),
      }
      this.entries.push(entry)
      this.deps.send({ type: "final", entry })
    } catch (error) {
      this.report(id, error)
    }
  }

  private report(id: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    const fatal = error instanceof BatchError && error.fatal
    console.error(`[mic utterance ${id}] ${message}`)
    this.deps.send({ type: "utterance_error", id, message })
    this.deps.send({ type: "log", line: `逐句识别失败（${id}）：${message}` })
    if (fatal && !this.fatalMessage) {
      this.fatalMessage = message
      this.deps.send({ type: "stt_status", speaker: "me", provider: this.config.provider, state: "error", message })
      this.deps.send({ type: "stt_error", speaker: "me", message, fatal: true })
    }
  }
}

function samplesToMs(samples: number): number {
  return (samples * 1000) / STT_SAMPLE_RATE
}
