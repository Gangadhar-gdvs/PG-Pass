/* PGPass service worker — makes the app installable and gives a graceful
 * offline experience, WITHOUT ever caching sensitive or dynamic data.
 *
 * Strategy (deliberately conservative — correctness over aggressive caching):
 *  - API calls, auth/session, the admin console, and resident portal pages are
 *    NEVER cached or intercepted — they always hit the network so data/auth stay
 *    fresh and private.
 *  - Next.js build assets (/_next/static/*, which are content-hashed and
 *    immutable) use cache-first — fast repeat loads, safe because the filename
 *    changes on every deploy.
 *  - Navigations use network-first with an offline fallback page, so you always
 *    get live content when online and a friendly screen when offline.
 */
const VERSION = 'pgpass-v1';
const STATIC_CACHE = `${VERSION}-static`;
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', (event) => {
  // Pre-cache the offline page, but NEVER let its failure abort the whole SW
  // install (addAll is all-or-nothing and would reject on a transient fetch
  // error, leaving the app with no service worker at all). Best-effort instead.
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.add(OFFLINE_URL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isNeverCache(url) {
  const p = url.pathname;
  return (
    p.startsWith('/api/') ||
    p.startsWith('/admin') ||
    p.startsWith('/portal/') ||
    p.startsWith('/t/') ||
    p.startsWith('/resident/login') ||
    p.startsWith('/login')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Only handle GET; never touch POST/PUT/etc. (mutations, uploads).
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Only same-origin; let cross-origin (Firebase, B2, Google) go straight to network.
  if (url.origin !== self.location.origin) return;
  if (isNeverCache(url)) return;

  // Immutable, content-hashed build assets → cache-first.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const res = await fetch(request);
        if (res.ok) cache.put(request, res.clone());
        return res;
      })
    );
    return;
  }

  // Page navigations → network-first, offline fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(STATIC_CACHE);
        return (await cache.match(OFFLINE_URL)) || Response.error();
      })
    );
    return;
  }
});
