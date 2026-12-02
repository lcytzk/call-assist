import { VoiceActivityDetector, type VoiceActivityState } from "./voice-activity.ts"

/** A stretch of speech heard by our own detector, on the wall clock (ms). */
export interface SpeechSpan {
  onsetAt: number
  endAt?: number
}

export interface SegmentLatency {
  /** First partial text after the speech began. */
  firstPartialMs?: number
  /** The provider's final after the speech ended. */
  finalMs?: number
}

const MAX_PARTIAL_AFTER_END_MS = 10_000
const MAX_FINAL_AFTER_END_MS = 30_000

/**
 * 出字: the first partial against the onset of the speech it belongs to (the latest onset that is
 * not after it). 定稿: the final against the end of the latest speech, unless that speech is still going on.
 */
export function segmentLatency(firstPartialAt: number | undefined, finalAt: number, spans: readonly SpeechSpan[]): SegmentLatency {
  const result: SegmentLatency = {}
  if (firstPartialAt !== undefined) {
    const span = [...spans].reverse().find((candidate) => candidate.onsetAt <= firstPartialAt)
    if (span && (span.endAt === undefined || firstPartialAt - span.endAt <= MAX_PARTIAL_AFTER_END_MS)) result.firstPartialMs = Math.max(0, firstPartialAt - span.onsetAt)
  }
  const latest = [...spans].reverse().find((candidate) => candidate.onsetAt <= finalAt)
  if (latest?.endAt !== undefined && finalAt - latest.endAt <= MAX_FINAL_AFTER_END_MS) result.finalMs = Math.max(0, finalAt - latest.endAt)
  return result
}

const MAX_SPANS = 40

/** Follows the live voice detector and keeps wall-clock onset and end of each stretch of speech. */
export class SpeechTracker {
  readonly spans: SpeechSpan[] = []
  private frame = -1
  private open?: SpeechSpan

  constructor(private readonly frameMs: number) {}

  push(state: VoiceActivityState, now: number): void {
    this.frame++
    if (state.segmentStartIndex !== undefined) {
      this.open = { onsetAt: now - (this.frame - state.segmentStartIndex) * this.frameMs }
      this.spans.push(this.open)
      if (this.spans.length > MAX_SPANS) this.spans.shift()
    }
    if (this.open && !state.speaking) {
      this.open.endAt = now - (this.frame - state.lastActiveIndex) * this.frameMs
      this.open = undefined
    }
  }
}

/** Speech stretches of a whole file, in ms from its start; the bench scales them onto the wall clock. */
export function speechSpansOfFrames(frameDbs: ArrayLike<number>, frameSeconds: number): { onsetMs: number; endMs: number }[] {
  const detector = new VoiceActivityDetector(frameSeconds)
  const spans: { onsetMs: number; endMs: number }[] = []
  let current: { onsetMs: number; endMs: number } | undefined
  for (let i = 0; i < frameDbs.length; i++) {
    const state = detector.push(frameDbs[i])
    if (state.segmentStartIndex !== undefined) {
      current = { onsetMs: state.segmentStartIndex * frameSeconds * 1000, endMs: 0 }
      spans.push(current)
    }
    if (current && state.speaking) current.endMs = (state.lastActiveIndex + 1) * frameSeconds * 1000
    if (current && !state.speaking) current = undefined
  }
  return spans
}
