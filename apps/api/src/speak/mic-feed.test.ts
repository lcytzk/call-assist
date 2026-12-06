import { describe, expect, it } from "vitest"
import { MicFeed } from "./mic-feed.ts"

const MS = 32 // bytes of 16 kHz mono s16le per millisecond
const audio = (ms: number, value = 1000) => {
  const buffer = Buffer.alloc(ms * MS)
  for (let i = 0; i < buffer.length / 2; i++) buffer.writeInt16LE(value, i * 2)
  return buffer
}
const feed = () => Object.assign(new MicFeed(), { enabled: true })

describe("MicFeed", () => {
  it("waits for about 60 ms before it gives the first packet, then one 48 kHz stereo packet per 20 ms", () => {
    const mic = feed()
    mic.push(audio(40))
    expect(mic.take()).toBeUndefined()
    mic.push(audio(20))
    const packet = mic.take()
    expect(packet).toHaveLength(960 * 4)
    expect(packet!.readInt16LE(packet!.length - 4)).toBe(1000)
    expect(packet!.readInt16LE(packet!.length - 2)).toBe(1000)
  })

  it("gives silence (nothing) on underrun and primes again before resuming", () => {
    const mic = feed()
    mic.push(audio(60))
    expect(mic.take()).toBeDefined()
    expect(mic.take()).toBeDefined()
    expect(mic.take()).toBeDefined()
    expect(mic.take()).toBeUndefined()
    mic.push(audio(20))
    expect(mic.take()).toBeUndefined()
    mic.push(audio(40))
    expect(mic.take()).toBeDefined()
  })

  it("drops the oldest audio past 200 ms, so the voice does not lag", () => {
    const mic = feed()
    mic.push(audio(150, 1))
    mic.push(audio(150, 2))
    let packets = 0
    let first: Buffer | undefined
    for (let packet = mic.take(); packet; packet = mic.take()) {
      first ??= packet
      packets++
    }
    expect(packets).toBeLessThanOrEqual(10)
    expect(first!.readInt16LE(first!.length - 4)).toBe(2)
  })

  it("ignores audio and gives nothing while it is off, and skip uses up a packet", () => {
    const mic = new MicFeed()
    mic.push(audio(100))
    expect(mic.take()).toBeUndefined()
    mic.enabled = true
    mic.push(audio(100))
    mic.skip()
    mic.skip()
    mic.skip()
    mic.skip()
    expect(mic.take()).toBeUndefined()
  })

  it("ramps from the last sample, so packets join without a step", () => {
    const mic = feed()
    mic.push(audio(60, 3000))
    const packet = mic.take()!
    expect(packet.readInt16LE(0)).toBe(1000)
    expect(packet.readInt16LE(8)).toBe(3000 - 0)
  })
})
