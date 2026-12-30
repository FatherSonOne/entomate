/*
 * Entomate service worker: web push only (bot status on the phone).
 * No fetch handler, so it never caches or serves app files: deploys and the
 * stale-chunk reload behave exactly as without it.
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { title: 'Entomate', body: event.data ? event.data.text() : '' } }
  const title = data.title || 'Entomate'
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url: data.url || '/dashboard' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/dashboard', self.location.origin).href
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus()
        // The page holds a recording in progress: navigating would end it.
        if (event.notification.data?.stay) return undefined
        if ('navigate' in w) return w.navigate(url)
        return undefined
      }
    }
    return self.clients.openWindow(url)
  })())
})
