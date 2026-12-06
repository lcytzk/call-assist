import { type ChildProcess, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import type { GpuGate, GpuKind } from "./gpu-gate.ts"
import type { LocalWorkerStatus } from "./local-worker-types.ts"

export type { LocalWorkerStatus } from "./local-worker-types.ts"

export interface LocalWorkerCommand {
  command: string
  args: string[]
  env?: Record<string, string>
  /** What setup must have produced; a missing one is reported instead of spawning. */
  required?: string[]
}

export interface LocalWorkerOptions {
  /** How long a page may be gone (a reload, a network blip) before the process is stopped. */
  graceMs?: number
  requestTimeoutMs?: number
  loadTimeoutMs?: number
  /** Shared with the other local worker; while it is on, only one of them runs a job at a time. */
  gate?: GpuGate
}

export interface WorkerMessage {
  event?: string
  id?: number
  text?: string
  delta?: string
  error?: string
  peakGb?: number
}

export interface WorkerJob {
  resolve(text: string): void
  reject(error: Error): void
  onDelta?(text: string): void
}

const KILL_AFTER_MS = 2000
const MAX_RESTARTS = 1

/**
 * A model process on this machine. It runs only while something holds it, and talks over its stdin and stdout,
 * so there is no port and it exits when this process does.
 */
export abstract class LocalWorker<Job extends WorkerJob> {
  private child?: ChildProcess
  private current: LocalWorkerStatus = { state: "off" }
  private readonly holders = new Set<string>()
  private readonly graceTimers = new Map<string, NodeJS.Timeout>()
  private readonly listeners = new Set<(status: LocalWorkerStatus) => void>()
  protected readonly queue: Job[] = []
  private active?: { id: number; job: Job; timer: NodeJS.Timeout }
  private loadTimer?: NodeJS.Timeout
  private nextId = 0
  private restarts = 0
  private waitingForGate = false
  private releaseGate?: () => void

  constructor(
    private readonly kind: { name: string; label: string; requestTimeoutMs: number; gpu?: GpuKind },
    private readonly command: LocalWorkerCommand,
    private readonly options: LocalWorkerOptions = {},
  ) {}

  /** What is written to the process for a job: the header line's fields and any bytes that follow it. */
  protected abstract encode(job: Job): { header: object; body?: Buffer }

  protected completed(_job: Job, _text: string): void {}

  get status(): LocalWorkerStatus {
    return this.current
  }

  subscribe(listener: (status: LocalWorkerStatus) => void): () => void {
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

  /** Synchronous, for the process's own exit. */
  killNow(): void {
    this.child?.kill("SIGKILL")
  }

  /** Queued until the model is loaded; one job at a time, in queue order. */
  protected submit(job: Job, position = this.queue.length): void {
    if (!this.holders.size) return job.reject(new Error(`${this.kind.label}没有启动`))
    if (!this.child) {
      this.restarts = 0
      this.start()
      if (!this.child) return job.reject(new Error(this.current.message ?? `${this.kind.label}没有启动`))
    }
    this.queue.splice(position, 0, job)
    this.next()
  }

  private start(): void {
    const missing = this.command.required?.find((path) => !existsSync(path))
    if (missing) return this.set({ state: "error", message: `没有装好${this.kind.label}环境（缺 ${missing}）。在终端运行 app 目录下的 ${this.kind.name}/setup.sh` })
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
      const message = `${this.kind.label}进程退出（${reason}）${detail ? `：${detail}` : ""}`
      console.error(`[${this.kind.name}] ${message}\n${stderr}`)
      this.failJobs(message)
      this.set({ state: "error", message })
      if (wasReady && this.holders.size && this.restarts++ < MAX_RESTARTS) this.start()
    }
    child.on("error", (error) => ended(error.message))
    child.on("close", (code, signal) => ended(signal ?? `代码 ${code}`))
    this.loadTimer = setTimeout(() => child.kill("SIGKILL"), this.options.loadTimeoutMs ?? 120_000)
    this.loadTimer.unref()
    console.log(`[${this.kind.name}] started pid ${child.pid}`)
  }

  private shutdown(): void {
    const child = this.child
    this.child = undefined
    clearTimeout(this.loadTimer)
    this.restarts = 0
    this.failJobs(`${this.kind.label}已停止`)
    this.set({ state: "off" })
    if (!child) return
    console.log(`[${this.kind.name}] stopping pid ${child.pid}`)
    child.stdin?.end()
    child.kill("SIGTERM")
    const force = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS)
    force.unref()
    child.once("close", () => clearTimeout(force))
  }

  private onLine(line: string, startedAt: number): void {
    let message: WorkerMessage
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
    if (message.delta !== undefined) return job.onDelta?.(message.delta)
    clearTimeout(timer)
    this.active = undefined
    this.releaseGate?.()
    if (message.peakGb !== undefined) this.current = { ...this.current, peakMemoryGb: message.peakGb }
    if (message.error !== undefined) job.reject(new Error(`${this.kind.label}失败：${message.error}`))
    else {
      this.completed(job, message.text ?? "")
      job.resolve(message.text ?? "")
    }
    this.next()
  }

  private next(): void {
    if (this.active || this.waitingForGate || this.current.state !== "ready" || !this.child || !this.queue.length) return
    const { gate } = this.options
    if (!gate || !this.kind.gpu) return this.dispatch()
    this.waitingForGate = true
    gate.acquire(this.kind.gpu, (release) => {
      this.waitingForGate = false
      if (this.active || this.current.state !== "ready" || !this.child || !this.queue.length) {
        release()
        return this.next()
      }
      this.releaseGate = release
      this.dispatch()
    })
  }

  private dispatch(): void {
    const job = this.queue.shift()!
    const id = ++this.nextId
    const child = this.child!
    const timer = setTimeout(() => child.kill("SIGKILL"), this.options.requestTimeoutMs ?? this.kind.requestTimeoutMs)
    timer.unref()
    this.active = { id, job, timer }
    const { header, body } = this.encode(job)
    child.stdin!.write(`${JSON.stringify({ id, ...header })}\n`)
    if (body) child.stdin!.write(body)
  }

  private failJobs(message: string): void {
    const jobs = [...(this.active ? [this.active.job] : []), ...this.queue.splice(0)]
    clearTimeout(this.active?.timer)
    this.active = undefined
    this.releaseGate?.()
    for (const job of jobs) job.reject(new Error(message))
  }

  private set(status: LocalWorkerStatus): void {
    this.current = status
    for (const listener of this.listeners) listener(status)
  }
}
