// RUIZ SKY — service worker : garde l'appli sur le téléphone pour l'ouvrir sans réseau.
// Les prévisions ne passent pas par ici : elles vont toujours chercher le réseau,
// et l'appli garde elle-même la dernière prévision de chaque lieu.
const VERSION = '1.8.4';
const CACHE = `ruizsky-${VERSION}`;
const SHELL = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/airdata.js',
  './js/airspace.js',
  './js/airui.js',
  './js/apercu.js',
  './js/caissons.js',
  './js/config.js',
  './js/coupenav.js',
  './js/flight.js',
  './js/flightui.js',
  './js/flux.js',
  './js/fond.js',
  './js/formes.js',
  './js/grid.js',
  './js/map.js',
  './js/meteo.js',
  './js/nav.js',
  './js/navmap.js',
  './js/net.js',
  './js/obs.js',
  './js/obsui.js',
  './js/phrases.js',
  './js/prevision.js',
  './js/prevol.js',
  './js/quota.js',
  './js/reperes.js',
  './js/ruban.js',
  './js/scene.js',
  './js/scenejour.js',
  './js/store.js',
  './js/sun.js',
  './js/teintes.js',
  './js/thermal.js',
  './js/tuiles.js',
  './js/ui.js',
  './js/units.js',
  './js/util.js',
  './js/verdict.js',
  './js/vueprev.js',
  './js/vuewg.js',
  './js/wgscene.js',
  './js/wind.js',
  './js/windgram.js',
  './js/zonescarte.js',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './vendor/b612/b612-400.woff2',
  './vendor/b612/b612-700.woff2',
  './img/aile.svg',
  './img/apprendre.webp',
  './img/attente.svg',
  './img/pilote.svg',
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
      // Première installation : rien à attendre. Mise à jour : la nouvelle version, entièrement gardée,
      // attend que l'appli le demande (bouton « Recharger ») ou qu'elle soit fermée puis rouverte. Elle ne
      // change donc jamais les fichiers sous une page déjà ouverte (un vol en cours, par exemple).
      .then(() => (self.registration.active ? caches.keys() : null))
      .then((keys) => {
        // Une appli encore en version 1.5 ou plus ancienne ne sait pas demander la mise en service, mais
        // elle affiche son bandeau « Recharger » dès que la nouvelle version prend la main : on la prend.
        if (!keys || keys.some((k) => /^ruizsky-(0|1\.[0-5])\./.test(k))) return self.skipWaiting();
        return undefined;
      }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // Seules les anciennes versions de l'appli sont effacées (ruizsky-0.3.0…), pas les données (ruizsky-data)
      .then((keys) => Promise.all(keys.filter((k) => /^ruizsky-\d/.test(k) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// La page et son code viennent toujours de la copie gardée AVEC cette version : jamais une page récente
// avec un ancien code (ou l'inverse), qui pouvait bloquer l'appli à la première ouverture après une mise
// à jour. Une nouvelle version arrive par la mise à jour de ce service worker : il garde tous les
// fichiers d'un coup, puis l'appli propose de recharger.
const SCOPE = new URL('./', self.location).pathname;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // météo : toujours en direct
  if (req.mode === 'navigate') {
    // Autres pages du site (autocontrôle) : réseau
    if (url.pathname !== SCOPE && url.pathname !== `${SCOPE}index.html`) return;
    event.respondWith(
      caches.open(CACHE)
        .then((c) => c.match('./index.html'))
        .then((hit) => hit || fetch(req))
        .catch(() => fetch(req)),
    );
    return;
  }
  event.respondWith((async () => {
    // L'autocontrôle compare l'appli publiée à l'API : il prend toujours ses fichiers sur le réseau
    try {
      const client = event.clientId ? await self.clients.get(event.clientId) : null;
      if (client && /selftest\.html/.test(client.url)) return await fetch(req);
    } catch (e) { /* hors ligne : copie gardée ci-dessous */ }
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || fetch(req);
  })());
});
