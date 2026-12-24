/* Microphone samples to the page, 20 ms at a time. A plain file, not a blob: URL, because of the content security policy. */
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.on = true
    this.reset()
    this.port.onmessage = () => { this.on = false }
  }
  reset() { this.block = new Float32Array(Math.round(sampleRate / 50)); this.n = 0 }
  process(inputs) {
    const x = inputs[0][0]
    if (x) for (let i = 0; i < x.length; i++) {
      this.block[this.n++] = x[i]
      if (this.n === this.block.length) { this.port.postMessage(this.block, [this.block.buffer]); this.reset() }
    }
    return this.on
  }
}
registerProcessor('recorder', RecorderProcessor)
