import { existsSync } from "node:fs"
import { AndroidCapture } from "./android-capture.ts"
import { type Capture, FRAME_SAMPLES } from "./capture.ts"
import { CrosstalkGate } from "./crosstalk-gate.ts"
import { EchoFilter } from "./echo-filter.ts"
import type { DeviceStates } from "./device-watcher.ts"
import { AutoGain, FRAME_SECONDS, type GainResult, LevelAccumulator, passThrough } from "./gain.ts"
import type { GpuGate } from "./gpu-gate.ts"
import { int16ToBuffer } from "./pcm.ts"
import { type LocalAsrEngine, LOCAL_PROVIDER } from "./local-asr/engine.ts"
import { localUtteranceSession, reportEngine } from "./local-asr/session.ts"
import { MacAppCapture } from "./mac/mac-app-capture.ts"
import { ResilientCapture } from "./resilient-capture.ts"
import type { SecretReader } from "./secrets.ts"
import { SCRCPY_AUDIO_SOURCES } from "./scrcpy.ts"
import { macPlayback } from "./speak/mac-playback.ts"
import { MIC_GATE, OTHER_GATE } from "./speech-gate.ts"
import { type GateSummary, SttSession, type SttSessionConfig } from "./stt-session.ts"
import { supportsUtterance } from "./stt/batch/index.ts"
import { isLanguage, isProviderId, type Language, type ProviderId, type RecognitionId } from "./stt/types.ts"
import { UtteranceSession, type UtteranceSessionDependencies } from "./utterance-session.ts"
import type { SessionRecorder, SessionStore } from "./session-store.ts"
import { ToneCapture } from "./test-tone.ts"
import { locateAdb, locateScrcpy } from "./tools.ts"
import { SAMPLE_RATE, type ServerMessage, type SourceId, type TranscriptEntry } from "./types.ts"
import { SpeechTracker } from "./utterance-metrics.ts"
import { VoiceActivityDetector } from "./voice-activity.ts"

const STALL_MS = 250
const MAX_BUFFERED_BYTES = 1024 * 1024
const LEVELS_INTERVAL_MS = 250

export interface SessionSink {
  sendJson(message: ServerMessage): void
  sendPcm(data: Buffer): void
  bufferedBytes(): number
  close(): void
}

export interface LinkOptions {
  autoGain: boolean
  /** Start saving as soon as the capture runs, instead of waiting for `begin()`. */
  record: boolean
  /** What 开始 would have carried, when the recording starts at connect. */
  config?: BeginConfig
}

export interface LinkDependencies {
  store: SessionStore
  devices: DeviceStates
  secrets: SecretReader
  /** Replaces the real providers in tests. */
  startProvider?: SttSessionDependenciesStart
  utteranceCall?: UtteranceSessionDependencies["call"]
  localAsr?: LocalAsrEngine
  /** Shared by the local recogniser and translator; switched on for a call by `serialLocal`. */
  gpuGate?: GpuGate
  /** The Core Audio helper for source `mac-app`. */
  macTapPath?: string
  /** Where the page's microphone goes when it is wanted in the phone call, recording or not. */
  micToCall?: MicToCall
}

export interface MicToCall {
  setMode(on: boolean, muted: boolean, serial: string | undefined): void
  push(pcm16k: Buffer): void
}

/** What a channel's recogniser must do, whether it streams or recognises one utterance at a time. */
interface ChannelRecognizer {
  readonly config: { provider?: RecognitionId }
  readonly entries: TranscriptEntry[]
  readonly gateSummary?: GateSummary
  start(): void
  push(samples: Int16Array): void
  stop(): Promise<TranscriptEntry[]>
  abort(): void
  upsert(patch: Partial<TranscriptEntry> & { id: string }): void
}

type SttSessionDependenciesStart = NonNullable<ConstructorParameters<typeof SttSession>[1]["start"]>

/** What the page sends with 开始: the call's topic and key words, and which recogniser to use. */
export interface BeginConfig {
  topic?: string
  keyterms?: string[]
  provider?: string
  translate?: boolean
  mic?: boolean
  /** Hold back silence from the recogniser of the user's microphone; off unless true. */
  micGate?: boolean
  /** Same for the other party's channel. */
  otherGate?: boolean
  /** How the microphone is recognised: streamed (the default) or one utterance at a time with the provider's batch API. */
  micMode?: "realtime" | "utterance"
  /** What the user speaks into the microphone; Chinese is for having it said in Japanese. */
  micLanguage?: Language
  /** Silence the microphone while the other party's channel has speech (and a short tail after it); off unless true. */
  muteMicWhileOther?: boolean
  /** Drop a line of the user's that nearly repeats one the other party said a moment ago; off unless true. */
  dropEchoLines?: boolean
  /** Let the local recogniser and the local translator run one at a time; off unless true. */
  serialLocal?: boolean
}

export function parseBeginConfig(text: string): BeginConfig {
  try {
    const parsed = JSON.parse(text) as BeginConfig
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function sttConfigOf(config: BeginConfig): SttSessionConfig {
  const provider: ProviderId | undefined = config.provider && isProviderId(config.provider) ? config.provider : undefined
  const keyterms = (config.keyterms ?? []).map((term) => String(term).trim()).filter(Boolean)
  return { provider, topic: config.topic?.trim() || undefined, keyterms, translate: Boolean(config.translate), gate: config.otherGate === true ? OTHER_GATE : undefined }
}

type Phase = "starting" | "streaming" | "reconnecting"

/**
 * One page's connection to the phone. The capture runs from the moment the page connects, so the
 * stream is already warm when `begin()` is called; until then audio is read and discarded.
 */
export class CaptureLink {
  private capture?: Capture
  private statsTimer?: NodeJS.Timeout
  private levelsTimer?: NodeJS.Timeout
  private ended = false
  private phase: Phase = "starting"
  private autoGain: boolean
  private readonly gain = new AutoGain()
  private readonly voice = new VoiceActivityDetector(FRAME_SECONDS)
  private readonly levels = new LevelAccumulator()
  private readonly speech = new SpeechTracker(FRAME_SECONDS * 1000)
  private recorder?: SessionRecorder
  private stt?: ChannelRecognizer
  private micStt?: ChannelRecognizer
  private endLocal?: () => void
  private crosstalk?: CrosstalkGate
  private echo?: EchoFilter
  private firstStreamingAt?: number
  private totalBytes = 0
  private bytesThisSecond = 0
  private stalls = 0
  private droppedFrames = 0
  private lastFrameAt = 0
  private reconnects = 0
  private lastError?: string

  constructor(
    private readonly source: SourceId,
    private readonly serial: string | undefined,
    private readonly sink: SessionSink,
    private readonly dependencies: LinkDependencies,
    options: LinkOptions,
  ) {
    this.autoGain = options.autoGain
    if (options.record) this.begin(options.config)
  }

  private micToCallOn = false

  get recording(): boolean {
    return Boolean(this.recorder)
  }

  async start(): Promise<void> {
    this.status()
    try {
      this.capture = await this.createCapture()
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error), [])
      return
    }
    if (this.ended) return
    this.statsTimer = setInterval(() => this.sendStats(), 1000)
    this.levelsTimer = setInterval(() => this.sendLevels(), LEVELS_INTERVAL_MS)
    await this.capture.start({
      onPcm: (samples) => this.forward(samples),
      onLog: (line) => {
        console.log(`[${this.source}] ${line}`)
        if (!this.ended) this.sink.sendJson({ type: "log", line })
      },
      onError: (message, details) => this.fail(message, details),
      onStreaming: () => {
        this.phase = "streaming"
        this.firstStreamingAt ??= Date.now()
        this.status()
      },
      onReconnecting: (reason, attempt) => {
        this.phase = "reconnecting"
        this.reconnects++
        this.lastFrameAt = 0
        this.sink.sendJson({ type: "log", line: `重连第 ${attempt} 次：${reason}` })
        this.status(reason)
      },
    })
  }

  private async createCapture(): Promise<Capture> {
    if (this.source === "test-tone") return new ToneCapture()
    if (this.source === "mac-app") return this.createMacAppCapture()

    const { info: adbInfo, adb } = await locateAdb()
    if (!adb) throw new Error(adbInfo.error ?? "adb 不可用")
    const scrcpy = await locateScrcpy()
    if (!scrcpy.version || !scrcpy.serverPath) throw new Error(scrcpy.info.error ?? "scrcpy 不可用")
    const { serial } = this
    if (!serial) throw new Error("没有指定手机序列号（serial）")

    const { version, serverPath } = scrcpy
    return new ResilientCapture({
      devices: this.dependencies.devices,
      serial,
      createCapture: () =>
        new AndroidCapture({ adb, serial, serverJarPath: serverPath, serverVersion: version, source: SCRCPY_AUDIO_SOURCES[this.source as Exclude<SourceId, "test-tone" | "mac-app">] }),
    })
  }

  private createMacAppCapture(): Capture {
    const { macTapPath } = this.dependencies
    if (!macTapPath || !existsSync(macTapPath)) throw new Error("还没有装 mac-tap 助手：在终端运行 app 目录下的 mac-tap/setup.sh")
    if (!this.serial) throw new Error("没有指定要采集的 app（app=<bundle id>）")
    return new MacAppCapture({ helper: macTapPath, app: this.serial })
  }

  setAutoGain(on: boolean): void {
    this.autoGain = on
  }

  begin(config: BeginConfig = {}): void {
    if (this.recorder || this.ended) return
    const stt = sttConfigOf(config)
    const local = config.provider === LOCAL_PROVIDER ? this.dependencies.localAsr : undefined
    this.recorder = this.dependencies.store.start({ source: this.source, serial: this.serial, autoGain: this.autoGain, topic: stt.topic, keyterms: stt.keyterms, provider: local ? LOCAL_PROVIDER : stt.provider })
    if (this.dependencies.gpuGate) this.dependencies.gpuGate.enabled = config.serialLocal === true
    this.echo = config.dropEchoLines === true ? new EchoFilter() : undefined
    const micLanguage = isLanguage(config.micLanguage) ? config.micLanguage : "ja"
    if (local) this.beginLocal(local, stt, Boolean(config.mic), micLanguage)
    else this.beginCloud(config, stt, micLanguage)
    this.crosstalk = config.muteMicWhileOther === true && this.micStt ? new CrosstalkGate((samples) => this.micStt?.push(samples)) : undefined
    this.totalBytes = this.bytesThisSecond = this.stalls = this.droppedFrames = this.reconnects = 0
    this.lastFrameAt = 0
    this.levels.take()
    this.status()
  }

  /** Both channels go to the model on this machine; nothing of this call is sent to a cloud recogniser. */
  private beginLocal(engine: LocalAsrEngine, { topic, keyterms }: SttSessionConfig, mic: boolean, language: Language): void {
    const send = this.relay
    const holder = `call:${this.recorder!.id}`
    const deps = { secrets: this.dependencies.secrets, send }
    engine.hold(holder)
    this.stt = localUtteranceSession(engine, { speaker: "other", sampleRate: 48000, topic, keyterms }, deps)
    this.stt.start()
    if (mic) {
      this.micStt = localUtteranceSession(engine, { speaker: "me", language, sampleRate: 16000, topic, keyterms }, deps)
      this.micStt.start()
    }
    const unsubscribe = reportEngine(engine, mic ? ["other", "me"] : ["other"], send)
    this.endLocal = () => {
      unsubscribe()
      engine.release(holder)
    }
  }

  private beginCloud(config: BeginConfig, stt: SttSessionConfig, language: Language): void {
    this.stt = new SttSession(stt, {
      secrets: this.dependencies.secrets,
      send: this.relay,
      spans: () => this.speech.spans,
      start: this.dependencies.startProvider,
    })
    this.stt.start()
    if (config.mic && stt.provider && config.micMode === "utterance" && supportsUtterance(stt.provider)) {
      this.micStt = new UtteranceSession(
        { provider: stt.provider, topic: stt.topic, keyterms: stt.keyterms, translate: stt.translate && language === "ja", language },
        {
          secrets: this.dependencies.secrets,
          send: this.relay,
          call: this.dependencies.utteranceCall,
        },
      )
      this.micStt.start()
    } else if (config.mic && stt.provider) {
      this.micStt = new SttSession(
        { ...stt, translate: stt.translate && language === "ja", language, speaker: "me", sampleRate: 16000, idPrefix: "me", gate: config.micGate === true ? MIC_GATE : undefined },
        {
          secrets: this.dependencies.secrets,
          send: this.relay,
          spans: () => [],
          start: this.dependencies.startProvider,
        },
      )
      this.micStt.start()
    }
  }

  /** Every message of the recognisers; the user's lines that only repeat the other party's are dropped here, where both channels meet. */
  private readonly relay = (message: ServerMessage): void => {
    if (this.ended) return
    if (message.type === "final" && this.echo && message.entry.lang !== "zh" && this.isEcho(message.entry)) return
    this.sink.sendJson(message)
  }

  private isEcho(entry: TranscriptEntry): boolean {
    const spoken = { text: entry.text, kana: entry.reading?.kana }
    const now = Date.now()
    if (entry.speaker !== "me") {
      this.echo!.noteOther(spoken, now)
      return false
    }
    const match = this.echo!.echoOf(spoken, now)
    if (!match) return false
    console.debug(`[echo] dropped ${entry.id} "${entry.text}" ~ "${match.other.text}" (${match.score.toFixed(2)})`)
    const index = this.micStt?.entries.findIndex((candidate) => candidate.id === entry.id) ?? -1
    if (index >= 0) this.micStt!.entries.splice(index, 1)
    this.sink.sendJson({ type: "partial", speaker: "me", text: "" })
    this.sink.sendJson({ type: "utterance_discard", id: entry.id })
    return true
  }

  /** Stops saving but keeps the capture warm for the next `begin()`. */
  async endRecording(): Promise<void> {
    const recorder = this.recorder
    if (!recorder) return
    this.recorder = undefined
    this.status()
    const transcript = await this.stopStt()
    const session = await this.dependencies.store.finish(recorder, { reconnects: this.reconnects, error: this.lastError, transcript })
    this.lastError = undefined
    if (session && !this.ended) this.sink.sendJson({ type: "recorded", session })
  }

  private async stopStt(): Promise<TranscriptEntry[]> {
    const stt = this.stt
    const micStt = this.micStt
    this.crosstalk?.flush()
    this.crosstalk = undefined
    this.stt = undefined
    this.micStt = undefined
    const endLocal = this.endLocal
    this.endLocal = undefined
    const [otherEntries, meEntries] = await Promise.all([stt ? stt.stop() : Promise.resolve([]), micStt ? micStt.stop() : Promise.resolve([])])
    endLocal?.()
    this.releaseGpuGate()
    if (stt) this.sink.sendJson({ type: "stt_status", provider: stt.config.provider, state: "off" })
    if (micStt) this.sink.sendJson({ type: "stt_status", speaker: "me", provider: micStt.config.provider, state: "off" })
    if (!endLocal) {
      this.logGateSummary("对方", stt?.gateSummary)
      this.logGateSummary("我", micStt?.gateSummary)
    }
    return [...otherEntries, ...meEntries].sort((a, b) => a.startMs - b.startMs)
  }

  private releaseMicToCall(): void {
    if (!this.micToCallOn) return
    this.micToCallOn = false
    this.dependencies.micToCall?.setMode(false, false, this.serial)
  }

  private releaseGpuGate(): void {
    if (this.dependencies.gpuGate) this.dependencies.gpuGate.enabled = false
  }

  private logGateSummary(channel: string, summary: GateSummary | undefined): void {
    if (!summary || !summary.receivedSeconds) return
    const { receivedSeconds, sentSeconds } = summary
    const saved = receivedSeconds > 0 ? Math.round((1 - sentSeconds / receivedSeconds) * 100) : 0
    this.sink.sendJson({ type: "log", line: `${channel}的声音：收到 ${Math.round(receivedSeconds)} 秒，上传识别 ${Math.round(sentSeconds)} 秒（省 ${saved}%）` })
  }

  setTopic(topic: string): void {
    this.recorder?.updateTopic(topic)
  }

  /** The page's microphone goes into the phone call, whether or not a recording runs; `muted` keeps it out while recognition goes on. */
  setMicToCall(on: boolean, muted: boolean): void {
    if (this.ended) return
    this.micToCallOn = on
    this.dependencies.micToCall?.setMode(on, muted, this.serial)
  }

  /** Receives 16 kHz mono s16le PCM from the browser microphone: into the call when asked, and to recognition when it is on. */
  pushMicPcm(pcm16k: Buffer): void {
    if (this.micToCallOn && !this.ended) this.dependencies.micToCall?.push(pcm16k)
    if (!this.recorder || this.ended || !this.micStt) return
    const count = Math.floor(pcm16k.byteLength / 2)
    if (!count) return
    const samples = new Int16Array(count)
    if (!macPlayback.audible) for (let i = 0; i < count; i++) samples[i] = pcm16k.readInt16LE(i * 2)
    if (this.crosstalk) this.crosstalk.push(samples, Date.now())
    else this.micStt.push(samples)
  }

  /** The page's own turns and the model's answers join the transcript here. */
  upsertEntry(patch: Partial<TranscriptEntry> & { id: string }): void {
    if (patch.id.startsWith("me") && this.micStt) this.micStt.upsert(patch)
    else this.stt?.upsert(patch)
  }

  private forward(samples: Int16Array): void {
    if (this.ended) return
    const result: GainResult = this.autoGain ? this.gain.process(samples) : passThrough(samples)
    const voice = this.voice.push(result.out.rmsDb)
    this.speech.push(voice, Date.now())
    this.crosstalk?.noteOther(voice.active, Date.now())
    const recorder = this.recorder
    if (!recorder) return

    const now = performance.now()
    if (this.lastFrameAt && now - this.lastFrameAt > STALL_MS + (FRAME_SAMPLES / SAMPLE_RATE) * 1000) this.stalls++
    this.lastFrameAt = now
    this.levels.add(result)
    recorder.write(result.samples)
    this.stt?.push(result.samples)

    if (this.sink.bufferedBytes() > MAX_BUFFERED_BYTES) {
      this.droppedFrames++
      return
    }
    const data = int16ToBuffer(result.samples)
    this.totalBytes += data.length
    this.bytesThisSecond += data.length
    this.sink.sendPcm(data)
  }

  private status(reason?: string, state: Phase | "stopped" = this.phase): void {
    this.sink.sendJson({
      type: "status",
      state,
      recording: Boolean(this.recorder),
      sessionId: this.recorder?.id,
      source: this.source,
      serial: this.serial,
      sampleRate: SAMPLE_RATE,
      reason,
    })
  }

  private sendStats(): void {
    if (!this.recorder) return
    this.sink.sendJson({
      type: "stats",
      totalBytes: this.totalBytes,
      bytesPerSec: this.bytesThisSecond,
      stalls: this.stalls + this.droppedFrames,
      reconnects: this.reconnects,
      uptimeMs: Date.now() - (this.firstStreamingAt ?? Date.now()),
    })
    this.bytesThisSecond = 0
  }

  private sendLevels(): void {
    const report = this.levels.take()
    if (report) this.sink.sendJson({ type: "levels", ...report, speaking: this.voice.speaking })
  }

  private fail(message: string, details: string[]): void {
    if (this.ended) return
    console.error(`[${this.source}] ${message}`, details.length ? `\n${details.join("\n")}` : "")
    this.lastError = message
    this.sink.sendJson({ type: "error", message, details })
    void this.close("error")
  }

  async close(reason: string): Promise<void> {
    if (this.ended) return
    this.ended = true
    this.releaseMicToCall()
    clearInterval(this.statsTimer)
    clearInterval(this.levelsTimer)
    const recorder = this.recorder
    this.recorder = undefined
    await this.capture?.stop()
    const transcript = await this.stopStt()
    if (recorder) await this.dependencies.store.finish(recorder, { reconnects: this.reconnects, error: this.lastError, transcript })
    this.status(reason, "stopped")
    this.sink.close()
  }

  closeNow(): void {
    this.ended = true
    this.releaseMicToCall()
    clearInterval(this.statsTimer)
    clearInterval(this.levelsTimer)
    this.capture?.stopNow()
    const transcript = [...(this.stt?.entries ?? []), ...(this.micStt?.entries ?? [])].sort((a, b) => a.startMs - b.startMs)
    this.stt?.abort()
    this.micStt?.abort()
    this.endLocal?.()
    this.endLocal = undefined
    this.releaseGpuGate()
    this.stt = undefined
    this.micStt = undefined
    this.recorder?.finishNow({ reconnects: this.reconnects, error: this.lastError, transcript })
    this.recorder = undefined
  }
}

/** A page that merely loaded must not take the phone from the page that is recording. */
export function refusesTakeover(activeRecording: boolean, requestRecord: boolean): boolean {
  return activeRecording && !requestRecord
}

export class SessionManager {
  private active?: CaptureLink

  constructor(private readonly dependencies: LinkDependencies) {}

  get busyRecording(): boolean {
    return this.active?.recording ?? false
  }

  async start(source: SourceId, serial: string | undefined, sink: SessionSink, options: LinkOptions): Promise<CaptureLink> {
    const previous = this.active
    const link = new CaptureLink(source, serial, sink, this.dependencies, options)
    this.active = link
    await previous?.close("replaced")
    // start() only returns when the capture ends, so the link is handed out while it runs
    if (this.active === link) void link.start()
    return link
  }

  release(link: CaptureLink): void {
    if (this.active === link) this.active = undefined
  }

  endAllNow(): void {
    this.active?.closeNow()
    this.active = undefined
  }
}
