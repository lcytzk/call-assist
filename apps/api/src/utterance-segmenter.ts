import { SpeechGate, type SpeechGateOptions } from "./speech-gate.ts"

const SAMPLE_RATE = 16000

/** Pre-roll as the realtime mic gate has; the shorter tail ends an utterance sooner, since each one is a separate request. */
export const UTTERANCE_GATE: SpeechGateOptions = { preRollMs: 500, hangoverMs: 700 }
/** Below the shortest audio limit of any batch API (Qwen: 5 minutes, Alibaba's base64 body: 10 MB). */
export const MAX_UTTERANCE_MS = 30_000

export interface Utterance {
  index: number
  /** Includes the pre-roll and the tail. */
  pcm: Int16Array
  /** Where the speech itself began and ended, in samples since the first one pushed. */
  startSample: number
  endSample: number
  /** Cut because it ran too long, not because the speaker paused. */
  forced: boolean
}

export interface SegmenterEvents {
  onStart(index: number, startSample: number): void
  onUtterance(utterance: Utterance): void
}

interface Open {
  index: number
  parts: Int16Array[]
  startSample: number
  /** First sample of the audio collected, which is where the next contiguous run must begin. */
  audioStart: number
  samples: number
}

/** Cuts a 16 kHz mono stream into utterances at pauses, with the audio around each one. */
export class UtteranceSegmenter {
  private readonly gate: SpeechGate
  private readonly hangoverSamples: number
  private readonly maxSamples: number
  private current?: Open
  private counter = 0

  constructor(
    private readonly events: SegmenterEvents,
    options: SpeechGateOptions = UTTERANCE_GATE,
    maxMs = MAX_UTTERANCE_MS,
  ) {
    this.gate = new SpeechGate(options)
    this.hangoverSamples = Math.round((options.hangoverMs * SAMPLE_RATE) / 1000)
    this.maxSamples = Math.round((maxMs * SAMPLE_RATE) / 1000)
  }

  push(samples: Int16Array): void {
    for (const run of this.gate.push(samples)) {
      const open = this.current
      if (open && run.startSample !== open.audioStart + open.samples) this.finish(false)
      let offset = 0
      while (offset < run.pcm.length) {
        if (!this.current) this.begin(run.speechStartSample ?? run.startSample, run.startSample + offset)
        const room = this.maxSamples - this.current!.samples
        const part = run.pcm.subarray(offset, offset + room)
        this.current!.parts.push(part)
        this.current!.samples += part.length
        offset += part.length
        if (this.current!.samples >= this.maxSamples) this.finish(true)
      }
    }
    if (this.current && !this.gate.sending) this.finish(false)
  }

  /** The recording ended mid-utterance. */
  flush(): void {
    if (this.current) this.finish(false)
  }

  private begin(startSample: number, audioStart: number): void {
    const index = ++this.counter
    this.current = { index, parts: [], startSample: Math.max(startSample, audioStart), audioStart, samples: 0 }
    this.events.onStart(index, this.current.startSample)
  }

  private finish(forced: boolean): void {
    const open = this.current
    if (!open) return
    this.current = undefined
    const pcm = new Int16Array(open.samples)
    let at = 0
    for (const part of open.parts) {
      pcm.set(part, at)
      at += part.length
    }
    const audioEnd = open.audioStart + open.samples
    const endSample = forced ? audioEnd : Math.max(open.startSample, audioEnd - this.hangoverSamples)
    this.events.onUtterance({ index: open.index, pcm, startSample: open.startSample, endSample, forced })
  }
}
