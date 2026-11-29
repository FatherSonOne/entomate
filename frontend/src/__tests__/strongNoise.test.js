import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, test } from 'vitest'
import { createRnnNoiseEngine, RNNOISE_FRAME_SIZE, RNNOISE_SAMPLE_RATE } from '../services/strongNoise.worklet'

const require = createRequire(import.meta.url)

test('the shipped RNNoise module processes float microphone frames and attenuates a steady fan', async () => {
  const binary = readFileSync(require.resolve('@sapphi-red/web-noise-suppressor/rnnoise.wasm'))
  const engine = createRnnNoiseEngine(await WebAssembly.compile(binary))
  const filter = engine.createChannel()
  const anotherChannel = engine.createChannel()
  const input = new Float32Array(RNNOISE_FRAME_SIZE)
  const output = new Float32Array(RNNOISE_FRAME_SIZE)
  const silence = new Float32Array(RNNOISE_FRAME_SIZE)
  const silentOutput = silence.slice()
  let before = 0
  let after = 0
  let random = 41
  let rumble = 0
  for (let block = 0; block < 45; block++) {
    for (let i = 0; i < input.length; i++) {
      const angle = 2 * Math.PI * 113 * (block * input.length + i) / RNNOISE_SAMPLE_RATE
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0
      rumble = 0.955 * rumble + 0.045 * (2 * random / 4294967296 - 1)
      input[i] = 0.016 * Math.sin(angle) + 0.013 * Math.sin(2 * angle) + 0.009 * Math.sin(3 * angle) + 0.08 * rumble
    }
    filter.process(input, output)
    anotherChannel.process(silence, silentOutput)
    if (block >= 21) {
      before += input.reduce((energy, sample) => energy + sample ** 2, 0)
      after += output.reduce((energy, sample) => energy + sample ** 2, 0)
    }
  }
  expect(after).toBeLessThan(before * 0.65)
  expect(Array.from(silentOutput).every(sample => Math.abs(sample) < 1e-7)).toBe(true)
})
