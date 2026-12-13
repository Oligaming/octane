const CACHE_NAME = 'octane-pwa-v4';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './fonts/inter-latin.woff2',
  './fonts/inter-latin-ext.woff2',
  './fonts/jetbrains-mono-latin.woff2',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './js/app.js',
  './js/api.js',
  './js/engine.js',
  './js/state.js',
  './js/services.js',
  './js/hours.js',
  './js/normalizer.js',
  './js/worker.js',
  './js/autocomplete.js',
  './js/ui.js',
  './js/views/around.js',
  './js/views/route.js',
  './js/views/map.js',
  './js/views/vehicle.js',
  './js/views/sheet.js',
  './data/station_brands.tsv',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Flux temps réel & tuiles cartographiques passent directement par le réseau
  if (url.origin !== self.location.origin) return;

  // O18 : Réseau d'abord pour index.html (navigation) afin de servir la dernière version immédiatement en ligne
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', clone));
          }
          return res;
        })
        .catch(() => caches.open(CACHE_NAME).then((c) => c.match('./index.html')))
    );
    return;
  }

  // Modules & assets locaux : cache instantané avec revalidation en arrière-plan
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    )
  );
});
