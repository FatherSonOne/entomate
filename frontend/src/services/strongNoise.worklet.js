// Xiph RNNoise uses 48 kHz frames and 16-bit PCM scale, including when its
// input and output buffers contain floating-point samples.
export const RNNOISE_SAMPLE_RATE = 48_000
export const RNNOISE_FRAME_SIZE = 480
export const RNNOISE_OVERLAP = RNNOISE_FRAME_SIZE
const PCM_SCALE = 32768

export function createRnnNoiseEngine(module) {
  let wasm
  wasm = new WebAssembly.Instance(module, {
    env: {
      emscripten_memcpy_big(destination, source, length) {
        new Uint8Array(wasm.memory.buffer).copyWithin(destination, source, source + length)
        return destination
      },
      emscripten_resize_heap() { return false },
      __assert_fail() { throw new Error('RNNoise audio processing failed.') },
    },
  }).exports
  wasm.__wasm_call_ctors()
  if (wasm.rnnoise_get_frame_size() !== RNNOISE_FRAME_SIZE) throw new Error('Unexpected RNNoise frame size.')
  return {
    createChannel() {
      const state = wasm.rnnoise_create(0)
      const pointer = wasm.malloc(RNNOISE_FRAME_SIZE * Float32Array.BYTES_PER_ELEMENT)
      if (!state || !pointer) throw new Error('RNNoise could not allocate an audio frame.')
      const frame = new Float32Array(wasm.memory.buffer, pointer, RNNOISE_FRAME_SIZE)
      return {
        process(input, output) {
          for (let i = 0; i < frame.length; i++) frame[i] = input[i] * PCM_SCALE
          wasm.rnnoise_process_frame(state, pointer, pointer)
          for (let i = 0; i < frame.length; i++) output[i] = Math.max(-1, Math.min(1, frame[i] / PCM_SCALE))
        },
      }
    },
  }
}

if (typeof registerProcessor === 'function') {
  class StrongNoiseProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super()
      if (sampleRate !== RNNOISE_SAMPLE_RATE) throw new Error('RNNoise requires 48 kHz audio.')
      const engine = createRnnNoiseEngine(options.processorOptions.module)
      this.channels = Array.from({ length: 2 }, () => ({
        filter: engine.createChannel(),
        input: new Float32Array(RNNOISE_FRAME_SIZE),
        output: new Float32Array(RNNOISE_FRAME_SIZE),
        index: 0,
      }))
      this.port.onmessage = event => {
        if (event.data !== 'reset-buffer') return
        for (const channel of this.channels) {
          channel.input.fill(0)
          channel.filter.process(channel.input, channel.output)
          channel.filter.process(channel.input, channel.output)
          channel.output.fill(0)
          channel.index = 0
        }
      }
    }

    process(inputs, outputs) {
      if (!inputs[0]?.length) return false
      for (let channel = 0; channel < Math.min(outputs[0].length, this.channels.length); channel++) {
        const state = this.channels[channel]
        const input = inputs[0]?.[channel]
        const output = outputs[0][channel]
        for (let i = 0; i < output.length; i++) {
          output[i] = state.output[state.index]
          state.input[state.index++] = input?.[i] ?? 0
          if (state.index === RNNOISE_FRAME_SIZE) {
            state.filter.process(state.input, state.output)
            state.index = 0
          }
        }
      }
      return true
    }
  }
  registerProcessor('entomate-strong-noise', StrongNoiseProcessor)
}
