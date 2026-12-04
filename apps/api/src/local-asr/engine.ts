import { type ChildProcess, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import type { LocalAsrStatus } from "./types.ts"

export type { LocalAsrStatus } from "./types.ts"

export const LOCAL_PROVIDER = "qwen-local"
export const LOCAL_MODEL = "mlx-community/Qwen3-ASR-1.7B-8bit"
export const LOCAL_REVISION = "a8379a2e2f9e313c9292cdf1af4055ab56d50d55"

export interface LocalAsrCommand {
  command: string
  args: string[]
  env?: Record<string, string>
  /** What setup must have produced; a missing one is reported instead of spawning. */
  required?: string[]
}

export type Priority = "other" | "me"

interface Job {
  pcm: Int16Array
  priority: Priority
  resolve(text: string): void
  reject(error: Error): void
}

export interface EngineOptions {
  /** How long a page may be gone (a reload, a network blip) before the process is stopped. */
  graceMs?: number
  requestTimeoutMs?: number
  loadTimeoutMs?: number
}

const KILL_AFTER_MS = 2000
const MAX_RESTARTS = 1

export function localAsrCommand(appRoot: string, env: NodeJS.ProcessEnv = process.env): LocalAsrCommand {
  const dir = env.LOCAL_ASR_DIR ?? join(appRoot, "data", "local-asr")
  const python = env.LOCAL_ASR_PYTHON ?? join(dir, "venv", "bin", "python")
  const script = env.LOCAL_ASR_SCRIPT ?? join(appRoot, "local-asr", "worker.py")
  const snapshot = join(dir, "hf", "hub", `models--${LOCAL_MODEL.replace("/", "--")}`, "snapshots", LOCAL_REVISION)
  return {
    command: python,
    args: [script, LOCAL_MODEL, LOCAL_REVISION],
    env: { HF_HOME: join(dir, "hf"), HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" },
    required: env.LOCAL_ASR_SCRIPT ? [] : [python, join(snapshot, "model.safetensors")],
  }
}

/**
 * The local recogniser process. It runs only while something holds it (a page that has it selected, or a recording),
 * and talks over its stdin and stdout, so there is no port and it exits when this process does.
 */
export class LocalAsrEngine {
  private child?: ChildProcess
  private current: LocalAsrStatus = { state: "off" }
  private readonly holders = new Set<string>()
  private readonly graceTimers = new Map<string, NodeJS.Timeout>()
  private readonly listeners = new Set<(status: LocalAsrStatus) => void>()
  private readonly queue: Job[] = []
  private active?: { id: number; job: Job; timer: NodeJS.Timeout }
  private loadTimer?: NodeJS.Timeout
  private nextId = 0
  private restarts = 0

  constructor(
    private readonly command: LocalAsrCommand,
    private readonly options: EngineOptions = {},
  ) {}

  get status(): LocalAsrStatus {
    return this.current
  }

  subscribe(listener: (status: LocalAsrStatus) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  hold(holder: string): void {
    clearTimeout(this.graceTimers.get(holder))
    this.graceTimers.delete(holder)
    this.holders.add(holder)
    if (!this.child) this.start()
  }

  /** The holder no longer wants it: the process stops now when it was the last one. */
  release(holder: string): void {
    clearTimeout(this.graceTimers.get(holder))
    this.graceTimers.delete(holder)
    if (!this.holders.delete(holder) || this.holders.size) return
    this.shutdown()
  }

  /** The holder vanished without saying so; it gets a moment to come back. */
  releaseLater(holder: string): void {
    if (!this.holders.has(holder)) return
    clearTimeout(this.graceTimers.get(holder))
    const timer = setTimeout(() => this.release(holder), this.options.graceMs ?? 20_000)
    timer.unref()
    this.graceTimers.set(holder, timer)
  }

  retry(): void {
    if (this.child || !this.holders.size) return
    this.restarts = 0
    this.start()
  }

  /** Queued until the model is loaded; one at a time, the other party's before the user's own. */
  transcribe(pcm: Int16Array, priority: Priority): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!this.holders.size) return reject(new Error("本地识别没有启动"))
      if (!this.child) {
        this.restarts = 0
        this.start()
        if (!this.child) return reject(new Error(this.current.message ?? "本地识别没有启动"))
      }
      const job: Job = { pcm, priority, resolve, reject }
      const behind = priority === "other" ? this.queue.findIndex((queued) => queued.priority === "me") : -1
      if (behind >= 0) this.queue.splice(behind, 0, job)
      else this.queue.push(job)
      this.next()
    })
  }

  /** Synchronous, for the process's own exit. */
  killNow(): void {
    this.child?.kill("SIGKILL")
  }

  private start(): void {
    const missing = this.command.required?.find((path) => !existsSync(path))
    if (missing) return this.set({ state: "error", message: `没有装好本地识别环境（缺 ${missing}）。在终端运行 app 目录下的 local-asr/setup.sh` })
    this.set({ state: "starting" })
    const startedAt = Date.now()
    const child = spawn(this.command.command, this.command.args, { env: { ...process.env, ...this.command.env }, stdio: ["pipe", "pipe", "pipe"] })
    this.child = child
    let stdout = ""
    let stderr = ""
    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk
      const lines = stdout.split("\n")
      stdout = lines.pop()!
      for (const line of lines) if (this.child === child) this.onLine(line, startedAt)
    })
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000)
    })
    child.stdin!.on("error", () => {})
    const ended = (reason: string) => {
      if (this.child !== child) return
      const wasReady = this.current.state === "ready"
      this.child = undefined
      clearTimeout(this.loadTimer)
      const detail = stderr.trim().split("\n").at(-1)
      const message = `本地识别进程退出（${reason}）${detail ? `：${detail}` : ""}`
      console.error(`[local-asr] ${message}\n${stderr}`)
      this.failJobs(message)
      this.set({ state: "error", message })
      if (wasReady && this.holders.size && this.restarts++ < MAX_RESTARTS) this.start()
    }
    child.on("error", (error) => ended(error.message))
    child.on("close", (code, signal) => ended(signal ?? `代码 ${code}`))
    this.loadTimer = setTimeout(() => child.kill("SIGKILL"), this.options.loadTimeoutMs ?? 120_000)
    this.loadTimer.unref()
    console.log(`[local-asr] started pid ${child.pid}`)
  }

  private shutdown(): void {
    const child = this.child
    this.child = undefined
    clearTimeout(this.loadTimer)
    this.restarts = 0
    this.failJobs("本地识别已停止")
    this.set({ state: "off" })
    if (!child) return
    console.log(`[local-asr] stopping pid ${child.pid}`)
    child.stdin?.end()
    child.kill("SIGTERM")
    const force = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS)
    force.unref()
    child.once("close", () => clearTimeout(force))
  }

  private onLine(line: string, startedAt: number): void {
    let message: { event?: string; id?: number; text?: string; error?: string; peakGb?: number }
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message.event === "ready") {
      clearTimeout(this.loadTimer)
      this.set({ state: "ready", pid: this.child?.pid, loadMs: Date.now() - startedAt, peakMemoryGb: message.peakGb })
      return this.next()
    }
    if (!this.active || message.id !== this.active.id) return
    const { job, timer } = this.active
    clearTimeout(timer)
    this.active = undefined
    if (message.peakGb !== undefined) this.current = { ...this.current, peakMemoryGb: message.peakGb }
    if (message.error !== undefined) job.reject(new Error(`本地识别失败：${message.error}`))
    else job.resolve(message.text ?? "")
    this.next()
  }

  private next(): void {
    if (this.active || this.current.state !== "ready" || !this.child) return
    const job = this.queue.shift()
    if (!job) return
    const id = ++this.nextId
    const child = this.child
    const timer = setTimeout(() => child.kill("SIGKILL"), this.options.requestTimeoutMs ?? 60_000)
    timer.unref()
    this.active = { id, job, timer }
    const bytes = Buffer.from(job.pcm.buffer, job.pcm.byteOffset, job.pcm.byteLength)
    child.stdin!.write(`${JSON.stringify({ id, bytes: bytes.length })}\n`)
    child.stdin!.write(bytes)
  }

  private failJobs(message: string): void {
    const jobs = [...(this.active ? [this.active.job] : []), ...this.queue.splice(0)]
    clearTimeout(this.active?.timer)
    this.active = undefined
    for (const job of jobs) job.reject(new Error(message))
  }

  private set(status: LocalAsrStatus): void {
    this.current = status
    for (const listener of this.listeners) listener(status)
  }
}
