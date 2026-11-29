import { pickAudioMime, recorderOptions } from './meetingRecorderService'
import { createAutoMicLevel } from './autoMicLevel'
import { echoCancellationLabel, prepareSpeakerEchoCheck, type SpeakerEchoResult } from './recordingEcho'

export const MIC_MODES = {
  'noise-reduction': 'Noise reduction',
  'strong-noise-reduction': 'Strong noise reduction',
  original: 'Original mic',
} as const

export type MicMode = keyof typeof MIC_MODES
type NativeMicMode = Exclude<MicMode, 'strong-noise-reduction'>
export const MIC_CHECK_MS = 5000

export const MIC_CHECK_LEVELS = {
  good: ['Good level', 'Keep speaking at this distance.'],
  quiet: ['Too quiet', 'Move closer to the microphone or raise its input level.'],
  clipping: ['Near clipping', 'Move farther from the microphone or lower its input level.'],
  silent: ['No signal', 'Check the microphone’s mute switch or pick another input.'],
} as const

export type MicCheckLevel = keyof typeof MIC_CHECK_LEVELS

export async function measureMicCheck(sample: Blob): Promise<MicCheckLevel | null> {
  try {
    const decoder = new OfflineAudioContext(1, 1, 48_000)
    const audio = await decoder.decodeAudioData(await sample.arrayBuffer())
    const windowSamples = Math.round(audio.sampleRate / 10)
    let loudest = 0
    // Use 100 ms windows so pauses between words don't make speech look quiet.
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel)
      for (let start = 0; start < data.length; start += windowSamples) {
        const end = Math.min(start + windowSamples, data.length)
        let squares = 0
        for (let i = start; i < end; i++) {
          const value = data[i] ?? 0
          if (Math.abs(value) >= 0.97) return 'clipping'
          squares += value * value
        }
        loudest = Math.max(loudest, Math.sqrt(squares / (end - start)))
      }
    }
    if (loudest < 0.003) return 'silent'
    return loudest < 0.02 ? 'quiet' : 'good'
  } catch {
    // Some browsers can play their recording format but can't decode it through Web Audio.
    return null
  }
}

export function microphoneConstraints(mode: MicMode, deviceId?: string): MediaTrackConstraints {
  return {
    echoCancellation: true,
    noiseSuppression: mode !== 'original',
    ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
  }
}

export function nativeMicMode(mode: MicMode): NativeMicMode {
  return mode === 'original' ? 'original' : 'noise-reduction'
}

export function reportedMicMode(track: MediaStreamTrack): NativeMicMode | null {
  const reduction = track.getSettings?.().noiseSuppression
  return typeof reduction === 'boolean' ? reduction ? 'noise-reduction' : 'original' : null
}

export async function applyMicMode(track: MediaStreamTrack, mode: NativeMicMode): Promise<NativeMicMode | null> {
  await track.applyConstraints({
    ...track.getConstraints?.(),
    noiseSuppression: { exact: mode === 'noise-reduction' },
  })
  return reportedMicMode(track)
}

export async function captureMicCheck(mode: MicMode, deviceId: string | undefined, signal: AbortSignal, autoMicLevel = false, speakerEcho = false) {
  const canRecord = (type: string) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)
  // Preserve the quiet input in the comparison before applying RNNoise.
  const lossless = 'audio/webm;codecs=pcm'
  const mimeType = mode === 'strong-noise-reduction' && canRecord(lossless) ? lossless : pickAudioMime(canRecord)
  if (!mimeType || !navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot record a mic check.')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: microphoneConstraints(mode, deviceId) })
  let recorder: MediaRecorder | undefined
  let timer: number | undefined
  let clearListeners: (() => void) | undefined
  let context: AudioContext | undefined
  let echoCheck: Awaited<ReturnType<typeof prepareSpeakerEchoCheck>> | undefined
  const release = () => {
    echoCheck?.close()
    echoCheck = undefined
    stream.getTracks().forEach(track => track.stop())
    const current = context
    context = undefined
    void current?.close().catch(() => {})
  }
  signal.addEventListener('abort', release, { once: true })
  try {
    signal.throwIfAborted()
    const track = stream.getAudioTracks()[0]
    if (!track || track.readyState !== 'live') throw new Error('The microphone did not provide audio.')
    const activeMode = reportedMicMode(track)
    let levelStatus: 'on' | 'unavailable' | null = null
    let checkStream = stream
    let processor: AudioWorkletNode | undefined
    if (autoMicLevel && mode === 'noise-reduction') {
      levelStatus = 'unavailable'
      if (activeMode === 'noise-reduction') {
        try {
          context = new AudioContext()
          processor = await createAutoMicLevel(context)
          signal.throwIfAborted()
          const output = context.createMediaStreamDestination()
          context.createMediaStreamSource(stream).connect(processor).connect(output)
          await context.resume()
          checkStream = output.stream
          levelStatus = 'on'
        } catch { /* The unprocessed sample is still available. */ }
      }
    }
    signal.throwIfAborted()
    if (track.readyState !== 'live') throw new Error('The microphone disconnected during the mic check.')
    if (speakerEcho) {
      try {
        context ??= new AudioContext()
        await context.resume()
        echoCheck = await prepareSpeakerEchoCheck(context, stream, MIC_CHECK_MS)
      } catch { /* The microphone sample is available even if the speaker check fails. */ }
      signal.throwIfAborted()
    }
    const check = new MediaRecorder(checkStream, recorderOptions('audio', mimeType))
    recorder = check
    const parts: Blob[] = []
    const sample = await new Promise<Blob>((resolve, reject) => {
      const abort = () => reject(signal.reason)
      const ended = () => reject(new Error('The microphone disconnected during the mic check.'))
      const fail = () => reject(new Error('The mic check could not be recorded.'))
      const processingFailed = () => reject(new Error('Auto mic level stopped. Turn it off to check your microphone.'))
      check.ondataavailable = ({ data }) => { if (data.size) parts.push(data) }
      const stop = () => {
        if (parts.length) resolve(new Blob(parts, { type: check.mimeType || mimeType }))
        else reject(new Error('The microphone did not provide a sample.'))
      }
      signal.addEventListener('abort', abort, { once: true })
      track.addEventListener('ended', ended, { once: true })
      check.addEventListener('error', fail, { once: true })
      if (levelStatus === 'on') processor?.addEventListener('processorerror', processingFailed, { once: true })
      check.addEventListener('stop', stop, { once: true })
      clearListeners = () => {
        signal.removeEventListener('abort', abort)
        track.removeEventListener('ended', ended)
        check.removeEventListener('error', fail)
        processor?.removeEventListener('processorerror', processingFailed)
        check.removeEventListener('stop', stop)
        check.ondataavailable = null
      }
      check.start()
      echoCheck?.start()
      timer = window.setTimeout(() => { if (check.state !== 'inactive') check.stop() }, MIC_CHECK_MS)
    })
    const echo: SpeakerEchoResult | undefined = speakerEcho ? echoCheck?.result() ?? 'unavailable' : undefined
    return { sample, label: track.label, mode: activeMode, levelStatus, echo, echoCancellation: echoCancellationLabel(track) }
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
    clearListeners?.()
    signal.removeEventListener('abort', release)
    try {
      if (recorder && recorder.state !== 'inactive') recorder.stop()
    } finally {
      release()
    }
  }
}
