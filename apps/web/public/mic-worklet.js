/** Hands the microphone to the page in blocks of about 20 ms; downsampling is done on the page. */
class MicTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Float32Array(1024)
    this.filled = 0
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    let read = 0
    while (read < channel.length) {
      const count = Math.min(channel.length - read, this.block.length - this.filled)
      this.block.set(channel.subarray(read, read + count), this.filled)
      this.filled += count
      read += count
      if (this.filled === this.block.length) {
        this.port.postMessage(this.block.slice())
        this.filled = 0
      }
    }
    return true
  }
}

registerProcessor("mic-tap", MicTap)
