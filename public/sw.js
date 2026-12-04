const CACHE = 'chatter-shell-v3';
const SHELL = ['/', '/style.css', '/app.js', '/icon.svg', '/manifest.webmanifest'];
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith('chatter-shell-') && key !== CACHE).map(key => caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !SHELL.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).then(response => { if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then(cache => cache.put(url.pathname, copy))); } return response; }).catch(() => caches.match(url.pathname)));
});
self.addEventListener('push', event => {
  let data = {}; try { data = event.data?.json() || {}; } catch { data.body = event.data?.text(); }
  event.waitUntil(self.registration.showNotification(data.title || 'Chatter', { body: data.body || 'You have a new update.', icon: '/icon-192.png', data: { url: data.url } }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL('/', self.location.origin);
    try {
      const source = new URL(event.notification.data?.url || '/', target);
      const runId = source.searchParams.get('run');
      if (source.origin === target.origin && source.pathname === '/' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(runId ?? '')) {
        target.searchParams.set('run', runId);
      }
    } catch { /* Open the inbox when the notification URL is malformed. */ }
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = clients.find(item => new URL(item.url).origin === target.origin && new URL(item.url).pathname === '/');
    if (client) {
      try {
        await client.focus();
        const runId = target.searchParams.get('run');
        if (runId) client.postMessage({ type: 'open-run', runId });
        return;
      } catch { /* The window may have closed while the notification was clicked. */ }
    }
    return self.clients.openWindow(target.href);
  })());
});
