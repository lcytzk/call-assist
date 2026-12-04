export const STT_SAMPLE_RATE = 16000

export const PROVIDER_IDS = ["qwen-livetranslate", "elevenlabs", "qwen", "soniox"] as const
export type ProviderId = (typeof PROVIDER_IDS)[number]

/** A cloud provider, or the model running on this machine. */
export type RecognitionId = ProviderId | "qwen-local"

export function isProviderId(id: string): id is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(id)
}

export interface SttStartOptions {
  sampleRate: typeof STT_SAMPLE_RATE
  language: "ja"
  keyterms?: string[]
  /** Free text about the call; providers with a context field take it. */
  topic?: string
  /** Soniox only: also translate ja to zh in the same stream. */
  translate?: boolean
}

export type SttEvent =
  | { type: "partial"; text: string; startMs?: number; endMs?: number; receivedAt: number }
  | { type: "final"; segmentId: number; text: string; startMs: number; endMs: number; timing: "provider" | "estimated"; receivedAt: number }
  | { type: "timing"; segmentId: number; startMs: number; endMs: number }
  | { type: "translation"; segmentId: number; text: string }
  | { type: "status"; state: "connecting" | "live" | "reconnecting" | "closed"; reason?: string }
  | { type: "reconnect"; count: number; reason: string }
  | { type: "notice"; message: string }
  | { type: "error"; message: string; fatal: boolean; receivedAt: number }

export interface SttStream {
  /** 16 kHz mono s16 samples, in order, with no gaps. */
  push(pcm: Int16Array): void
  /** Sends what is buffered, waits briefly for the last results, closes. */
  stop(): Promise<void>
  /** Keeps an idle connection open; returns the samples of silent audio it added to the stream (0 when a protocol message did it). */
  keepAlive?(): number
  readonly reconnects: number
}

export interface ProviderSettings {
  apiKey: string
  /** Overrides the endpoint (a region, or a fake server in tests). */
  url?: string
  model?: string
  /** Extra provider-specific values from the key file. */
  extra?: Record<string, string | undefined>
  /** Called when the adapter found out which region the key belongs to. */
  rememberRegion?: (region: string) => void
  /** Waits between reconnect attempts; tests shorten it. */
  backoffMs?: number[]
  /** How long stop() waits for the provider's last results; tests shorten it. */
  flushTimeoutMs?: number
}

export interface SttProvider {
  id: ProviderId
  label: string
  /** Name of the variable that holds the key. */
  keyName: string
  /** The model id the provider is asked for, shown in settings. */
  model: string
  start(options: SttStartOptions, emit: (event: SttEvent) => void, settings: ProviderSettings): SttStream
}
