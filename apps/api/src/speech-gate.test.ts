import { describe, expect, it } from "vitest"
import { type GateRun, MIC_GATE, OTHER_GATE, SpeechGate } from "./speech-gate.ts"

const RATE = 16000
const samplesOf = (ms: number) => (RATE * ms) / 1000
const silence = (ms: number) => new Int16Array(samplesOf(ms))
const tone = (ms: number, amplitude = 8000) => Int16Array.from({ length: samplesOf(ms) }, (_, i) => Math.round(Math.sin(i * 0.3) * amplitude))
const sentSamples = (runs: GateRun[]) => runs.reduce((sum, run) => sum + run.pcm.length, 0)
const sentMs = (runs: GateRun[]) => (sentSamples(runs) * 1000) / RATE

function coalesce(runs: GateRun[]): GateRun[] {
  const merged: GateRun[] = []
  for (const run of runs) {
    const last = merged[merged.length - 1]
    if (last && last.startSample + last.pcm.length === run.startSample) merged[merged.length - 1] = { startSample: last.startSample, pcm: new Int16Array([...last.pcm, ...run.pcm]) }
    else merged.push(run)
  }
  return merged
}

function feed(gate: SpeechGate, signal: Int16Array, pushMs = 20): GateRun[] {
  const runs: GateRun[] = []
  const step = samplesOf(pushMs)
  for (let at = 0; at < signal.length; at += step) runs.push(...gate.push(signal.subarray(at, at + step)))
  return runs
}

describe("SpeechGate", () => {
  it("sends nothing while it is silent", () => {
    const gate = new SpeechGate()
    expect(feed(gate, silence(5000))).toEqual([])
    expect(gate.sending).toBe(false)
  })

  it("on speech sends the pre-roll first, then the speech, then the hangover, and stops", () => {
    const gate = new SpeechGate(MIC_GATE)
    expect(feed(gate, silence(3000))).toEqual([])
    const burst = coalesce(feed(gate, tone(1000)))
    expect(burst).toHaveLength(1)
    // speech began at 3000 ms; the run starts about 500 ms before it
    expect(burst[0].startSample / 16).toBeGreaterThanOrEqual(3000 - 560)
    expect(burst[0].startSample / 16).toBeLessThanOrEqual(3000 - 460)

    const tail = feed(gate, silence(3000))
    expect(sentMs(burst) + sentMs(tail)).toBeGreaterThan(500 + 1000 + 1200 - 100)
    expect(sentMs(burst) + sentMs(tail)).toBeLessThan(500 + 1000 + 1200 + 150)
    expect(feed(gate, silence(3000))).toEqual([])
    expect(gate.sending).toBe(false)
  })

  it("marks where the speech began on the first run only, after the pre-roll", () => {
    const gate = new SpeechGate(MIC_GATE)
    feed(gate, silence(3000))
    const runs = feed(gate, new Int16Array([...tone(1000), ...silence(2000)]))
    expect(runs[0].speechStartSample! / 16).toBeGreaterThan(2950)
    expect(runs[0].speechStartSample! / 16).toBeLessThan(3080)
    expect(runs[0].speechStartSample).toBeGreaterThan(runs[0].startSample)
    expect(runs.slice(1).every((run) => run.speechStartSample === undefined)).toBe(true)
  })

  it("keeps one utterance contiguous, and a second one after a pause starts a new run", () => {
    const gate = new SpeechGate()
    feed(gate, silence(2000))
    const runs = coalesce(feed(gate, new Int16Array([...tone(1000), ...silence(4000), ...tone(1000), ...silence(2500)])))
    expect(runs).toHaveLength(2)
    expect(runs[1].startSample).toBeGreaterThan(runs[0].startSample + runs[0].pcm.length)
  })

  it("does not open for a click shorter than the onset, and does for one of 60 ms", () => {
    const click = new SpeechGate()
    feed(click, silence(2000))
    expect(feed(click, new Int16Array([...tone(40), ...silence(1000)]))).toEqual([])

    const word = new SpeechGate()
    feed(word, silence(2000))
    expect(feed(word, new Int16Array([...tone(60), ...silence(100)])).length).toBeGreaterThan(0)
  })

  it("follows the noise floor: steady noise stops counting once the floor has caught up, speech above it opens again", () => {
    const gate = new SpeechGate()
    feed(gate, silence(2000))
    const noise = tone(25_000, 150)
    const noiseRuns = feed(gate, noise)
    expect(noiseRuns.length).toBeGreaterThan(0)
    expect(gate.sending).toBe(false)
    expect(feed(gate, tone(3000, 150))).toEqual([])
    expect(feed(gate, tone(1000, 9000)).length).toBeGreaterThan(0)
  })

  it("gives the other party's channel a longer lead and tail", () => {
    const run = (options: typeof MIC_GATE) => {
      const gate = new SpeechGate(options)
      feed(gate, silence(3000))
      return sentMs(feed(gate, new Int16Array([...tone(1000), ...silence(3000)])))
    }
    expect(run(OTHER_GATE) - run(MIC_GATE)).toBeGreaterThan(400)
  })

  it("takes pushes of any size", () => {
    const gate = new SpeechGate()
    const signal = new Int16Array([...silence(2000), ...tone(1000), ...silence(2500)])
    const odd = feed(gate, signal, 13)
    const even = feed(new SpeechGate(), signal, 20)
    expect(sentSamples(odd)).toBe(sentSamples(even))
  })
})
