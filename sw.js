const CACHE_NAME = 'edar-mantenimiento-v12';
const APP_SHELL = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL.map(u => new Request(u, { cache: 'reload' }))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Primero la red (siempre la versión más reciente) y, si no hay conexión o tarda
// más de 4 segundos, la copia guardada. Solo archivos de nuestro propio origen;
// Firebase y los CDN externos van siempre directos a la red.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.method !== 'GET') return;

  const red = fetch(event.request.url, { cache: 'no-cache' });
  red.then(resp => {
    if (resp && resp.ok) {
      const copia = resp.clone();
      caches.open(CACHE_NAME).then(c => c.put(event.request, copia)).catch(() => {});
    }
  }).catch(() => {});

  const limite = new Promise((_, rechazar) => setTimeout(rechazar, 4000));
  event.respondWith(
    Promise.race([red.then(r => r.clone()), limite])
      .catch(() => caches.match(event.request)
        .then(r => r || (event.request.mode === 'navigate' ? caches.match('./index.html') : null))
        .then(r => r || red.then(x => x.clone())))
  );
});
