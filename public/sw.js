// Irepo Estate service worker: shows phone/browser alerts sent by the
// send-push edge function, even when the app is closed, and opens the right
// screen when one is tapped. It does not cache pages.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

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
