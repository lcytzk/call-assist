import { readFileSync } from "node:fs"
import { resample } from "./resample.ts"

export interface WavAudio {
  sampleRate: number
  channels: number
  samples: Int16Array
}

/** PCM 16-bit WAV (any rate, mono or more), downmixed to mono. */
export function readWav(path: string): WavAudio {
  const bytes = readFileSync(path)
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${path} 不是 WAV 文件`)
  let offset = 12
  let format: { channels: number; sampleRate: number; bits: number; tag: number } | undefined
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString("ascii", offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === "fmt ") format = { tag: bytes.readUInt16LE(body), channels: bytes.readUInt16LE(body + 2), sampleRate: bytes.readUInt32LE(body + 4), bits: bytes.readUInt16LE(body + 14) }
    if (id === "data") {
      if (!format) throw new Error(`${path}: data before fmt`)
      if (format.bits !== 16 || (format.tag !== 1 && format.tag !== 0xfffe)) throw new Error(`${path}: 只支持 16 位 PCM（当前 ${format.bits} 位，tag ${format.tag}）`)
      const end = size === 0 || body + size > bytes.length ? bytes.length : body + size
      const frames = Math.floor((end - body) / (2 * format.channels))
      const mono = new Int16Array(frames)
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < format.channels; c++) sum += bytes.readInt16LE(body + (i * format.channels + c) * 2)
        mono[i] = Math.round(sum / format.channels)
      }
      return { sampleRate: format.sampleRate, channels: format.channels, samples: mono }
    }
    offset = body + size + (size % 2)
  }
  throw new Error(`${path}: 没有音频数据`)
}

export function readWavAt16k(path: string): Int16Array {
  const { samples, sampleRate } = readWav(path)
  return resample(samples, sampleRate, 16000)
}
