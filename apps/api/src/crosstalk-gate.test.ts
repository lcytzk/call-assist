import { describe, expect, it } from "vitest"
import { CrosstalkGate, MIC_LOOKAHEAD_MS, OTHER_TAIL_MS } from "./crosstalk-gate.ts"

const CHUNK_MS = 20

function setup() {
  const out: { atMs: number; muted: boolean }[] = []
  let now = 0
  const gate = new CrosstalkGate((samples) => out.push({ atMs: now, muted: samples.every((sample) => sample === 0) }))
  const speak = (fromMs: number, toMs: number) => {
    for (let t = fromMs; t <= toMs; t += CHUNK_MS) gate.noteOther(true, t)
  }
  const mic = (fromMs: number, toMs: number) => {
    const ids: number[] = []
    for (let t = fromMs; t <= toMs; t += CHUNK_MS) {
      now = t
      gate.push(new Int16Array(320).fill(1000), t)
      ids.push(t)
    }
    return ids
  }
  return { gate, out, speak, mic }
}

const mutedAt = (out: { atMs: number; muted: boolean }[], index: number) => out[index].muted

describe("CrosstalkGate", () => {
  it("passes the microphone through when the other channel is silent, keeping every sample", () => {
    const { gate, out, mic } = setup()
    mic(0, 2000)
    gate.flush()
    expect(out).toHaveLength(101)
    expect(out.every((chunk) => !chunk.muted)).toBe(true)
  })

  it("mutes while the other channel speaks and for the tail after it, then opens again", () => {
    const { gate, out, speak, mic } = setup()
    speak(1000, 2000)
    mic(0, 4000)
    gate.flush()
    const chunkAt = (ms: number) => out[ms / CHUNK_MS]
    expect(chunkAt(500).muted).toBe(false)
    expect(chunkAt(1500).muted).toBe(true)
    expect(chunkAt(2000 + OTHER_TAIL_MS).muted).toBe(true)
    expect(chunkAt(2000 + OTHER_TAIL_MS + 40).muted).toBe(false)
  })

  it("mutes microphone audio that reached the backend before the other channel's frames of the same sound", () => {
    const { gate, out, speak, mic } = setup()
    mic(0, 1000)
    speak(1000 - MIC_LOOKAHEAD_MS + 20, 1500)
    mic(1020, 3000)
    gate.flush()
    const chunk = (ms: number) => out[ms / CHUNK_MS]
    expect(chunk(1000).muted).toBe(true)
    expect(chunk(700).muted).toBe(false)
  })

  it("covers a mic path that lags the other channel by up to the tail", () => {
    const { gate, out, speak, mic } = setup()
    speak(1000, 1200)
    mic(0, 3000)
    gate.flush()
    expect(out[(1200 + 280) / CHUNK_MS].muted).toBe(true)
  })

  it("treats frames of the other channel a hair apart as one stretch and a real pause as two", () => {
    const { gate, out, speak, mic } = setup()
    speak(1000, 1100)
    speak(1180, 1300)
    speak(4000, 4100)
    mic(0, 6000)
    gate.flush()
    expect(out[1400 / CHUNK_MS].muted).toBe(true)
    expect(out[2500 / CHUNK_MS].muted).toBe(false)
    expect(out[4200 / CHUNK_MS].muted).toBe(true)
  })

  it("never drops or reorders audio: the output is as long as the input", () => {
    const { gate, out, speak, mic } = setup()
    speak(0, 5000)
    const sent = mic(0, 3000)
    gate.flush()
    expect(out).toHaveLength(sent.length)
    expect(out.every((chunk) => chunk.muted)).toBe(true)
    expect(mutedAt(out, 0)).toBe(true)
  })
})
