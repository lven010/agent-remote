const CACHE_NAME = 'agent-remote-v1';
const BUILD = '20261224d';
const SHELL = [
  '/',
  '/index.html',
  `/app.css?v=${BUILD}`,
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  `/src/main.mjs?v=${BUILD}`,
  '/src/state.mjs',
  '/src/api.mjs',
  '/src/segments.mjs',
  '/src/views/pair.mjs',
  '/src/views/sessions.mjs',
  '/src/views/chat.mjs',
  '/src/views/settings.mjs',
  '/src/views/welcome.mjs',
  '/src/ui/bubble.mjs',
  '/src/ui/markdown.mjs',
  '/src/ui/toast.mjs'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (url.pathname.startsWith('/__gw/')) return;
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  const isDocument = request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html');
  const isCode = isDocument || /\.(?:mjs|js|css|webmanifest)$/i.test(url.pathname);

  if (isCode) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached ?? Response.error()))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached);
      return cached ?? network;
    })
  );
});
