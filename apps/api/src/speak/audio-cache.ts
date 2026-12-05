import { randomUUID } from "node:crypto"

export interface SpokenAudio {
  text: string
  wav: Buffer
  pcm: Buffer
  durationMs: number
}

const MAX_ENTRIES = 30

/** The last sentences made, so they can be played again or previewed without another synthesis. */
export class AudioCache {
  private readonly entries = new Map<string, SpokenAudio>()

  put(audio: SpokenAudio): string {
    const id = randomUUID()
    this.entries.set(id, audio)
    if (this.entries.size > MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value!)
    return id
  }

  get(id: string): SpokenAudio | undefined {
    return this.entries.get(id)
  }
}
