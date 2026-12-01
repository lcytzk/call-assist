/** Keeps the newest `capacity` samples. */
export class SampleRing {
  readonly capacity: number
  private data: Int16Array
  private writeIndex = 0
  private filled = 0

  constructor(capacity: number) {
    this.capacity = capacity
    this.data = new Int16Array(capacity)
  }

  get length(): number {
    return this.filled
  }

  push(samples: Int16Array): void {
    const input = samples.length > this.capacity ? samples.subarray(samples.length - this.capacity) : samples
    const firstPart = Math.min(input.length, this.capacity - this.writeIndex)
    this.data.set(input.subarray(0, firstPart), this.writeIndex)
    this.data.set(input.subarray(firstPart), 0)
    this.writeIndex = (this.writeIndex + input.length) % this.capacity
    this.filled = Math.min(this.capacity, this.filled + input.length)
  }

  /** Oldest first. */
  snapshot(): Int16Array {
    const out = new Int16Array(this.filled)
    const start = (this.writeIndex - this.filled + this.capacity) % this.capacity
    const firstPart = Math.min(this.filled, this.capacity - start)
    out.set(this.data.subarray(start, start + firstPart), 0)
    out.set(this.data.subarray(0, this.filled - firstPart), firstPart)
    return out
  }

  clear(): void {
    this.writeIndex = 0
    this.filled = 0
  }
}
