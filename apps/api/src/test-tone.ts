import { type Capture, type CaptureEvents, FRAME_SAMPLES } from "./capture.ts"
import { SAMPLE_RATE } from "./types.ts"

const FREQUENCY_HZ = 440
const AMPLITUDE = 0.3
const FADE_SECONDS = 0.005

/** One second of tone, one of silence; short fades keep the edges free of clicks. */
export function toneSample(index: number): number {
  const seconds = index / SAMPLE_RATE
  const cyclePosition = seconds % 2
  if (cyclePosition >= 1) return 0
  const fadeIn = Math.min(1, cyclePosition / FADE_SECONDS)
  const fadeOut = Math.min(1, (1 - cyclePosition) / FADE_SECONDS)
  const value = Math.sin(2 * Math.PI * FREQUENCY_HZ * seconds) * AMPLITUDE * Math.min(fadeIn, fadeOut)
  return Math.round(value * 32767)
}

export function toneFrame(startIndex: number, length = FRAME_SAMPLES): Int16Array {
  const frame = new Int16Array(length)
  for (let i = 0; i < length; i++) frame[i] = toneSample(startIndex + i)
  return frame
}

export class ToneCapture implements Capture {
  private timer?: NodeJS.Timeout
  private stopped = false

  async start(events: CaptureEvents): Promise<void> {
    const startedAt = performance.now()
    let framesSent = 0
    events.onLog("test-tone: 440 Hz, 1 s on / 1 s off, generated in the backend")
    events.onStreaming()

    const tick = () => {
      if (this.stopped) return
      const dueFrames = Math.floor((performance.now() - startedAt) / 20) + 1
      while (framesSent < dueFrames) {
        events.onPcm(toneFrame(framesSent * FRAME_SAMPLES))
        framesSent++
      }
      const nextAt = startedAt + framesSent * 20
      this.timer = setTimeout(tick, Math.max(1, nextAt - performance.now()))
    }
    tick()
  }

  async stop(): Promise<void> {
    this.stopNow()
  }

  stopNow(): void {
    this.stopped = true
    clearTimeout(this.timer)
  }
}
