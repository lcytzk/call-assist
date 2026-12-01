import type { PcmConsumer } from "./pcm"

const STALL_MS = 250
const RATE_WINDOW_MS = 1000

export interface SessionStatsSnapshot {
  elapsedMs: number
  bytesPerSec: number
  totalBytes: number
  gaps: number
  stalled: boolean
}

/** Counts what actually arrived in this browser, whichever source it came from. */
export class SessionStats implements PcmConsumer {
  private startedAt = performance.now()
  private lastChunkAt = 0
  private totalBytes = 0
  private gaps = 0
  private stalled = false
  private recent: { at: number; bytes: number }[] = []

  onReset(): void {
    this.startedAt = performance.now()
    this.lastChunkAt = 0
    this.totalBytes = 0
    this.gaps = 0
    this.stalled = false
    this.recent = []
  }

  onPcm(samples: Int16Array): void {
    const now = performance.now()
    if (this.lastChunkAt && now - this.lastChunkAt > STALL_MS && !this.stalled) this.gaps++
    this.stalled = false
    this.lastChunkAt = now
    this.totalBytes += samples.byteLength
    this.recent.push({ at: now, bytes: samples.byteLength })
  }

  snapshot(): SessionStatsSnapshot {
    const now = performance.now()
    if (this.lastChunkAt && now - this.lastChunkAt > STALL_MS && !this.stalled) {
      this.stalled = true
      this.gaps++
    }
    while (this.recent.length && now - this.recent[0].at > RATE_WINDOW_MS) this.recent.shift()
    const windowBytes = this.recent.reduce((sum, entry) => sum + entry.bytes, 0)
    return {
      elapsedMs: now - this.startedAt,
      bytesPerSec: windowBytes,
      totalBytes: this.totalBytes,
      gaps: this.gaps,
      stalled: this.stalled,
    }
  }
}
