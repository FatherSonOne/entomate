import { createAutoMicLevel } from './autoMicLevel'
import { createStrongNoise, STRONG_NOISE_DELAY, STRONG_NOISE_SAMPLE_RATE } from './strongNoise'

const SAMPLE_RATE = STRONG_NOISE_SAMPLE_RATE

async function renderPreview(input: AudioBuffer, strong: boolean, autoMicLevel: boolean, signal: AbortSignal) {
  const count = Math.min(2, input.numberOfChannels)
  const delay = strong ? STRONG_NOISE_DELAY : 0
  if (!strong && !autoMicLevel) return Array.from({ length: count }, (_, i) => input.getChannelData(i))
  const context = new OfflineAudioContext(count, input.length + delay, SAMPLE_RATE)
  const buffer = context.createBuffer(count, context.length, SAMPLE_RATE)
  for (let i = 0; i < count; i++) buffer.copyToChannel(input.getChannelData(i), i)
  const source = context.createBufferSource()
  source.buffer = buffer
  let output: AudioNode = source
  const processors: AudioWorkletNode[] = []
  if (strong) processors.push(await createStrongNoise(context))
  if (autoMicLevel) processors.push(await createAutoMicLevel(context))
  signal.throwIfAborted()
  const failed = new Promise<never>((_, reject) => {
    for (const node of processors) {
      node.addEventListener('processorerror', () => reject(new Error('The audio preview could not be processed.')), { once: true })
    }
  })
  for (const node of processors) output = output.connect(node)
  output.connect(context.destination)
  source.start()
  const result = await Promise.race([context.startRendering(), failed])
  signal.throwIfAborted()
  return Array.from({ length: count }, (_, i) => result.getChannelData(i).subarray(delay))
}

function previewGains(before: Float32Array[], after: Float32Array[]): [number, number] {
  // Match the louder windows of the filtered clip using the same timestamps in
  // both versions, so lowering the background does not make the voice seem quieter.
  const windowSize = SAMPLE_RATE / 10
  const windows: Array<{ before: number; after: number }> = []
  const frames = after[0]?.length ?? 0
  for (let start = 0; start + windowSize <= frames; start += windowSize) {
    let dry = 0
    let wet = 0
    for (let channel = 0; channel < after.length; channel++) {
      for (let i = start; i < start + windowSize; i++) {
        dry += (before[channel]?.[i] ?? 0) ** 2
        wet += (after[channel]?.[i] ?? 0) ** 2
      }
    }
    if (wet > windowSize * after.length * 0.003 ** 2) windows.push({ before: dry, after: wet })
  }
  if (!windows.length) return [1, 1]
  const loudest = windows.sort((a, b) => b.after - a.after).slice(0, Math.max(1, Math.ceil(windows.length / 3)))
  const power = loudest.reduce((total, sample) => ({ before: total.before + sample.before, after: total.after + sample.after }), { before: 0, after: 0 })
  const ratio = Math.sqrt(power.after / power.before)
  return [Math.min(1, Math.max(0.5, ratio)), Math.min(1, Math.max(0.5, 1 / ratio))]
}

function encodePreview(channels: Float32Array[], gain: number): Blob {
  const length = channels[0]?.length ?? 0
  const audioBytes = length * channels.length * 2
  const bytes = new ArrayBuffer(44 + audioBytes)
  const view = new DataView(bytes)
  view.setUint32(0, 0x52494646)  // RIFF
  view.setUint32(4, 36 + audioBytes, true)
  view.setUint32(8, 0x57415645)  // WAVE
  view.setUint32(12, 0x666d7420) // fmt
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // Linear PCM
  view.setUint16(22, channels.length, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * channels.length * 2, true)
  view.setUint16(32, channels.length * 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x64617461) // data
  view.setUint32(40, audioBytes, true)
  let offset = 44
  for (let i = 0; i < length; i++) {
    for (const channel of channels) {
      view.setInt16(offset, Math.max(-32768, Math.min(32767, (channel[i] ?? 0) * gain * 32768)), true)
      offset += 2
    }
  }
  return new Blob([bytes], { type: 'audio/wav' })
}

export async function compareStrongNoise(sample: Blob, autoMicLevel: boolean, signal: AbortSignal) {
  const input = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(await sample.arrayBuffer())
  signal.throwIfAborted()
  const [before, after] = await Promise.all([
    renderPreview(input, false, autoMicLevel, signal),
    renderPreview(input, true, autoMicLevel, signal),
  ])
  const [beforeGain, afterGain] = previewGains(before, after)
  return { before: encodePreview(before, beforeGain), after: encodePreview(after, afterGain) }
}
