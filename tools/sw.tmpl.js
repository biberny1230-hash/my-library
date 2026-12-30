const V = '__V__', FILES = __FILES__;
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(V);
  for (let i = 0; i < FILES.length; i += 8) await Promise.all(FILES.slice(i, i + 8).map(async f => {
    let r = await fetch(f, { cache: 'reload' }); if (!r.ok) throw new Error(f + ' ' + r.status);
    if (r.redirected) r = new Response(await r.blob(), { headers: r.headers });
    await c.put(f, r);
  }));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('seojae-') && k !== V) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => { const c = await caches.open(V); return (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) || fetch(e.request); })());
});
