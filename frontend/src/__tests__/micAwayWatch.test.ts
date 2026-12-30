import { describe, expect, test } from 'vitest'
import { isDeadSignal, MicAwayWatch, phoneCutsBackgroundMic } from '../services/micAwayWatch'

const live = { hidden: false, dead: false }
const cut = { hidden: true, dead: true }

describe('MicAwayWatch', () => {
  test('a cut microphone is noticed, and the whole absence is counted on return', () => {
    const watch = new MicAwayWatch()
    expect(watch.push({ now: 0, audioMs: 0, ...live })).toBeNull()
    expect(watch.push({ now: 1000, audioMs: 1000, ...cut })).toBeNull()
    expect(watch.push({ now: 3000, audioMs: 3000, ...cut })).toEqual({ type: 'cut' })
    // The page froze for 13 minutes, then came back with sound.
    expect(watch.push({ now: 800_000, audioMs: 60_000, ...live })).toEqual({ type: 'back', lostMs: 799_000 })
    expect(watch.push({ now: 800_500, audioMs: 60_500, ...live })).toBeNull()
  })

  test('silence on screen, and sound in the background, are both normal', () => {
    const watch = new MicAwayWatch()
    for (let now = 0; now < 60_000; now += 1000) {
      expect(watch.push({ now, audioMs: now, hidden: false, dead: true })).toBeNull()
    }
    for (let now = 60_000; now < 600_000; now += 60_000) {
      expect(watch.push({ now, audioMs: now, hidden: true, dead: false })).toBeNull()
    }
  })

  test('a page frozen before the cut was noticed still reports the time', () => {
    const watch = new MicAwayWatch()
    watch.push({ now: 0, audioMs: 0, hidden: true, dead: false })
    expect(watch.push({ now: 90_000, audioMs: 2000, ...live })).toEqual({ type: 'frozen', lostMs: 88_000 })
  })

  test('a microphone still dead on return is reopened once, then recording carries on', () => {
    const watch = new MicAwayWatch()
    watch.push({ now: 0, audioMs: 0, ...cut })
    watch.push({ now: 2000, audioMs: 2000, ...cut })
    const back = (now: number) => watch.push({ now, audioMs: now, hidden: false, dead: true })
    expect(back(10_000)).toBeNull()
    expect(back(12_000)).toEqual({ type: 'reopen' })
    expect(back(13_000)).toBeNull()
    expect(back(16_000)).toEqual({ type: 'back', lostMs: 16_000 })
  })

  test('only exact digital silence is dead, and only phones are watched', () => {
    expect(isDeadSignal(new Float32Array(8))).toBe(true)
    expect(isDeadSignal([0, 0.001, 0])).toBe(false)
    expect(phoneCutsBackgroundMic({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/150' })).toBe(true)
    expect(phoneCutsBackgroundMic({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/150' })).toBe(false)
  })
})
