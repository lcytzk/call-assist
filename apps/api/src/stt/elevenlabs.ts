import type WebSocket from "ws"
import { type FailureInfo, WsStreamAdapter } from "./base-adapter.ts"
import { STT_SAMPLE_RATE } from "./types.ts"

/**
 * Scribe v2 Realtime. Protocol: https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
 * (query parameters, `input_audio_chunk`, `partial_transcript`, `committed_transcript[_with_timestamps]`, the error types).
 */
export const ELEVENLABS_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime"
export const ELEVENLABS_MODEL = "scribe_v2_realtime"
export const MAX_KEYTERMS = 50
export const MAX_KEYTERM_LENGTH = 20
const SESSION_LIMIT_MS = 10 * 60 * 1000
const DUPLICATE_WINDOW_MS = 2000

const FATAL_ERRORS = new Set(["auth_error", "quota_exceeded", "unaccepted_terms", "invalid_request"])
const RETRY_ERRORS = new Set(["rate_limited"])

export function usableKeyterms(keyterms: string[] | undefined): { used: string[]; dropped: string[] } {
  const used: string[] = []
  const dropped: string[] = []
  for (const term of keyterms ?? []) {
    const trimmed = term.trim()
    if (!trimmed) continue
    if (trimmed.length > MAX_KEYTERM_LENGTH || used.length >= MAX_KEYTERMS) dropped.push(trimmed)
    else if (!used.includes(trimmed)) used.push(trimmed)
  }
  return { used, dropped }
}

interface Word {
  type?: string
  start?: number
  end?: number
}

export class ElevenLabsStream extends WsStreamAdapter {
  protected readonly chunkSamples = 1600
  protected readonly maxConnectionMs = SESSION_LIMIT_MS
  protected readonly flushTimeoutMs = 2500

  private segmentId = 0
  private openText = ""
  private openSince?: number
  private lastPartialAt = 0
  private last?: { segmentId: number; text: string; at: number; timed: boolean }

  open(): this {
    const { dropped } = usableKeyterms(this.options.keyterms)
    if (dropped.length) this.emit({ type: "notice", message: `关键词超过 ${MAX_KEYTERM_LENGTH} 字或多于 ${MAX_KEYTERMS} 个，ElevenLabs 没有使用：${dropped.join("、")}` })
    return super.open()
  }

  protected url(): string {
    const query = new URLSearchParams({
      model_id: this.settings.model ?? ELEVENLABS_MODEL,
      audio_format: "pcm_16000",
      language_code: this.options.language,
      commit_strategy: "vad",
      include_timestamps: "true",
      vad_silence_threshold_secs: this.settings.extra?.ELEVENLABS_VAD_SILENCE_SECS ?? "0.6",
    })
    for (const term of usableKeyterms(this.options.keyterms).used) query.append("keyterms", term)
    return `${this.settings.url ?? ELEVENLABS_URL}?${query}`
  }

  protected headers(): Record<string, string> {
    return { "xi-api-key": this.settings.apiKey }
  }

  protected onOpen(): void {
    // the audio format is in the URL; the server answers session_started
  }

  protected encodeAudio(pcm: Int16Array, commit = false): string {
    return JSON.stringify({
      message_type: "input_audio_chunk",
      audio_base_64: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64"),
      commit,
      sample_rate: STT_SAMPLE_RATE,
    })
  }

  protected sendFinish(ws: WebSocket): boolean {
    if (!this.openText) return false
    ws.send(this.encodeAudio(new Int16Array(320), true))
    return true
  }

  protected canRotateNow(): boolean {
    return !this.openText && this.now() - this.lastPartialAt > 500
  }

  protected classifyHandshake(status: number, body: string): FailureInfo {
    const base = super.classifyHandshake(status, body)
    return status === 429 ? { ...base, verdict: "retry" } : base
  }

  protected onMessage(text: string): void {
    const message = JSON.parse(text) as { message_type?: string; text?: string; error?: string; warning?: string; words?: Word[] }
    const type = message.message_type ?? ""
    const receivedAt = this.now()

    if (type === "session_started") return this.markReady()
    if (type === "partial_transcript") {
      if (!message.text) return
      this.openText = message.text
      this.openSince ??= this.streamNowMs()
      this.lastPartialAt = receivedAt
      this.emit({ type: "partial", text: message.text, receivedAt })
      return
    }
    if (type === "committed_transcript") return this.committed(message.text ?? "", undefined, receivedAt)
    if (type === "committed_transcript_with_timestamps") {
      const words = (message.words ?? []).filter((word) => word.type !== "spacing" && word.start !== undefined && word.end !== undefined)
      const timing = words.length ? { start: words[0].start! * 1000, end: words[words.length - 1].end! * 1000 } : undefined
      return this.committed(message.text ?? "", timing, receivedAt)
    }
    if (type === "warning") return this.emit({ type: "notice", message: `ElevenLabs：${message.warning ?? text}` })
    if (type === "session_time_limit_exceeded") return this.renewConnection()
    if (!type.endsWith("error") && !["quota_exceeded", "unaccepted_terms", "rate_limited", "queue_overflow", "resource_exhausted", "session_time_limit_exceeded", "input_error", "invalid_request", "chunk_size_exceeded", "insufficient_audio_activity", "transcriber_error", "commit_throttled", "auth_error", "error"].includes(type)) return

    const detail = `ElevenLabs ${type}：${message.error ?? text}`
    if (FATAL_ERRORS.has(type)) this.providerError(detail, "fatal")
    else if (RETRY_ERRORS.has(type)) this.providerError(detail, "retry", 3000)
    else this.providerError(detail, "show")
  }

  private committed(text: string, timing: { start: number; end: number } | undefined, receivedAt: number): void {
    const trimmed = text.trim()
    this.openText = ""
    const sinceMs = this.openSince
    this.openSince = undefined
    if (!trimmed) return this.flushed()

    const previous = this.last
    if (previous && previous.text === trimmed && receivedAt - previous.at < DUPLICATE_WINDOW_MS) {
      if (timing && !previous.timed) {
        previous.timed = true
        this.emit({ type: "timing", segmentId: previous.segmentId, startMs: this.baseMs + timing.start, endMs: this.baseMs + timing.end })
      }
      return this.flushed()
    }

    const segmentId = ++this.segmentId
    const endMs = timing ? this.baseMs + timing.end : this.streamNowMs()
    const startMs = timing ? this.baseMs + timing.start : (sinceMs ?? endMs)
    this.last = { segmentId, text: trimmed, at: receivedAt, timed: Boolean(timing) }
    this.emit({ type: "final", segmentId, text: trimmed, startMs, endMs, timing: timing ? "provider" : "estimated", receivedAt })
    this.flushed()
  }
}
