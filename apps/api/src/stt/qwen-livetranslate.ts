import type WebSocket from "ws"
import { DashscopeRealtimeStream } from "./dashscope-stream.ts"
import { parseErrorFrame } from "./dashscope.ts"

/**
 * Qwen3.8-LiveTranslate-Flash-Realtime: the Japanese source text and its Chinese translation in one stream.
 * https://www.alibabacloud.com/help/en/model-studio/qwen3-5-livetranslate-flash-realtime
 * The source language is detected by the model and the docs give no hint field, so topic and keyterms are not sent.
 */
export const LIVETRANSLATE_MODEL = "qwen3.8-livetranslate-flash-realtime"
const SILENT_SESSION_LIMIT = /no semantic result/i

export function livetranslateSessionConfig() {
  return { output_modalities: ["text"], modalities: ["text"], input_audio_format: "pcm", translation: { language: "zh" } }
}

interface Item {
  startMs?: number
  endMs?: number
  partial: string
  segmentId?: number
}

export class QwenLiveTranslateStream extends DashscopeRealtimeStream {
  protected readonly flushTimeoutMs = 4000
  protected readonly defaultModel = LIVETRANSLATE_MODEL

  private segmentId = 0
  private readonly sources = new Map<string, Item>()
  private readonly translations = new Map<string, { sourceId?: string; text: string }>()

  protected onOpen(ws: WebSocket): void {
    ws.send(JSON.stringify({ event_id: this.eventId(), type: "session.update", session: livetranslateSessionConfig() }))
  }

  protected onMessage(text: string): void {
    // The server ends a session that heard nothing to translate for 60 s; that is not a failure.
    if (SILENT_SESSION_LIMIT.test(parseErrorFrame(JSON.parse(text))?.message ?? "")) return this.renewConnection()
    super.onMessage(text)
  }

  protected onEvent(message: Record<string, unknown> & { type?: string }): void {
    const itemId = message.item_id as string | undefined
    switch (message.type) {
      case "session.updated":
        return this.sessionReady()
      case "input_audio_buffer.speech_started":
        this.source(itemId).startMs = this.offsetMs(message.audio_start_ms)
        return
      case "input_audio_buffer.speech_stopped":
        this.source(itemId).endMs = this.offsetMs(message.audio_end_ms)
        return
      case "conversation.item.input_audio_transcription.delta": {
        const source = this.source(itemId)
        source.partial += String(message.delta ?? "")
        if (source.partial) this.emit({ type: "partial", text: source.partial, startMs: source.startMs, receivedAt: this.now() })
        return
      }
      case "conversation.item.input_audio_transcription.completed":
        return this.finalize(itemId, String(message.transcript ?? "").trim())
      case "conversation.item.created": {
        const item = message.item as { id?: string; role?: string } | undefined
        if (item?.role !== "assistant" || !item.id) return
        this.translation(item.id).sourceId = message.previous_item_id as string | undefined
        return this.publishTranslation(item.id)
      }
      case "response.text.delta":
        this.translation(itemId).text += String(message.delta ?? "")
        return this.publishTranslation(itemId)
      case "response.text.done":
        if (typeof message.text === "string") this.translation(itemId).text = message.text
        return this.publishTranslation(itemId)
      case "session.finished":
        return this.flushed()
    }
  }

  private offsetMs(value: unknown): number | undefined {
    return typeof value === "number" ? this.baseMs + value : undefined
  }

  private source(itemId: string | undefined): Item {
    const key = itemId ?? "_"
    let item = this.sources.get(key)
    if (!item) {
      item = { partial: "" }
      this.sources.set(key, item)
      if (this.sources.size > 50) this.sources.delete(this.sources.keys().next().value!)
    }
    return item
  }

  private translation(itemId: string | undefined): { sourceId?: string; text: string } {
    const key = itemId ?? "_"
    let translation = this.translations.get(key)
    if (!translation) {
      translation = { text: "" }
      this.translations.set(key, translation)
      if (this.translations.size > 50) this.translations.delete(this.translations.keys().next().value!)
    }
    return translation
  }

  private finalize(itemId: string | undefined, transcript: string): void {
    const source = this.source(itemId)
    if (!transcript) return
    const endMs = source.endMs ?? this.streamNowMs()
    const startMs = source.startMs ?? endMs
    source.segmentId = ++this.segmentId
    this.emit({ type: "final", segmentId: source.segmentId, text: transcript, startMs, endMs, timing: source.startMs !== undefined && source.endMs !== undefined ? "provider" : "estimated", receivedAt: this.now() })
    for (const [translationId, translation] of this.translations) if (translation.sourceId === itemId) this.publishTranslation(translationId)
  }

  /** Whichever of the source's final text and the translation arrives first waits for the other. */
  private publishTranslation(translationId: string | undefined): void {
    const translation = this.translation(translationId)
    const segmentId = translation.sourceId === undefined ? undefined : this.sources.get(translation.sourceId)?.segmentId
    const text = translation.text.trim()
    if (segmentId !== undefined && text) this.emit({ type: "translation", segmentId, text })
  }
}
