import type WebSocket from "ws"
import { WsStreamAdapter } from "./base-adapter.ts"
import { LANGUAGE_CODES } from "./types.ts"

/**
 * Soniox real-time (stt-rt-v6). https://docs.soniox.com/stt/api-reference/websocket-api (start message,
 * binary audio, empty frame to end, token responses, error fields), /stt/rt/endpoint-detection (`<end>`),
 * /stt/rt/real-time-translation, /stt/concepts/context.
 */
export const SONIOX_URL = "wss://stt-rt.soniox.com/transcribe-websocket"
export const SONIOX_MODEL = "stt-rt-v6"
const MAX_CONTEXT_CHARS = 9000
const SPOKEN_TOKENS_END = "<end>"

interface Token {
  text: string
  start_ms?: number
  end_ms?: number
  is_final?: boolean
  translation_status?: string
}

interface Response {
  tokens?: Token[]
  finished?: boolean
  error_code?: number
  error_type?: string
  error_message?: string
}

export class SonioxStream extends WsStreamAdapter {
  protected readonly chunkSamples = 1600
  protected readonly flushTimeoutMs = 4000

  private segmentId = 0
  private finalText = ""
  private finalStartMs?: number
  private finalEndMs?: number
  private lastPartial = ""
  private firstSeenMs?: number
  private translationText = ""
  private awaitingTranslation?: number
  private spokenSinceEnd = false

  protected url(): string {
    return this.settings.url ?? SONIOX_URL
  }

  protected headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.settings.apiKey}` }
  }

  keepAlive(): number {
    this.sendIfOpen(JSON.stringify({ type: "keepalive" }))
    return 0
  }

  protected onOpen(ws: WebSocket): void {
    const terms = (this.options.keyterms ?? []).filter(Boolean)
    const context: Record<string, unknown> = {}
    if (this.options.topic) context.text = this.options.topic.slice(0, MAX_CONTEXT_CHARS)
    if (terms.length) context.terms = terms
    const config: Record<string, unknown> = {
      model: this.settings.model ?? SONIOX_MODEL,
      audio_format: "s16le",
      sample_rate: 16000,
      num_channels: 1,
      language_hints: [LANGUAGE_CODES.soniox[this.options.language]],
      enable_endpoint_detection: true,
      max_endpoint_delay_ms: Number(this.settings.extra?.SONIOX_MAX_ENDPOINT_DELAY_MS ?? 800),
    }
    if (Object.keys(context).length) config.context = context
    if (this.options.translate) config.translation = { type: "one_way", target_language: "zh" }
    ws.send(JSON.stringify(config))
    this.markReady()
  }

  protected encodeAudio(pcm: Int16Array): Buffer {
    return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  }

  protected sendFinish(ws: WebSocket): boolean {
    ws.send("")
    return true
  }

  protected onMessage(text: string): void {
    const response = JSON.parse(text) as Response
    const receivedAt = this.now()

    if (response.error_code !== undefined) {
      const code = response.error_code
      const label = `Soniox ${code}${response.error_type ? ` ${response.error_type}` : ""}：${response.error_message ?? text}`
      if (code === 413) return this.renewConnection()
      if (code === 408 || code === 429 || code >= 500) return this.providerError(label, "retry", code === 429 ? 3000 : undefined)
      return this.providerError(label, "fatal")
    }

    let spokenChanged = false
    let nonFinal = ""
    for (const token of response.tokens ?? []) {
      if (token.text === SPOKEN_TOKENS_END) {
        this.closeSegment(receivedAt)
        continue
      }
      if (token.text === "<fin>") continue
      if (token.translation_status === "translation") {
        if (token.is_final) this.addTranslation(token.text)
        continue
      }
      this.spokenSinceEnd = true
      if (token.is_final) {
        this.finalText += token.text
        this.finalStartMs ??= token.start_ms
        this.finalEndMs = token.end_ms ?? this.finalEndMs
        spokenChanged = true
      } else {
        nonFinal += token.text
        spokenChanged = true
      }
    }

    if (spokenChanged) {
      const partial = (this.finalText + nonFinal).trim()
      if (partial && partial !== this.lastPartial) {
        this.lastPartial = partial
        this.firstSeenMs ??= this.streamNowMs()
        this.emit({ type: "partial", text: partial, startMs: this.finalStartMs === undefined ? undefined : this.baseMs + this.finalStartMs, receivedAt })
      }
    }
    if (response.finished) {
      this.closeSegment(receivedAt)
      this.flushed()
    }
  }

  private closeSegment(receivedAt: number): void {
    const text = this.finalText.trim()
    const seen = this.firstSeenMs
    const startMs = this.finalStartMs === undefined ? undefined : this.baseMs + this.finalStartMs
    const endMs = this.finalEndMs === undefined ? undefined : this.baseMs + this.finalEndMs
    this.finalText = ""
    this.finalStartMs = this.finalEndMs = undefined
    this.lastPartial = ""
    this.firstSeenMs = undefined
    this.spokenSinceEnd = false
    if (!text) return
    const segmentId = ++this.segmentId
    const now = this.streamNowMs()
    this.emit({ type: "final", segmentId, text, startMs: startMs ?? seen ?? now, endMs: endMs ?? now, timing: startMs !== undefined && endMs !== undefined ? "provider" : "estimated", receivedAt })
    if (this.options.translate) {
      if (this.translationText.trim()) {
        this.emit({ type: "translation", segmentId, text: this.translationText.trim() })
        this.translationText = ""
      } else this.awaitingTranslation = segmentId
    }
  }

  private addTranslation(text: string): void {
    if (this.awaitingTranslation !== undefined && !this.spokenSinceEnd) {
      this.translationText += text
      this.emit({ type: "translation", segmentId: this.awaitingTranslation, text: this.translationText.trim() })
      return
    }
    this.awaitingTranslation = undefined
    this.translationText += text
  }
}
