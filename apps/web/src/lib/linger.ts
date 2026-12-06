/** `held` is true while the value is true and for `ms` after it turns false, so a quick stop and start does not unload what is about to be needed. */
export class Linger {
  held: boolean
  private timer?: ReturnType<typeof setTimeout>
  private readonly ms: number
  private readonly onChange: (held: boolean) => void

  constructor(initial: boolean, ms: number, onChange: (held: boolean) => void) {
    this.held = initial
    this.ms = ms
    this.onChange = onChange
  }

  set(value: boolean): void {
    clearTimeout(this.timer)
    if (value) return this.change(true)
    this.timer = setTimeout(() => this.change(false), this.ms)
  }

  dispose(): void {
    clearTimeout(this.timer)
  }

  private change(held: boolean): void {
    if (this.held === held) return
    this.held = held
    this.onChange(held)
  }
}
