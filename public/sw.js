/* Gate alerts on phones that use the web app, and a quick start when the network is slow. */
const CACHE = 'konark-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/healthz') return;
  const key = e.request.mode === 'navigate' ? '/' : e.request;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy))); }
    return r;
  }).catch(async () => (await caches.match(key)) ?? Response.error()));
});

self.addEventListener('push', (e) => {
  const n = e.data?.json() ?? {};
  const gate = n.type === 'visitor';
  e.waitUntil(self.registration.showNotification(n.title ?? 'Konark Apartment', {
    body: n.body ?? '', icon: '/icons/icon-192.png', badge: '/icons/badge-96.png',
    tag: n.data?.visitorId ? `visitor-${n.data.visitorId}` : `n-${n.id}`, renotify: true,
    requireInteraction: gate, vibrate: gate ? [400, 150, 400, 150, 400] : [200],
    data: { link: n.link ?? '/', visitorId: n.data?.visitorId },
    actions: gate ? [{ action: 'allow', title: 'Allow' }, { action: 'deny', title: 'Deny' }] : [],
  }));
});
self.addEventListener('notificationclick', (e) => {
  const { link, visitorId } = e.notification.data;
  e.notification.close();
  const open = async () => {
    const list = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (list[0]) { await list[0].focus(); list[0].postMessage({ open: link }); } else await clients.openWindow(link);
  };
  if (visitorId && (e.action === 'allow' || e.action === 'deny')) {
    e.waitUntil(fetch(`/api/visitors/${visitorId}/decision`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allow: e.action === 'allow' }),
    }).then((r) => { if (!r.ok) return open(); }).catch(open));
  } else e.waitUntil(open());
});
