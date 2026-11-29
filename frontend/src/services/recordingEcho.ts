import workletUrl from './recordingEcho.worklet.js?url&no-inline'
import type { EchoRange } from './recordingAudioTracks'

type EchoEvidence = { kind: 'quiet' | 'clear' } | { kind: 'echo'; delayMs: number }
export type EchoStatus = 'idle' | 'checking' | 'waiting' | 'echo' | 'clear'
export type SpeakerEchoResult = 'echo' | 'clear' | 'unavailable'

export interface EchoWindow {
  mic: Float32Array
  tab: Float32Array
  sampleRate: number
  endTime: number
}

const MAX_DELAY_MS = 320
const MIN_DELAY_MS = 8
const SAME_DELAY_MS = 18
const MAX_RANGES = 128

export async function createEchoTap(context: AudioContext): Promise<AudioWorkletNode> {
  await context.audioWorklet.addModule(workletUrl)
  return new AudioWorkletNode(context, 'entomate-echo-tap', {
    numberOfInputs: 2,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: 'explicit',
    outputChannelCount: [1],
  })
}

export function echoCancellationLabel(track: MediaStreamTrack): string {
  const enabled = track.getSettings?.().echoCancellation
  return enabled === true ? 'Echo cancellation on'
    : enabled === false ? 'Echo cancellation off' : 'Echo cancellation status unavailable'
}

export async function prepareSpeakerEchoCheck(context: AudioContext, mic: MediaStream, durationMs: number) {
  const tap = await createEchoTap(context)
  const probe = context.createBufferSource()
  const buffer = context.createBuffer(1, Math.round(context.sampleRate * (durationMs - 90) / 1000), context.sampleRate)
  const samples = buffer.getChannelData(0)
  let random = 782341
  let smooth = 0
  // Use broadband sound so the detector can distinguish a delay from a repeating tone.
  for (let i = 0; i < samples.length; i++) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0
    smooth += 0.16 * (random / 2147483648 - 1 - smooth)
    samples[i] = smooth * 0.19 * Math.min(1, i / 500, (samples.length - i - 1) / 500)
  }
  probe.buffer = buffer
  context.createMediaStreamSource(mic).connect(tap, 0, 0)
  probe.connect(tap, 0, 1)
  probe.connect(context.destination)
  tap.connect(context.destination)
  const tracker = new EchoTracker()
  let result: SpeakerEchoResult = 'unavailable'
  tap.port.onmessage = ({ data }: MessageEvent<EchoWindow>) => {
    const end = Math.round(data.endTime * 1000)
    const status = tracker.observe(detectEcho(data), end - 900, end)
    if (status === 'echo' || (status === 'clear' && result === 'unavailable')) result = status
  }
  return { start: () => probe.start(), result: () => result, close: () => tap.port.close() }
}

export function detectEcho({ mic, tab, sampleRate }: EchoWindow): EchoEvidence {
  const minLag = Math.ceil(MIN_DELAY_MS * sampleRate / 1000)
  const maxLag = Math.ceil(MAX_DELAY_MS * sampleRate / 1000)
  const length = Math.min(mic.length, tab.length)
  const count = Math.ceil((length - maxLag) / 2)
  if (count <= 0) return { kind: 'quiet' }

  let totalTab = 0
  let micSum = 0
  let micPower = 0
  for (let i = 0; i < length; i++) totalTab += (tab[i] ?? 0) ** 2
  if (totalTab < length * 0.008 ** 2) return { kind: 'quiet' }
  for (let i = maxLag; i < length; i += 2) {
    const sample = mic[i] ?? 0
    micSum += sample
    micPower += sample * sample
  }
  const micVariance = micPower - micSum ** 2 / count
  if (micVariance < count * 0.003 ** 2) return { kind: 'clear' }

  const scores = new Float32Array(maxLag + 1)
  let peak = 0
  let bestLag = 0
  for (let lag = minLag; lag <= maxLag; lag++) {
    let tabSum = 0
    let tabPower = 0
    let paired = 0
    for (let i = maxLag; i < length; i += 2) {
      const sample = tab[i - lag] ?? 0
      tabSum += sample
      tabPower += sample * sample
      paired += sample * (mic[i] ?? 0)
    }
    const tabVariance = tabPower - tabSum ** 2 / count
    if (tabVariance < count * 0.008 ** 2) continue
    const correlation = Math.abs((paired - micSum * tabSum / count) / Math.sqrt(micVariance * tabVariance))
    scores[lag] = correlation
    if (correlation > peak) {
      peak = correlation
      bestLag = lag
    }
  }
  if (peak < 0.65) return { kind: 'clear' }
  // A repeated tone can match at several delays. Look for one distinct peak.
  const guard = Math.ceil(SAME_DELAY_MS * sampleRate / 1000)
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (Math.abs(lag - bestLag) > guard && (scores[lag] ?? 0) > peak - 0.08) return { kind: 'clear' }
  }
  return { kind: 'echo', delayMs: bestLag * 1000 / sampleRate }
}

export class EchoTracker {
  private ranges: EchoRange[] = []
  private active: (EchoRange & { delayMs: number }) | null = null
  private candidate: { startMs: number; delayMs: number; count: number } | null = null
  private misses = 0
  private rechecking = false

  checkAgain(): void {
    this.candidate = null
    this.misses = 0
    this.rechecking = true
  }

  endInput(): void {
    if (this.active) {
      const { startMs, endMs } = this.active
      if (endMs > startMs && this.ranges.length < MAX_RANGES) this.ranges.push({ startMs, endMs })
    }
    this.active = null
    this.candidate = null
    this.misses = 0
    this.rechecking = false
  }

  observe(evidence: EchoEvidence, startMs: number, endMs: number): EchoStatus {
    if (evidence.kind !== 'echo') {
      this.candidate = null
      if (++this.misses < 2) return this.active && !this.rechecking ? 'echo' : 'checking'
      this.endInput()
      this.misses = 2
      return evidence.kind === 'quiet' ? 'waiting' : 'clear'
    }
    this.misses = 0
    const sameEcho = this.active && Math.abs(this.active.delayMs - evidence.delayMs) <= SAME_DELAY_MS
    if (sameEcho && !this.rechecking) {
      this.active!.endMs = endMs
      return 'echo'
    }
    const candidate = this.candidate
    if (candidate && Math.abs(candidate.delayMs - evidence.delayMs) <= SAME_DELAY_MS) candidate.count++
    else this.candidate = { startMs, delayMs: evidence.delayMs, count: 1 }
    if (!this.candidate || this.candidate.count < 3) return this.active && !this.rechecking ? 'echo' : 'checking'
    if (sameEcho) this.active!.endMs = endMs
    else {
      const onset = this.candidate.startMs
      this.endInput()
      this.active = { startMs: Math.max(onset, this.ranges.at(-1)?.endMs ?? 0), endMs, delayMs: evidence.delayMs }
    }
    this.candidate = null
    this.rechecking = false
    return 'echo'
  }

  snapshot(): EchoRange[] {
    if (!this.active || this.ranges.length >= MAX_RANGES || this.active.endMs <= this.active.startMs) return this.ranges.slice()
    return [...this.ranges, { startMs: this.active.startMs, endMs: this.active.endMs }]
  }
}
