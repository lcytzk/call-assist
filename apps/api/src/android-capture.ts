import { type ChildProcess, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { connect, type Socket } from "node:net"
import type { Adb } from "./adb.ts"
import { type Capture, type CaptureEvents, FRAME_SAMPLES } from "./capture.ts"
import { Rechunker, StereoS16leDownmixer } from "./pcm.ts"
import {
  buildShellCommand,
  DEVICE_JAR_PATH,
  formatScid,
  parseStreamHeader,
  randomScid,
  relevantServerLines,
  socketName,
  type ScrcpyAudioSource,
} from "./scrcpy.ts"

const CONNECT_DEADLINE_MS = 8000
const CONNECT_RETRY_MS = 50
const LOG_TAIL_LINES = 60
const HEADER_BYTES = 4

export interface AndroidCaptureOptions {
  adb: Adb
  serial: string
  serverJarPath: string
  serverVersion: string
  source: ScrcpyAudioSource
}

class CaptureFailure extends Error {
  constructor(
    message: string,
    readonly details: string[] = [],
    readonly kind?: "rejected",
  ) {
    super(message)
  }
}

function localSha1(path: string): string | undefined {
  try {
    return createHash("sha1").update(readFileSync(path)).digest("hex")
  } catch {
    return undefined
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class AndroidCapture implements Capture {
  private shell?: ChildProcess
  private socket?: Socket
  private forwardPort?: number
  private scid = randomScid()
  private serverLog: string[] = []
  private stopped = false

  constructor(private readonly options: AndroidCaptureOptions) {}

  async start(events: CaptureEvents): Promise<void> {
    try {
      await this.run(events)
    } catch (error) {
      const interrupted = this.stopped
      await this.stop()
      if (interrupted) return
      const failure =
        error instanceof CaptureFailure ? error : new CaptureFailure(error instanceof Error ? error.message : String(error))
      events.onError(failure.message, failure.details, failure.kind)
    }
  }

  private async run(events: CaptureEvents): Promise<void> {
    const { adb, serial } = this.options
    const [, { stdout }] = await Promise.all([
      this.ensureServerJar(events),
      adb.run(["-s", serial, "forward", "tcp:0", `localabstract:${socketName(this.scid)}`]),
    ])
    this.forwardPort = Number(stdout.trim())
    if (!Number.isInteger(this.forwardPort) || this.forwardPort <= 0) {
      throw new CaptureFailure(`adb forward 没有返回端口: ${stdout.trim()}`)
    }

    const shellCommand = buildShellCommand({
      version: this.options.serverVersion,
      scid: this.scid,
      audioSource: this.options.source.audioSource,
      dup: this.options.source.dup,
    })
    events.onLog(`adb shell ${shellCommand}`)
    this.shell = spawn(adb.path, ["-s", serial, "shell", shellCommand], { stdio: ["ignore", "pipe", "pipe"] })
    const shellExit = this.watchShell(events)

    this.socket = await this.connectToServer(shellExit)
    await this.pumpAudio(this.socket, shellExit, events)
  }

  /** Pushing the jar costs a round trip every start; the same bytes already on the phone make it unnecessary. */
  private async ensureServerJar(events: CaptureEvents): Promise<void> {
    const { adb, serial, serverJarPath } = this.options
    const wanted = localSha1(serverJarPath)
    if (wanted) {
      const onDevice = await adb
        .run(["-s", serial, "shell", `sha1sum ${DEVICE_JAR_PATH}`], 5000)
        .then(({ stdout }) => stdout.trim().split(/\s+/)[0])
        .catch(() => undefined)
      if (onDevice === wanted) return
    }
    events.onLog(`adb push ${serverJarPath} -> ${DEVICE_JAR_PATH}`)
    await adb.run(["-s", serial, "push", serverJarPath, DEVICE_JAR_PATH], 20_000)
  }

  private watchShell(events: CaptureEvents): Promise<number | null> {
    const shell = this.shell!
    for (const stream of [shell.stdout!, shell.stderr!]) {
      let partial = ""
      stream.setEncoding("utf8")
      stream.on("data", (text: string) => {
        const lines = (partial + text).split(/\r?\n/)
        partial = lines.pop() ?? ""
        for (const line of lines) this.recordServerLine(line, events)
      })
    }
    return new Promise((resolve) => {
      shell.once("error", (error) => {
        this.recordServerLine(`adb 无法启动: ${error.message}`, events)
        resolve(null)
      })
      shell.once("exit", (code) => resolve(code))
    })
  }

  private recordServerLine(line: string, events: CaptureEvents): void {
    if (!line.trim()) return
    this.serverLog.push(line)
    if (this.serverLog.length > LOG_TAIL_LINES) this.serverLog.shift()
    events.onLog(line)
  }

  private async connectToServer(shellExit: Promise<number | null>): Promise<Socket> {
    let shellEnded = false
    void shellExit.then(() => (shellEnded = true))
    const deadline = Date.now() + CONNECT_DEADLINE_MS

    while (Date.now() < deadline) {
      if (this.stopped) throw new Error("stopped")
      if (shellEnded) throw await this.serverFailure("scrcpy-server 在连接前就退出了")
      const socket = await this.tryConnect()
      if (socket) return socket
      await sleep(CONNECT_RETRY_MS)
    }
    throw await this.serverFailure("连接 scrcpy-server 超时")
  }

  /**
   * adb accepts the forwarded TCP connection even while the server is not listening yet and then
   * drops it, so only the dummy byte the server writes proves the connection is real.
   */
  private tryConnect(): Promise<Socket | undefined> {
    return new Promise((resolve) => {
      const socket = connect({ host: "127.0.0.1", port: this.forwardPort! })
      socket.on("error", () => {})
      const fail = () => {
        socket.destroy()
        resolve(undefined)
      }
      socket.once("error", fail)
      socket.once("close", fail)
      socket.once("data", (dummy) => {
        socket.off("error", fail)
        socket.off("close", fail)
        socket.pause()
        if (dummy.length > 1) socket.unshift(dummy.subarray(1))
        resolve(socket)
      })
    })
  }

  private async serverFailure(summary: string, kind?: "rejected"): Promise<CaptureFailure> {
    await sleep(400) // the server's last log lines trail the socket closing
    return new CaptureFailure(summary, relevantServerLines(this.serverLog), kind)
  }

  private async pumpAudio(socket: Socket, shellExit: Promise<number | null>, events: CaptureEvents): Promise<void> {
    const downmixer = new StereoS16leDownmixer()
    const rechunker = new Rechunker(FRAME_SAMPLES)
    let header = Buffer.alloc(0)
    let streaming = false
    let rejectedBadHeader = false

    await new Promise<void>((resolve, reject) => {
      socket.on("data", (chunk: Buffer) => {
        let payload = chunk
        if (!streaming) {
          header = Buffer.concat([header, chunk])
          if (header.length < HEADER_BYTES) return
          payload = header.subarray(HEADER_BYTES)
          const parsed = parseStreamHeader(header)
          if (parsed.kind !== "raw") {
            rejectedBadHeader = true
            void this.serverFailure(describeBadHeader(parsed.kind), "rejected").then(reject)
            socket.destroy()
            return
          }
          streaming = true
          events.onStreaming()
        }
        for (const frame of rechunker.push(downmixer.push(payload))) events.onPcm(frame)
      })
      socket.once("error", (error) => reject(this.stopped ? new Error("stopped") : error))
      socket.once("close", () => {
        if (rejectedBadHeader) return
        if (this.stopped) return resolve()
        void shellExit.then(async () => {
          reject(await this.serverFailure(streaming ? "scrcpy-server 中途结束，音频流断开" : "scrcpy-server 关闭了连接，没有给出音频"))
        })
      })
      socket.resume()
    })
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    const forwardRemoved = this.releaseLocalResources(false)
    const serverKilled = this.killRemoteServer()
    await Promise.all([forwardRemoved, serverKilled])
  }

  stopNow(): void {
    if (this.stopped) return
    this.releaseLocalResources(true)
    this.options.adb.runSync(["-s", this.options.serial, "shell", this.pkillCommand()], 2000)
  }

  /** What a stop could not reach (the phone was unplugged) and a later cleanup still has to do. */
  get hasLeftovers(): boolean {
    return this.forwardPort !== undefined || !this.remoteKilled
  }

  async cleanupLeftovers(): Promise<void> {
    await Promise.all([this.removeForward(false), this.remoteKilled ? undefined : this.killRemoteServer()])
  }

  cleanupLeftoversNow(): void {
    if (this.forwardPort !== undefined) this.removeForward(true)
    if (!this.remoteKilled) this.options.adb.runSync(["-s", this.options.serial, "shell", this.pkillCommand()], 2000)
  }

  private remoteKilled = true

  private async killRemoteServer(): Promise<void> {
    this.remoteKilled = false
    await this.options.adb
      .run(["-s", this.options.serial, "shell", this.pkillCommand()], 4000)
      .then(() => (this.remoteKilled = true))
      .catch(() => {})
  }

  private releaseLocalResources(sync: boolean): Promise<unknown> {
    this.stopped = true
    this.socket?.destroy()
    this.shell?.kill("SIGTERM")
    return this.removeForward(sync)
  }

  private async removeForward(sync: boolean): Promise<void> {
    if (this.forwardPort === undefined) return
    const args = ["-s", this.options.serial, "forward", "--remove", `tcp:${this.forwardPort}`]
    if (sync) {
      this.forwardPort = undefined
      this.options.adb.runSync(args)
    } else {
      await this.options.adb.run(args, 5000).then(() => (this.forwardPort = undefined)).catch(() => {})
    }
  }

  /** Killing the local adb leaves the device-side server until its next write fails, so end it by its scid. The bracket keeps the pattern from matching the wrapper shell that carries this very command line. */
  private pkillCommand(): string {
    return `pkill -f "[s]cid=${formatScid(this.scid)}"`
  }
}

function describeBadHeader(kind: string): string {
  if (kind === "disabled") return "手机端没能开始采集这路音频（scrcpy-server 关闭了音频流）"
  if (kind === "config-error") return "scrcpy-server 报告音频配置错误"
  return "scrcpy-server 返回了无法识别的音频格式"
}
