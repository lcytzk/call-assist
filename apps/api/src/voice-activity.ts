export interface VoiceActivityConfig {
  /** A frame is speech-like when it is this far above the tracked noise floor. */
  marginDb: number
  /** Nothing below this is ever speech, whatever the floor says (comfort noise sits near -93). */
  absoluteMinDb: number
  /** Anything this loud is speech even when the floor has caught up with it (a recording that starts mid-sound). */
  loudDb: number
  minFloorDb: number
  /** When set, a frame this far below the loudest of the window is a pause, however far above the floor it is. */
  rangeDb?: number
  /** The noise floor is the quietest frame of this long a stretch. */
  floorWindowSeconds: number
  /** Speech-like frames spanning this long, with only short gaps, count as speech. */
  onsetSeconds: number
  /** Gaps inside an onset or inside speech shorter than this do not break it (syllable dips). */
  gapSeconds: number
  /** How long speech stays "on" after the last speech-like frame. */
  hangoverSeconds: number
}

export const DEFAULT_VOICE_ACTIVITY: VoiceActivityConfig = {
  marginDb: 8,
  absoluteMinDb: -85,
  loudDb: -40,
  minFloorDb: -96,
  floorWindowSeconds: 10,
  onsetSeconds: 0.3,
  gapSeconds: 0.15,
  hangoverSeconds: 0.4,
}

export interface VoiceActivityState {
  active: boolean
  speaking: boolean
  /** Index of the newest speech-like frame so far. */
  lastActiveIndex: number
  /** First frame of the speech segment that was just confirmed, set only on that frame. */
  segmentStartIndex?: number
}

/**
 * Frame RMS against an adaptive noise floor: the floor is the quietest frame of the last few
 * seconds, so it follows quiet passages down at once and lets steady background noise stop
 * counting as speech once the window has forgotten the silence before it.
 */
export class VoiceActivityDetector {
  private readonly recentMinima: { index: number; db: number }[] = []
  private readonly recentMaxima: { index: number; db: number }[] = []
  private index = -1
  private lastActive = -Infinity
  private episodeStart?: number
  speaking = false

  constructor(
    private readonly frameSeconds: number,
    private readonly config: VoiceActivityConfig = DEFAULT_VOICE_ACTIVITY,
  ) {}

  push(rmsDb: number): VoiceActivityState {
    const { config, frameSeconds } = this
    this.index++
    const floorDb = this.trackFloor(rmsDb)
    const belowPeak = config.rangeDb === undefined ? -Infinity : this.trackPeak(rmsDb) - config.rangeDb
    const active = rmsDb > config.loudDb || rmsDb > Math.max(config.absoluteMinDb, floorDb + config.marginDb, belowPeak)

    let segmentStartIndex: number | undefined
    if (active) {
      if (this.episodeStart === undefined || (this.index - this.lastActive) * frameSeconds > config.gapSeconds) this.episodeStart = this.index
      this.lastActive = this.index
      if (!this.speaking && (this.index - this.episodeStart + 1) * frameSeconds >= config.onsetSeconds - 1e-9) {
        this.speaking = true
        segmentStartIndex = this.episodeStart
      }
    } else if (this.speaking && (this.index - this.lastActive) * frameSeconds > config.hangoverSeconds) {
      this.speaking = false
    }
    return { active, speaking: this.speaking, lastActiveIndex: this.lastActive, segmentStartIndex }
  }

  private trackPeak(rmsDb: number): number {
    const queue = this.recentMaxima
    while (queue.length && queue[queue.length - 1].db <= rmsDb) queue.pop()
    queue.push({ index: this.index, db: rmsDb })
    const windowFrames = this.config.floorWindowSeconds / this.frameSeconds
    while (queue[0].index <= this.index - windowFrames) queue.shift()
    return queue[0].db
  }

  /** A monotonic queue keeps the window minimum without rescanning the window. */
  private trackFloor(rmsDb: number): number {
    const queue = this.recentMinima
    while (queue.length && queue[queue.length - 1].db >= rmsDb) queue.pop()
    queue.push({ index: this.index, db: rmsDb })
    const windowFrames = this.config.floorWindowSeconds / this.frameSeconds
    while (queue[0].index <= this.index - windowFrames) queue.shift()
    return Math.max(this.config.minFloorDb, queue[0].db)
  }
}

export interface SpeechSpan {
  firstFrame: number
  lastFrame: number
}

/** First and last frame of confirmed speech; short blips that never reach the onset length do not count. */
export function findSpeechSpan(frameDbs: ArrayLike<number>, frameSeconds: number, config = DEFAULT_VOICE_ACTIVITY): SpeechSpan | undefined {
  const detector = new VoiceActivityDetector(frameSeconds, config)
  let firstFrame: number | undefined
  let lastFrame = -1
  for (let i = 0; i < frameDbs.length; i++) {
    const state = detector.push(frameDbs[i])
    if (state.segmentStartIndex !== undefined && firstFrame === undefined) firstFrame = state.segmentStartIndex
    if (state.speaking) lastFrame = state.lastActiveIndex
  }
  return firstFrame === undefined ? undefined : { firstFrame, lastFrame }
}

export interface TrimPlan {
  speech: boolean
  /** Frame range kept, end exclusive. */
  startFrame: number
  endFrame: number
}

const NO_SPEECH_KEEP_SECONDS = 1

export function planTrim(frameDbs: ArrayLike<number>, frameSeconds: number, paddingSeconds = 0.5, config = DEFAULT_VOICE_ACTIVITY): TrimPlan {
  const total = frameDbs.length
  const span = findSpeechSpan(frameDbs, frameSeconds, config)
  if (!span) return { speech: false, startFrame: 0, endFrame: Math.min(total, Math.round(NO_SPEECH_KEEP_SECONDS / frameSeconds)) }
  const padding = Math.round(paddingSeconds / frameSeconds)
  return {
    speech: true,
    startFrame: Math.max(0, span.firstFrame - padding),
    endFrame: Math.min(total, span.lastFrame + 1 + padding),
  }
}
