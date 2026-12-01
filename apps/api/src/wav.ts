import { closeSync, openSync, readSync, writeSync } from "node:fs"

export const WAV_HEADER_BYTES = 44

export function wavHeader(dataBytes: number, sampleRate: number): Buffer {
  const header = Buffer.alloc(WAV_HEADER_BYTES)
  header.write("RIFF", 0, "ascii")
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write("WAVEfmt ", 8, "ascii")
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write("data", 36, "ascii")
  header.writeUInt32LE(dataBytes, 40)
  return header
}

/** A file whose writer died keeps zero sizes in its header; this repairs them from the real length. */
export function patchWavSizes(fd: number, dataBytes: number): void {
  const sizes = Buffer.alloc(4)
  sizes.writeUInt32LE(36 + dataBytes)
  writeSync(fd, sizes, 0, 4, 4)
  sizes.writeUInt32LE(dataBytes)
  writeSync(fd, sizes, 0, 4, 40)
}

const READ_CHUNK_BYTES = 64 * 1024

function forEachChunk(path: string, firstByte: number, lastByte: number, visit: (chunk: Buffer) => void): void {
  const fd = openSync(path, "r")
  try {
    const buffer = Buffer.alloc(READ_CHUNK_BYTES)
    let position = firstByte
    while (position < lastByte) {
      const wanted = Math.min(buffer.length, lastByte - position)
      const read = readSync(fd, buffer, 0, wanted, position)
      if (read === 0) break
      visit(buffer.subarray(0, read))
      position += read
    }
  } finally {
    closeSync(fd)
  }
}

/** RMS in dBFS of every `frameSamples` block, read in chunks so an hour of audio never sits in memory. */
export function wavFrameLevels(path: string, dataBytes: number, frameSamples: number): number[] {
  const levels: number[] = []
  let sumSquares = 0
  let count = 0
  let carry = Buffer.alloc(0)
  forEachChunk(path, WAV_HEADER_BYTES, WAV_HEADER_BYTES + dataBytes, (chunk) => {
    const data = carry.length ? Buffer.concat([carry, chunk]) : chunk
    const usable = data.length - (data.length % 2)
    for (let i = 0; i < usable; i += 2) {
      const value = data.readInt16LE(i) / 32768
      sumSquares += value * value
      if (++count === frameSamples) {
        levels.push(sumSquares === 0 ? -120 : Math.max(-120, 10 * Math.log10(sumSquares / count)))
        sumSquares = 0
        count = 0
      }
    }
    carry = Buffer.from(data.subarray(usable))
  })
  return levels
}

/** Writes samples [startSample, endSample) of `source` as a complete WAV file at `target`. */
export function copyWavRange(source: string, target: string, startSample: number, endSample: number, sampleRate: number): number {
  const dataBytes = Math.max(0, endSample - startSample) * 2
  const out = openSync(target, "w")
  try {
    writeSync(out, wavHeader(dataBytes, sampleRate))
    const first = WAV_HEADER_BYTES + startSample * 2
    forEachChunk(source, first, first + dataBytes, (chunk) => writeSync(out, chunk))
  } finally {
    closeSync(out)
  }
  return dataBytes
}
