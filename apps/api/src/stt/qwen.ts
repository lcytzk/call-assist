import type WebSocket from "ws"
import { DashscopeRealtimeStream } from "./dashscope-stream.ts"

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

export function qwenSessionConfig(language: string, corpus = "", silenceMs = 500) {
  return {
    input_audio_format: "pcm",
    sample_rate: 16000,
    input_audio_transcription: { language, ...(corpus ? { corpus: { text: corpus } } : {}) },
    turn_detection: { type: "server_vad", threshold: 0.2, silence_duration_ms: silenceMs },
  }
}

export class QwenStream extends DashscopeRealtimeStream {
  protected readonly flushTimeoutMs = 4000
  protected readonly defaultModel = QWEN_MODEL

  private segmentId = 0
  private readonly items = new Map<string, ItemTiming>()
  private readonly finished = new Set<string>()
  private firstSeenMs = new Map<string, number>()

  protected onOpen(ws: WebSocket): void {
    const corpus = [this.options.topic, ...(this.options.keyterms ?? [])].filter(Boolean).join("\n").slice(0, MAX_CORPUS_CHARS)
    const silenceMs = Number(this.settings.extra?.QWEN_SILENCE_MS ?? 500)
    ws.send(JSON.stringify({ event_id: this.eventId(), type: "session.update", session: qwenSessionConfig(this.options.language, corpus, silenceMs) }))
  }

  protected onEvent(message: Record<string, unknown> & { type?: string }, text: string): void {
    const itemId = message.item_id as string | undefined
    const receivedAt = this.now()

    switch (message.type) {
      case "session.updated":
        return this.sessionReady()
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
