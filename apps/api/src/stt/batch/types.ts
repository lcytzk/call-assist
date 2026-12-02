import type { DashscopeRegion } from "../dashscope.ts"

export interface UtteranceOptions {
  apiKey: string
  language: "ja"
  keyterms?: string[]
  topic?: string
  /** Ask for the Chinese too, where the service returns it with the text (Soniox). */
  translate?: boolean
  /** Replaces the service's endpoint (a fake server, or a workspace domain). */
  url?: string
  /** Alibaba only: which site the key belongs to, when known. */
  region?: DashscopeRegion
  rememberRegion?: (region: DashscopeRegion) => void
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  timeoutMs?: number
}

export interface UtteranceResult {
  text: string
  translation?: string
}

/** One utterance, as a WAV file (16 kHz mono s16le), to text. */
export type TranscribeUtterance = (wav: Buffer, options: UtteranceOptions) => Promise<UtteranceResult>

export class BatchError extends Error {
  constructor(
    message: string,
    /** The key or the account will not work for the next utterance either. */
    readonly fatal: boolean,
    readonly status?: number,
  ) {
    super(message)
  }
}
