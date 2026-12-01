/** Rolling min/max columns for a scrolling waveform; each column covers `samplesPerColumn` samples. */
export class WaveformBuffer {
  readonly columns: number
  readonly samplesPerColumn: number
  readonly mins: Float32Array
  readonly maxs: Float32Array
  private writeIndex = 0
  private filledColumns = 0
  private columnSamples = 0
  private columnMin = 0
  private columnMax = 0

  constructor(columns: number, samplesPerColumn: number) {
    this.columns = columns
    this.samplesPerColumn = samplesPerColumn
    this.mins = new Float32Array(columns)
    this.maxs = new Float32Array(columns)
  }

  push(samples: Int16Array): void {
    for (let i = 0; i < samples.length; i++) {
      const value = samples[i] / 32768
      if (this.columnSamples === 0) {
        this.columnMin = value
        this.columnMax = value
      } else {
        if (value < this.columnMin) this.columnMin = value
        if (value > this.columnMax) this.columnMax = value
      }
      if (++this.columnSamples === this.samplesPerColumn) this.finishColumn()
    }
  }

  private finishColumn(): void {
    this.mins[this.writeIndex] = this.columnMin
    this.maxs[this.writeIndex] = this.columnMax
    this.writeIndex = (this.writeIndex + 1) % this.columns
    this.filledColumns = Math.min(this.columns, this.filledColumns + 1)
    this.columnSamples = 0
  }

  /** Column `i` counted from the oldest filled one, or undefined when not filled yet. */
  column(i: number): { min: number; max: number } | undefined {
    if (i >= this.filledColumns) return undefined
    const index = (this.writeIndex - this.filledColumns + i + this.columns) % this.columns
    return { min: this.mins[index], max: this.maxs[index] }
  }

  get filled(): number {
    return this.filledColumns
  }

  clear(): void {
    this.writeIndex = 0
    this.filledColumns = 0
    this.columnSamples = 0
  }
}
