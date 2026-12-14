// Tonfall service worker: makes the whole app work offline once it has been
// opened. The app shell is cached on install; everything else (songs, the
// course, views loaded on demand) is cached the first time it is fetched and
// in the background via the "precache" message from main.js.
// VERSION is rewritten by the build, so a new release replaces the old cache.
const VERSION = 'e64b9846b9';
const CACHE = `tonfall-${VERSION}`;
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'src/main.js', 'src/app.js', 'src/ui/base.css', 'assets/icon.svg', 'assets/icon-180.png', 'assets/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tonfall-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Fetch the rest of the app in the background, a few files at a time.
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type !== 'precache' || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const urls = data.urls.filter((u) => typeof u === 'string' && !u.includes('://'));
      for (let i = 0; i < urls.length; i += 6) {
        await Promise.all(
          urls.slice(i, i + 6).map(async (url) => {
            if (await cache.match(url)) return;
            try {
              const res = await fetch(url, { cache: 'no-cache' });
              if (res.ok) await cache.put(url, res);
            } catch {}
          }),
        );
      }
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Other sites (ListenBrainz, BitMidi) always go to the network.
  if (url.origin !== self.location.origin) return;

  // Pages: network first so a new version shows up, cache when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          const cache = await caches.open(CACHE);
          cache.put('index.html', res.clone());
          return res;
        } catch {
          return (await caches.match('index.html', { ignoreSearch: true })) || (await caches.match('./')) || Response.error();
        }
      })(),
    );
    return;
  }

  // Everything else: cache first, then network (and remember it).
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    })(),
  );
});

// A tap on a practice reminder opens (or focuses) the app.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = all.find((c) => 'focus' in c);
      if (open) return open.focus();
      return self.clients.openWindow('./#/');
    })(),
  );
});
