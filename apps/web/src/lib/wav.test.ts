import { describe, expect, it } from "vitest"
import { encodeWav } from "./wav"

describe("encodeWav", () => {
  const samples = Int16Array.from([0, 1, -1, 32767, -32768])
  const wav = encodeWav(samples, 48000)
  const view = new DataView(wav.buffer)
  const tag = (offset: number) => String.fromCharCode(...wav.subarray(offset, offset + 4))

  it("writes a canonical 44-byte header", () => {
    expect(tag(0)).toBe("RIFF")
    expect(tag(8)).toBe("WAVE")
    expect(tag(12)).toBe("fmt ")
    expect(tag(36)).toBe("data")
    expect(view.getUint32(4, true)).toBe(wav.length - 8)
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(48000)
    expect(view.getUint32(28, true)).toBe(96000)
    expect(view.getUint16(32, true)).toBe(2)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(40, true)).toBe(samples.length * 2)
    expect(wav.length).toBe(44 + samples.length * 2)
  })

  it("stores samples little-endian", () => {
    expect([...samples].map((_, i) => view.getInt16(44 + i * 2, true))).toEqual([...samples])
  })
})
