import OpusScript from "opusscript"
import { describe, expect, it } from "vitest"
import { createOpusFramer, framePacket, PACKET_MS } from "./opus-framing.ts"
import { RATE } from "./wav-pcm.ts"

function tone(ms: number): Buffer {
  const frames = (RATE * ms) / 1000
  const pcm = Buffer.alloc(frames * 4)
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / RATE))
    pcm.writeInt16LE(sample, i * 4)
    pcm.writeInt16LE(sample, i * 4 + 2)
  }
  return pcm
}

describe("opus framing", () => {
  it("prefixes a packet with its length, big endian", () => {
    const framed = framePacket(Buffer.from([1, 2, 3]))
    expect([...framed]).toEqual([0, 0, 0, 3, 1, 2, 3])
  })

  it("makes one packet per 20 ms and pads the last one", () => {
    const framer = createOpusFramer()
    expect(framer.encode(tone(100))).toHaveLength(100 / PACKET_MS)
    expect(framer.encode(tone(110))).toHaveLength(6)
  })

  it("lengths in the framing match the packets, and the decoder gets 20 ms of stereo back from each", () => {
    const framer = createOpusFramer()
    const decoder = new OpusScript(RATE, 2, OpusScript.Application.AUDIO)
    for (const framed of framer.encode(tone(60))) {
      const size = framed.readUInt32BE(0)
      expect(framed.length).toBe(4 + size)
      expect(decoder.decode(framed.subarray(4)).length).toBe((RATE * PACKET_MS * 4) / 1000)
    }
  })

  it("has a silence packet in the same framing", () => {
    const { silence } = createOpusFramer()
    expect(silence.readUInt32BE(0)).toBe(silence.length - 4)
  })
})
