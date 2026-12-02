import type WebSocket from "ws"
import { type FailureInfo, WsStreamAdapter } from "./base-adapter.ts"
import { classifyDashscopeError, DASHSCOPE_REGIONS, type DashscopeRegion, parseDashscopeRegion, parseErrorFrame } from "./dashscope.ts"

/** What Qwen's realtime models share on Alibaba Cloud Model Studio: the regional endpoint, the key, event ids and error frames. */
export abstract class DashscopeRealtimeStream extends WsStreamAdapter {
  protected readonly chunkSamples = 1600

  private eventCounter = 0
  private regionKnown = parseDashscopeRegion(this.settings.extra?.DASHSCOPE_REGION)
  private region: DashscopeRegion = this.regionKnown ?? "intl"
  private fellBackToCn = false

  protected abstract readonly defaultModel: string
  protected abstract onEvent(message: Record<string, unknown> & { type?: string }, text: string): void

  protected eventId(): string {
    return `event_${++this.eventCounter}`
  }

  protected url(): string {
    const base = this.settings.url ?? DASHSCOPE_REGIONS[this.region].url
    return `${base}${base.includes("?") ? "&" : "?"}model=${this.settings.model ?? this.defaultModel}`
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

  protected sendFinish(ws: WebSocket): boolean {
    ws.send(JSON.stringify({ event_id: this.eventId(), type: "session.finish" }))
    return true
  }

  protected encodeAudio(pcm: Int16Array): string {
    return JSON.stringify({ event_id: this.eventId(), type: "input_audio_buffer.append", audio: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64") })
  }

  protected sessionReady(): void {
    if (this.fellBackToCn) {
      this.fellBackToCn = false
      this.regionKnown = "cn"
      this.settings.rememberRegion?.("cn")
    }
    this.markReady()
  }

  protected onMessage(text: string): void {
    const message = JSON.parse(text) as Record<string, unknown> & { type?: string }
    const errorDetail = parseErrorFrame(message)
    if (errorDetail) {
      const { text: description, verdict, minDelayMs } = classifyDashscopeError(errorDetail)
      return this.providerError(description, verdict, minDelayMs)
    }
    this.onEvent(message, text)
  }
}
