import { describe, expect, it } from "vitest"
import { MAX_UTTERANCE_MS, type Utterance, UtteranceSegmenter } from "./utterance-segmenter.ts"

const RATE = 16000
const samplesOf = (ms: number) => (RATE * ms) / 1000
const silence = (ms: number) => new Int16Array(samplesOf(ms))
const tone = (ms: number, amplitude = 8000) => Int16Array.from({ length: samplesOf(ms) }, (_, i) => Math.round(Math.sin(i * 0.3) * amplitude))
const ms = (samples: number) => (samples * 1000) / RATE

function collect(signal: Int16Array, maxMs?: number) {
  const starts: { index: number; startSample: number }[] = []
  const utterances: Utterance[] = []
  const segmenter = new UtteranceSegmenter({ onStart: (index, startSample) => starts.push({ index, startSample }), onUtterance: (utterance) => utterances.push(utterance) }, undefined, maxMs)
  const step = samplesOf(20)
  for (let at = 0; at < signal.length; at += step) segmenter.push(signal.subarray(at, at + step))
  return { starts, utterances, segmenter }
}

const join = (...parts: Int16Array[]) => Int16Array.from(parts.flatMap((part) => [...part]))

describe("UtteranceSegmenter", () => {
  it("finds nothing in silence", () => {
    const { starts, utterances } = collect(silence(6000))
    expect(starts).toEqual([])
    expect(utterances).toEqual([])
  })

  it("cuts one utterance out of speech between silences, with the pre-roll before it and the short tail after", () => {
    const { starts, utterances } = collect(join(silence(3000), tone(1000), silence(3000)))
    expect(starts).toHaveLength(1)
    expect(utterances).toHaveLength(1)
    const [utterance] = utterances
    expect(utterance.forced).toBe(false)
    expect(ms(starts[0].startSample)).toBeGreaterThan(2900)
    expect(ms(starts[0].startSample)).toBeLessThan(3100)
    expect(ms(utterance.startSample)).toBe(ms(starts[0].startSample))
    expect(ms(utterance.endSample)).toBeGreaterThan(3900)
    expect(ms(utterance.endSample)).toBeLessThan(4150)
    // 500 ms of pre-roll, the speech, and a 700 ms tail
    expect(ms(utterance.pcm.length)).toBeGreaterThan(500 + 1000 + 700 - 100)
    expect(ms(utterance.pcm.length)).toBeLessThan(500 + 1000 + 700 + 200)
  })

  it("announces the start while the speaker is still talking", () => {
    const { starts, utterances } = collect(join(silence(2000), tone(2000)))
    expect(starts).toHaveLength(1)
    expect(utterances).toEqual([])
  })

  it("makes two utterances of two bursts, numbered in order", () => {
    const { utterances } = collect(join(silence(2000), tone(800), silence(3000), tone(800), silence(3000)))
    expect(utterances.map((utterance) => utterance.index)).toEqual([1, 2])
    expect(utterances[1].startSample).toBeGreaterThan(utterances[0].endSample)
  })

  it("cuts speech that runs too long at the limit and carries on in the next utterance", () => {
    const { utterances, starts } = collect(join(silence(1000), tone(70_000), silence(3000)))
    expect(utterances[0].forced).toBe(true)
    expect(ms(utterances[0].pcm.length)).toBeLessThanOrEqual(MAX_UTTERANCE_MS)
    expect(ms(utterances[0].pcm.length)).toBeGreaterThan(MAX_UTTERANCE_MS - 40)
    expect(starts.length).toBeGreaterThanOrEqual(3)
    const sounding = utterances.filter((utterance) => ms(utterance.pcm.length) > 1000)
    expect(sounding.length).toBeGreaterThanOrEqual(3)
    // nothing is lost between the pieces
    const covered = utterances.reduce((sum, utterance) => sum + utterance.pcm.length, 0)
    expect(ms(covered)).toBeGreaterThan(70_000)
  })

  it("hands over an utterance that is still open when the recording stops", () => {
    const { utterances, segmenter } = collect(join(silence(2000), tone(1000)))
    expect(utterances).toEqual([])
    segmenter.flush()
    expect(utterances).toHaveLength(1)
  })
})
