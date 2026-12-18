// Irepo Estate service worker:
// - shows phone/browser alerts sent by the send-push edge function, even when
//   the app is closed, and opens the right screen when one is tapped;
// - keeps a copy of the app itself (not data) so the security gate screen
//   opens without internet. Pages are network-first, build files cache-first.

const SHELL_CACHE = 'irepo-shell-v5'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = await caches.keys()
  await Promise.all(names.filter(name => name.startsWith('irepo-shell-') && name !== SHELL_CACHE).map(name => caches.delete(name)))
  await self.clients.claim()
})()))

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE)
      try {
        const response = await fetch(request)
        if (response.ok) cache.put(self.registration.scope, response.clone())
        return response
      } catch {
        return (await cache.match(self.registration.scope)) || Response.error()
      }
    })())
    return
  }

  if (url.pathname.includes('/assets/') || /\.(png|svg|webmanifest)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE)
      const cached = await cache.match(request)
      if (cached) return cached
      const response = await fetch(request)
      if (response.ok) cache.put(request, response.clone())
      return response
    })())
  }
})

function readPayload(event) {
  try {
    return event.data ? event.data.json() : {}
  } catch {
    return { body: event.data ? event.data.text() : '' }
  }
}

self.addEventListener('push', event => {
  const data = readPayload(event)

  const scope = self.registration.scope
  const url = data.tab
    ? `${scope}?tab=${encodeURIComponent(data.tab)}`
    : data.page ? `${scope}?page=${encodeURIComponent(data.page)}` : scope

  event.waitUntil(self.registration.showNotification(data.title || 'Irepo Estate', {
    body: data.body || '',
    icon: `${scope}icon-192.png`,
    tag: data.id || undefined,
    data: { url }
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const url = event.notification.data?.url || self.registration.scope

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      if (client.url.startsWith(self.registration.scope)) {
        await client.focus()
        client.postMessage({ type: 'open', url })
        return
      }
    }
    await self.clients.openWindow(url)
  })())
})
