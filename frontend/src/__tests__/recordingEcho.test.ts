import { describe, expect, test } from 'vitest'
import { detectEcho, EchoTracker, type EchoWindow } from '../services/recordingEcho'

const sampleRate = 2400
const WINDOW_MS = 900

function signal(seed: number): Float32Array {
  let previous = 0
  return Float32Array.from({ length: sampleRate * WINDOW_MS / 1000 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    previous = previous * 0.6 + (seed / 2 ** 31 - 1) * 0.4
    const envelope = 0.5 + 0.5 * Math.sin(i * 0.013) ** 2
    return previous * envelope * 0.18
  })
}

function evidence({ tab, mic }: Pick<EchoWindow, 'tab' | 'mic'>) {
  return detectEcho({ tab, mic, sampleRate, endTime: 0.9 })
}

describe('speaker echo detection', () => {
  test('identifies delayed tab speech over another voice, then clears when the repeat goes away', () => {
    const tab = signal(17)
    const nearbySpeech = signal(922)
    const delay = 220
    const leaking = Float32Array.from(nearbySpeech, (sample, i) => sample * 0.12 + (tab[i - delay] ?? 0) * 0.42)
    expect(evidence({ tab, mic: leaking })).toEqual({ kind: 'echo', delayMs: delay * 1000 / sampleRate })
    expect(evidence({ tab, mic: nearbySpeech })).toEqual({ kind: 'clear' })
  })

  test('ignores ambiguous tones and waits when no tab audio is playing', () => {
    const tone = Float32Array.from({ length: sampleRate * WINDOW_MS / 1000 }, (_, i) =>
      0.08 * Math.sin(2 * Math.PI * 300 * i / sampleRate))
    expect(evidence({ tab: tone, mic: tone })).toEqual({ kind: 'clear' })
    expect(evidence({ tab: new Float32Array(tone.length), mic: tone })).toEqual({ kind: 'quiet' })
  })
})

describe('speaker echo ranges', () => {
  test('requires consistent echo, then rechecks and closes at the last matching window', () => {
    const tracker = new EchoTracker()
    const hit = { kind: 'echo', delayMs: 93 } as const
    expect(tracker.observe(hit, 1200, 2100)).toBe('checking')
    expect(tracker.observe(hit, 2100, 3000)).toBe('checking')
    expect(tracker.snapshot()).toEqual([])
    expect(tracker.observe(hit, 3000, 3900)).toBe('echo')
    expect(tracker.snapshot()).toEqual([{ startMs: 1200, endMs: 3900 }])
    tracker.checkAgain()
    expect(tracker.observe({ kind: 'clear' }, 3900, 4800)).toBe('checking')
    expect(tracker.observe({ kind: 'clear' }, 4800, 5700)).toBe('clear')
    expect(tracker.observe({ kind: 'clear' }, 5700, 6600)).toBe('clear')
    expect(tracker.snapshot()).toEqual([{ startMs: 1200, endMs: 3900 }])
  })

  test('a recheck of the same echo keeps a single range and input loss seals it', () => {
    const tracker = new EchoTracker()
    const hit = { kind: 'echo', delayMs: 73 } as const
    for (let i = 0; i < 3; i++) tracker.observe(hit, i * 900, (i + 1) * 900)
    tracker.checkAgain()
    for (let i = 3; i < 6; i++) tracker.observe(hit, i * 900, (i + 1) * 900)
    tracker.endInput()
    expect(tracker.snapshot()).toEqual([{ startMs: 0, endMs: 5400 }])
    tracker.checkAgain()
    expect(tracker.observe({ kind: 'quiet' }, 5400, 6300)).toBe('checking')
    expect(tracker.observe({ kind: 'quiet' }, 6300, 7200)).toBe('waiting')
  })
})
