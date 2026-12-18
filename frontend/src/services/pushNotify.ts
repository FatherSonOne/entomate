/**
 * Phone / desktop push for bot status (backend/services/botPush.js). The service
 * worker (public/sw.js) shows the notification even when Entomate is closed.
 * iPhone and iPad only allow web push from the Home Screen app (iOS 16.4+).
 */

import { pushApi } from './api'

export type PushState =
  | 'unsupported'      // this browser has no web push
  | 'needs_home_screen' // iPhone/iPad in Safari: add to Home Screen first
  | 'blocked'          // the person said no; only browser settings can undo it
  | 'off'
  | 'on'

interface NavLike { userAgent: string; maxTouchPoints?: number; standalone?: boolean }

export function isAppleMobile(nav: NavLike): boolean {
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1)
}

/** What the switch can do on this device, before asking the browser for the subscription. */
export function pushSupport(opts: { nav: NavLike; standalone: boolean; hasPush: boolean; permission: NotificationPermission | null }): PushState {
  if (isAppleMobile(opts.nav) && !opts.standalone) return 'needs_home_screen'
  if (!opts.hasPush || opts.permission == null) return 'unsupported'
  if (opts.permission === 'denied') return 'blocked'
  return 'off'
}

function hasPush(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function standalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/')
  return existing || navigator.serviceWorker.register('/sw.js', { scope: '/' })
}

/** The VAPID key as the bytes PushManager wants. */
function keyBytes(base64url: string): Uint8Array {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

export async function currentPushState(): Promise<PushState> {
  const base = pushSupport({
    nav: navigator,
    standalone: standalone(),
    hasPush: hasPush(),
    permission: 'Notification' in window ? Notification.permission : null,
  })
  if (base !== 'off') return base
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  if (!sub || Notification.permission !== 'granted') return 'off'
  // Keep the server's copy: it may have been dropped after a refused send.
  await pushApi.subscribe(sub.toJSON()).catch(() => {})
  return 'on'
}

export interface PushTestResult { sent: number; failures?: { status: number | null; host: string | null; body: string }[] }

/** Words for a test send: delivered, or what the push service said. */
export function testResultNote(r: PushTestResult | null | undefined): string {
  if (r && r.sent > 0) return 'Test sent. It should arrive in a few seconds.'
  const f = r?.failures?.[0]
  if (f) return `The push service refused the test (${f.status ?? 'error'}${f.host ? `, ${f.host}` : ''}): ${f.body || 'no details'}`
  return 'No device of yours is signed up for notifications. Tap Turn off, then Turn on again.'
}

/** Ask permission, subscribe this device, and save it. Must run from a tap. */
export async function turnPushOn(): Promise<PushState> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off'
  const { publicKey } = (await pushApi.key()) as unknown as { publicKey: string }
  const reg = await registration()
  await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource })
  await pushApi.subscribe(sub.toJSON())
  return 'on'
}

export async function turnPushOff(): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await pushApi.unsubscribe(sub.endpoint).catch(() => {})
    await sub.unsubscribe()
  }
  return 'off'
}
