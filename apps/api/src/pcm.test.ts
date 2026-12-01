import { describe, expect, it } from "vitest"
import { downmixStereoToMono, int16ToBuffer, Rechunker, StereoS16leDownmixer } from "./pcm.ts"

const stereoBytes = (...samples: number[]) => int16ToBuffer(Int16Array.from(samples))

describe("downmixStereoToMono", () => {
  it("averages left and right", () => {
    expect([...downmixStereoToMono(Int16Array.from([100, 300, -200, -400, 32767, 32767, -32768, -32768]))]).toEqual([
      200, -300, 32767, -32768,
    ])
  })

  it("keeps one-sided audio at half level instead of clipping", () => {
    expect([...downmixStereoToMono(Int16Array.from([1000, 0]))]).toEqual([500])
  })
})

describe("StereoS16leDownmixer", () => {
  it("decodes little-endian frames", () => {
    expect([...new StereoS16leDownmixer().push(stereoBytes(10, 20, -30, -50))]).toEqual([15, -40])
  })

  it("holds a split frame until the rest arrives", () => {
    const downmixer = new StereoS16leDownmixer()
    const bytes = stereoBytes(10, 20, 30, 50)
    expect([...downmixer.push(bytes.subarray(0, 3))]).toEqual([])
    expect([...downmixer.push(bytes.subarray(3, 7))]).toEqual([15])
    expect([...downmixer.push(bytes.subarray(7))]).toEqual([40])
  })
})

describe("Rechunker", () => {
  it("emits fixed-size frames and keeps the remainder", () => {
    const rechunker = new Rechunker(4)
    expect(rechunker.push(Int16Array.from([1, 2, 3])).length).toBe(0)
    const frames = rechunker.push(Int16Array.from([4, 5, 6, 7, 8, 9]))
    expect(frames.map((frame) => [...frame])).toEqual([
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ])
    expect([...rechunker.push(Int16Array.from([10, 11, 12]))[0]]).toEqual([9, 10, 11, 12])
  })
})
