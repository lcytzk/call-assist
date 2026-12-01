export const SAMPLE_RATE = 48000

/** The one thing downstream consumers (level meter, recorder, speech recognition later) implement. */
export interface PcmConsumer {
  onPcm(samples: Int16Array, sampleRate: number): void
  onReset?(): void
}

export class PcmBus {
  private consumers = new Set<PcmConsumer>()

  add(consumer: PcmConsumer): () => void {
    this.consumers.add(consumer)
    return () => this.consumers.delete(consumer)
  }

  push(samples: Int16Array, sampleRate: number): void {
    for (const consumer of this.consumers) consumer.onPcm(samples, sampleRate)
  }

  reset(): void {
    for (const consumer of this.consumers) consumer.onReset?.()
  }
}

export function floatToInt16(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const clamped = Math.max(-1, Math.min(1, input[i]))
    output[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767)
  }
  return output
}

export function int16ToFloat(input: Int16Array): Float32Array {
  const output = new Float32Array(input.length)
  for (let i = 0; i < input.length; i++) output[i] = input[i] / 32768
  return output
}

export interface Levels {
  rms: number
  peak: number
}

export function computeLevels(samples: Int16Array): Levels {
  if (samples.length === 0) return { rms: 0, peak: 0 }
  let sumSquares = 0
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i] / 32768
    sumSquares += value * value
    peak = Math.max(peak, Math.abs(value))
  }
  return { rms: Math.sqrt(sumSquares / samples.length), peak }
}

export const SILENCE_DB = -90

export function toDbfs(linear: number): number {
  if (linear <= 0) return SILENCE_DB
  return Math.max(SILENCE_DB, 20 * Math.log10(linear))
}
