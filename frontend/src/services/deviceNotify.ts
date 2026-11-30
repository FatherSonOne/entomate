/**
 * System notifications (the phone or desktop banner) for bot updates while the
 * app is open but out of sight: another tab, or the window behind the meeting.
 * Without permission, or where the browser has no Notification API, this does
 * nothing and the in-app toast is the update.
 */

function api(): typeof Notification | null {
  return typeof window !== 'undefined' && 'Notification' in window ? window.Notification : null
}

/** Ask once, from a click (sending a bot), so the browser shows its prompt. */
export function askForDeviceNotices(): void {
  const N = api()
  if (!N || N.permission !== 'default') return
  try {
    void Promise.resolve(N.requestPermission()).catch(() => {})
  } catch {
    // Older Safari takes a callback and throws on the promise form: no prompt then.
  }
}

/** Show a banner when the page is hidden. Returns true when one was shown. */
export function deviceNotify(opts: { title: string; body: string; tag: string; onClick?: () => void }): boolean {
  const N = api()
  if (!N || N.permission !== 'granted' || typeof document === 'undefined' || !document.hidden) return false
  try {
    const n = new N(opts.title, { body: opts.body, tag: opts.tag, icon: '/favicon-32x32.png' })
    n.onclick = () => {
      window.focus()
      opts.onClick?.()
      n.close()
    }
    return true
  } catch {
    // Android Chrome only allows notifications from a service worker.
    return false
  }
}
