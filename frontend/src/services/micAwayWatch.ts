/**
 * Notices when a phone cuts the microphone because Entomate is in the background.
 *
 * Chrome for Android only keeps a page's microphone alive in the background behind a
 * feature that is off by default, so Android feeds the page digital silence as soon as
 * another app is in front, and freezes the page about a minute later. No `mute` or
 * `ended` event fires: the only signs are samples that are exactly zero and an audio
 * clock that stops while the wall clock runs on.
 */

import { isAppleMobile } from './pushNotify'

/** A real microphone always has some noise; only a cut one stays below this (-80 dBFS). */
const DEAD_PEAK = 1e-4
/** Dead this long while hidden counts as cut. The page is frozen about a minute in. */
const CUT_AFTER_MS = 1500
/** Audio clock behind the wall clock by more than this: the page was frozen. */
const FROZEN_MS = 5000
/** Back on screen but still dead: reopen the microphone, then record whatever comes. */
const REOPEN_AFTER_MS = 2000
const GIVE_UP_AFTER_MS = 6000

export interface MissedAudio {
  /** Where in the recording the missing part belongs. */
  atMs: number
  lostMs: number
}

export type AwayEvent =
  | { type: 'cut' }
  | { type: 'reopen' }
  | { type: 'back'; lostMs: number }
  | { type: 'frozen'; lostMs: number }

export interface AwaySample {
  now: number
  /** The audio context's own clock, ms. */
  audioMs: number
  hidden: boolean
  dead: boolean
}

export function phoneCutsBackgroundMic(nav: { userAgent: string; maxTouchPoints?: number }): boolean {
  return /Android/i.test(nav.userAgent) || isAppleMobile(nav)
}

export function isDeadSignal(samples: ArrayLike<number>): boolean {
  for (let i = 0; i < samples.length; i++) if (Math.abs(samples[i] ?? 0) > DEAD_PEAK) return false
  return true
}

export function totalMissedMs(missed: ReadonlyArray<MissedAudio>): number {
  return missed.reduce((sum, part) => sum + part.lostMs, 0)
}

export class MicAwayWatch {
  private last: AwaySample | null = null
  private deadSince: number | null = null
  private cutSince: number | null = null
  private visibleSince: number | null = null
  private reopened = false

  get cut(): boolean {
    return this.cutSince !== null
  }

  push(sample: AwaySample): AwayEvent | null {
    const previous = this.last
    this.last = sample
    const { now, hidden, dead } = sample

    if (this.cutSince !== null) {
      if (hidden) this.visibleSince = null
      else this.visibleSince ??= now
      const visibleMs = this.visibleSince === null ? 0 : now - this.visibleSince
      if (!dead || visibleMs >= GIVE_UP_AFTER_MS) return { type: 'back', lostMs: this.end(now) }
      if (visibleMs >= REOPEN_AFTER_MS && !this.reopened) {
        this.reopened = true
        return { type: 'reopen' }
      }
      return null
    }

    if (previous?.hidden) {
      const lostMs = Math.round(now - previous.now - (sample.audioMs - previous.audioMs))
      if (lostMs > FROZEN_MS) {
        this.deadSince = null
        return { type: 'frozen', lostMs }
      }
    }
    if (!hidden || !dead) {
      this.deadSince = null
      return null
    }
    this.deadSince ??= now
    if (now - this.deadSince < CUT_AFTER_MS) return null
    this.cutSince = this.deadSince
    return { type: 'cut' }
  }

  /** Close a cut that is still open (the person pressed Stop or Pause). @returns ms lost, 0 when none. */
  end(now: number): number {
    const lostMs = this.cutSince === null ? 0 : Math.max(0, Math.round(now - this.cutSince))
    this.cutSince = null
    this.deadSince = null
    this.visibleSince = null
    this.reopened = false
    return lostMs
  }

  /** Forget the last sample, so time spent paused is not read as frozen. */
  rest(): void {
    this.last = null
    this.deadSince = null
  }
}

const NOTICE_TAG = 'entomate-recorder-cut'

/** Tell the person while they are still in the other app. Only where notifications are already allowed. */
export async function notifyMicCut(): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const registration = await navigator.serviceWorker?.getRegistration('/')
  // `stay`: a tap must only bring the page forward. The hash keeps an older worker,
  // which navigates on tap, from reloading the page that holds the recording.
  await registration?.showNotification('Entomate stopped recording', {
    body: 'Your phone cut the microphone when you left Entomate. Tap to go back and keep recording.',
    tag: NOTICE_TAG,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url: `${location.href.split('#')[0]}#recording`, stay: true },
  })
}

export async function clearMicCutNotice(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration('/')
  const shown = await registration?.getNotifications?.({ tag: NOTICE_TAG })
  shown?.forEach(notice => notice.close())
}
