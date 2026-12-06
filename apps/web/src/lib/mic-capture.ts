import { Downsampler, LevelStore, meterFraction, MICROPHONE_INSECURE, type MicError, micError, MICROPHONE_NOT_FOUND, retriesOnDeviceChange } from "./mic-pcm"

export type MicState = { kind: "off" } | { kind: "starting" } | { kind: "live"; label?: string } | ({ kind: "error" } & MicError)

export interface MicCallbacks {
  /** 16 kHz mono s16le, a fresh buffer each time. */
  onChunk(pcm: Int16Array): void
  onState(state: MicState): void
}

const WORKLET_URL = `${import.meta.env.BASE_URL}mic-worklet.js`
const RETRY_WHILE_MISSING_MS = 3000

/** The Mac's microphone as a second input: it keeps trying while the call runs, so plugging a headset in mid-call connects it. */
export class MicCapture {
  readonly level = new LevelStore()
  private wanted = false
  private deviceId?: string
  private generation = 0
  private stream?: MediaStream
  private context?: AudioContext
  private retryTimer?: ReturnType<typeof setTimeout>
  private lastError?: MicError

  private callbacks: MicCallbacks = { onChunk: () => {}, onState: () => {} }

  setCallbacks(callbacks: MicCallbacks): void {
    this.callbacks = callbacks
  }

  start(deviceId?: string): void {
    this.stop()
    this.wanted = true
    this.deviceId = deviceId || undefined
    navigator.mediaDevices?.addEventListener("devicechange", this.onDeviceChange)
    void this.open()
  }

  stop(): void {
    const wasWanted = this.wanted
    this.wanted = false
    this.generation++
    clearTimeout(this.retryTimer)
    navigator.mediaDevices?.removeEventListener("devicechange", this.onDeviceChange)
    this.release()
    this.level.reset()
    if (wasWanted) this.callbacks.onState({ kind: "off" })
  }

  private release(): void {
    this.stream?.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    this.stream = undefined
    void this.context?.close().catch(() => {})
    this.context = undefined
  }

  private async open(): Promise<void> {
    const generation = ++this.generation
    clearTimeout(this.retryTimer)
    this.release()
    this.callbacks.onState({ kind: "starting" })
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("insecure"), { name: "InsecureContext" })
      const stream = await this.acquire()
      if (generation !== this.generation) return stream.getTracks().forEach((track) => track.stop())
      this.stream = stream
      await this.pipe(stream, generation)
      if (generation !== this.generation) return
      this.lastError = undefined
      this.callbacks.onState({ kind: "live", label: stream.getAudioTracks()[0]?.label || undefined })
    } catch (error) {
      if (generation !== this.generation) return
      this.release()
      this.fail(error instanceof Error && error.name === "InsecureContext" ? MICROPHONE_INSECURE : micError(error))
    }
  }

  private fail(error: MicError): void {
    this.lastError = error
    this.level.reset()
    this.callbacks.onState({ kind: "error", ...error })
    if (retriesOnDeviceChange(error)) this.retryTimer = setTimeout(() => void this.open(), RETRY_WHILE_MISSING_MS)
  }

  /** A saved device that has been unplugged falls back to the system default instead of failing. */
  private async acquire(): Promise<MediaStream> {
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
    if (!this.deviceId) return navigator.mediaDevices.getUserMedia({ audio })
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: this.deviceId } } })
    } catch (error) {
      if (error instanceof Error && error.name === "OverconstrainedError") return navigator.mediaDevices.getUserMedia({ audio })
      throw error
    }
  }

  private async pipe(stream: MediaStream, generation: number): Promise<void> {
    const context = new AudioContext({ latencyHint: "interactive" })
    this.context = context
    await context.resume()
    await context.audioWorklet.addModule(WORKLET_URL)
    if (generation !== this.generation) return
    const downsampler = new Downsampler(context.sampleRate)
    const tap = new AudioWorkletNode(context, "mic-tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
    tap.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (generation !== this.generation) return
      const pcm = downsampler.process(event.data)
      this.level.push(meterFraction(pcm))
      this.callbacks.onChunk(pcm)
    }
    const silent = context.createGain()
    silent.gain.value = 0
    context.createMediaStreamSource(stream).connect(tap).connect(silent).connect(context.destination)
    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (generation !== this.generation) return
        this.release()
        this.fail(MICROPHONE_NOT_FOUND)
      }
    })
  }

  private onDeviceChange = async (): Promise<void> => {
    if (!this.wanted) return
    if (this.lastError) {
      if (retriesOnDeviceChange(this.lastError)) void this.open()
      return
    }
    if (!this.deviceId || !this.stream) return
    const devices = await navigator.mediaDevices.enumerateDevices()
    if (this.wanted && !devices.some((device) => device.kind === "audioinput" && device.deviceId === this.deviceId)) void this.open()
  }
}
