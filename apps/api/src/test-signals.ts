/** Deterministic stand-ins for phone audio, used only by tests. */
export function dbToLinear(db: number): number {
  return 10 ** (db / 20)
}

/** Sine whose RMS is `rmsDb` dBFS. */
export function sineFrame(rmsDb: number, frameIndex = 0, length = 960, frequency = 300): Int16Array {
  const amplitude = dbToLinear(rmsDb) * Math.SQRT2 * 32768
  const frame = new Int16Array(length)
  for (let i = 0; i < length; i++) {
    const t = (frameIndex * length + i) / 48000
    frame[i] = Math.max(-32768, Math.min(32767, Math.round(amplitude * Math.sin(2 * Math.PI * frequency * t))))
  }
  return frame
}

/** Comfort-noise-like: values of 0 and ±1 LSB with a fixed seed, near -93 dBFS when `probability` is 0.5. */
export function lsbNoiseFrame(seed: number, length = 960, probability = 0.53): Int16Array {
  let state = seed >>> 0 || 1
  const next = () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 0xffffffff
  }
  const frame = new Int16Array(length)
  for (let i = 0; i < length; i++) frame[i] = next() < probability ? (next() < 0.5 ? -1 : 1) : 0
  return frame
}

/** Speech-ish: a tone gated on and off at about syllable rate. */
export function syllableFrame(rmsDb: number, frameIndex: number): Int16Array {
  const phase = (frameIndex % 12) / 12
  return sineFrame(phase < 0.65 ? rmsDb : rmsDb - 25, frameIndex)
}
