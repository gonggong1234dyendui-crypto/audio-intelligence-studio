// Generated into dist/sw.js. A Pages account may host other projects on this origin.
const scope = self.registration.scope;
const prefix = 'audio-intelligence-shell-' + new URL(scope).pathname + ':';
const name = prefix + '__VERSION__';
const assets = /*__PRECACHE__*/[];
const shell = new Set(assets.map(path => new URL(path, scope).href));
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    await cache.addAll([...shell].map(url => new Request(url, { cache: 'reload' })));
    // Keep active sessions on their original JS and worker versions until all tabs close.
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== name) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(scope) || req.headers.has('Range')) return;
  const url = new URL(req.url);
  const navigation = req.mode === 'navigate' && [scope, new URL('index.html',scope).href].includes(url.origin + url.pathname);
  const runtime = url.href.startsWith(new URL('vendor/ml/',scope).href);
  if (!navigation && !shell.has(url.href) && !runtime) return;
  event.respondWith((async () => {
    const cache = await caches.open(name);
    const key = navigation ? new URL('index.html', scope).href : req;
    const cached = await cache.match(key);
    if (cached) return cached;
    const response = await fetch(req);
    if (runtime && response.ok) {
      try { await cache.put(key, response.clone()); } catch { /* Storage may have been evicted. */ }
    }
    return response;
  })());
});
