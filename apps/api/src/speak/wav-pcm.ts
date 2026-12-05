import { resample } from "../resample.ts"

export const RATE = 48_000
export const BYTES_PER_FRAME = 4

/** Whatever PCM WAV the engine gave, as 48 kHz stereo s16le: the format the injection server mixes in. */
export function wavToStereo48k(wav: Buffer): Buffer {
  if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") throw new Error("语音引擎返回的不是 WAV")
  let offset = 12
  let channels = 0
  let rate = 0
  while (offset + 8 <= wav.length) {
    const id = wav.toString("ascii", offset, offset + 4)
    const size = wav.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === "fmt ") {
      channels = wav.readUInt16LE(body + 2)
      rate = wav.readUInt32LE(body + 4)
      if (wav.readUInt16LE(body + 14) !== 16) throw new Error("语音引擎返回的 WAV 不是 16 位")
    }
    if (id === "data") {
      const end = size === 0 || body + size > wav.length ? wav.length : body + size
      return toStereo48k(wav.subarray(body, end), channels, rate)
    }
    offset = body + size + (size % 2)
  }
  throw new Error("语音引擎返回的 WAV 没有音频数据")
}

function toStereo48k(pcm: Buffer, channels: number, rate: number): Buffer {
  if (channels === 2 && rate === RATE) return Buffer.from(pcm)
  const frames = Math.floor(pcm.length / (2 * channels))
  const mono = new Int16Array(frames)
  for (let i = 0; i < frames; i++) {
    let sum = 0
    for (let c = 0; c < channels; c++) sum += pcm.readInt16LE((i * channels + c) * 2)
    mono[i] = Math.round(sum / channels)
  }
  const converted = rate === RATE ? mono : resample(mono, rate, RATE)
  const out = Buffer.alloc(converted.length * BYTES_PER_FRAME)
  converted.forEach((sample, i) => {
    out.writeInt16LE(sample, i * 4)
    out.writeInt16LE(sample, i * 4 + 2)
  })
  return out
}

export function stereoToWav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44)
  header.write("RIFF", 0, "ascii")
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write("WAVEfmt ", 8, "ascii")
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(2, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * BYTES_PER_FRAME, 28)
  header.writeUInt16LE(BYTES_PER_FRAME, 32)
  header.writeUInt16LE(16, 34)
  header.write("data", 36, "ascii")
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

export const durationMs = (pcm: Buffer): number => Math.round((pcm.length / BYTES_PER_FRAME / RATE) * 1000)
