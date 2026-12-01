import { type ChildProcess, spawn } from "node:child_process"
import { type Adb, parseAdbDevices, parsePhoneProps, PHONE_PROPS_SCRIPT } from "./adb.ts"
import type { AdbDevice } from "./types.ts"

const RESTART_DELAY_MS = 1000
const LENGTH_PREFIX = 4

/** What the capture logic needs to know about phones; the watcher is the one place that finds out. */
export interface DeviceStates {
  stateOf(serial: string): string | undefined
  onChange(listener: () => void): () => void
}

/** `adb track-devices` frames each update as a 4-hex-digit length followed by that many bytes. */
export class TrackFrameParser {
  private pending = ""

  push(text: string): string[] {
    this.pending += text
    const frames: string[] = []
    while (this.pending.length >= LENGTH_PREFIX) {
      const length = Number.parseInt(this.pending.slice(0, LENGTH_PREFIX), 16)
      if (Number.isNaN(length)) {
        this.pending = ""
        break
      }
      if (this.pending.length < LENGTH_PREFIX + length) break
      frames.push(this.pending.slice(LENGTH_PREFIX, LENGTH_PREFIX + length))
      this.pending = this.pending.slice(LENGTH_PREFIX + length)
    }
    return frames
  }
}

export class DeviceWatcher implements DeviceStates {
  private process?: ChildProcess
  private stopped = false
  private restartTimer?: NodeJS.Timeout
  private tracked: AdbDevice[] = []
  private readonly props = new Map<string, Partial<AdbDevice>>()
  private readonly fetchingProps = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private lastSignature = ""
  healthy = false

  constructor(private readonly adb: Adb) {}

  start(): void {
    this.stopped = false
    this.spawnTracker()
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.restartTimer)
    this.process?.kill("SIGTERM")
  }

  private spawnTracker(): void {
    const tracker = spawn(this.adb.path, ["track-devices", "-l"], { stdio: ["ignore", "pipe", "pipe"] })
    this.process = tracker
    const parser = new TrackFrameParser()
    tracker.stdout.setEncoding("utf8")
    tracker.stdout.on("data", (text: string) => {
      this.healthy = true
      for (const frame of parser.push(text)) this.apply(parseAdbDevices(frame))
    })
    tracker.stderr.resume()
    const ended = () => {
      if (this.process !== tracker) return
      this.healthy = false
      this.process = undefined
      if (!this.stopped) this.restartTimer = setTimeout(() => this.spawnTracker(), RESTART_DELAY_MS)
    }
    tracker.once("exit", ended)
    tracker.once("error", ended)
  }

  /** Also used by a direct `adb devices` fallback when the tracker is down. */
  apply(devices: AdbDevice[]): void {
    this.tracked = devices
    for (const device of devices) {
      if (device.state === "device") void this.fetchProps(device.serial)
    }
    this.emitIfChanged()
  }

  /** Model and Android version are read once per phone; a failed read is tried again at the next change. */
  private async fetchProps(serial: string): Promise<void> {
    if (this.props.has(serial) || this.fetchingProps.has(serial)) return
    this.fetchingProps.add(serial)
    try {
      const { stdout } = await this.adb.run(["-s", serial, "shell", PHONE_PROPS_SCRIPT], 5000)
      this.props.set(serial, parsePhoneProps(stdout))
      this.emitIfChanged()
    } catch {
      // the next snapshot change retries
    } finally {
      this.fetchingProps.delete(serial)
    }
  }

  devices(): AdbDevice[] {
    return this.tracked.map((device) => ({ ...device, ...this.props.get(device.serial) }))
  }

  stateOf(serial: string): string | undefined {
    return this.tracked.find((device) => device.serial === serial)?.state
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emitIfChanged(): void {
    const signature = JSON.stringify(this.devices())
    if (signature === this.lastSignature) return
    this.lastSignature = signature
    for (const listener of this.listeners) listener()
  }
}
