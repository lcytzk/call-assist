/** The mic hears the phone's speaker about this long after the other channel does (reverb plus the browser's buffering). */
export const OTHER_TAIL_MS = 300
/** The mic's chunks can reach the backend before the other channel's frames of the same sound; they wait this long for them. */
export const MIC_LOOKAHEAD_MS = 200
/** Frames of the other channel closer together than this are one stretch of activity. */
const MERGE_GAP_MS = 100
const KEEP_MS = 5000

interface Stretch {
  startMs: number
  endMs: number
}

interface Held {
  atMs: number
  samples: Int16Array
}

/**
 * Half-duplex gate between the two channels: microphone audio from around a moment the other
 * channel was active is replaced by silence, so the recogniser's timeline keeps its length.
 * Both sides are stamped with the backend's clock because their own sample clocks are unrelated.
 */
export class CrosstalkGate {
  private readonly stretches: Stretch[] = []
  private held: Held[] = []

  constructor(
    private readonly emit: (samples: Int16Array) => void,
    private readonly tailMs = OTHER_TAIL_MS,
    private readonly lookaheadMs = MIC_LOOKAHEAD_MS,
  ) {}

  noteOther(active: boolean, atMs: number): void {
    if (!active) return
    const last = this.stretches[this.stretches.length - 1]
    if (last && atMs - last.endMs <= MERGE_GAP_MS) last.endMs = atMs
    else this.stretches.push({ startMs: atMs, endMs: atMs })
    while (this.stretches.length && this.stretches[0].endMs < atMs - KEEP_MS) this.stretches.shift()
  }

  push(samples: Int16Array, atMs: number): void {
    this.held.push({ atMs, samples })
    this.release(atMs - this.lookaheadMs)
  }

  flush(): void {
    this.release(Infinity)
  }

  private release(upToMs: number): void {
    const ready = this.held.filter((chunk) => chunk.atMs <= upToMs)
    this.held = this.held.filter((chunk) => chunk.atMs > upToMs)
    for (const chunk of ready) this.emit(this.overheard(chunk.atMs) ? new Int16Array(chunk.samples.length) : chunk.samples)
  }

  private overheard(atMs: number): boolean {
    return this.stretches.some((stretch) => stretch.startMs <= atMs + this.lookaheadMs && stretch.endMs >= atMs - this.tailMs)
  }
}
