import { beforeAll, describe, expect, it } from "vitest"
import { formatTable, percentiles, runBench } from "./bench.ts"
import { initAnalyzer } from "./kana/index.ts"
import type { SttEvent, SttStream } from "./stt/types.ts"

beforeAll(() => initAnalyzer())

/** 2 s of silence, 2 s of tone, 2 s of silence at 16 kHz. */
function audio(): Int16Array {
  const samples = new Int16Array(16000 * 6)
  for (let i = 32000; i < 64000; i++) samples[i] = Math.round(8000 * Math.sin((2 * Math.PI * 300 * i) / 16000))
  return samples
}

/** A provider that answers 0.2 s after the speech began and 0.5 s after it ended. */
function fakeProvider(emit: (event: SttEvent) => void): SttStream {
  let pushed = 0
  let partialSent = false
  let finalSent = false
  return {
    reconnects: 1,
    push(pcm) {
      pushed += pcm.length
      const seconds = pushed / 16000
      if (!partialSent && seconds >= 2.2) {
        partialSent = true
        emit({ type: "partial", text: "予約", receivedAt: Date.now() })
      }
      if (!finalSent && seconds >= 4.5 + 0.0) {
        finalSent = true
        emit({ type: "final", segmentId: 1, text: "予約金は不要です。", startMs: 2000, endMs: 4000, timing: "provider", receivedAt: Date.now() })
      }
    },
    stop: async () => {},
  }
}

describe("bench", () => {
  it("measures 出字 and 定稿 against our own speech boundaries, and the error rates against the reference", async () => {
    const result = await runBench({ name: "tone.wav", samples: audio(), reference: ["予約金は不要です"] }, { speed: 20, tailSeconds: 1, start: (emit) => fakeProvider(emit) })
    expect(result).toBeDefined()
    expect(result!.speechSpans).toBe(1)
    expect(result!.finals).toBe(1)
    expect(result!.firstPartialMs.count).toBe(1)
    expect(result!.finalMs.count).toBe(1)
    expect(result!.cer?.rate).toBe(0)
    expect(result!.kanaCer?.rate).toBe(0)
    expect(result!.reconnects).toBe(1)
    expect(formatTable([{ provider: "fake", result: result! }])).toContain("tone.wav")
  })

  it("returns nothing for a provider that is not configured", async () => {
    expect(await runBench({ name: "x", samples: audio() }, { speed: 50, tailSeconds: 0, start: () => undefined })).toBeUndefined()
  })

  it("percentiles", () => {
    expect(percentiles([])).toEqual({ count: 0 })
    expect(percentiles([100, 300, 200, 900, 500])).toMatchObject({ count: 5, p50: 300, p90: 900 })
  })
})
