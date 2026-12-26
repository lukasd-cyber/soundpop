// Pages come from the network first, so a refresh always gets the newest version. The cache is only a fallback for being offline.
const C = 'soundpop-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/models/') || u.pathname.endsWith('version.json')) return;
  const hashed = /\/assets\/.+-[\w-]{8,}\.\w+$/.test(u.pathname) || u.pathname.includes('/samples/');
  if (hashed) e.respondWith(caches.open(C).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
  else e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); } return r; }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && (await caches.match(self.registration.scope))) || Response.error()));
});
