const CACHE = 'chatter-shell-v1';
const SHELL = ['/', '/style.css', '/app.js', '/icon.svg', '/manifest.webmanifest'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('chatter-shell-') && key !== CACHE).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !SHELL.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).then(response => { if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then(cache => cache.put(event.request, copy))); } return response; }).catch(() => caches.match(event.request)));
});
self.addEventListener('push', event => {
  let data = {}; try { data = event.data?.json() || {}; } catch { data.body = event.data?.text(); }
  event.waitUntil(self.registration.showNotification(data.title || 'Chatter', { body: data.body || 'You have a new update.', icon: '/icon-192.png', data: { url: '/' } }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close(); event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => { const client = clients.find(client => new URL(client.url).origin === self.location.origin); if (client) return client.focus(); return self.clients.openWindow('/'); }));
});
