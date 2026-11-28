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
// Bump VERSION on each deploy you want to treat as an "update" (the install/
// activate lifecycle + the client's updatefound event drive the in-app
// "Update available" prompt). The cache name is derived from it so old caches
// are cleaned on activate.
const VERSION = 'pgpass-v2';
const STATIC_CACHE = `${VERSION}-static`;
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', (event) => {
  // Pre-cache the offline page, but NEVER let its failure abort the whole SW
  // install (addAll is all-or-nothing and would reject on a transient fetch
  // error, leaving the app with no service worker at all). Best-effort instead.
  //
  // NOTE: we DON'T call skipWaiting() here. On an UPDATE the new SW stays in
  // "waiting" so the page can show an "Update available" prompt; it only
  // activates when the user taps Update (which posts SKIP_WAITING below). On the
  // VERY FIRST install there's no previous SW to wait behind, so it activates
  // immediately and the page simply becomes controlled (the client does NOT
  // reload on first control — only on a real update swap).
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.add(OFFLINE_URL).catch(() => {})));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Periodic Background Sync (Android + installed PWA only, best-effort). The
// browser wakes the SW on its own schedule — we re-fetch the app shell so the
// cache + a freshness check are warm, and ping any open client to re-check for a
// new SW version. On iOS / unsupported browsers this event simply never fires;
// the foreground hourly check + network-first HTML remain the reliable path.
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'pgpass-update') {
    event.waitUntil(
      (async () => {
        // Warm the offline page (cheap) and nudge any open tab to check for an update.
        try {
          const cache = await caches.open(STATIC_CACHE);
          await cache.add(OFFLINE_URL).catch(() => {});
        } catch {
          /* ignore */
        }
        const clients = await self.clients.matchAll({ includeUncontrolled: true });
        for (const client of clients) client.postMessage({ type: 'CHECK_FOR_UPDATE' });
      })()
    );
  }
});

// The page posts {type:'SKIP_WAITING'} when the user taps "Update" — activate
// the waiting SW immediately, then the page reloads to pick up the new version.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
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
