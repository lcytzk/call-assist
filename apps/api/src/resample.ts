const HALF_WIDTH = 16

function sinc(x: number): number {
  return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
}

/** Windowed-sinc resampling to any rate; slow but exact enough for test files. */
export function resample(samples: Float32Array | Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate) return Int16Array.from(samples)
  const ratio = fromRate / toRate
  const cutoff = Math.min(1, toRate / fromRate)
  const length = Math.floor(samples.length / ratio)
  const out = new Int16Array(length)
  for (let n = 0; n < length; n++) {
    const center = n * ratio
    const first = Math.max(0, Math.ceil(center - HALF_WIDTH / cutoff))
    const last = Math.min(samples.length - 1, Math.floor(center + HALF_WIDTH / cutoff))
    let sum = 0
    let weight = 0
    for (let k = first; k <= last; k++) {
      const x = (k - center) * cutoff
      const w = sinc(x) * sinc(x / HALF_WIDTH) * cutoff
      sum += samples[k] * w
      weight += w
    }
    out[n] = Math.max(-32768, Math.min(32767, Math.round(weight ? sum / weight : 0)))
  }
  return out
}
