import type { ServerMessage, SessionSummary, SourceId, TranscriptEntry } from "@api/types"
import { SAMPLE_RATE } from "./pcm"
import { ScheduledPlayback } from "./scheduled-playback"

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
  /** The page sends its own microphone as binary frames; the backend recognises it as the user's side. */
  mic?: boolean
  /** Hold silence back from each recogniser (saves its cost); both off unless chosen. */
  micGate?: boolean
  otherGate?: boolean
  /** Keep the phone's speaker out of the user's line; both off unless chosen. */
  muteMicWhileOther?: boolean
  dropEchoLines?: boolean
  serialLocal?: boolean
  /** Recognise the microphone one utterance at a time instead of streaming it; streamed unless this says so. */
  micMode?: "utterance"
}

export interface LinkCallbacks {
  onStatus(status: Of<"status">): void
  onPcm(samples: Int16Array): void
  onLevels(levels: Of<"levels">): void
  onStats(stats: Of<"stats">): void
  onLog(line: string): void
  /** The server reported a failure itself (no device, capture died). */
  onError(message: string, details: string[]): void
  /** The socket failed without a word from the server; retrying may help. */
  onTransportError(): void
  onRecorded(session: SessionSummary): void
  /** Transcript messages: partial, final, entry_update, stt_status, stt_error, utterance_*. */
  onTranscript(message: ServerMessage): void
  /** Fired once however the link ends; `final` is false when retrying may help (it was not closed by us or by a server-reported error). */
  onClosed(final: boolean): void
}

export interface LinkHandle {
  begin(config?: BeginConfig): void
  /** 16 kHz mono s16le from the microphone; dropped unless the socket is open. */
  sendPcm(pcm: ArrayBuffer): void
  sendEntry(patch: Partial<TranscriptEntry> & { id: string }): void
  /** The topic as edited during the call, for the saved session. */
  setTopic(topic: string): void
  stop(): void
  setAutoGain(on: boolean): void
  /** The microphone goes into the phone call, recording or not; `muted` keeps it out while recognition goes on. */
  setMicToCall(on: boolean, muted: boolean): void
  close(): void
}

const WORKLET_URL = `${import.meta.env.BASE_URL}pcm-worklet.js`

/** A Mac app is named by `app`, a phone by `serial`; the backend reads them as the source's device. */
export function streamQuery(options: LinkOptions): URLSearchParams {
  const query = new URLSearchParams({
    source: options.source,
    agc: options.autoGain ? "1" : "0",
  })
  if (options.serial) query.set(options.source === "mac-app" ? "app" : "serial", options.serial)
  if (options.record) {
    query.set("record", "1")
    if (options.config) query.set("config", JSON.stringify(options.config))
  }
  return query
}

export function openLink(options: LinkOptions, callbacks: LinkCallbacks): LinkHandle {
  const scheme = location.protocol === "https:" ? "wss" : "ws"
  const query = streamQuery(options)
  const socket = new WebSocket(`${scheme}://${location.host}/api/stream?${query}`)
  socket.binaryType = "arraybuffer"

  let closedByUser = false
  let serverReportedError = false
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
      case "utterance_pending":
      case "utterance_discard":
      case "utterance_error":
        callbacks.onTranscript(message)
        break
      case "error":
        serverReportedError = true
        callbacks.onError(message.message, message.details)
        break
    }
  }
  socket.onerror = () => {
    if (!closedByUser) callbacks.onTransportError()
  }
  socket.onclose = () => callbacks.onClosed(closedByUser || serverReportedError)

  return {
    begin: (config) => send(config ? `begin:${JSON.stringify(config)}` : "begin"),
    sendPcm: (pcm) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(pcm)
    },
    sendEntry: (patch) => send(`entry:${JSON.stringify(patch)}`),
    setTopic: (topic) => send(`topic:${JSON.stringify(topic)}`),
    stop: () => send("stop"),
    setAutoGain: (on) => send(on ? "agc:1" : "agc:0"),
    setMicToCall: (on, muted) => send(`micToCall:${JSON.stringify({ on, muted })}`),
    close() {
      closedByUser = true
      socket.close()
    },
  }
}

interface PcmOutput {
  push(samples: Int16Array): void
  stop(): void
}

async function createWorkletOutput(context: AudioContext): Promise<PcmOutput> {
  await context.audioWorklet.addModule(WORKLET_URL)
  const node = new AudioWorkletNode(context, "pcm-player", { numberOfInputs: 0, outputChannelCount: [1] })
  node.connect(context.destination)
  return {
    push(samples) {
      const floats = new Float32Array(samples.length)
      for (let i = 0; i < samples.length; i++) floats[i] = samples[i] / 32768
      node.port.postMessage(floats, [floats.buffer])
    },
    stop: () => node.disconnect(),
  }
}

export class MonitorPlayer {
  private context?: AudioContext
  private output?: PcmOutput

  async start(): Promise<void> {
    const context = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" })
    this.context = context
    await context.resume()
    // audioWorklet only exists in secure contexts, so a page opened over plain http falls back to scheduled buffers
    if (context.audioWorklet) {
      this.output = await createWorkletOutput(context)
    } else {
      const playback = new ScheduledPlayback(context, SAMPLE_RATE)
      this.output = { push: (samples) => playback.push(samples), stop: () => {} }
    }
  }

  push(samples: Int16Array): void {
    this.output?.push(samples)
  }

  stop(): void {
    this.output?.stop()
    void this.context?.close()
    this.output = undefined
    this.context = undefined
  }
}
