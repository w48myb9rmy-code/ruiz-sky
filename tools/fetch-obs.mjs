// RUIZ SKY — récupère les METAR (France et alentours) pour l'appli.
// Demandé à GitHub Actions toutes les 20 minutes ; en pratique GitHub ne le lance que quelques fois par jour.
// Depuis la v1.7.1, l'appli lit donc d'abord les METAR en direct (js/obs.js) ; ce fichier, publié sur la
// branche data-obs, sert de secours (et couvre aussi les pays voisins).
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';

const OUT = process.argv[2] || 'out';
mkdirSync(OUT, { recursive: true });
const URL_METAR = 'https://aviationweather.gov/api/data/metar?bbox=41.2,-5.6,51.3,9.8&format=json&hours=3';
const status = { generated: new Date().toISOString(), metar: null, errors: [] };
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

// Visibilité fournie en miles terrestres ("6+" = 6 miles ou plus)
function visMeters(v) {
  if (v == null) return null;
  const s = String(v).trim();
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return null;
  const m = Math.round(n * 1609.34);
  return s.endsWith('+') ? Math.max(m, 9999) : m;
}

function isoTime(m) {
  if (num(m.obsTime)) return new Date(m.obsTime * 1000).toISOString();
  const d = new Date(m.reportTime || m.receiptTime || NaN);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

try {
  const r = await fetch(URL_METAR, { headers: { 'User-Agent': 'ruiz-sky (github.com/w48myb9rmy-code/ruiz-sky)' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const arr = await r.json();
  if (!Array.isArray(arr)) throw new Error('réponse inattendue');
  const st = {};
  for (const m of arr) {
    const id = m.icaoId;
    const t = isoTime(m);
    if (!id || !t) continue;
    if (!st[id]) st[id] = { id, name: m.name || id, lat: num(m.lat), lon: num(m.lon), elev: num(m.elev), obs: [] };
    st[id].obs.push({ t, wdir: num(m.wdir), wspd: num(m.wspd), wgst: num(m.wgst), vis: visMeters(m.visib), temp: num(m.temp), dewp: num(m.dewp), raw: m.rawOb || '' });
  }
  const stations = Object.values(st).filter((s) => s.lat != null && s.lon != null);
  for (const s of stations) s.obs.sort((a, b) => (a.t < b.t ? 1 : -1)); // plus récent d'abord
  writeFileSync(`${OUT}/metar.json`, JSON.stringify({ generated: status.generated, source: 'aviationweather.gov', units: { wspd: 'kt', vis: 'm', temp: '°C' }, stations }));
  status.metar = { stations: stations.length, reports: arr.length };
} catch (e) {
  status.errors.push(`metar : ${e.message}`);
  status.metar = { kept: existsSync(`${OUT}/metar.json`) };
}
writeFileSync(`${OUT}/status.json`, JSON.stringify(status, null, 1));
console.log(JSON.stringify(status));
