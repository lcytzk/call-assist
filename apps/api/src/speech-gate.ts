import { measureFrame } from "./gain.ts"
import { DEFAULT_VOICE_ACTIVITY, type VoiceActivityConfig, VoiceActivityDetector } from "./voice-activity.ts"

const SAMPLE_RATE = 16000
const FRAME_SAMPLES = SAMPLE_RATE / 50
const FRAME_SECONDS = FRAME_SAMPLES / SAMPLE_RATE
const ONSET_SECONDS = 0.06
const ONSET_FRAMES = Math.ceil(ONSET_SECONDS / FRAME_SECONDS)

export interface SpeechGateOptions {
  /** Audio from before the speech began that is sent along with it. */
  preRollMs: number
  /** How long sending goes on after the last speech-like frame; must outlast the recogniser's own end-of-sentence silence. */
  hangoverMs: number
  detector?: Partial<VoiceActivityConfig>
}

export const MIC_GATE: SpeechGateOptions = { preRollMs: 500, hangoverMs: 1200 }
/** Phone audio is quieter and gain-adjusted, so it gets a longer lead and tail. */
export const OTHER_GATE: SpeechGateOptions = { preRollMs: 700, hangoverMs: 1500 }

/** A stretch of audio to send; `startSample` is its place on the input's own timeline. */
export interface GateRun {
  pcm: Int16Array
  startSample: number
  /** Where the speech itself began, set on the first run after the gate opened; `startSample` is earlier by the pre-roll. */
  speechStartSample?: number
}

interface Frame {
  startSample: number
  samples: Int16Array
}

/** Lets 16 kHz mono s16 audio through only around speech, so a recogniser billed by streamed time is not fed silence. */
export class SpeechGate {
  private readonly detector: VoiceActivityDetector
  private readonly preRollFrames: number
  private ring: Frame[] = []
  private leftover = new Int16Array(0)
  private consumedSamples = 0
  private open = false
  private speechStartSample?: number

  constructor(options: SpeechGateOptions = MIC_GATE) {
    this.preRollFrames = Math.ceil(options.preRollMs / 1000 / FRAME_SECONDS) + ONSET_FRAMES
    this.detector = new VoiceActivityDetector(FRAME_SECONDS, { ...DEFAULT_VOICE_ACTIVITY, onsetSeconds: ONSET_SECONDS, hangoverSeconds: options.hangoverMs / 1000, ...options.detector })
  }

  get sending(): boolean {
    return this.open
  }

  push(samples: Int16Array): GateRun[] {
    const input = this.leftover.length ? concat(this.leftover, samples) : samples
    const frameCount = Math.floor(input.length / FRAME_SAMPLES)
    this.leftover = input.slice(frameCount * FRAME_SAMPLES)

    const runs: GateRun[] = []
    let current: Frame[] = []
    let openedRun = false
    const endRun = () => {
      if (current.length) runs.push(openedRun ? { ...toRun(current), speechStartSample: this.speechStartSample } : toRun(current))
      current = []
      openedRun = false
    }
    for (let i = 0; i < frameCount; i++) {
      const frame: Frame = { startSample: this.consumedSamples, samples: input.slice(i * FRAME_SAMPLES, (i + 1) * FRAME_SAMPLES) }
      this.consumedSamples += FRAME_SAMPLES
      const speaking = this.detector.push(measureFrame(frame.samples).rmsDb).speaking
      if (speaking) {
        if (!this.open) {
          this.open = true
          current = this.ring
          this.ring = []
          this.speechStartSample = Math.max(current[0]?.startSample ?? frame.startSample, frame.startSample - (ONSET_FRAMES - 1) * FRAME_SAMPLES)
          openedRun = true
        }
        current.push(frame)
      } else {
        if (this.open) {
          this.open = false
          endRun()
        }
        this.ring.push(frame)
        if (this.ring.length > this.preRollFrames) this.ring.shift()
      }
    }
    endRun()
    return runs
  }
}

function toRun(frames: Frame[]): GateRun {
  return { startSample: frames[0].startSample, pcm: concat(...frames.map((frame) => frame.samples)) }
}

function concat(...parts: Int16Array[]): Int16Array {
  const merged = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    merged.set(part, offset)
    offset += part.length
  }
  return merged
}
