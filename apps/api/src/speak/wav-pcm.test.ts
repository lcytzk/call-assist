import { describe, expect, it } from "vitest"
import { durationMs, RATE, stereoToWav, wavToStereo48k } from "./wav-pcm.ts"

function wav(channels: number, rate: number, samples: number[]): Buffer {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((sample, i) => data.writeInt16LE(sample, i * 2))
  const header = Buffer.alloc(44)
  header.write("RIFF", 0, "ascii")
  header.writeUInt32LE(36 + data.length, 4)
  header.write("WAVEfmt ", 8, "ascii")
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * channels * 2, 28)
  header.writeUInt16LE(channels * 2, 32)
  header.writeUInt16LE(16, 34)
  header.write("data", 36, "ascii")
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

describe("wavToStereo48k", () => {
  it("passes 48 kHz stereo through", () => {
    const pcm = wavToStereo48k(wav(2, RATE, [1, -1, 2, -2]))
    expect([...new Int16Array(pcm.buffer, pcm.byteOffset, 4)]).toEqual([1, -1, 2, -2])
  })

  it("makes mono stereo and resamples to 48 kHz", () => {
    const mono = Array.from({ length: 2400 }, () => 1000)
    const pcm = wavToStereo48k(wav(1, 24_000, mono))
    expect(pcm.length / 4).toBe(4800)
    expect(pcm.readInt16LE(2000 * 4)).toBe(pcm.readInt16LE(2000 * 4 + 2))
    expect(Math.abs(pcm.readInt16LE(2000 * 4) - 1000)).toBeLessThan(20)
  })

  it("rejects what is not a 16 bit WAV", () => {
    expect(() => wavToStereo48k(Buffer.from("not a wav file at all"))).toThrow("不是 WAV")
  })

  it("writes a WAV that reads back and knows its length", () => {
    const pcm = Buffer.alloc(RATE * 4)
    expect(durationMs(pcm)).toBe(1000)
    expect(wavToStereo48k(stereoToWav(pcm)).length).toBe(pcm.length)
  })
})
