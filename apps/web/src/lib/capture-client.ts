import type { ServerMessage, SourceId } from "@api/types"
import { floatToInt16, SAMPLE_RATE } from "./pcm"

export interface SourceCallbacks {
  onPcm(samples: Int16Array, sampleRate: number): void
  onStreaming(): void
  onLog(line: string): void
  onError(message: string, details: string[]): void
  onServerStats(stats: Extract<ServerMessage, { type: "stats" }>): void
  /** Fired once however the source ends; `reason` is set when it ended without the user asking. */
  onEnded(reason?: string): void
}

export interface RunningSource {
  stop(): void
}

const WORKLET_URL = `${import.meta.env.BASE_URL}pcm-worklet.js`

export async function loadWorklet(context: AudioContext): Promise<void> {
  await context.audioWorklet.addModule(WORKLET_URL)
}

export function startBackendSource(source: SourceId, serial: string | undefined, callbacks: SourceCallbacks): RunningSource {
  const scheme = location.protocol === "https:" ? "wss" : "ws"
  const query = new URLSearchParams({ source })
  if (serial) query.set("serial", serial)
  const socket = new WebSocket(`${scheme}://${location.host}/api/stream?${query}`)
  socket.binaryType = "arraybuffer"

  let stoppedByUser = false
  let reportedError = false

  socket.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) {
      callbacks.onPcm(new Int16Array(event.data), SAMPLE_RATE)
      return
    }
    const message = JSON.parse(event.data as string) as ServerMessage
    if (message.type === "status" && message.state === "streaming") callbacks.onStreaming()
    else if (message.type === "log") callbacks.onLog(message.line)
    else if (message.type === "stats") callbacks.onServerStats(message)
    else if (message.type === "error") {
      reportedError = true
      callbacks.onError(message.message, message.details)
    }
  }
  socket.onerror = () => {
    if (!stoppedByUser && !reportedError) callbacks.onError("无法连接到后端的音频通道", [])
    reportedError = true
  }
  socket.onclose = () => callbacks.onEnded(stoppedByUser ? undefined : "disconnected")

  return {
    stop() {
      stoppedByUser = true
      if (socket.readyState === WebSocket.OPEN) socket.send("stop")
      socket.close()
    },
  }
}

/** Echo cancellation and friends would mangle the other party's voice, so they stay off. */
export async function startMicSource(deviceId: string | undefined, callbacks: SourceCallbacks): Promise<RunningSource> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  })
  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  await context.resume()
  await loadWorklet(context)

  const input = context.createMediaStreamSource(stream)
  const capture = new AudioWorkletNode(context, "pcm-capture")
  capture.port.onmessage = (event: MessageEvent<Float32Array>) => callbacks.onPcm(floatToInt16(event.data), context.sampleRate)
  input.connect(capture)
  capture.connect(context.destination) // outputs nothing; some browsers only pull connected nodes

  let stopped = false
  const stop = (reason?: string) => {
    if (stopped) return
    stopped = true
    capture.port.onmessage = null
    stream.getTracks().forEach((track) => track.stop())
    void context.close()
    callbacks.onEnded(reason)
  }
  stream.getAudioTracks()[0]?.addEventListener("ended", () => stop("设备已断开"))
  callbacks.onLog(`mac-input: ${stream.getAudioTracks()[0]?.label ?? "?"} @ ${context.sampleRate} Hz`)
  callbacks.onStreaming()
  return { stop: () => stop() }
}

export class MonitorPlayer {
  private context?: AudioContext
  private node?: AudioWorkletNode

  async start(): Promise<void> {
    this.context = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" })
    await this.context.resume()
    await loadWorklet(this.context)
    this.node = new AudioWorkletNode(this.context, "pcm-player", { numberOfInputs: 0, outputChannelCount: [1] })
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
