import { computeLevels, type PcmConsumer } from "./pcm"

const PEAK_HOLD_MS = 1200
const RELEASE_PER_SECOND = 0.35

/** Newest level plus a held peak that falls back slowly, the way a studio meter does. */
export class LevelMeter implements PcmConsumer {
  rms = 0
  peak = 0
  heldPeak = 0
  private heldAt = 0
  private lastDrawAt = 0

  onReset(): void {
    this.rms = 0
    this.peak = 0
    this.heldPeak = 0
  }

  onPcm(samples: Int16Array): void {
    const levels = computeLevels(samples)
    this.rms = Math.max(levels.rms, this.rms * 0.5)
    this.peak = Math.max(levels.peak, this.peak * 0.5)
    if (levels.peak >= this.heldPeak) {
      this.heldPeak = levels.peak
      this.heldAt = performance.now()
    }
  }

  /** Called once per animation frame: lets the bars fall instead of flickering. */
  advance(now: number): void {
    const dt = this.lastDrawAt ? (now - this.lastDrawAt) / 1000 : 0
    this.lastDrawAt = now
    const decay = Math.pow(RELEASE_PER_SECOND, dt)
    this.rms *= decay
    this.peak *= decay
    if (now - this.heldAt > PEAK_HOLD_MS) this.heldPeak *= Math.pow(RELEASE_PER_SECOND, dt * 2)
  }
}
