import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import type { LocalTtsStatus } from "./types.ts"

export type { LocalTtsState, LocalTtsStatus } from "./types.ts"

export const VOICE_NAME = "猩々博士"
export const OUTPUT_RATE = 48_000
const MAX_TEXT = 500
const BOOT_TIMEOUT_MS = 180_000
const POLL_MS = 300
const KILL_AFTER_MS = 2000
const REQUEST_TIMEOUT_MS = 30_000
const WARMUP_TEXT = "はい。"
export const DEFAULT_LEAD_IN_SEC = 0.3
const MAX_LEAD_IN_SEC = 1

export function clampLeadIn(seconds: unknown): number {
  return typeof seconds === "number" && Number.isFinite(seconds) ? Math.min(MAX_LEAD_IN_SEC, Math.max(0, seconds)) : DEFAULT_LEAD_IN_SEC
}

export interface LocalTtsCommand {
  command: string
  args: (port: number) => string[]
  env: Record<string, string>
  /** What setup.sh must have produced. */
  required: string[]
  pidFile?: string
}

export interface LocalTtsDeps {
  spawn?: typeof spawn
  fetch?: typeof fetch
  freePort?: () => Promise<number>
}

export function localTtsCommand(appRoot: string, env: NodeJS.ProcessEnv = process.env): LocalTtsCommand {
  const dir = env.LOCAL_TTS_DIR ?? join(appRoot, "data", "local-tts")
  const home = join(dir, "home")
  const voice = join(home, "Library", "Application Support", "AivisSpeech-Engine", "Models", "70a875a9-feae-41e6-a586-8cf9e47c6c0b.aivmx")
  const command = join(dir, "engine", "run")
  return {
    command,
    args: (port) => ["--host", "127.0.0.1", "--port", String(port), "--disable_sentry"],
    env: { HOME: home },
    required: [command, voice],
    pidFile: join(dir, "engine.pid"),
  }
}

export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
}

/** An engine left behind by an API process that was killed outright. */
function reapStaleEngine(pidFile: string, command: string): void {
  if (!existsSync(pidFile)) return
  const pid = Number(readFileSync(pidFile, "utf8"))
  rmSync(pidFile, { force: true })
  if (!Number.isInteger(pid) || pid <= 0) return
  try {
    if (execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).includes(command)) process.kill(pid, "SIGKILL")
  } catch {
    /* already gone */
  }
}

interface Speaker {
  name: string
  styles: { id: number; name: string }[]
}

/** AivisSpeech on this machine, started on demand and stopped when nobody wants speech. */
export class LocalTtsEngine {
  private current: LocalTtsStatus = { state: "stopped" }
  private child?: ChildProcess
  private port = 0
  private styleId = 0
  private ready?: Promise<void>
  private chain: Promise<unknown> = Promise.resolve()
  private readonly listeners = new Set<(status: LocalTtsStatus) => void>()
  private readonly deps: Required<LocalTtsDeps>
  /** Bumped by every start and stop, so a boot that is overtaken by a stop does nothing. */
  private bootCount = 0

  constructor(private readonly command: LocalTtsCommand, deps: LocalTtsDeps = {}) {
    this.deps = { spawn: deps.spawn ?? spawn, fetch: deps.fetch ?? fetch, freePort: deps.freePort ?? findFreePort }
    this.current = this.missing() ? { state: "not-installed", message: this.notInstalledMessage() } : { state: "stopped" }
  }

  get status(): LocalTtsStatus {
    return this.current
  }

  subscribe(listener: (status: LocalTtsStatus) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  start(): void {
    if (this.child || this.ready) return
    const missing = this.missing()
    if (missing) return this.set({ state: "not-installed", message: this.notInstalledMessage(missing) })
    if (this.command.pidFile) reapStaleEngine(this.command.pidFile, this.command.command)
    this.set({ state: "starting" })
    const startedAt = Date.now()
    const boot = ++this.bootCount
    const ready = this.boot(startedAt, boot)
    this.ready = ready
    // A stop while it is still starting is not a failure: only report the boot's error when it is still this boot that is wanted.
    ready.catch((error: Error) => {
      if (this.ready === ready) this.fail(error.message)
    })
  }

  stop(): void {
    this.bootCount++
    const child = this.child
    this.child = undefined
    this.ready = undefined
    this.set(this.missing() ? { state: "not-installed", message: this.notInstalledMessage() } : { state: "stopped" })
    if (!child) return
    child.kill("SIGTERM")
    const force = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS)
    force.unref()
    child.once("close", () => clearTimeout(force))
  }

  /** Synchronous, for the process's own exit. */
  killNow(): void {
    this.child?.kill("SIGKILL")
    if (this.command.pidFile) rmSync(this.command.pidFile, { force: true })
  }

  /** 48 kHz stereo WAV. Calls run one at a time, in the order made. */
  synthesize(text: string, leadInSec?: number): Promise<Buffer> {
    const trimmed = text.trim().slice(0, MAX_TEXT)
    const run = async () => {
      await this.waitReady()
      return this.request(trimmed, clampLeadIn(leadInSec))
    }
    const result = this.chain.then(run, run)
    this.chain = result.catch(() => {})
    return result
  }

  private async waitReady(): Promise<void> {
    if (this.current.state === "starting" && this.ready) await this.ready
    if (this.current.state !== "ready") throw new Error(this.current.message ?? "语音引擎没有启动")
  }

  private missing(): string | undefined {
    return this.command.required.find((path) => !existsSync(path))
  }

  private notInstalledMessage(missing = this.missing()): string {
    return `没有装好语音引擎${missing ? `（缺 ${missing}）` : ""}。在终端运行 app 目录下的 local-tts/setup.sh`
  }

  private async boot(startedAt: number, boot: number): Promise<void> {
    this.port = await this.deps.freePort()
    // Let go while the port was being found: start nothing at all.
    if (boot !== this.bootCount) return
    const child = this.deps.spawn(this.command.command, this.command.args(this.port), {
      env: { ...process.env, ...this.command.env },
      stdio: ["ignore", "pipe", "pipe"],
    })
    this.child = child
    if (this.command.pidFile && child.pid) writeFileSync(this.command.pidFile, String(child.pid))
    let tail = ""
    for (const stream of [child.stdout, child.stderr]) stream?.setEncoding("utf8").on("data", (chunk: string) => (tail = (tail + chunk).slice(-4000)))
    const exited = new Promise<never>((_, reject) => {
      const ended = (reason: string) => {
        if (this.command.pidFile) rmSync(this.command.pidFile, { force: true })
        if (this.child !== child) return
        this.child = undefined
        const detail = tail.trim().split("\n").at(-1)
        const message = `语音引擎退出（${reason}）${detail ? `：${detail}` : ""}`
        console.error(`[local-tts] ${message}`)
        this.fail(message)
        reject(new Error(message))
      }
      child.on("error", (error) => ended(error.message))
      child.on("close", (code, signal) => ended(signal ?? `代码 ${code}`))
    })
    exited.catch(() => {})
    console.log(`[local-tts] started pid ${child.pid} port ${this.port}`)
    await Promise.race([exited, this.untilAnswering(child)])
    const speakers = (await this.getJson("/speakers")) as Speaker[]
    const style = speakers.find((speaker) => speaker.name.startsWith(VOICE_NAME))?.styles[0]
    if (!style) throw new Error(`引擎里没有声音「${VOICE_NAME}」，重新运行 local-tts/setup.sh`)
    this.styleId = style.id
    await this.request(WARMUP_TEXT)
    if (this.child !== child) return
    this.set({ state: "ready", pid: child.pid, port: this.port, loadMs: Date.now() - startedAt })
  }

  private async untilAnswering(child: ChildProcess): Promise<void> {
    const deadline = Date.now() + BOOT_TIMEOUT_MS
    while (this.child === child) {
      if (Date.now() > deadline) throw new Error("语音引擎启动超时")
      try {
        await this.getJson("/version")
        return
      } catch {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      }
    }
    throw new Error("语音引擎已停止")
  }

  private url(path: string): string {
    return `http://127.0.0.1:${this.port}${path}`
  }

  private async getJson(path: string): Promise<unknown> {
    const response = await this.deps.fetch(this.url(path), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`语音引擎 ${path} 返回 ${response.status}`)
    return response.json()
  }

  private async request(text: string, leadInSec = 0.1): Promise<Buffer> {
    const query = await this.deps.fetch(this.url(`/audio_query?speaker=${this.styleId}&text=${encodeURIComponent(text)}`), {
      method: "POST",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!query.ok) throw new Error(`语音引擎 audio_query 返回 ${query.status}`)
    const body = { ...((await query.json()) as object), outputSamplingRate: OUTPUT_RATE, outputStereo: true, prePhonemeLength: leadInSec }
    const synthesis = await this.deps.fetch(this.url(`/synthesis?speaker=${this.styleId}`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!synthesis.ok) throw new Error(`语音引擎 synthesis 返回 ${synthesis.status}`)
    return Buffer.from(await synthesis.arrayBuffer())
  }

  private fail(message: string): void {
    this.bootCount++
    const child = this.child
    this.child = undefined
    this.ready = undefined
    this.set({ state: "error", message })
    child?.kill("SIGKILL")
  }

  private set(status: LocalTtsStatus): void {
    this.current = status
    for (const listener of this.listeners) listener(status)
  }
}
