// RUIZ SKY — service worker : garde l'appli sur le téléphone pour l'ouvrir sans réseau.
// Les prévisions ne passent pas par ici : elles vont toujours chercher le réseau,
// et l'appli garde elle-même la dernière prévision de chaque lieu.
const VERSION = '1.5.0';
const CACHE = `ruizsky-${VERSION}`;
const SHELL = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/airdata.js',
  './js/airspace.js',
  './js/airui.js',
  './js/config.js',
  './js/grid.js',
  './js/map.js',
  './js/nav.js',
  './js/navmap.js',
  './js/flight.js',
  './js/flightui.js',
  './js/meteo.js',
  './js/net.js',
  './js/quota.js',
  './js/prevol.js',
  './js/obs.js',
  './js/obsui.js',
  './js/store.js',
  './js/sun.js',
  './js/thermal.js',
  './js/ui.js',
  './js/units.js',
  './js/util.js',
  './js/verdict.js',
  './js/wind.js',
  './js/windgram.js',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // Seules les anciennes versions de l'appli sont effacées (ruizsky-0.3.0…), pas les données (ruizsky-data)
      .then((keys) => Promise.all(keys.filter((k) => /^ruizsky-\d/.test(k) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // météo : toujours en direct
  if (req.mode === 'navigate') {
    // Page : réseau d'abord (pour avoir la dernière version), sinon la copie gardée
    event.respondWith(
      fetch(req).catch(() => caches.match('./index.html', { ignoreSearch: true })),
    );
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)),
  );
});
