/* Caches the app shell only. No market data is ever fetched or cached. Bump VERSION after editing files. */
const VERSION = 'dtds-v1';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/styles.css', 'js/db.js', 'js/indicators.js', 'js/glossary.js', 'js/rules.js', 'js/app.js', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('dtds-') && n !== VERSION).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
