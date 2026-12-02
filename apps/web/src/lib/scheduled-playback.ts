const START_LEAD_S = 0.05
const MAX_QUEUED_S = 0.5

/** The part of AudioContext the scheduler needs, so it can be tested without a browser. */
export interface PlaybackContext {
  readonly currentTime: number
  readonly destination: AudioNode
  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer
  createBufferSource(): AudioBufferSourceNode
}

/** Plays PCM chunks back to back with buffer sources, for pages without AudioWorklet (plain http). */
export class ScheduledPlayback {
  private nextTime = 0
  private readonly context: PlaybackContext
  private readonly sampleRate: number

  constructor(context: PlaybackContext, sampleRate: number) {
    this.context = context
    this.sampleRate = sampleRate
  }

  push(samples: Int16Array): void {
    const now = this.context.currentTime
    if (this.nextTime - now > MAX_QUEUED_S) return
    const startAt = Math.max(this.nextTime, now + START_LEAD_S)
    const buffer = this.context.createBuffer(1, samples.length, this.sampleRate)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.context.destination)
    source.start(startAt)
    this.nextTime = startAt + buffer.duration
  }
}
