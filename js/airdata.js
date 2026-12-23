// RUIZ SKY — téléchargement des espaces aériens et aérodromes (lot 5)
// Gardés sur le téléphone (stockage de l'appli) pour fonctionner sans réseau.
import { AIR } from './config.js';

const CACHE = 'ruizsky-data';
const KEYS = { zones: './__espaces.json', airports: './__aerodromes.json' };

async function readCache(key) {
  try {
    const c = await caches.open(CACHE);
    const r = await c.match(key);
    if (!r) return null;
    return { data: await r.json(), at: Number(r.headers.get('x-ruizsky-at')) || 0 };
  } catch (e) {
    return null;
  }
}

async function writeCache(key, data, at) {
  try {
    const c = await caches.open(CACHE);
    await c.put(key, new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json', 'x-ruizsky-at': String(at) } }));
  } catch (e) { /* stockage impossible : on garde en mémoire */ }
}

async function download(url, timeout = 25000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`erreur ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

// Données gardées d'abord (affichage immédiat), puis réseau si elles ont plus de refreshHours.
// Retour : { zones, airports, at, error } ; zones / airports : contenu des fichiers ou null.
export async function loadAirData({ force = false, onCached = null } = {}) {
  const [cz, ca] = await Promise.all([readCache(KEYS.zones), readCache(KEYS.airports)]);
  const cached = { zones: cz && cz.data, airports: ca && ca.data, at: cz ? cz.at : 0, error: null };
  if (onCached && cached.zones) onCached(cached);
  const fresh = cz && Date.now() - cz.at < AIR.refreshHours * 3600e3;
  if (fresh && !force) return cached;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ...cached, error: 'pas de réseau' };
  try {
    const [zones, airports] = await Promise.all([download(AIR.zonesUrl), download(AIR.airportsUrl).catch(() => null)]);
    if (!zones || !Array.isArray(zones.zones)) throw new Error('fichier illisible');
    const at = Date.now();
    await writeCache(KEYS.zones, zones, at);
    const aptOk = !!airports && Array.isArray(airports.airports);
    if (aptOk) await writeCache(KEYS.airports, airports, at);
    return { zones, airports: aptOk ? airports : cached.airports, at, error: null };
  } catch (e) {
    const msg = e && e.name === 'AbortError' ? 'délai dépassé' : String((e && e.message) || e);
    return { ...cached, error: /fetch|network|load failed/i.test(msg) ? 'pas de réponse' : msg };
  }
}
