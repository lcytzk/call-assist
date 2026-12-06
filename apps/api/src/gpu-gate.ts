export type GpuKind = "asr" | "mt"

type Start = (release: () => void) => void

/** One lock for the local workers, so they do not fight over the GPU; translation goes first. */
export class GpuGate {
  private on = false
  private busy = false
  private readonly waiting: Record<GpuKind, Start[]> = { mt: [], asr: [] }

  get enabled(): boolean {
    return this.on
  }

  set enabled(value: boolean) {
    this.on = value
    if (!value) this.flush()
  }

  /** `start` runs once the lock is yours; call the `release` it gets exactly when the job is over (extra calls do nothing). */
  acquire(kind: GpuKind, start: Start): void {
    if (!this.on) return start(() => {})
    if (this.busy) {
      this.waiting[kind].push(start)
      return
    }
    this.grant(start)
  }

  private grant(start: Start): void {
    this.busy = true
    let released = false
    start(() => {
      if (released) return
      released = true
      this.busy = false
      this.handOver()
    })
  }

  private handOver(): void {
    if (!this.on) return
    const next = this.waiting.mt.shift() ?? this.waiting.asr.shift()
    if (next) this.grant(next)
  }

  private flush(): void {
    this.busy = false
    for (const start of [...this.waiting.mt.splice(0), ...this.waiting.asr.splice(0)]) start(() => {})
  }
}
