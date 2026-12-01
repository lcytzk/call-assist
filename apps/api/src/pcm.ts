const BYTES_PER_STEREO_FRAME = 4

export function downmixStereoToMono(stereo: Int16Array): Int16Array {
  const mono = new Int16Array(stereo.length >> 1)
  for (let i = 0; i < mono.length; i++) {
    mono[i] = (stereo[2 * i] + stereo[2 * i + 1]) >> 1
  }
  return mono
}

/** Chunks off a socket split frames anywhere, so the incomplete tail waits for the next chunk. */
export class StereoS16leDownmixer {
  private carry = Buffer.alloc(0)

  push(chunk: Buffer): Int16Array {
    const data = this.carry.length ? Buffer.concat([this.carry, chunk]) : chunk
    const whole = data.length - (data.length % BYTES_PER_STEREO_FRAME)
    this.carry = Buffer.from(data.subarray(whole))
    const mono = new Int16Array(whole / BYTES_PER_STEREO_FRAME)
    for (let i = 0; i < mono.length; i++) {
      const offset = i * BYTES_PER_STEREO_FRAME
      mono[i] = (data.readInt16LE(offset) + data.readInt16LE(offset + 2)) >> 1
    }
    return mono
  }
}

export class Rechunker {
  private pending = new Int16Array(0)

  constructor(private readonly frameSamples: number) {}

  push(samples: Int16Array): Int16Array[] {
    const merged = new Int16Array(this.pending.length + samples.length)
    merged.set(this.pending)
    merged.set(samples, this.pending.length)

    const frames: Int16Array[] = []
    let offset = 0
    while (merged.length - offset >= this.frameSamples) {
      frames.push(merged.slice(offset, offset + this.frameSamples))
      offset += this.frameSamples
    }
    this.pending = merged.slice(offset)
    return frames
  }
}

export function int16ToBuffer(samples: Int16Array): Buffer {
  return Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
}
