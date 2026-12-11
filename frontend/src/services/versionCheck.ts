/**
 * New-version notice (2026-12-11).
 *
 * Each Vercel build writes /version.json with the commit it was built from and
 * bakes the same value into the bundle as __APP_VERSION__. An open tab fetches
 * /version.json when it comes back into view and every few minutes while
 * visible; a different value means a newer build is live and the tab is behind.
 *
 * Complements services/chunkReload.ts, which only recovers once a stale chunk
 * has already failed. The service worker (public/sw.js) has no fetch handler,
 * so it plays no part in updates.
 *
 * Off when __APP_VERSION__ is empty (local dev, tests).
 */

declare const __APP_VERSION__: string

const BUILD_VERSION = typeof __APP_VERSION__ === 'undefined' ? '' : __APP_VERSION__
const DISMISSED_KEY = 'entomate-dismissed-version'
const POLL_MS = 5 * 60 * 1000
/** Focus and tab switches check at most this often. */
const MIN_GAP_MS = 60 * 1000

export function buildVersion(): string {
  return BUILD_VERSION
}

export function isVersionDismissed(version: string): boolean {
  try { return localStorage.getItem(DISMISSED_KEY) === version } catch { return false }
}

/** Dismiss holds for this version only; a later deploy shows the notice again. */
export function dismissVersion(version: string): void {
  try { localStorage.setItem(DISMISSED_KEY, version) } catch { /* private mode: dismiss for this tab only */ }
}

/** The version live on the server, or null when it can't be read. */
export async function fetchLiveVersion(): Promise<string | null> {
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return null
    const body = (await res.json()) as { version?: unknown }
    return typeof body.version === 'string' && body.version ? body.version : null
  } catch {
    return null
  }
}

/**
 * Calls onNewVersion with the live version whenever it differs from this
 * build's. Returns a stop function. Does nothing when the build has no version.
 */
export function watchForNewVersion(onNewVersion: (version: string) => void): () => void {
  if (!BUILD_VERSION || typeof window === 'undefined') return () => {}

  let lastCheck = 0
  let stopped = false

  const check = async (force = false) => {
    if (stopped || document.hidden) return
    if (!force && Date.now() - lastCheck < MIN_GAP_MS) return
    lastCheck = Date.now()
    const live = await fetchLiveVersion()
    if (!stopped && live && live !== BUILD_VERSION) onNewVersion(live)
  }

  const onVisible = () => { if (!document.hidden) void check() }
  const timer = window.setInterval(() => { void check(true) }, POLL_MS)
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('focus', onVisible)

  return () => {
    stopped = true
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('focus', onVisible)
  }
}
