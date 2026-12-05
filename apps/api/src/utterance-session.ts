import { Decimator48to16 } from "./downsample.ts"
import type { SecretReader } from "./secrets.ts"
import type { SpeechGateOptions } from "./speech-gate.ts"
import type { GateSummary } from "./stt-session.ts"
import { PAGE_FIELDS, readingOf } from "./stt-session.ts"
import { BatchError, type UtteranceCall, utteranceCall, wavOf } from "./stt/batch/index.ts"
import { PROVIDERS, providerStatuses } from "./stt/registry.ts"
import { type Language, type ProviderId, type RecognitionId, STT_SAMPLE_RATE } from "./stt/types.ts"
import type { ServerMessage, TranscriptEntry } from "./types.ts"
import { MAX_UTTERANCE_MS, UTTERANCE_GATE, type LongCut, type Utterance, UtteranceSegmenter } from "./utterance-segmenter.ts"

export const MAX_CONCURRENT_REQUESTS = 2
/** How long ending a recording waits for the utterances still being recognised. */
export const STOP_WAIT_MS = 15_000
export const UTTERANCE_ID_PREFIX = "me-u"
export const OTHER_UTTERANCE_ID_PREFIX = "s-u"

export interface UtteranceSessionConfig {
  provider: RecognitionId
  topic?: string
  keyterms: string[]
  translate: boolean
  speaker?: "other" | "me"
  language?: Language
  /** Input PCM rate; 48 kHz is decimated to 16 kHz. */
  sampleRate?: 48000 | 16000
}

export interface UtteranceTuning {
  pauseMs?: number
  preRollMs?: number
  maxMs?: number
  detector?: SpeechGateOptions["detector"]
  longCut?: LongCut
  concurrency?: number
  /** Shorter sounds are clicks and taps, not words; they are dropped without a request. */
  minSpeechMs?: number
  /** Replaces the check for a key, for a recogniser that needs none. */
  call?: UtteranceCall
}

export interface UtteranceSessionDependencies {
  secrets: SecretReader
  send(message: ServerMessage): void
  /** Replaced in tests. */
  call?: (provider: ProviderId, secrets: SecretReader, config: UtteranceSessionConfig) => UtteranceCall | undefined
  now?(): number
}

/** One channel recognised an utterance at a time (a provider's non-realtime API, or the local model) instead of as a stream. */
export class UtteranceSession {
  readonly entries: TranscriptEntry[] = []
  private readonly segmenter: UtteranceSegmenter
  private call?: UtteranceCall
  private pushedSamples = 0
  private sentSamples = 0
  private readonly decimator = new Decimator48to16()
  private readonly hangoverMs: number
  private readonly queue: { utterance: Utterance; detectedAt: number }[] = []
  private readonly inFlight = new Set<Promise<void>>()
  private running = 0
  private stopping = false
  private closed = false
  private fatalMessage?: string

  constructor(
    readonly config: UtteranceSessionConfig,
    private readonly deps: UtteranceSessionDependencies,
    private readonly tuning: UtteranceTuning = {},
  ) {
    this.hangoverMs = tuning.pauseMs ?? UTTERANCE_GATE.hangoverMs
    this.segmenter = new UtteranceSegmenter(
      {
        onStart: (index, startSample) => this.onStart(index, startSample),
        onUtterance: (utterance) => this.onUtterance(utterance),
      },
      { preRollMs: tuning.preRollMs ?? UTTERANCE_GATE.preRollMs, hangoverMs: this.hangoverMs, detector: tuning.detector },
      tuning.maxMs ?? MAX_UTTERANCE_MS,
      tuning.longCut,
    )
  }

  private get speaker(): "other" | "me" {
    return this.config.speaker ?? "me"
  }

  /** Marks the messages of the user's channel; the other party's are unmarked, as the streaming session's are. */
  private tagged<T extends object>(message: T): T & { speaker?: "me" } {
    return this.speaker === "me" ? { ...message, speaker: "me" } : message
  }

  get gateSummary(): GateSummary {
    return { receivedSeconds: this.pushedSamples / STT_SAMPLE_RATE, sentSeconds: this.sentSamples / STT_SAMPLE_RATE }
  }

  start(): void {
    const { provider } = this.config
    this.call = this.tuning.call ?? (this.deps.call ?? utteranceCall)(provider as ProviderId, this.deps.secrets, this.config)
    if (!this.call) {
      const cloud = provider as ProviderId
      const keyName = providerStatuses(this.deps.secrets).find((candidate) => candidate.id === cloud)?.keyName ?? PROVIDERS[cloud].keyName
      this.deps.send(this.tagged({ type: "stt_status" as const, provider, state: "unconfigured" as const, message: `未配置：在 .env.local 里填 ${keyName}` }))
      return
    }
    if (!this.tuning.call) this.deps.send(this.tagged({ type: "stt_status" as const, provider, state: "live" as const }))
  }

  push(samplesIn: Int16Array): void {
    const samples = this.config.sampleRate === 48000 ? this.decimator.push(samplesIn) : samplesIn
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
    let entry = this.entries.find((candidate) => candidate.id === patch.id)
    if (!entry) {
      // the other party's session also keeps the turns the page adds itself
      if (this.speaker !== "other") return
      const now = samplesToMs(this.pushedSamples)
      entry = { id: patch.id, speaker: "other", source: "manual", text: "", startMs: now, endMs: now, timing: "manual" }
      this.entries.push(entry)
    }
    for (const field of PAGE_FIELDS) if (field in patch) Object.assign(entry, { [field]: patch[field] })
  }

  private idOf(index: number): string {
    return `${this.speaker === "me" ? UTTERANCE_ID_PREFIX : OTHER_UTTERANCE_ID_PREFIX}${index}`
  }

  private onStart(index: number, startSample: number): void {
    if (this.closed) return
    const message = { type: "utterance_pending" as const, id: this.idOf(index), startMs: samplesToMs(startSample) }
    this.deps.send(this.speaker === "other" ? { ...message, speaker: "other" } : message)
  }

  private onUtterance(utterance: Utterance): void {
    if (!utterance.forced && samplesToMs(utterance.endSample - utterance.startSample) < (this.tuning.minSpeechMs ?? 0)) {
      if (!this.closed) this.deps.send({ type: "utterance_discard", id: this.idOf(utterance.index) })
      return
    }
    this.sentSamples += utterance.pcm.length
    // a long sentence is cut some seconds before the point where the cut is made; that wait is latency too
    const waitedMs = utterance.forced ? (this.tuning.longCut === "quiet" ? samplesToMs(this.pushedSamples - utterance.endSample) : 0) : this.hangoverMs
    this.queue.push({ utterance, detectedAt: this.now() - waitedMs })
    this.drain()
  }

  private drain(): void {
    while (this.running < (this.tuning.concurrency ?? MAX_CONCURRENT_REQUESTS) && this.queue.length) {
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
        speaker: this.speaker,
        source: "stt",
        provider: this.config.provider,
        text,
        reading: this.config.language === "zh" ? undefined : readingOf(text),
        ...(this.config.language === "zh" ? { lang: "zh" as const } : {}),
        startMs: samplesToMs(utterance.startSample),
        endMs: samplesToMs(utterance.endSample),
        timing: "estimated",
        finalMs: Math.max(0, this.now() - detectedAt),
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
    console.error(`[utterance ${id}] ${message}`)
    this.deps.send({ type: "utterance_error", id, message })
    this.deps.send({ type: "log", line: `逐句识别失败（${id}）：${message}` })
    if (fatal && !this.fatalMessage) {
      this.fatalMessage = message
      this.deps.send(this.tagged({ type: "stt_status" as const, provider: this.config.provider, state: "error" as const, message }))
      this.deps.send(this.tagged({ type: "stt_error" as const, message, fatal: true }))
    }
  }
}

function samplesToMs(samples: number): number {
  return (samples * 1000) / STT_SAMPLE_RATE
}
