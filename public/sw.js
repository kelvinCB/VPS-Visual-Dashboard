/*
  Basic Service Worker
  - Enables installability on Chrome/Android when combined with the web manifest.
  - Network-first for static assets, so deploys reach installed apps.
    The cached copy is only used when the server is slow or unavailable.
*/

const CACHE_NAME = 'kelvin-bpsc-v2';
const NETWORK_TIMEOUT_MS = 5000;
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-maskable.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API responses (they are dynamic).
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(request));
    return;
  }

  event.respondWith(networkFirst(event));
});

function networkFirst(event) {
  const { request } = event;

  const network = fetch(request).then((response) => {
    if (response.ok) {
      const clone = response.clone();
      event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)));
    }
    return response;
  });
  event.waitUntil(network.catch(() => {}));

  return caches.match(request).then((cached) => {
    if (!cached) return network;

    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(cached), NETWORK_TIMEOUT_MS);
    });
    // A 5xx (e.g. nginx 502 while the app is down) also falls back to the cache.
    const fresh = network.then(
      (response) => (response.status >= 500 ? cached : response),
      () => cached
    );

    return Promise.race([fresh, timeout]).finally(() => clearTimeout(timer));
  });
}
