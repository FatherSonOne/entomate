class EchoTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.decimation = Math.max(1, Math.round(sampleRate / 2400))
    this.rate = sampleRate / this.decimation
    this.length = Math.round(this.rate * 0.9)
    this.reset()
    this.port.onmessage = event => {
      if (event.data === 'reset') this.reset()
    }
  }

  reset() {
    this.mic = new Float32Array(this.length)
    this.tab = new Float32Array(this.length)
    this.index = 0
    this.count = 0
    this.micSum = 0
    this.tabSum = 0
  }

  process(inputs) {
    const mic = inputs[0]?.[0]
    const tab = inputs[1]?.[0]
    if (!mic || !tab) return true
    for (let i = 0; i < mic.length; i++) {
      this.micSum += mic[i]
      this.tabSum += tab[i]
      if (++this.count !== this.decimation) continue
      this.mic[this.index] = this.micSum / this.decimation
      this.tab[this.index++] = this.tabSum / this.decimation
      this.count = this.micSum = this.tabSum = 0
      if (this.index === this.length) {
        this.port.postMessage({ mic: this.mic, tab: this.tab, sampleRate: this.rate, endTime: (currentFrame + i + 1) / sampleRate },
          [this.mic.buffer, this.tab.buffer])
        this.reset()
      }
    }
    // This tap leaves its output silent.
    return true
  }
}

registerProcessor('entomate-echo-tap', EchoTap)
