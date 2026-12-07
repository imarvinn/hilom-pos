const CACHE_NAME = 'hilom-pwa-v3';
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './experience.html',
  './rooms.html',
  './booking.html',
  './contact.html',
  './kitchen.html',
  './public-style.css',
  './pos-style.css',
  './pos-billing.js',
  './inventory.js',
  './reports.js',
  './auth-nav.js',
  './firebase-init.js',
  './hilom.png'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function isValidSameOriginGet(request) {
  if (request.method !== 'GET') return false;
  try {
    const url = new URL(request.url);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    if (url.hostname !== self.location.hostname) return false;
    if (url.pathname.includes('/../') || /\/%2e%2e\//i.test(url.pathname)) return false;
    if (url.pathname.startsWith('/api/')) return false;
    return true;
  } catch {
    return false;
  }
}

self.addEventListener('fetch', (e) => {
  // Let external domains (Firebase, Google, localhost QZ Tray) and POST /api/* pass through normally
  if (!isValidSameOriginGet(e.request)) return;

  e.respondWith(
    fetch(e.request)
      .then((response) => response)
      .catch(() =>
        caches.match(e.request).then((cachedResponse) => {
          if (cachedResponse) return cachedResponse;

          const acceptHeader = e.request.headers.get('accept') || '';
          if (acceptHeader.includes('text/html')) {
            return caches.match('./booking.html');
          }

          return new Response('Network unavailable and asset not cached.', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain' }
          });
        })
      )
  );
});