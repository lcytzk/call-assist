import { PACKET_MS } from "./opus-framing.ts"

const SOURCE_RATE = 16_000
const SAMPLES_PER_PACKET = (SOURCE_RATE * PACKET_MS) / 1000
const BYTES_PER_PACKET = SAMPLES_PER_PACKET * 2
const BYTES_PER_MS = (SOURCE_RATE * 2) / 1000
const TARGET_BYTES = 60 * BYTES_PER_MS
const CAP_BYTES = 200 * BYTES_PER_MS
const UPSAMPLE = 3

/**
 * The user's own microphone on its way into the call: 16 kHz mono from the page, taken out one packet's worth at a time.
 * A short buffer absorbs the page's irregular chunks; when it runs dry the call gets silence until it has refilled to the target,
 * and when it grows past the cap the oldest audio is dropped so the voice does not lag.
 */
export class MicFeed {
  private chunks: Buffer[] = []
  private buffered = 0
  private priming = true
  private last = 0

  /** Mic frames are used only while this is true; the call hears silence otherwise. */
  enabled = false

  push(pcm16k: Buffer): void {
    if (!this.enabled || pcm16k.length < 2) return
    this.chunks.push(pcm16k.subarray(0, pcm16k.length - (pcm16k.length % 2)))
    this.buffered += this.chunks.at(-1)!.length
    while (this.buffered > CAP_BYTES && this.chunks.length) {
      const dropped = this.chunks.shift()!
      this.buffered -= dropped.length
    }
  }

  clear(): void {
    this.chunks = []
    this.buffered = 0
    this.priming = true
  }

  /** One packet of 48 kHz stereo s16le, or undefined when there is not enough to send. */
  take(): Buffer | undefined {
    if (!this.enabled) return undefined
    if (this.priming) {
      if (this.buffered < TARGET_BYTES) return undefined
      this.priming = false
    }
    if (this.buffered < BYTES_PER_PACKET) {
      this.priming = true
      return undefined
    }
    return this.upsample(this.consume(BYTES_PER_PACKET))
  }

  /** The packet's worth of audio that was not used (speech was playing), so the buffer does not build up behind it. */
  skip(): void {
    if (this.buffered >= BYTES_PER_PACKET) this.consume(BYTES_PER_PACKET)
  }

  private consume(bytes: number): Buffer {
    const out = Buffer.alloc(bytes)
    let filled = 0
    while (filled < bytes) {
      const chunk = this.chunks[0]
      const used = Math.min(chunk.length, bytes - filled)
      chunk.copy(out, filled, 0, used)
      filled += used
      if (used === chunk.length) this.chunks.shift()
      else this.chunks[0] = chunk.subarray(used)
    }
    this.buffered -= bytes
    return out
  }

  private upsample(mono: Buffer): Buffer {
    const out = Buffer.alloc(SAMPLES_PER_PACKET * UPSAMPLE * 4)
    let previous = this.last
    for (let i = 0; i < SAMPLES_PER_PACKET; i++) {
      const next = mono.readInt16LE(i * 2)
      for (let step = 0; step < UPSAMPLE; step++) {
        const value = Math.round(previous + ((next - previous) * (step + 1)) / UPSAMPLE)
        const at = (i * UPSAMPLE + step) * 4
        out.writeInt16LE(value, at)
        out.writeInt16LE(value, at + 2)
      }
      previous = next
    }
    this.last = previous
    return out
  }
}
