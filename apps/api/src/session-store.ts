import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs"
import { join } from "node:path"
import { Decimator48to16 } from "./downsample.ts"
import type { RecognitionId } from "./stt/types.ts"
import type { SessionRecord, SessionSummary, SourceId, TranscriptEntry } from "./types.ts"
import { planTrim } from "./voice-activity.ts"
import { copyWavRange, patchWavSizes, WAV_HEADER_BYTES, wavFrameLevels, wavHeader } from "./wav.ts"

export const RECORDING_SAMPLE_RATE = 16000
const FRAME_SAMPLES = 320 // 20 ms
const FRAME_SECONDS = FRAME_SAMPLES / RECORDING_SAMPLE_RATE
const AUDIO_FILE = "audio.wav"
const META_FILE = "session.json"
const TRANSCRIPT_FILE = "transcript.jsonl"
const MIN_RECORDING_SECONDS = 0.5
const SESSION_ID = /^\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?$/

export interface RecordingStart {
  source: SourceId
  serial?: string
  autoGain: boolean
  topic?: string
  keyterms?: string[]
  provider?: RecognitionId
}

export interface RecordingEnd {
  reconnects: number
  error?: string
  /** Entries with times counted from the start of the untrimmed recording. */
  transcript?: TranscriptEntry[]
}

function localStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function writeRecord(dir: string, record: SessionRecord): void {
  writeFileSync(join(dir, META_FILE), JSON.stringify(record, null, 2))
}

function readRecord(dir: string): SessionRecord | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, META_FILE), "utf8")) as SessionRecord
  } catch {
    return undefined
  }
}

function shiftEntry(entry: TranscriptEntry, offsetMs: number): TranscriptEntry {
  return { ...entry, startMs: Math.max(0, Math.round(entry.startMs - offsetMs)), endMs: Math.max(0, Math.round(entry.endMs - offsetMs)) }
}

function writeTranscript(dir: string, entries: TranscriptEntry[], offsetMs: number): void {
  const ordered = [...entries].sort((a, b) => a.startMs - b.startMs)
  writeFileSync(join(dir, TRANSCRIPT_FILE), ordered.map((entry) => JSON.stringify(shiftEntry(entry, offsetMs))).join("\n") + (ordered.length ? "\n" : ""))
}

export function readTranscriptFile(dir: string): TranscriptEntry[] {
  try {
    return readFileSync(join(dir, TRANSCRIPT_FILE), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as TranscriptEntry)
  } catch {
    return []
  }
}

function dataBytesOf(path: string): number {
  const bytes = Math.max(0, statSync(path).size - WAV_HEADER_BYTES)
  return bytes - (bytes % 2)
}

/**
 * Cuts the head and tail that hold no speech. The untrimmed file stays until the trimmed one is
 * complete, so a failure leaves the full recording behind.
 */
export function trimRecording(dir: string, record: SessionRecord): SessionRecord {
  const audioPath = join(dir, AUDIO_FILE)
  const dataBytes = dataBytesOf(audioPath)
  const totalSamples = dataBytes / 2
  const originalDurationSec = totalSamples / RECORDING_SAMPLE_RATE
  const plan = planTrim(wavFrameLevels(audioPath, dataBytes, FRAME_SAMPLES), FRAME_SECONDS)
  const startSample = plan.startFrame * FRAME_SAMPLES
  const endSample = Math.min(totalSamples, plan.endFrame * FRAME_SAMPLES)

  let durationSec = originalDurationSec
  if (startSample > 0 || endSample < totalSamples) {
    const temporary = join(dir, `${AUDIO_FILE}.trimming`)
    copyWavRange(audioPath, temporary, startSample, endSample, RECORDING_SAMPLE_RATE)
    renameSync(temporary, audioPath)
    durationSec = (endSample - startSample) / RECORDING_SAMPLE_RATE
  }
  return {
    ...record,
    speech: plan.speech,
    durationSec,
    trim: { startSec: startSample / RECORDING_SAMPLE_RATE, endSec: endSample / RECORDING_SAMPLE_RATE, originalDurationSec },
    finalized: true,
  }
}

function finalizeAudio(dir: string, record: SessionRecord): SessionRecord {
  try {
    return trimRecording(dir, record)
  } catch (error) {
    rmSync(join(dir, `${AUDIO_FILE}.trimming`), { force: true })
    return { ...record, finalized: true, error: `裁剪静音失败，保留完整录音：${error instanceof Error ? error.message : String(error)}` }
  }
}

/** Writes one conversation to disk as it arrives; a crash loses at most the last write. */
export class SessionRecorder {
  private readonly decimator = new Decimator48to16()
  private fd?: number
  private samples = 0
  private closed = false
  writeError?: string

  constructor(
    readonly dir: string,
    private record: SessionRecord,
  ) {
    this.fd = openSync(join(dir, AUDIO_FILE), "w")
    writeSync(this.fd, wavHeader(0, RECORDING_SAMPLE_RATE))
    writeRecord(dir, record)
  }

  get id(): string {
    return this.record.id
  }

  get seconds(): number {
    return this.samples / RECORDING_SAMPLE_RATE
  }

  /** The topic is editable during the call; what the replies used last is what the session keeps. */
  updateTopic(topic: string): void {
    this.record = { ...this.record, topic: topic.trim() || undefined }
    writeRecord(this.dir, this.record)
  }

  write(samples48k: Int16Array): void {
    if (this.fd === undefined || this.writeError) return
    const samples = this.decimator.push(samples48k)
    try {
      writeSync(this.fd, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength))
      this.samples += samples.length
    } catch (error) {
      this.writeError = `写入录音失败：${error instanceof Error ? error.message : String(error)}`
    }
  }

  private closeFile(): void {
    if (this.closed) return
    this.closed = true
    if (this.fd === undefined) return
    try {
      patchWavSizes(this.fd, fstatSync(this.fd).size - WAV_HEADER_BYTES)
    } finally {
      closeSync(this.fd)
      this.fd = undefined
    }
  }

  private endedRecord({ reconnects, error }: RecordingEnd): SessionRecord {
    return {
      ...this.record,
      endedAt: new Date().toISOString(),
      reconnects,
      durationSec: this.seconds,
      error: error ?? this.writeError,
    }
  }

  /** Finishes the file and trims it; a recording too short to hold anything is dropped. */
  finish(end: RecordingEnd): SessionRecord | undefined {
    this.closeFile()
    if (this.seconds < MIN_RECORDING_SECONDS) {
      rmSync(this.dir, { recursive: true, force: true })
      return undefined
    }
    const ended = this.endedRecord(end)
    writeRecord(this.dir, ended)
    const finalized = finalizeAudio(this.dir, ended)
    const entries = end.transcript ?? []
    if (entries.length) {
      writeTranscript(this.dir, entries, (finalized.trim?.startSec ?? 0) * 1000)
      finalized.transcript = { provider: finalized.provider, count: entries.length }
    }
    writeRecord(this.dir, finalized)
    return finalized
  }

  /** For process exit: the header is fixed, trimming waits for the next start. */
  finishNow(end: RecordingEnd): void {
    this.closeFile()
    if (this.seconds < MIN_RECORDING_SECONDS) rmSync(this.dir, { recursive: true, force: true })
    else {
      const ended = this.endedRecord(end)
      if (end.transcript?.length) {
        writeTranscript(this.dir, end.transcript, 0)
        ended.transcript = { provider: ended.provider, count: end.transcript.length }
        ended.transcriptRaw = true
      }
      writeRecord(this.dir, ended)
    }
  }
}

export class SessionStore {
  private readonly recording = new Map<string, SessionRecorder>()
  private readonly processing = new Set<string>()

  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true })
  }

  static isValidId(id: string): boolean {
    return SESSION_ID.test(id)
  }

  start(options: RecordingStart): SessionRecorder {
    const startedAt = new Date()
    const stamp = localStamp(startedAt)
    let id = stamp
    for (let n = 2; existsSync(join(this.root, id)); n++) id = `${stamp}-${n}`
    const dir = join(this.root, id)
    mkdirSync(dir)
    const recorder = new SessionRecorder(dir, {
      id,
      ...options,
      startedAt: startedAt.toISOString(),
      sampleRate: RECORDING_SAMPLE_RATE,
      durationSec: 0,
      reconnects: 0,
      finalized: false,
    })
    this.recording.set(id, recorder)
    return recorder
  }

  /** The tick lets the caller's status message go out before the trim blocks the loop. */
  async finish(recorder: SessionRecorder, end: RecordingEnd): Promise<SessionSummary | undefined> {
    this.processing.add(recorder.id)
    let record: SessionRecord | undefined
    try {
      await new Promise((resolve) => setImmediate(resolve))
      record = recorder.finish(end)
    } finally {
      this.recording.delete(recorder.id)
      this.processing.delete(recorder.id)
    }
    return record && this.summarize(record)
  }

  finishAllNow(): void {
    for (const recorder of this.recording.values()) recorder.finishNow({ reconnects: 0 })
    this.recording.clear()
  }

  private summarize(record: SessionRecord): SessionSummary {
    const live = this.recording.get(record.id)
    return {
      ...record,
      durationSec: live ? live.seconds : record.durationSec,
      recording: Boolean(live),
      processing: this.processing.has(record.id),
    }
  }

  list(): SessionSummary[] {
    const records = readdirSync(this.root)
      .filter((name) => SessionStore.isValidId(name))
      .map((name) => readRecord(join(this.root, name)))
      .filter((record): record is SessionRecord => Boolean(record))
    return records.map((record) => this.summarize(record)).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }

  get(id: string): SessionSummary | undefined {
    if (!SessionStore.isValidId(id)) return undefined
    const record = readRecord(join(this.root, id))
    return record && this.summarize(record)
  }

  transcript(id: string): TranscriptEntry[] | undefined {
    if (!SessionStore.isValidId(id) || !existsSync(join(this.root, id))) return undefined
    return readTranscriptFile(join(this.root, id))
  }

  audioPath(id: string): string | undefined {
    if (!SessionStore.isValidId(id)) return undefined
    const path = join(this.root, id, AUDIO_FILE)
    return existsSync(path) ? path : undefined
  }

  delete(id: string): "deleted" | "missing" | "busy" {
    if (!SessionStore.isValidId(id) || !existsSync(join(this.root, id))) return "missing"
    if (this.recording.has(id) || this.processing.has(id)) return "busy"
    rmSync(join(this.root, id), { recursive: true, force: true })
    return "deleted"
  }

  /** Finishes recordings that an earlier crash or exit left unfinalized. */
  recoverUnfinished(): number {
    let recovered = 0
    for (const name of readdirSync(this.root).filter((entry) => SessionStore.isValidId(entry))) {
      const dir = join(this.root, name)
      const record = readRecord(dir)
      if (!record || record.finalized || this.recording.has(name) || this.processing.has(name)) continue
      rmSync(join(dir, `${AUDIO_FILE}.trimming`), { force: true })
      const audioPath = join(dir, AUDIO_FILE)
      if (!existsSync(audioPath) || dataBytesOf(audioPath) === 0) {
        rmSync(dir, { recursive: true, force: true })
        continue
      }
      const fd = openSync(audioPath, "r+")
      try {
        patchWavSizes(fd, dataBytesOf(audioPath))
      } finally {
        closeSync(fd)
      }
      const ended: SessionRecord = {
        ...record,
        endedAt: record.endedAt ?? statSync(audioPath).mtime.toISOString(),
        durationSec: dataBytesOf(audioPath) / 2 / RECORDING_SAMPLE_RATE,
      }
      const finalized = finalizeAudio(dir, ended)
      if (finalized.transcriptRaw) {
        writeTranscript(dir, readTranscriptFile(dir), (finalized.trim?.startSec ?? 0) * 1000)
        delete finalized.transcriptRaw
      }
      writeRecord(dir, finalized)
      recovered++
    }
    return recovered
  }
}
