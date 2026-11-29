import wasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url&no-inline'
import workletUrl from './strongNoise.worklet.js?url&no-inline'
import { RNNOISE_FRAME_SIZE, RNNOISE_OVERLAP, RNNOISE_SAMPLE_RATE } from './strongNoise.worklet'

export const STRONG_NOISE_SAMPLE_RATE = RNNOISE_SAMPLE_RATE
export const STRONG_NOISE_DELAY = RNNOISE_FRAME_SIZE + RNNOISE_OVERLAP

let compiled: Promise<WebAssembly.Module> | undefined

export function supportsStrongNoise(): boolean {
  return typeof AudioWorkletNode === 'function' && typeof WebAssembly === 'object'
}

export async function createStrongNoise(context: BaseAudioContext): Promise<AudioWorkletNode> {
  if (!supportsStrongNoise() || !context.audioWorklet || context.sampleRate !== STRONG_NOISE_SAMPLE_RATE) {
    throw new Error('Strong noise reduction is unavailable for this audio device.')
  }
  compiled ??= fetch(wasmUrl, { signal: AbortSignal.timeout(6000) })
    .then(response => {
      if (!response.ok) throw new Error('Strong noise reduction could not load.')
      return response.arrayBuffer()
    })
    .then(buffer => WebAssembly.compile(buffer))
    .catch(error => {
      compiled = undefined
      throw error
    })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Strong noise reduction took too long to load.')), 6000)
  })
  const [module] = await Promise.race([Promise.all([compiled, context.audioWorklet.addModule(workletUrl)]), timeout])
    .finally(() => clearTimeout(timer))
  return new AudioWorkletNode(context, 'entomate-strong-noise', {
    channelCount: 2,
    channelCountMode: 'clamped-max',
    processorOptions: { module },
  })
}
