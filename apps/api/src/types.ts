export const SAMPLE_RATE = 48000

export const SOURCE_IDS = [
  "android-call",
  "android-call-both",
  "android-media",
  "android-media-dup",
  "mac-input",
  "test-tone",
] as const

export type SourceId = (typeof SOURCE_IDS)[number]

export type BackendSourceId = Exclude<SourceId, "mac-input">

export function isBackendSource(id: string): id is BackendSourceId {
  return (SOURCE_IDS as readonly string[]).includes(id) && id !== "mac-input"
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

export type ServerMessage =
  | {
      type: "status"
      state: "starting" | "streaming" | "stopped"
      source: SourceId
      serial?: string
      sampleRate: number
      reason?: string
    }
  | { type: "error"; message: string; details: string[] }
  | { type: "log"; line: string }
  | { type: "stats"; totalBytes: number; bytesPerSec: number; stalls: number; uptimeMs: number }
