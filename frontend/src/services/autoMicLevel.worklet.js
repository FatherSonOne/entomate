const TARGET_RMS = 0.09
const MIN_SIGNAL_RMS = 0.006
const MIN_GAIN = 0.35
const MAX_GAIN = 4
const PEAK_CEILING = 0.8

export class AutoMicLevel {
  constructor(sampleRate) {
    this.sampleRate = sampleRate
    this.reset()
  }

  reset() {
    this.energy = 0
    this.gain = 1
    this.limiter = 1
    this.quietSeconds = 0
  }

  process(input, output) {
    const frames = input[0]?.length ?? 0
    if (!frames) {
      this.reset()
      return
    }

    let squares = 0
    let peak = 0
    for (const channel of input) {
      for (const sample of channel) {
        squares += sample * sample
        peak = Math.max(peak, Math.abs(sample))
      }
    }

    const blockSeconds = frames / this.sampleRate
    const energy = squares / (frames * input.length)
    const gainBefore = this.gain
    let desiredGain = this.gain
    if (energy >= MIN_SIGNAL_RMS ** 2) {
      this.quietSeconds = 0
      // Track louder speech quickly and boost a quiet voice gradually.
      const time = energy > this.energy ? 0.14 : 0.45
      this.energy += (energy - this.energy) * -Math.expm1(-blockSeconds / time)
      desiredGain = Math.min(MAX_GAIN, Math.max(MIN_GAIN, TARGET_RMS / Math.sqrt(this.energy)))
    } else {
      // Hold the level between syllables, then return to unity in a pause.
      this.quietSeconds += blockSeconds
      if (this.quietSeconds > 0.18) desiredGain = 1
    }
    this.gain += (desiredGain - this.gain) * -Math.expm1(-blockSeconds / (desiredGain < this.gain ? 0.16 : 0.45))

    // The entire render block is already available. Find its peak and reduce
    // gain from the first sample if necessary, then release between peaks.
    const safeGain = Math.min(1, PEAK_CEILING / (peak * Math.max(gainBefore, this.gain)))
    const limiterBefore = Math.min(this.limiter, safeGain)
    this.limiter = Math.min(safeGain, limiterBefore + (1 - limiterBefore) * -Math.expm1(-blockSeconds / 0.075))
    for (let channel = 0; channel < output.length; channel++) {
      const source = input[channel]
      if (!source) continue
      const destination = output[channel]
      for (let i = 0; i < frames; i++) {
        const progress = (i + 1) / frames
        const gain = gainBefore + (this.gain - gainBefore) * progress
        const limit = limiterBefore + (this.limiter - limiterBefore) * progress
        destination[i] = source[i] * gain * limit
      }
    }
  }
}

if (typeof registerProcessor === 'function') {
  class AutoMicLevelProcessor extends AudioWorkletProcessor {
    constructor() {
      super()
      this.level = new AutoMicLevel(sampleRate)
    }

    process(inputs, outputs) {
      this.level.process(inputs[0], outputs[0])
      return false
    }
  }
  registerProcessor('entomate-auto-mic-level', AutoMicLevelProcessor)
}
