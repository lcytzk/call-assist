import { type ChildProcess, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { connect, type Socket } from "node:net"
import type { Adb } from "../adb.ts"
import { formatScid, randomScid, relevantServerLines, socketName } from "../scrcpy.ts"

export const INJECT_SERVER_VERSION = "4.1"
export const INJECT_DEVICE_JAR = "/data/local/tmp/call-assist-inject.jar"
const CONNECT_DEADLINE_MS = 8000
const CONNECT_RETRY_MS = 50
const LOG_TAIL_LINES = 40

export interface InjectTransport {
  /** Resolves once the phone has registered the injection; `onLost` fires if it later goes away. */
  open(onLost: (reason: string) => void): Promise<void>
  send(data: Buffer): void
  close(): Promise<void>
  closeNow?(): void
}

export interface InjectTransportOptions {
  adb: Adb
  serial: string
  serverJarPath: string
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function buildInjectShellCommand(scid: number, version = INJECT_SERVER_VERSION): string {
  const args = [
    version,
    `scid=${formatScid(scid)}`,
    "log_level=info",
    "tunnel_forward=true",
    "video=false",
    "audio=false",
    "control=false",
    "client_audio=true",
    "send_device_meta=false",
    "send_dummy_byte=true",
    "cleanup=false",
  ]
  return `CLASSPATH=${INJECT_DEVICE_JAR} app_process / com.genymobile.scrcpy.Server ${args.join(" ")}`
}

/**
 * A second scrcpy server on the phone, with its own jar, scid and forward, so the capture server is never touched.
 * Injection only reaches a call that was already recording when it registered, so this is opened per call.
 */
export class ScrcpyInjectTransport implements InjectTransport {
  private readonly scid = randomScid()
  private shell?: ChildProcess
  private socket?: Socket
  private forwardPort?: number
  private closed = false
  private log: string[] = []

  constructor(private readonly options: InjectTransportOptions) {}

  async open(onLost: (reason: string) => void): Promise<void> {
    const { adb, serial } = this.options
    const [, { stdout }] = await Promise.all([
      this.ensureJar(),
      adb.run(["-s", serial, "forward", "tcp:0", `localabstract:${socketName(this.scid)}`]),
    ])
    this.forwardPort = Number(stdout.trim())
    if (!Number.isInteger(this.forwardPort) || this.forwardPort <= 0) throw new Error(`adb forward 没有返回端口: ${stdout.trim()}`)
    const shell = spawn(adb.path, ["-s", serial, "shell", buildInjectShellCommand(this.scid)], { stdio: ["ignore", "pipe", "pipe"] })
    this.shell = shell
    for (const stream of [shell.stdout!, shell.stderr!]) {
      stream.setEncoding("utf8").on("data", (text: string) => {
        this.log.push(...text.split(/\r?\n/).filter((line) => line.trim()))
        this.log = this.log.slice(-LOG_TAIL_LINES)
      })
    }
    let shellEnded = false
    shell.once("exit", () => (shellEnded = true))
    shell.once("error", () => (shellEnded = true))
    try {
      this.socket = await this.connectWhenAccepted(() => shellEnded)
    } catch (error) {
      await this.close()
      throw error
    }
    const socket = this.socket
    socket.on("error", () => {})
    socket.once("close", () => {
      if (!this.closed) onLost(this.failure("注入连接断开"))
    })
    shell.once("exit", () => {
      if (!this.closed) onLost(this.failure("手机上的注入服务退出了"))
    })
  }

  send(data: Buffer): void {
    if (this.socket && !this.socket.destroyed) this.socket.write(data)
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.socket?.destroy()
    this.shell?.kill("SIGTERM")
    const { adb, serial } = this.options
    const steps = [adb.run(["-s", serial, "shell", this.pkill()], 4000)]
    if (this.forwardPort !== undefined) steps.push(adb.run(["-s", serial, "forward", "--remove", `tcp:${this.forwardPort}`], 4000))
    await Promise.all(steps.map((step) => step.catch(() => {})))
  }

  closeNow(): void {
    if (this.closed) return
    this.closed = true
    this.socket?.destroy()
    this.shell?.kill("SIGTERM")
    this.options.adb.runSync(["-s", this.options.serial, "shell", this.pkill()], 2000)
    if (this.forwardPort !== undefined) this.options.adb.runSync(["-s", this.options.serial, "forward", "--remove", `tcp:${this.forwardPort}`])
  }

  /** The bracket keeps the pattern from matching the wrapper shell that carries this very command line. */
  private pkill(): string {
    return `pkill -f "[s]cid=${formatScid(this.scid)}"`
  }

  private failure(summary: string): string {
    const lines = relevantServerLines(this.log)
    return lines.length ? `${summary}：${lines.at(-1)}` : summary
  }

  private async ensureJar(): Promise<void> {
    const { adb, serial, serverJarPath } = this.options
    const wanted = createHash("sha1").update(readFileSync(serverJarPath)).digest("hex")
    const onDevice = await adb
      .run(["-s", serial, "shell", `sha1sum ${INJECT_DEVICE_JAR}`], 5000)
      .then(({ stdout }) => stdout.trim().split(/\s+/)[0])
      .catch(() => undefined)
    if (onDevice !== wanted) await adb.run(["-s", serial, "push", serverJarPath, INJECT_DEVICE_JAR], 20_000)
  }

  private async connectWhenAccepted(shellEnded: () => boolean): Promise<Socket> {
    const deadline = Date.now() + CONNECT_DEADLINE_MS
    while (Date.now() < deadline) {
      if (this.closed) throw new Error("stopped")
      if (shellEnded()) {
        await sleep(300)
        throw new Error(this.failure("手机上的注入服务在连接前就退出了"))
      }
      const socket = await this.tryConnect()
      if (socket) return socket
      await sleep(CONNECT_RETRY_MS)
    }
    throw new Error(this.failure("连接手机上的注入服务超时"))
  }

  /** adb accepts the forwarded connection before the server listens and then drops it; only the dummy byte proves it is real. */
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
      socket.once("data", () => {
        socket.off("error", fail)
        socket.off("close", fail)
        resolve(socket)
      })
    })
  }
}
