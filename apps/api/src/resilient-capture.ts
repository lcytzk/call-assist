import type { Capture, CaptureEvents } from "./capture.ts"
import type { DeviceStates } from "./device-watcher.ts"

export interface CleanableCapture extends Capture {
  readonly hasLeftovers: boolean
  cleanupLeftovers(): Promise<void>
  cleanupLeftoversNow(): void
}

export interface ResilientOptions {
  createCapture(): CleanableCapture
  devices: DeviceStates
  serial: string
  /** Pause before trying again, so a phone that just came back has time to be ready. */
  retryMs?: number
  /** Failed starts in a row, with the phone present, before giving up and showing the error. */
  maxBlindFailures?: number
}

interface Failure {
  message: string
  details: string[]
  kind?: "rejected"
}

const DEVICE_READY = "device"

/**
 * Keeps one phone capture alive: when the phone drops or the stream ends it waits for the phone
 * (as the device watcher sees it) and starts the same source again. Silence is not a failure:
 * only a lost phone, a closed server socket or a refusal by the phone ends an attempt.
 */
export class ResilientCapture implements Capture {
  private stopped = false
  private current?: CleanableCapture
  private readonly leftovers: CleanableCapture[] = []
  private wake?: () => void

  constructor(private readonly options: ResilientOptions) {}

  async start(events: CaptureEvents): Promise<void> {
    const { devices, serial } = this.options
    const retryMs = this.options.retryMs ?? 1000
    const maxBlind = this.options.maxBlindFailures ?? 5
    let everStreamed = false
    let blindFailures = 0
    let attempt = 0

    const unsubscribe = devices.onChange(() => this.wake?.())
    try {
      while (!this.stopped) {
        const capture = this.options.createCapture()
        this.current = capture
        const outcome: { failure?: Failure } = {}
        let streamed = false
        let deviceLost = false

        const guard = devices.onChange(() => {
          if (devices.stateOf(serial) === DEVICE_READY || deviceLost || this.stopped) return
          deviceLost = true
          void capture.stop()
        })
        if (devices.stateOf(serial) !== DEVICE_READY) {
          deviceLost = true
        } else {
          await capture.start({
            onPcm: events.onPcm,
            onLog: events.onLog,
            onStreaming: () => {
              streamed = everStreamed = true
              blindFailures = 0
              events.onStreaming()
            },
            onError: (message, details, kind) => (outcome.failure = { message, details, kind }),
          })
        }
        guard()
        if (this.stopped) return
        await capture.stop()
        if (capture.hasLeftovers) this.leftovers.push(capture)

        const { failure } = outcome
        if (failure?.kind === "rejected" && !everStreamed) return events.onError(failure.message, failure.details, failure.kind)
        const phonePresent = devices.stateOf(serial) === DEVICE_READY && !deviceLost
        if (phonePresent && !streamed && ++blindFailures >= maxBlind) {
          return events.onError(failure?.message ?? "无法重新开始采集", failure?.details ?? [])
        }

        attempt++
        events.onReconnecting?.(deviceLost ? "手机断开" : (failure?.message ?? "音频流中断"), attempt)
        await this.waitForPhone(retryMs)
        await this.cleanLeftovers()
      }
    } finally {
      unsubscribe()
    }
  }

  private async waitForPhone(retryMs: number): Promise<void> {
    const { devices, serial } = this.options
    await new Promise((resolve) => setTimeout(resolve, retryMs))
    while (!this.stopped && devices.stateOf(serial) !== DEVICE_READY) {
      await new Promise<void>((resolve) => {
        this.wake = resolve
        setTimeout(resolve, 5000) // the watcher's events are the signal; this only guards against a missed one
      })
      this.wake = undefined
    }
  }

  private async cleanLeftovers(): Promise<void> {
    for (const capture of this.leftovers.splice(0)) {
      await capture.cleanupLeftovers()
      if (capture.hasLeftovers) this.leftovers.push(capture)
    }
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.wake?.()
    await this.current?.stop()
    await this.cleanLeftovers()
  }

  stopNow(): void {
    this.stopped = true
    this.wake?.()
    this.current?.stopNow()
    this.current?.cleanupLeftoversNow()
    for (const capture of this.leftovers) capture.cleanupLeftoversNow()
  }
}
