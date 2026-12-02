import { describe, expect, it } from "vitest"
import { segmentLatency, SpeechTracker, speechSpansOfFrames } from "./utterance-metrics.ts"
import { VoiceActivityDetector } from "./voice-activity.ts"

describe("segmentLatency", () => {
  const spans = [{ onsetAt: 1000, endAt: 3000 }, { onsetAt: 6000, endAt: 8000 }]

  it("measures 出字 from the onset and 定稿 from the end of the speech", () => {
    expect(segmentLatency(1800, 3600, spans)).toEqual({ firstPartialMs: 800, finalMs: 600 })
    expect(segmentLatency(6500, 8900, spans)).toEqual({ firstPartialMs: 500, finalMs: 900 })
  })

  it("has no 定稿 while the speech goes on, nor 出字 before any speech", () => {
    expect(segmentLatency(6100, 7000, [{ onsetAt: 6000 }])).toEqual({ firstPartialMs: 100 })
    expect(segmentLatency(500, 700, spans)).toEqual({})
  })

  it("ignores a partial that came long after the speech it would belong to", () => {
    expect(segmentLatency(15_000, 15_100, [spans[0]]).firstPartialMs).toBeUndefined()
  })
})

describe("SpeechTracker", () => {
  it("backdates the onset to the first speech-like frame and ends at the last one, not after the hangover", () => {
    const detector = new VoiceActivityDetector(0.02)
    const tracker = new SpeechTracker(20)
    const levels = [...Array(50).fill(-90), ...Array(50).fill(-25), ...Array(50).fill(-90)]
    let now = 100_000
    for (const level of levels) {
      tracker.push(detector.push(level), now)
      now += 20
    }
    expect(tracker.spans).toHaveLength(1)
    const [span] = tracker.spans
    expect(span.onsetAt).toBe(100_000 + 50 * 20)
    expect(span.endAt).toBe(100_000 + 99 * 20)
  })
})

describe("speechSpansOfFrames", () => {
  it("finds the stretches of speech of a file", () => {
    const levels = [...Array(100).fill(-90), ...Array(100).fill(-25), ...Array(100).fill(-90), ...Array(100).fill(-25), ...Array(100).fill(-90)]
    const spans = speechSpansOfFrames(levels, 0.02)
    expect(spans.map((span) => [span.onsetMs, span.endMs])).toEqual([[2000, 4000], [6000, 8000]])
  })
})
