const CACHE_NAME = 'octane-pwa-v6';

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
  './js/icons.js',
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
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL.map((url) =>
            // Contourne le cache HTTP max-age=600 de GitHub Pages pour garantir un lot 100% frais et atomique
            fetch(new Request(url, { cache: 'reload' })).then((res) => {
              if (!res.ok) throw new Error(`Échec pré-cache ${url} (${res.status})`);
              return cache.put(url, res);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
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

  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match('./index.html').then((cached) =>
          cached || fetch(new Request('./index.html', { cache: 'no-cache' }))
        )
      )
    );
    return;
  }

  // Sert la version atomique pré-cachée de CACHE_NAME (ignoreSearch supporte ?v=...)
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req, { ignoreSearch: true }).then((cached) => {
        if (cached) return cached;
        return fetch(req, { cache: 'no-cache' });
      })
    )
  );
});
