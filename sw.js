/**
 * Folio — Hardened Offline-First PWA Service Worker
 * Rule 4: NEVER intercepts cross-origin requests (ntfy.sh, GitHub API, Firebase, GitHub Releases, Google Drive).
 * Precaches all local static assets for 100% offline launch.
 */
const CACHE_NAME = 'sn-study-hub-v29';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './favicon.svg',
  './icon-192.png',
  './icon-512.png',
  './css/tokens.css?v=29',
  './css/app.css?v=29',
  './js/config.js',
  './js/constants.js',
  './js/icons.js',
  './js/security.js',
  './js/crypto.js',
  './js/storage.js',
  './js/state.js',
  './js/markdown.js',
  './js/items.js',
  './js/sync.js',
  './js/uploader.js',
  './js/ui/toast.js',
  './js/ui/sidebar.js',
  './js/ui/breadcrumbs.js',
  './js/ui/grid.js',
  './js/ui/viewer.js',
  './js/ui/playlist.js',
  './js/ui/palette.js',
  './js/ui/timer.js',
  './js/ui/modals.js',
  './js/main.js?v=29',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  // Rule 4: Strict same-origin scope — never intercept cross-origin APIs, SSE, or media
  if (url.origin !== self.location.origin) return;

  // Never serve stale videos-catalog.json from cache when online
  if (url.pathname.endsWith('/videos-catalog.json')) {
    event.respondWith(fetch(event.request, { cache: 'no-store' }).catch(() => caches.match(event.request)));
    return;
  }

  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
