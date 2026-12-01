const TAPS = 33
const DECIMATION = 3

function lowPassKernel(cutoff: number): Float64Array {
  const kernel = new Float64Array(TAPS)
  const center = (TAPS - 1) / 2
  let sum = 0
  for (let i = 0; i < TAPS; i++) {
    const x = i - center
    const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x)
    const hamming = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (TAPS - 1))
    kernel[i] = sinc * hamming
    sum += kernel[i]
  }
  return kernel.map((value) => value / sum)
}

/** 48 kHz to 16 kHz, with the low-pass that keeps what is above 8 kHz from folding back into speech. */
export class Decimator48to16 {
  private static readonly kernel = lowPassKernel(7200 / 48000)
  private tail = new Float64Array(0)

  push(input: Int16Array): Int16Array {
    const kernel = Decimator48to16.kernel
    const window = new Float64Array(this.tail.length + input.length)
    window.set(this.tail)
    window.set(input, this.tail.length)

    const output: number[] = []
    let position = 0
    for (; position + TAPS <= window.length; position += DECIMATION) {
      let sum = 0
      for (let t = 0; t < TAPS; t++) sum += window[position + t] * kernel[t]
      output.push(Math.max(-32768, Math.min(32767, Math.round(sum))))
    }
    this.tail = window.slice(position)
    return Int16Array.from(output)
  }
}
