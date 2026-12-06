import type { Reading } from "./kana/types.ts"
import type { RecognitionId } from "./stt/types.ts"

export const SAMPLE_RATE = 48000

/** `android-media-dup` is the app's one real source; `android-call` is experimental, `mac-app` takes one Mac app's output (a call app on this Mac) and `test-tone` is for scripts. */
export const SOURCE_IDS = ["android-media-dup", "android-call", "test-tone", "mac-app"] as const

export type SourceId = (typeof SOURCE_IDS)[number]

export function isSourceId(id: string): id is SourceId {
  return (SOURCE_IDS as readonly string[]).includes(id)
}

export type AdbDeviceState = "device" | "unauthorized" | "offline" | string

export interface AdbDevice {
  serial: string
  state: AdbDeviceState
  model?: string
  androidVersion?: string
  sdk?: number
}

export type DevicesStatus =
  | "adb_missing"
  | "no_device"
  | "unauthorized"
  | "offline"
  | "ready"
  | "adb_error"

export interface ToolInfo {
  available: boolean
  path?: string
  version?: string
  error?: string
}

export interface DevicesResponse {
  status: DevicesStatus
  adb: ToolInfo
  scrcpy: ToolInfo & { serverPath?: string }
  devices: AdbDevice[]
}

export interface SessionTrim {
  /** Where the saved audio begins on the untrimmed timeline: transcript time + this = recording time. */
  startSec: number
  endSec: number
  originalDurationSec: number
}

/** The model's reading of a line the recogniser got wrong; the recognised text itself stays as it was. */
export interface HeardCorrection {
  ja: string
  zh: string
}

export interface ReplyBody {
  ja: string
  zh: string
  note?: string
  /** What the model understood of the user's terse Chinese, shown so a misread is visible. */
  intent?: string
  /** The reply's reading, computed by code, never taken from the model. */
  reading: Reading
  /** The reply is longer than a beginner should say in one go. */
  long?: boolean
  model?: string
  effort?: string
  durationMs?: number
}

/**
 * One turn of the call. `other` is what the other party said (from speech recognition or typed by
 * hand); `me` is what the user typed in Chinese, with the Japanese reply that came out of it.
 */
export interface TranscriptEntry {
  id: string
  speaker: "other" | "me"
  source: "stt" | "manual" | "typed"
  /** For `me`: an intent to turn into a reply (`note` only in recordings made before notes moved into the topic). */
  kind?: "intent" | "note" | "speak"
  provider?: RecognitionId
  /** Japanese for `other`, the user's Chinese for `me`; for a line said for the user (`kind: "speak"`) the Japanese that is spoken. */
  text: string
  /** The line is Chinese (the user's microphone recognised in Chinese), not Japanese. */
  lang?: "zh"
  /** `kind: "speak"`: the line really went out (played into the call or on this Mac). */
  said?: boolean
  /** `kind: "speak"`: what the user said in Chinese, which the Japanese came from. */
  fromZh?: string
  /** `kind: "speak"`: which model made the Japanese and its back-translation, as it was when the line was translated. */
  engine?: "deepseek" | "claude" | "plamo"
  reading?: Reading
  startMs: number
  endMs: number
  timing: "provider" | "estimated" | "manual"
  firstPartialMs?: number
  finalMs?: number
  /** Final to reply ready, as the page measured it. */
  replyMs?: number
  /** Final to Chinese ready, when the call only translated (suggested replies off). */
  zhMs?: number
  /** The provider's own translation (Soniox, when asked for). */
  translation?: string
  /** The model's Chinese for what the other party said. */
  zh?: string
  /** Why the local translation of this line failed. */
  zhError?: string
  heard?: HeardCorrection
  reply?: ReplyBody
  replyError?: string
}

export interface TranscriptMeta {
  provider?: RecognitionId
  count: number
}

export interface SessionRecord {
  id: string
  source: SourceId
  serial?: string
  autoGain: boolean
  startedAt: string
  endedAt?: string
  sampleRate: number
  durationSec: number
  reconnects: number
  /** False until the audio file is finished and trimmed. */
  finalized: boolean
  /** False when no speech was heard; the audio is then only a short sample. */
  speech?: boolean
  trim?: SessionTrim
  error?: string
  /** 「本次通话主题」, the user's goal in Chinese. */
  topic?: string
  keyterms?: string[]
  provider?: RecognitionId
  transcript?: TranscriptMeta
  /** The transcript was saved before the audio was trimmed; its times still count from the untrimmed start. */
  transcriptRaw?: boolean
}

export interface SessionSummary extends SessionRecord {
  recording: boolean
  processing: boolean
}

export type ServerMessage =
  | {
      type: "status"
      state: "starting" | "streaming" | "reconnecting" | "stopped"
      /** Whether the audio of this link is being saved as a session right now. */
      recording: boolean
      sessionId?: string
      source: SourceId
      serial?: string
      sampleRate: number
      reason?: string
    }
  | { type: "error"; message: string; details: string[] }
  | { type: "log"; line: string }
  | { type: "stats"; totalBytes: number; bytesPerSec: number; stalls: number; reconnects: number; uptimeMs: number }
  | {
      type: "levels"
      rawRmsDb: number
      rawPeakDb: number
      outRmsDb: number
      outPeakDb: number
      gainDb: number
      speaking: boolean
    }
  | { type: "recorded"; session: SessionSummary }
  | {
      type: "stt_status"
      speaker?: "other" | "me"
      provider?: RecognitionId
      state: "off" | "unconfigured" | "connecting" | "live" | "reconnecting" | "closed" | "error"
      message?: string
      reconnects?: number
    }
  | { type: "stt_error"; speaker?: "other" | "me"; message: string; fatal: boolean }
  | { type: "partial"; speaker?: "other" | "me"; text: string }
  | { type: "final"; entry: TranscriptEntry }
  | { type: "entry_update"; id: string; patch: Partial<TranscriptEntry> }
  /** Utterance mode only: someone started speaking (the user unless `speaker` says otherwise); the line is a placeholder until its `final` (same id) arrives. */
  | { type: "utterance_pending"; id: string; startMs: number; speaker?: "other" }
  | { type: "utterance_discard"; id: string }
  | { type: "utterance_error"; id: string; message: string }
