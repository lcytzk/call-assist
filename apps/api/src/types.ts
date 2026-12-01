export const SAMPLE_RATE = 48000

/** `android-media-dup` is the app's one real source; `android-call` is experimental and `test-tone` is for scripts. */
export const SOURCE_IDS = ["android-media-dup", "android-call", "test-tone"] as const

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
