// Smart Self Progressive Web App Service Worker
// Cache Versioning: Bump version on deployment to invalidate obsolete assets
const CACHE_VERSION = 'v3';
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

// Static export routes to best-effort precache at install (Vercel static export)
// Cached individually so one 404 does not abort install.
// Inside the APK the SW is irrelevant because assets are local.
const ROUTE_DOCUMENTS = [
  '/',
  '/inventory',
  '/scan',
  '/purchases',
  '/members',
  '/counter',
  '/add-stock',
  '/deal-generator',
  '/portal',
  '/settings',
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
      (async () => {
        const cache = await caches.open(STATIC_CACHE);

        // Precache static assets. Best-effort: one missing icon must not abort
        // the whole install.
        await cache.addAll(PRECACHE_ASSETS).catch((err) => {
          console.warn('PWA precache warning:', err);
        });

        // Precache route documents individually and AWAIT them, so a cold
        // offline start on a deep route works on the very first launch after
        // install. One 404 must not abort the rest.
        await Promise.all(
          ROUTE_DOCUMENTS.map((route) =>
            cache.add(route).catch(() => {
              // Ignore individual route failures (host-specific 404s).
            })
          )
        );

        await self.skipWaiting();
      })()
    );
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
            // Offline fallback: exact match → cached pathname.html → cached '/'
            // In static export, routes resolve to .html files
            const cachedExact = await caches.match(request);
            if (cachedExact) return cachedExact;

            // Try .html extension (static export output)
            const htmlUrl = new URL(request.url);
            htmlUrl.pathname = htmlUrl.pathname.replace(/\/$/, '') + '.html';
            const cachedHtml = await caches.match(htmlUrl.pathname);
            if (cachedHtml) return cachedHtml;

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
