export const MIC_SAMPLE_RATE = 16_000

/** Averages every input sample into the output sample it falls in (a box filter), keeping the fraction across calls. */
export class Downsampler {
  private readonly step: number
  private sum = 0
  private filled = 0

  constructor(inputRate: number, outputRate = MIC_SAMPLE_RATE) {
    this.step = inputRate / outputRate
  }

  process(input: Float32Array): Int16Array {
    const out = new Int16Array(Math.ceil(input.length / this.step) + 1)
    let count = 0
    for (const sample of input) {
      const room = this.step - this.filled
      if (room > 1 + EPSILON) {
        this.sum += sample
        this.filled += 1
        continue
      }
      const used = Math.min(1, room)
      out[count++] = toInt16((this.sum + sample * used) / this.step)
      this.sum = sample * (1 - used)
      this.filled = 1 - used
    }
    return out.slice(0, count)
  }
}

const EPSILON = 1e-9

export function toInt16(value: number): number {
  const clamped = Math.max(-1, Math.min(1, value))
  return Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767)
}

/** 0..1 on a -60..0 dBFS scale, for a small meter. */
export function meterFraction(samples: Int16Array): number {
  if (!samples.length) return 0
  let sum = 0
  for (const sample of samples) sum += sample * sample
  const rms = Math.sqrt(sum / samples.length) / 32768
  if (rms <= 0) return 0
  return Math.max(0, Math.min(1, (20 * Math.log10(rms) + 60) / 60))
}

export type MicErrorCode = "not-found" | "denied" | "busy" | "insecure" | "other"

export interface MicError {
  code: MicErrorCode
  message: string
}

export const MICROPHONE_NOT_FOUND: MicError = { code: "not-found", message: "没有找到麦克风" }
export const MICROPHONE_INSECURE: MicError = { code: "insecure", message: "当前页面不是安全连接，无法使用麦克风" }

export function micError(error: unknown): MicError {
  const name = error instanceof Error ? error.name : ""
  switch (name) {
    case "NotFoundError":
    case "OverconstrainedError":
      return MICROPHONE_NOT_FOUND
    case "NotAllowedError":
    case "SecurityError":
      return { code: "denied", message: "麦克风权限被拒绝" }
    case "NotReadableError":
    case "AbortError":
      return { code: "busy", message: "麦克风被其他程序占用" }
    default:
      return { code: "other", message: error instanceof Error && error.message ? `麦克风无法使用：${error.message}` : "麦克风无法使用" }
  }
}

/** Only a missing microphone can fix itself, by one being plugged in. */
export function retriesOnDeviceChange(error: MicError): boolean {
  return error.code === "not-found"
}

const NOTIFY_INTERVAL_MS = 80
const DECAY_PER_NOTIFY = 0.75

/** A meter value that peaks fast and falls slowly; subscribers are told at most every 80 ms so a 50 Hz audio feed does not re-render the page. */
export class LevelStore {
  private value = 0
  private lastNotifyAt = Number.NEGATIVE_INFINITY
  private readonly listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  getSnapshot = (): number => this.value

  push(level: number, now = performance.now()): void {
    this.value = Math.max(level, this.value * DECAY_PER_NOTIFY)
    if (now - this.lastNotifyAt < NOTIFY_INTERVAL_MS) return
    this.lastNotifyAt = now
    this.value = Math.round(this.value * 100) / 100
    for (const listener of this.listeners) listener()
  }

  reset(): void {
    this.value = 0
    this.lastNotifyAt = Number.NEGATIVE_INFINITY
    for (const listener of this.listeners) listener()
  }
}
