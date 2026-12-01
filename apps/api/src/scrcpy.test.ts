import { describe, expect, it } from "vitest"
import {
  buildServerArgs,
  buildShellCommand,
  formatScid,
  parseStreamHeader,
  randomScid,
  RAW_CODEC_ID,
  relevantServerLines,
  SCRCPY_AUDIO_SOURCES,
  socketName,
} from "./scrcpy.ts"
import { parseScrcpyVersion } from "./tools.ts"

describe("buildServerArgs", () => {
  it("puts the version first and asks for raw audio only", () => {
    const args = buildServerArgs({ version: "5.0.1", scid: 0x1a2b3c4d, audioSource: "voice-call-downlink", dup: false })
    expect(args[0]).toBe("5.0.1")
    expect(args).toEqual([
      "5.0.1",
      "scid=1a2b3c4d",
      "log_level=info",
      "tunnel_forward=true",
      "video=false",
      "control=false",
      "audio=true",
      "audio_codec=raw",
      "audio_source=voice-call-downlink",
      "send_device_meta=false",
      "send_frame_meta=false",
      "send_dummy_byte=true",
      "cleanup=true",
    ])
  })

  it("adds audio_dup only when asked", () => {
    const args = buildServerArgs({ version: "5.0.1", scid: 1, ...SCRCPY_AUDIO_SOURCES["android-media-dup"] })
    expect(args).toContain("audio_source=playback")
    expect(args).toContain("audio_dup=true")
  })

  it("maps every phone source to a scrcpy audio source", () => {
    expect(Object.fromEntries(Object.entries(SCRCPY_AUDIO_SOURCES).map(([id, value]) => [id, value.audioSource]))).toEqual({
      "android-call": "voice-call-downlink",
      "android-call-both": "voice-call",
      "android-media": "output",
      "android-media-dup": "playback",
    })
  })

  it("builds the app_process command line", () => {
    const command = buildShellCommand({ version: "5.0.1", scid: 255, audioSource: "output", dup: false })
    expect(command.startsWith("CLASSPATH=/data/local/tmp/scrcpy-server.jar app_process / com.genymobile.scrcpy.Server 5.0.1 scid=000000ff ")).toBe(true)
  })
})

describe("scid", () => {
  it("is 8 hex digits and fits the server's signed 32-bit parse", () => {
    for (let i = 0; i < 200; i++) {
      const scid = randomScid()
      expect(formatScid(scid)).toMatch(/^[0-9a-f]{8}$/)
      expect(parseInt(formatScid(scid), 16)).toBeLessThanOrEqual(0x7fffffff)
    }
    expect(socketName(0xabc)).toBe("scrcpy_00000abc")
  })
})

describe("parseStreamHeader", () => {
  it("recognises the raw codec id", () => {
    const header = Buffer.alloc(4)
    header.writeUInt32BE(RAW_CODEC_ID)
    expect(header.toString("latin1")).toBe("\0raw")
    expect(parseStreamHeader(header)).toEqual({ kind: "raw" })
  })

  it("tells a disabled stream from a configuration error", () => {
    expect(parseStreamHeader(Buffer.from([0, 0, 0, 0]))).toEqual({ kind: "disabled" })
    expect(parseStreamHeader(Buffer.from([0, 0, 0, 1]))).toEqual({ kind: "config-error" })
    expect(parseStreamHeader(Buffer.from([0x6f, 0x70, 0x75, 0x73]))).toEqual({ kind: "unknown", codecId: 0x6f707573 })
  })
})

describe("relevantServerLines", () => {
  it("keeps the server's own error lines verbatim", () => {
    const lines = [
      "[server] INFO: Device: [samsung] samsung SM-S908B (Android 14)",
      "[server] ERROR: Audio capture failed: java.lang.SecurityException: Permission denied",
      "[server] INFO: other",
    ]
    expect(relevantServerLines(lines)).toEqual([lines[1]])
  })

  it("falls back to the tail when nothing looks like an error", () => {
    expect(relevantServerLines(["a", "b"])).toEqual(["a", "b"])
  })
})

describe("parseScrcpyVersion", () => {
  it("reads the version from the first line", () => {
    expect(parseScrcpyVersion("scrcpy 5.0.1 <https://github.com/Genymobile/scrcpy>\n\ndependencies:\n - SDL 3.4")).toBe("5.0.1")
    expect(parseScrcpyVersion("nothing")).toBeUndefined()
  })
})
