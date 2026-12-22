/* Offline support: app files cached on first visit; pages are fetched fresh when online. */
const VERSION = 'omr-v1.1.0';
const FILES = ['index.html', 'manifest.webmanifest', 'app.css', 'app.js', 'db.js', 'export.js', 'scanner.js', 'worker.js', 'omr-engine.js', 'template.js', 'digit_model.json', 'xlsx.full.min.js', 'jspdf.umd.min.js', 'html2canvas.min.js', 'nsb-400.woff2', 'nsb-600.woff2', 'nsb-700.woff2', 'icon-192.png', 'icon-512.png', 'maskable-512.png', 'OMR_BH-OMR30-V1_23x11cm.pdf'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch('index.html', { cache: 'no-store' }).then(r => { if (r.ok) { const cp = r.clone(); caches.open(VERSION).then(c => c.put('index.html', cp)); } return r; }).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok && new URL(e.request.url).origin === location.origin) { const cp = res.clone(); caches.open(VERSION).then(c => c.put(e.request, cp)); }
    return res;
  })));
});
