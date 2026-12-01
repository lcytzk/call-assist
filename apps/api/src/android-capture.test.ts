import { createHash } from "node:crypto"
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createServer, type Server, type Socket } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { Adb } from "./adb.ts"
import { AndroidCapture } from "./android-capture.ts"
import type { CaptureEvents } from "./capture.ts"
import { SCRCPY_AUDIO_SOURCES } from "./scrcpy.ts"

/** A stand-in for adb plus the scrcpy server socket: lets the whole capture path run without a phone. */
const FAKE_ADB = `#!/bin/sh
echo "$@" >> "$FAKE_LOG"
case "$*" in
  *" forward tcp:0 "*) echo "$FAKE_PORT" ;;
  *" shell sha1sum "*) [ -n "$FAKE_DEVICE_SHA" ] && echo "$FAKE_DEVICE_SHA  /data/local/tmp/scrcpy-server.jar" ;;
  *" shell CLASSPATH="*) cat "$FAKE_SHELL_OUT"; exec sleep 30 ;;
esac
`

const RAW_HEADER = Buffer.from([0, 0x72, 0x61, 0x77])

let dir: string
let server: Server
let log: string
let adb: Adb
let onConnection: (socket: Socket, attempt: number) => void
let attempts: number

function stereo(frames: number, left: number, right: number): Buffer {
  const buffer = Buffer.alloc(frames * 4)
  for (let i = 0; i < frames; i++) {
    buffer.writeInt16LE(left, i * 4)
    buffer.writeInt16LE(right, i * 4 + 2)
  }
  return buffer
}

async function waitFor(predicate: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out waiting")
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

function makeCapture(shellOutput: string, serverJarPath = "/fake/scrcpy-server") {
  writeFileSync(join(dir, "shell-out"), shellOutput)
  process.env.FAKE_SHELL_OUT = join(dir, "shell-out")
  return new AndroidCapture({
    adb,
    serial: "FAKE123",
    serverJarPath,
    serverVersion: "5.0.1",
    source: SCRCPY_AUDIO_SOURCES["android-call"],
  })
}

function recorder() {
  const frames: Int16Array[] = []
  const errors: { message: string; details: string[] }[] = []
  const events: CaptureEvents = {
    onPcm: (samples) => frames.push(samples),
    onLog: () => {},
    onError: (message, details) => errors.push({ message, details }),
    onStreaming: () => {},
  }
  return { frames, errors, events }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "call-assist-fake-adb-"))
  log = join(dir, "adb.log")
  writeFileSync(log, "")
  const adbPath = join(dir, "adb")
  writeFileSync(adbPath, FAKE_ADB)
  chmodSync(adbPath, 0o755)
  adb = new Adb(adbPath)
  attempts = 0
  server = createServer((socket) => onConnection(socket, attempts++))
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  process.env.FAKE_LOG = log
  process.env.FAKE_PORT = String((server.address() as { port: number }).port)
})

afterEach(() => {
  server.close()
})

describe("AndroidCapture against a fake scrcpy server", () => {
  it("retries until the server really answers, then yields 20 ms mono frames", async () => {
    onConnection = (socket, attempt) => {
      if (attempt === 0) return socket.destroy() // adb accepted the port but nothing listens yet
      socket.write(Buffer.concat([Buffer.from([0]), RAW_HEADER.subarray(0, 2)]))
      setTimeout(() => socket.write(Buffer.concat([RAW_HEADER.subarray(2), stereo(1000, 1000, 3001)])), 30)
      setTimeout(() => socket.write(stereo(1000, 1000, 3001).subarray(0, 4001)), 60) // ends mid-frame on purpose
    }
    const { frames, errors, events } = recorder()
    const capture = makeCapture("[server] INFO: Device: [fake] Phone (Android 14)\n")
    const started = capture.start(events)

    await waitFor(() => frames.length >= 2)
    expect(frames[0].length).toBe(960)
    expect(new Set(frames[0])).toEqual(new Set([2000]))
    expect(errors).toEqual([])

    await capture.stop()
    await started

    const calls = readFileSync(log, "utf8")
    expect(calls).toContain("-s FAKE123 push /fake/scrcpy-server /data/local/tmp/scrcpy-server.jar")
    expect(calls).toContain(`forward --remove tcp:${process.env.FAKE_PORT}`)
    expect(calls).toMatch(/shell pkill -f "\[s\]cid=[0-9a-f]{8}"/)
    expect(calls).toMatch(/shell CLASSPATH=\/data\/local\/tmp\/scrcpy-server.jar app_process \/ com.genymobile.scrcpy.Server 5.0.1 scid=[0-9a-f]{8} .*audio_source=voice-call-downlink/)
    expect(attempts).toBeGreaterThanOrEqual(2)
  })

  it("reports the server's own words when it disables the audio stream", async () => {
    const line = "[server] ERROR: Audio capture failed: SecurityException: capture of voice call not permitted"
    onConnection = (socket) => {
      socket.write(Buffer.from([0, 0, 0, 0, 0]))
      setTimeout(() => socket.end(), 20)
    }
    const { frames, errors, events } = recorder()
    const capture = makeCapture(`[server] INFO: Device: [fake] Phone (Android 14)\n${line}\n`)

    await capture.start(events)

    expect(frames).toEqual([])
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toContain("没能开始采集")
    expect(errors[0].details).toEqual([line])
    expect(readFileSync(log, "utf8")).toContain("forward --remove")
  })

  it("skips adb push when the phone already has the same scrcpy-server", async () => {
    const jar = join(dir, "scrcpy-server")
    writeFileSync(jar, "pretend jar bytes")
    process.env.FAKE_DEVICE_SHA = createHash("sha1").update("pretend jar bytes").digest("hex")
    onConnection = (socket) => socket.write(Buffer.concat([Buffer.from([0]), RAW_HEADER, stereo(1000, 5, 5)]))
    const { frames, events } = recorder()
    const capture = makeCapture("", jar)
    const started = capture.start(events)
    await waitFor(() => frames.length >= 1)
    await capture.stop()
    await started
    delete process.env.FAKE_DEVICE_SHA
    expect(readFileSync(log, "utf8")).not.toContain(" push ")
  })

  it("pushes again when the jar on the phone differs", async () => {
    const jar = join(dir, "scrcpy-server")
    writeFileSync(jar, "new jar bytes")
    process.env.FAKE_DEVICE_SHA = "0".repeat(40)
    onConnection = (socket) => socket.write(Buffer.concat([Buffer.from([0]), RAW_HEADER, stereo(1000, 5, 5)]))
    const { frames, events } = recorder()
    const capture = makeCapture("", jar)
    const started = capture.start(events)
    await waitFor(() => frames.length >= 1)
    await capture.stop()
    await started
    delete process.env.FAKE_DEVICE_SHA
    expect(readFileSync(log, "utf8")).toContain(" push ")
  })

  it("marks a refusal by the phone as rejected so it is not retried", async () => {
    onConnection = (socket) => {
      socket.write(Buffer.from([0, 0, 0, 0, 0]))
      setTimeout(() => socket.end(), 20)
    }
    const kinds: (string | undefined)[] = []
    const { events } = recorder()
    await makeCapture("").start({ ...events, onError: (_m, _d, kind) => kinds.push(kind) })
    expect(kinds).toEqual(["rejected"])
  })
})
