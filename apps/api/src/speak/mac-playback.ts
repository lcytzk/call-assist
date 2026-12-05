/** The microphone hears the room for a moment after the speaker stops. */
export const PLAYBACK_TAIL_MS = 300

/** When this Mac is playing the user's line aloud, so the user's own channel does not recognise it. */
export class MacPlaybackClock {
  private playing = 0
  private endedAt = -Infinity

  constructor(private readonly now: () => number = Date.now) {}

  begin(): void {
    this.playing++
  }

  end(): void {
    this.playing = Math.max(0, this.playing - 1)
    this.endedAt = this.now()
  }

  get audible(): boolean {
    return this.playing > 0 || this.now() - this.endedAt < PLAYBACK_TAIL_MS
  }
}

export const macPlayback = new MacPlaybackClock()
