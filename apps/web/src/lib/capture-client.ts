import type { ServerMessage, SessionSummary, SourceId, TranscriptEntry } from "@api/types"
import { SAMPLE_RATE } from "./pcm"

type Of<T extends ServerMessage["type"]> = Extract<ServerMessage, { type: T }>

export interface LinkOptions {
  source: SourceId
  serial?: string
  autoGain: boolean
  /** Start saving at once (a restart after the link was lost). */
  record: boolean
  config?: BeginConfig
}

/** What 开始 carries to the backend: the call's topic and key words, and which recogniser to use. */
export interface BeginConfig {
  topic?: string
  keyterms?: string[]
  provider?: string
  translate?: boolean
}

export interface LinkCallbacks {
  onStatus(status: Of<"status">): void
  onPcm(samples: Int16Array): void
  onLevels(levels: Of<"levels">): void
  onStats(stats: Of<"stats">): void
  onLog(line: string): void
  onError(message: string, details: string[]): void
  onRecorded(session: SessionSummary): void
  /** Transcript messages: partial, final, entry_update, stt_status, stt_error. */
  onTranscript(message: ServerMessage): void
  /** Fired once however the link ends; `byUser` is false when it ended without us asking. */
  onClosed(byUser: boolean): void
}

export interface LinkHandle {
  begin(config?: BeginConfig): void
  sendEntry(patch: Partial<TranscriptEntry> & { id: string }): void
  stop(): void
  setAutoGain(on: boolean): void
  close(): void
}

const WORKLET_URL = `${import.meta.env.BASE_URL}pcm-worklet.js`

export function openLink(options: LinkOptions, callbacks: LinkCallbacks): LinkHandle {
  const scheme = location.protocol === "https:" ? "wss" : "ws"
  const query = new URLSearchParams({
    source: options.source,
    agc: options.autoGain ? "1" : "0",
  })
  if (options.serial) query.set("serial", options.serial)
  if (options.record) {
    query.set("record", "1")
    if (options.config) query.set("config", JSON.stringify(options.config))
  }
  const socket = new WebSocket(`${scheme}://${location.host}/api/stream?${query}`)
  socket.binaryType = "arraybuffer"

  let closedByUser = false
  let reportedError = false
  const queued: string[] = []

  const send = (text: string) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(text)
    else if (socket.readyState === WebSocket.CONNECTING) queued.push(text)
  }
  socket.onopen = () => queued.splice(0).forEach((text) => socket.send(text))

  socket.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) {
      callbacks.onPcm(new Int16Array(event.data))
      return
    }
    const message = JSON.parse(event.data as string) as ServerMessage
    switch (message.type) {
      case "status":
        callbacks.onStatus(message)
        break
      case "levels":
        callbacks.onLevels(message)
        break
      case "stats":
        callbacks.onStats(message)
        break
      case "log":
        callbacks.onLog(message.line)
        break
      case "recorded":
        callbacks.onRecorded(message.session)
        break
      case "partial":
      case "final":
      case "entry_update":
      case "stt_status":
      case "stt_error":
        callbacks.onTranscript(message)
        break
      case "error":
        reportedError = true
        callbacks.onError(message.message, message.details)
        break
    }
  }
  socket.onerror = () => {
    if (!closedByUser && !reportedError) callbacks.onError("无法连接到后端的音频通道", [])
    reportedError = true
  }
  socket.onclose = () => callbacks.onClosed(closedByUser || reportedError)

  return {
    begin: (config) => send(config ? `begin:${JSON.stringify(config)}` : "begin"),
    sendEntry: (patch) => send(`entry:${JSON.stringify(patch)}`),
    stop: () => send("stop"),
    setAutoGain: (on) => send(on ? "agc:1" : "agc:0"),
    close() {
      closedByUser = true
      socket.close()
    },
  }
}

export async function loadWorklet(context: AudioContext): Promise<void> {
  await context.audioWorklet.addModule(WORKLET_URL)
}

export class MonitorPlayer {
  private context?: AudioContext
  private node?: AudioWorkletNode

  async start(): Promise<void> {
    this.context = new AudioContext({
      sampleRate: SAMPLE_RATE,
      latencyHint: "interactive",
    })
    await this.context.resume()
    await loadWorklet(this.context)
    this.node = new AudioWorkletNode(this.context, "pcm-player", {
      numberOfInputs: 0,
      outputChannelCount: [1],
    })
    this.node.connect(this.context.destination)
  }

  push(samples: Int16Array): void {
    if (!this.node) return
    const floats = new Float32Array(samples.length)
    for (let i = 0; i < samples.length; i++) floats[i] = samples[i] / 32768
    this.node.port.postMessage(floats, [floats.buffer])
  }

  stop(): void {
    this.node?.disconnect()
    void this.context?.close()
    this.node = undefined
    this.context = undefined
  }
}
