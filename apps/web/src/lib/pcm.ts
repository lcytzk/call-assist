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
