import { FRAME_SAMPLES } from "./capture.ts"
import { SAMPLE_RATE } from "./types.ts"

export interface AutoGainConfig {
  targetDb: number
  maxGainDb: number
  minGainDb: number
  /** Frames quieter than this are comfort noise: the gain neither rises nor falls on them. */
  gateDb: number
  riseSeconds: number
  fallSeconds: number
  /** Peak ceiling the limiter holds the output under. */
  ceilingDb: number
}

export const DEFAULT_AUTO_GAIN: AutoGainConfig = {
  targetDb: -20,
  maxGainDb: 40,
  minGainDb: -20,
  gateDb: -80,
  riseSeconds: 1.5,
  fallSeconds: 0.06,
  ceilingDb: -1,
}

const DB_FLOOR = -120

export function amplitudeToDb(linear: number): number {
  return linear <= 0 ? DB_FLOOR : Math.max(DB_FLOOR, 20 * Math.log10(linear))
}

export function dbToAmplitude(db: number): number {
  return 10 ** (db / 20)
}

export interface FrameLevels {
  rmsDb: number
  peakDb: number
}

export function measureFrame(samples: Int16Array): FrameLevels {
  if (samples.length === 0) return { rmsDb: DB_FLOOR, peakDb: DB_FLOOR }
  let sumSquares = 0
  let peak = 0
  for (const sample of samples) {
    const value = sample / 32768
    sumSquares += value * value
    peak = Math.max(peak, Math.abs(value))
  }
  return { rmsDb: amplitudeToDb(Math.sqrt(sumSquares / samples.length)), peakDb: amplitudeToDb(peak) }
}

export interface GainResult {
  samples: Int16Array
  raw: FrameLevels
  out: FrameLevels
  gainDb: number
}

/**
 * Rising gain is ramped across the frame; falling gain applies at once, so no sample of a
 * frame is ever scaled by more than the gain the limiter allowed for that frame's peak.
 */
function applyGain(frame: Int16Array, fromDb: number, toDb: number): Int16Array {
  const out = new Int16Array(frame.length)
  const from = dbToAmplitude(fromDb)
  const to = dbToAmplitude(toDb)
  const ramp = toDb > fromDb
  for (let i = 0; i < frame.length; i++) {
    const factor = ramp ? from + ((to - from) * (i + 1)) / frame.length : to
    out[i] = Math.max(-32768, Math.min(32767, Math.round(frame[i] * factor)))
  }
  return out
}

export class AutoGain {
  gainDb = 0

  constructor(private readonly config: AutoGainConfig = DEFAULT_AUTO_GAIN) {}

  process(frame: Int16Array, sampleRate = SAMPLE_RATE): GainResult {
    const { config } = this
    const raw = measureFrame(frame)
    const previous = this.gainDb
    let gain = previous

    if (raw.rmsDb >= config.gateDb) {
      const desired = Math.max(config.minGainDb, Math.min(config.maxGainDb, config.targetDb - raw.rmsDb))
      const seconds = desired < gain ? config.fallSeconds : config.riseSeconds
      gain += (desired - gain) * (1 - Math.exp(-frame.length / sampleRate / seconds))
    }
    gain = Math.min(gain, config.ceilingDb - raw.peakDb)

    this.gainDb = gain
    const samples = applyGain(frame, previous, gain)
    return { samples, raw, out: measureFrame(samples), gainDb: gain }
  }
}

export function passThrough(frame: Int16Array): GainResult {
  const levels = measureFrame(frame)
  return { samples: frame, raw: levels, out: levels, gainDb: 0 }
}

export interface LevelsReport {
  rawRmsDb: number
  rawPeakDb: number
  outRmsDb: number
  outPeakDb: number
  gainDb: number
}

/** Collapses the 20 ms frames of one reporting interval into one set of levels. */
export class LevelAccumulator {
  private rawPower = 0
  private outPower = 0
  private rawPeakDb = DB_FLOOR
  private outPeakDb = DB_FLOOR
  private gainDb = 0
  private frames = 0

  add(result: GainResult): void {
    this.rawPower += dbToAmplitude(result.raw.rmsDb) ** 2
    this.outPower += dbToAmplitude(result.out.rmsDb) ** 2
    this.rawPeakDb = Math.max(this.rawPeakDb, result.raw.peakDb)
    this.outPeakDb = Math.max(this.outPeakDb, result.out.peakDb)
    this.gainDb = result.gainDb
    this.frames++
  }

  take(): LevelsReport | undefined {
    if (this.frames === 0) return undefined
    const report: LevelsReport = {
      rawRmsDb: amplitudeToDb(Math.sqrt(this.rawPower / this.frames)),
      rawPeakDb: this.rawPeakDb,
      outRmsDb: amplitudeToDb(Math.sqrt(this.outPower / this.frames)),
      outPeakDb: this.outPeakDb,
      gainDb: this.gainDb,
    }
    this.rawPower = this.outPower = this.frames = 0
    this.rawPeakDb = this.outPeakDb = DB_FLOOR
    return report
  }
}

export const FRAME_SECONDS = FRAME_SAMPLES / SAMPLE_RATE
