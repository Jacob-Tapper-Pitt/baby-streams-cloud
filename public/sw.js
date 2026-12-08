// public/sw.js — the installed app shell (spec 6.3).
//
// Pages: network first (so updates arrive immediately), falling back to the
// cached copy when the address can't be reached — the app then opens and
// explains what's wrong instead of showing a browser error page.
// Scripts, styles, icons: served from cache and refreshed in the background.
// Never cached: API calls, the live connection, video, subtitles, uploads.

const VERSION = 'bs-shell-3.0.0-b3';
const SHELL = [
  '/', '/index.html', '/player.html', '/check.html', '/status.html',
  '/css/base.css', '/css/player.css', '/css/home.css', '/css/check.css', '/css/status.css',
  '/js/sync-core.js', '/js/quality-core.js', '/js/qr.js', '/js/art.js', '/js/call.js', '/js/uploads.js', '/js/lang-prefs.js', '/js/i18n.js', '/js/compat.js', '/js/subtitle-core.js', '/js/subtitles.js', '/js/player.js', '/js/home.js', '/js/check.js', '/js/status.js',
  '/socket.io/socket.io.js',
  '/icon.svg', '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
];
const NEVER = [/^\/api\//, /^\/media\//, /^\/link\//, /^\/live\//, /^\/socket\.io\/(?!socket\.io\.js$)/];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    // One missing file must not prevent installation.
    await Promise.all(SHELL.map((path) => cache.add(new Request(path, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== VERSION) await caches.delete(key);
    await self.clients.claim();
  })());
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER.some((re) => re.test(url.pathname))) return;
  if (req.headers.get('range')) return;

  // Cache by path only: a room link's query string must not create a new entry.
  const key = new Request(url.pathname === '/' ? '/index.html' : url.pathname);

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(VERSION);
      try {
        const res = await withTimeout(fetch(req), 6000);
        if (res.ok) cache.put(key, res.clone());
        return res;
      } catch {
        return (await cache.match(key)) || (await cache.match('/player.html')) || Response.error();
      }
    })());
    return;
  }

  // Code and styles: network first, cache only when the server can't be
  // reached. Serving the cached copy first meant that after an update the
  // pages ran the PREVIOUS version's code against the new server (found in
  // the audit) (D-84). They're small and revalidate with a cheap 304.
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const res = await withTimeout(fetch(req), 4000);
      if (res.ok) cache.put(key, res.clone());
      return res;
    } catch {
      return (await cache.match(key)) || Response.error();
    }
  })());
});
