import { activeCallRecording } from "./call-recording.ts"

export interface CallMonitorOptions {
  probe: () => Promise<string>
  onChange: (call: { active: boolean; pack?: string }) => void
  onProbeError?: (error: Error) => void
  /** After every poll, whatever it found. */
  onPoll?: () => void
  intervalMs?: number
  /** Polls without a call recording in a row before the call counts as over. */
  missesToEnd?: number
}

export class CallMonitor {
  private timer?: NodeJS.Timeout
  private running = false
  private misses = 0
  private active = false

  constructor(private readonly options: CallMonitorOptions) {}

  get inCall(): boolean {
    return this.active
  }

  start(): void {
    if (this.running) return
    this.running = true
    void this.poll()
  }

  stop(): void {
    this.running = false
    clearTimeout(this.timer)
    this.misses = 0
    this.active = false
  }

  private async poll(): Promise<void> {
    try {
      this.observe(activeCallRecording(await this.options.probe()))
    } catch (error) {
      this.options.onProbeError?.(error as Error)
    }
    if (this.running) this.options.onPoll?.()
    if (this.running) this.timer = setTimeout(() => void this.poll(), this.options.intervalMs ?? 1000)
  }

  private observe(pack: string | undefined): void {
    if (!this.running) return
    if (pack) {
      this.misses = 0
      if (!this.active) {
        this.active = true
        this.options.onChange({ active: true, pack })
      }
      return
    }
    if (this.active && ++this.misses >= (this.options.missesToEnd ?? 2)) {
      this.active = false
      this.misses = 0
      this.options.onChange({ active: false })
    }
  }
}
