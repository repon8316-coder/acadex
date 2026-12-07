/* ACADEX scanner service worker — bump VERSION on every release */
const VERSION = 'acx-scan-v4.0.0';
const ASSETS = ['index.html', 'app.js', 'omr-engine.js', 'templates.js', 'digit_model.json', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', '../logo.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;          // Google Sheet API etc. always network
  if (req.mode === 'navigate') {                                                // page: network first, offline -> cached index.html
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put('index.html', c)); return r; })
      .catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
});
