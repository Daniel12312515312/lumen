// Cache-first service worker: opens instantly, even offline. Updates arrive with each release (see CACHE).
const CACHE = 'lumen-v41';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'css/liquid-glass.css',
  'js/main.js', 'js/util.js', 'js/auth.js', 'js/client.js', 'js/spotify.js', 'js/mock.js', 'js/normalize.js',
  'js/player.js', 'js/background.js', 'js/lyrics.js', 'js/nowplaying.js', 'js/views.js', 'js/rows.js',
  'js/sheets.js', 'js/ui.js', 'js/nav.js', 'js/lib.js', 'js/install.js', 'js/pins.js', 'js/stats.js', 'js/sleeptimer.js', 'js/history.js', 'js/queue.js', 'js/swipe.js', 'js/handoff.js', 'js/recap.js',
  'js/version.js', 'js/glass.js', 'js/liquid-glass.js', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      // each file is fetched with this release's name in the query, so GitHub's CDN can't hand back an older copy
      // (it caches for ~10 min); it is stored under its plain address
      .then(c => Promise.all(SHELL.map(u => fetch(`${u}${u.includes('?') ? '&' : '?'}v=${CACHE}`, { cache: 'reload' })
        .then(res => { if (!res.ok) throw new Error(`${u}: ${res.status}`); return c.put(u, res); }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // The app starts straight from the cache (no network round trips for ~30 files). A new release
  // changes CACHE above, which installs a fresh copy and makes the page reload once.
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match('index.html'))),
  );
});
