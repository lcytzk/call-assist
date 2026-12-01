import type { BackendSourceId } from "./types.ts"

export const DEVICE_JAR_PATH = "/data/local/tmp/scrcpy-server.jar"

/** Codec id of "raw" in scrcpy's wire protocol (AudioCodec.RAW). */
export const RAW_CODEC_ID = 0x00726177

export interface ScrcpyAudioSource {
  audioSource: string
  dup: boolean
}

export const SCRCPY_AUDIO_SOURCES: Record<Exclude<BackendSourceId, "test-tone">, ScrcpyAudioSource> = {
  "android-call": { audioSource: "voice-call-downlink", dup: false },
  "android-call-both": { audioSource: "voice-call", dup: false },
  "android-media": { audioSource: "output", dup: false },
  "android-media-dup": { audioSource: "playback", dup: true },
}

export interface ServerArgsOptions {
  version: string
  scid: number
  audioSource: string
  dup: boolean
}

/** The server parses the scid as a signed 32-bit hex number. */
export function randomScid(): number {
  return Math.floor(Math.random() * 0x7fffffff)
}

export function formatScid(scid: number): string {
  return scid.toString(16).padStart(8, "0")
}

export function socketName(scid: number): string {
  return `scrcpy_${formatScid(scid)}`
}

/**
 * Stream meta stays on (the default): after the dummy byte the server sends a 4-byte codec id,
 * which is also how it reports that audio capture failed (id 0) or was misconfigured (id 1).
 */
export function buildServerArgs({ version, scid, audioSource, dup }: ServerArgsOptions): string[] {
  const args = [
    version,
    `scid=${formatScid(scid)}`,
    "log_level=info",
    "tunnel_forward=true",
    "video=false",
    "control=false",
    "audio=true",
    "audio_codec=raw",
    `audio_source=${audioSource}`,
  ]
  if (dup) args.push("audio_dup=true")
  args.push("send_device_meta=false", "send_frame_meta=false", "send_dummy_byte=true", "cleanup=true")
  return args
}

export function buildShellCommand(options: ServerArgsOptions): string {
  const args = buildServerArgs(options).join(" ")
  return `CLASSPATH=${DEVICE_JAR_PATH} app_process / com.genymobile.scrcpy.Server ${args}`
}

export type StreamHeader =
  | { kind: "raw" }
  | { kind: "disabled" }
  | { kind: "config-error" }
  | { kind: "unknown"; codecId: number }

export function parseStreamHeader(header: Buffer): StreamHeader {
  const codecId = header.readUInt32BE(0)
  if (codecId === RAW_CODEC_ID) return { kind: "raw" }
  if (codecId === 0) return { kind: "disabled" }
  if (codecId === 1) return { kind: "config-error" }
  return { kind: "unknown", codecId }
}

/** Keep the server's own wording: it is the diagnosis (e.g. capture not permitted on this device). */
export function relevantServerLines(lines: string[]): string[] {
  const important = lines.filter((line) => /\b(ERROR|WARN)\b|Exception|denied|not permitted|not supported/i.test(line))
  return important.length ? important : lines.slice(-10)
}
