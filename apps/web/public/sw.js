/* OtoResim Studio — Hafif Çevrimdışı Güvenli Service Worker */
const CACHE_NAME = 'otoresim-shell-v1';
const SHELL_ASSETS = ['/', '/index.html', '/manifest.webmanifest'];

const BYPASS_PREFIXES = [
  '/api/',
  '/api',
  '/ws/',
  '/ws',
  '/@vite/',
  '/@react-refresh',
  '/src/',
  '/node_modules/',
];

function shouldBypassRequest(url) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return true;
  }
  if (url.origin !== self.location.origin) {
    return true;
  }
  return BYPASS_PREFIXES.some((prefix) => {
    if (prefix === '/api' || prefix === '/ws') {
      return url.pathname === prefix || url.pathname.startsWith(`${prefix}/`);
    }
    return url.pathname.startsWith(prefix);
  });
}

function isCacheableStaticRequest(request, url) {
  if (request.mode === 'navigate') {
    return true;
  }
  const dest = request.destination;
  if (['script', 'style', 'image', 'font', 'manifest', 'worker'].includes(dest)) {
    return true;
  }
  return /\.(?:js|mjs|css|svg|png|jpg|jpeg|webp|woff2?|wasm|webmanifest)$/i.test(url.pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await Promise.allSettled(
          SHELL_ASSETS.map((asset) =>
            cache.add(asset).catch(() => undefined)
          )
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('otoresim-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassRequest(url)) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => undefined);
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = (await caches.match(request)) || (await caches.match('/index.html')) || (await caches.match('/'));
          return cached || new Response('OtoResim çevrimdışı kabuk yüklenemedi.', { status: 503 });
        })
    );
    return;
  }

  if (!isCacheableStaticRequest(request, url)) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const networkFetch = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => undefined);
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || networkFetch;
    })
  );
});
