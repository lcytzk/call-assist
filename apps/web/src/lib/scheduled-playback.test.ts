import { describe, expect, it } from "vitest"
import { type PlaybackContext, ScheduledPlayback } from "./scheduled-playback"

const RATE = 48000

function fakeContext() {
  const starts: number[] = []
  const context = {
    currentTime: 0,
    destination: {} as AudioNode,
    createBuffer: (_channels: number, length: number, sampleRate: number) => {
      const data = new Float32Array(length)
      return { duration: length / sampleRate, getChannelData: () => data } as unknown as AudioBuffer
    },
    createBufferSource: () =>
      ({
        connect: () => {},
        start: (when: number) => starts.push(when),
      }) as unknown as AudioBufferSourceNode,
  }
  return { context: context as PlaybackContext & { currentTime: number }, starts }
}

const chunk = (seconds: number) => new Int16Array(Math.round(seconds * RATE))

describe("ScheduledPlayback", () => {
  it("schedules chunks back to back after a short lead", () => {
    const { context, starts } = fakeContext()
    const playback = new ScheduledPlayback(context, RATE)
    playback.push(chunk(0.02))
    playback.push(chunk(0.02))
    expect(starts[0]).toBeCloseTo(0.05)
    expect(starts[1]).toBeCloseTo(0.07)
  })

  it("restarts from now after the stream stalled", () => {
    const { context, starts } = fakeContext()
    const playback = new ScheduledPlayback(context, RATE)
    playback.push(chunk(0.02))
    context.currentTime = 3
    playback.push(chunk(0.02))
    expect(starts[1]).toBeCloseTo(3.05)
  })

  it("drops chunks instead of letting the delay grow", () => {
    const { context, starts } = fakeContext()
    const playback = new ScheduledPlayback(context, RATE)
    playback.push(chunk(0.7))
    playback.push(chunk(0.02))
    expect(starts).toHaveLength(1)
    context.currentTime = 0.4
    playback.push(chunk(0.02))
    expect(starts).toHaveLength(2)
  })

  it("converts Int16 to floats", () => {
    const { context } = fakeContext()
    const captured: Float32Array[] = []
    const original = context.createBuffer
    context.createBuffer = (c, l, r) => {
      const buffer = original(c, l, r)
      captured.push(buffer.getChannelData(0))
      return buffer
    }
    new ScheduledPlayback(context, RATE).push(Int16Array.of(-32768, 16384))
    expect(Array.from(captured[0])).toEqual([-1, 0.5])
  })
})
