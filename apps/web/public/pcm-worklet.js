const CAPTURE_CHUNK = 960 // 20 ms at 48 kHz

class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Float32Array(CAPTURE_CHUNK)
    this.filled = 0
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      this.chunk[this.filled++] = channel[i]
      if (this.filled === CAPTURE_CHUNK) {
        this.port.postMessage(this.chunk.slice())
        this.filled = 0
      }
    }
    return true
  }
}

/** A small jitter buffer: waits for a head start, drops the oldest audio if it falls too far behind. */
class PcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super()
    this.queue = []
    this.queued = 0
    this.offset = 0
    this.playing = false
    this.prefill = Math.round(sampleRate * 0.12)
    this.maxQueued = Math.round(sampleRate * 0.6)
    this.port.onmessage = (event) => {
      this.queue.push(event.data)
      this.queued += event.data.length
      while (this.queued > this.maxQueued) {
        const dropped = this.queue.shift()
        this.queued -= dropped.length - this.offset
        this.offset = 0
      }
    }
  }

  process(_inputs, outputs) {
    const output = outputs[0][0]
    if (!this.playing && this.queued >= this.prefill) this.playing = true
    if (!this.playing) return true

    for (let i = 0; i < output.length; i++) {
      const head = this.queue[0]
      if (!head) {
        this.playing = false
        break
      }
      output[i] = head[this.offset++]
      this.queued--
      if (this.offset === head.length) {
        this.queue.shift()
        this.offset = 0
      }
    }
    return true
  }
}

registerProcessor("pcm-capture", PcmCapture)
registerProcessor("pcm-player", PcmPlayer)
