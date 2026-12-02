import type WebSocket from "ws"
import { type FailureInfo, WsStreamAdapter } from "./base-adapter.ts"
import { DASHSCOPE_REGIONS, type DashscopeRegion, parseDashscopeRegion } from "./dashscope.ts"

/**
 * Qwen3-ASR-Flash-Realtime on Alibaba Cloud Model Studio, international (Singapore) or China mainland (Beijing) endpoint.
 * https://www.alibabacloud.com/help/en/model-studio/qwen-asr-realtime-api (client and server events,
 * interaction flow). The API key of one region does not work in another.
 */
export const QWEN_MODEL = "qwen3-asr-flash-realtime"
const MAX_CORPUS_CHARS = 4000

interface ItemTiming {
  startMs?: number
  endMs?: number
}

export class QwenStream extends WsStreamAdapter {
  protected readonly chunkSamples = 1600
  protected readonly flushTimeoutMs = 4000

  private eventCounter = 0
  private segmentId = 0
  private readonly items = new Map<string, ItemTiming>()
  private readonly finished = new Set<string>()
  private firstSeenMs = new Map<string, number>()
  private regionKnown = parseDashscopeRegion(this.settings.extra?.DASHSCOPE_REGION)
  private region: DashscopeRegion = this.regionKnown ?? "intl"
  private fellBackToCn = false

  private eventId(): string {
    return `event_${++this.eventCounter}`
  }

  protected url(): string {
    const base = this.settings.url ?? DASHSCOPE_REGIONS[this.region].url
    return `${base}${base.includes("?") ? "&" : "?"}model=${this.settings.model ?? QWEN_MODEL}`
  }

  /** With no known region, a rejection on the international site may only mean the key is a mainland one: try that once. */
  protected classifyHandshake(status: number, body: string): FailureInfo {
    if (status === 401 && !this.settings.url && !this.regionKnown && this.region === "intl") {
      this.region = "cn"
      this.fellBackToCn = true
      return { message: "国际站不认这个 key，改试中国大陆站", verdict: "retry" }
    }
    return super.classifyHandshake(status, body)
  }

  protected headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.settings.apiKey}`, "OpenAI-Beta": "realtime=v1" }
  }

  protected onOpen(ws: WebSocket): void {
    const corpus = [this.options.topic, ...(this.options.keyterms ?? [])].filter(Boolean).join("\n").slice(0, MAX_CORPUS_CHARS)
    const silenceMs = Number(this.settings.extra?.QWEN_SILENCE_MS ?? 500)
    ws.send(
      JSON.stringify({
        event_id: this.eventId(),
        type: "session.update",
        session: {
          input_audio_format: "pcm",
          sample_rate: 16000,
          input_audio_transcription: { language: this.options.language, ...(corpus ? { corpus: { text: corpus } } : {}) },
          turn_detection: { type: "server_vad", threshold: 0.2, silence_duration_ms: silenceMs },
        },
      }),
    )
  }

  protected encodeAudio(pcm: Int16Array): string {
    return JSON.stringify({ event_id: this.eventId(), type: "input_audio_buffer.append", audio: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64") })
  }

  protected sendFinish(ws: WebSocket): boolean {
    ws.send(JSON.stringify({ event_id: this.eventId(), type: "session.finish" }))
    return true
  }

  protected onMessage(text: string): void {
    const message = JSON.parse(text) as Record<string, unknown> & { type?: string; error?: { type?: string; code?: string; message?: string }; item_id?: string }
    const receivedAt = this.now()
    const itemId = message.item_id

    switch (message.type) {
      case "session.updated":
        if (this.fellBackToCn) {
          this.fellBackToCn = false
          this.regionKnown = "cn"
          this.settings.rememberRegion?.("cn")
        }
        return this.markReady()
      case "input_audio_buffer.speech_started": {
        const timing = this.itemTiming(itemId)
        timing.startMs = this.baseMs + Number(message.audio_start_ms ?? 0)
        return
      }
      case "input_audio_buffer.speech_stopped": {
        const timing = this.itemTiming(itemId)
        timing.endMs = this.baseMs + Number(message.audio_end_ms ?? 0)
        return
      }
      case "conversation.item.input_audio_transcription.text": {
        const partial = `${String(message.text ?? "")}${String(message.stash ?? "")}`
        if (!partial) return
        if (itemId && !this.firstSeenMs.has(itemId)) this.firstSeenMs.set(itemId, this.streamNowMs())
        this.emit({ type: "partial", text: partial, startMs: this.itemTiming(itemId).startMs, receivedAt })
        return
      }
      case "conversation.item.input_audio_transcription.completed": {
        const transcript = String(message.transcript ?? "").trim()
        const timing = this.itemTiming(itemId)
        const seen = itemId ? this.firstSeenMs.get(itemId) : undefined
        if (itemId) {
          this.finished.add(itemId)
          this.firstSeenMs.delete(itemId)
        }
        this.flushed()
        if (!transcript) return
        const endMs = timing.endMs ?? this.streamNowMs()
        const startMs = timing.startMs ?? seen ?? endMs
        this.emit({ type: "final", segmentId: ++this.segmentId, text: transcript, startMs, endMs, timing: timing.startMs !== undefined && timing.endMs !== undefined ? "provider" : "estimated", receivedAt })
        return
      }
      case "conversation.item.input_audio_transcription.failed": {
        const detail = (message.error as { code?: string; message?: string } | undefined) ?? {}
        return this.providerError(`Qwen 识别失败${detail.code ? `（${detail.code}）` : ""}：${detail.message ?? text}`, "show")
      }
      case "session.finished":
        return this.flushed()
      case "error": {
        const detail = message.error ?? {}
        const label = `Qwen ${[detail.type, detail.code].filter(Boolean).join(" ")}：${detail.message ?? text}`
        const fatal = /invalid_api_key|InvalidApiKey|unauthorized|forbidden|access.?denied|model.?not.?found|AccessDenied|Arrearage|quota/i.test(`${detail.type} ${detail.code} ${detail.message}`)
        return this.providerError(label, fatal ? "fatal" : "show")
      }
    }
  }

  private itemTiming(itemId: string | undefined): ItemTiming {
    const key = itemId ?? "_"
    let timing = this.items.get(key)
    if (!timing) {
      timing = {}
      this.items.set(key, timing)
      if (this.items.size > 50) this.items.delete(this.items.keys().next().value!)
    }
    return timing
  }
}
