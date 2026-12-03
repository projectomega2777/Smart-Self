// Smart Self Progressive Web App Service Worker
// Cache Versioning: Bump version on deployment to invalidate obsolete assets
const CACHE_VERSION = 'v2';
const STATIC_CACHE = `smartself-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `smartself-runtime-${CACHE_VERSION}`;
const ALL_CACHES = [STATIC_CACHE, RUNTIME_CACHE];

// Immutable static public assets (icons and manifest only)
// Note: Never pre-cache HTML routes during install as chunk hashes vary across builds
const PRECACHE_ASSETS = [
  '/manifest.webmanifest',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
];

// Check if running in a local development environment
const isLocalhost = Boolean(
  self.location.hostname === 'localhost' ||
  self.location.hostname === '127.0.0.1' ||
  self.location.hostname === '[::1]' ||
  self.location.port === '3000' ||
  self.location.port === '3001'
);

// If accidentally registered on localhost/dev, self-unregister and clear caches immediately
if (isLocalhost) {
  self.addEventListener('install', () => {
    self.skipWaiting();
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches.keys()
        .then((cacheNames) => Promise.all(cacheNames.map((name) => caches.delete(name))))
        .then(() => self.registration.unregister())
        .then(() => self.clients.claim())
    );
  });

  // Never intercept any requests on localhost
  self.addEventListener('fetch', () => {
    // Pass-through to default browser network stack
  });
} else {
  // Production Service Worker lifecycle
  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches.open(STATIC_CACHE).then((cache) => {
        return cache.addAll(PRECACHE_ASSETS).catch((err) => {
          console.warn('PWA precache warning:', err);
        });
      })
    );
    self.skipWaiting();
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches.keys().then((cacheNames) => {
        return Promise.all(
          cacheNames.map((cacheName) => {
            if (!ALL_CACHES.includes(cacheName)) {
              return caches.delete(cacheName);
            }
          })
        );
      }).then(() => self.clients.claim())
    );
  });

  self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    // 1. Only intercept GET requests
    if (request.method !== 'GET') {
      return;
    }

    // 2. Ignore non-HTTP(S) schemes (e.g. chrome-extension://)
    if (!url.protocol.startsWith('http')) {
      return;
    }

    // 3. Bypass sensitive, dynamic, or API endpoints:
    // - Supabase auth / REST endpoints
    // - Local API routes (/api/*)
    // - Next.js development HMR / hot updates
    if (
      url.hostname.includes('supabase.co') ||
      url.pathname.startsWith('/api/') ||
      url.pathname.includes('/_next/webpack-hmr') ||
      url.pathname.includes('.hot-update.')
    ) {
      return;
    }

    // 4. Navigation Requests (HTML Pages): Network-First with offline cache fallback
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const responseToCache = networkResponse.clone();
              caches.open(RUNTIME_CACHE).then((cache) => {
                cache.put(request, responseToCache);
              });
            }
            return networkResponse;
          })
          .catch(async () => {
            // Offline fallback: try exact route match in runtime cache, then fall back to cached '/'
            const cachedPage = await caches.match(request);
            if (cachedPage) return cachedPage;
            const fallbackHome = await caches.match('/');
            if (fallbackHome) return fallbackHome;
            return new Response('Offline - Smart Self is unavailable', {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'text/plain' },
            });
          })
      );
      return;
    }

    // 5. Next.js Static Chunks (/_next/static/*):
    // In production with static export, chunk files have immutable hashes.
    // Use stale-while-revalidate or cache-first for hashed static assets,
    // BUT NEVER cache 404s or error responses!
    if (url.pathname.startsWith('/_next/static/')) {
      event.respondWith(
        caches.match(request).then((cachedResponse) => {
          if (cachedResponse) {
            return cachedResponse;
          }

          return fetch(request).then((networkResponse) => {
            // Only cache successful 200 responses. Never cache 404s!
            if (networkResponse && networkResponse.status === 200) {
              const responseToCache = networkResponse.clone();
              caches.open(STATIC_CACHE).then((cache) => {
                cache.put(request, responseToCache);
              });
            }
            return networkResponse;
          });
        })
      );
      return;
    }

    // 6. Generic Assets (Images, Icons, Fonts, Manifest): Cache-first with network fallback
    if (
      url.pathname.startsWith('/icons/') ||
      url.pathname.startsWith('/images/') ||
      url.pathname.endsWith('.svg') ||
      url.pathname.endsWith('.png') ||
      url.pathname.endsWith('.webmanifest')
    ) {
      event.respondWith(
        caches.match(request).then((cachedResponse) => {
          if (cachedResponse) {
            return cachedResponse;
          }

          return fetch(request).then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const responseToCache = networkResponse.clone();
              caches.open(STATIC_CACHE).then((cache) => {
                cache.put(request, responseToCache);
              });
            }
            return networkResponse;
          });
        })
      );
      return;
    }

    // Default: pass through to network
  });
}
