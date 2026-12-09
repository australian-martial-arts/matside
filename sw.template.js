// Matside service worker
// - Pages always come from the network first (no HTTP cache), so a new version shows on the next open.
// - Code files are content-hashed, so they can be cached safely.
// - Push notifications and notification taps.
const VERSION = '__BUILD__';
const CACHE = 'matside-' + VERSION;
const SCOPE = self.registration.scope;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([SCOPE, SCOPE + 'me/', SCOPE + 'icon-192.png'])).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !req.url.startsWith(SCOPE)) return;
  if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('/sw.js')) return; // always live
  if (url.pathname.includes('/_next/static/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  e.respondWith(fetch(req, { cache: 'no-store' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then((hit) => hit || caches.match(SCOPE + 'me/'))));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Matside', {
    body: d.body || '',
    icon: SCOPE + 'icon-192.png',
    badge: SCOPE + 'icon-192.png',
    tag: d.tag,
    data: { url: d.url || SCOPE + 'me/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || SCOPE + 'me/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    for (const w of wins) { if (w.url.startsWith(SCOPE)) { w.focus(); return w.navigate(url); } }
    return self.clients.openWindow(url);
  }));
});
