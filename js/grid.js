// RUIZ SKY — vents de la carte (lot 4, revu en v1.3.0)
// Fonctions sans affichage (testées hors navigateur).
// Chaque flèche de la carte est un point de la maille du modèle : rien n'est inventé entre deux points.
// Plus on zoome, plus on montre de points, jusqu'à la maille d'AROME (0,025°) ; au sol et à 100 m,
// AROME HD (0,01°) prend le relais quand le zoom est assez serré pour qu'il apporte plus de points.
// Les points sont repérés par leurs indices sur la maille (i, j) : un point chargé à un zoom sert
// encore aux autres zooms, et n'est jamais redemandé tant qu'il est frais.
import { MAP, API_FORECAST } from './config.js';
import { toUV, interpolateProfile } from './wind.js';
import { ORANGE_RATIO } from './verdict.js';
import { isNum } from './util.js';

const KM_PER_DEG = 111.32;
const fix4 = (v) => +v.toFixed(4);

export const lattice = (key) => MAP.lattices[key] || null;

// Pixels par degré au zoom z (projection de la carte), à la latitude lat
export function pxPerDeg(zoom, lat) {
  const lon = (256 * 2 ** zoom) / 360;
  return { lon, lat: lon / Math.cos((lat * Math.PI) / 180) };
}

// Pas sur la maille (1, 2, 4… mailles) pour que deux points voisins soient à minPx au moins à l'écran
export function strideFor(cell, zoom, lat, minPx = MAP.field.minPx, axis = 'lon') {
  const px = pxPerDeg(zoom, lat)[axis] * cell;
  let s = 1;
  while (px * s < minPx && s < 4096) s *= 2;
  return s;
}

// Maille et pas à montrer : si en latitude (lignes), sj en longitude (colonnes). null : zoom trop large.
// hdOk : AROME HD a des valeurs à l'heure choisie (il s'arrête plus tôt qu'AROME).
export function chooseLattice(zoom, lat, h, { hdOk = true } = {}) {
  const F = MAP.field;
  if (!isNum(zoom) || zoom < F.minZoom) return null;
  const A = MAP.lattices.arome;
  const HD = MAP.lattices.aromehd;
  const pick = (L) => ({ key: L.key, si: strideFor(L.cell, zoom, lat, F.minPxY, 'lat'), sj: strideFor(L.cell, zoom, lat, F.minPx, 'lon') });
  const a = pick(A);
  // AROME HD quand AROME est déjà à sa maille et que les points sont loin l'un de l'autre à l'écran
  if (hdOk && h <= HD.maxH && a.si === 1 && a.sj === 1 && pxPerDeg(zoom, lat).lon * A.cell >= 2 * F.minPx) return pick(HD);
  return a;
}

// Écarts réels entre deux points voisins (km) : nord-sud et est-ouest
export function spacingKm(key, si, sj = si, lat = 46) {
  const c = lattice(key).cell * KM_PER_DEG;
  return { ns: c * si, ew: c * sj * Math.cos((lat * Math.PI) / 180) };
}

// « 2,8 km » ou « 1,9 à 2,8 km »
export function spacingText(key, si, sj, lat) {
  const { ns, ew } = spacingKm(key, si, sj, lat);
  const f = (v) => (v < 10 ? (Math.round(v * 10) / 10).toString().replace('.', ',') : String(Math.round(v)));
  const lo = Math.min(ns, ew);
  const hi = Math.max(ns, ew);
  return hi / lo < 1.15 ? `${f(hi)} km` : `${f(lo)} à ${f(hi)} km`;
}

// Rectangle agrandi d'une part de sa taille de chaque côté
export function expandBounds(b, f) {
  const dLat = (b.north - b.south) * f;
  const dLon = (b.east - b.west) * f;
  return { south: b.south - dLat, north: b.north + dLat, west: b.west - dLon, east: b.east + dLon };
}

// Points de la maille dans un rectangle { south, west, north, east }, du centre vers les bords.
// Pas si (lignes) et sj (colonnes). Trop de points (grand écran) : on espace davantage.
// Retour : { si, sj, points }.
export function latticePoints(key, si, sj, b, maxPoints = MAP.field.maxView) {
  const L = lattice(key);
  let a1 = si;
  let a2 = sj;
  for (;;) {
    const sLat = L.cell * a1;
    const sLon = L.cell * a2;
    const i0 = Math.ceil(b.south / sLat - 1e-9);
    const i1 = Math.floor(b.north / sLat + 1e-9);
    const j0 = Math.ceil(b.west / sLon - 1e-9);
    const j1 = Math.floor(b.east / sLon + 1e-9);
    const n = Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1);
    if (n > maxPoints && a1 < 4096) { a1 *= 2; a2 *= 2; continue; }
    const cLat = (b.south + b.north) / 2;
    const cLon = (b.west + b.east) / 2;
    const k = Math.cos((cLat * Math.PI) / 180);
    const pts = [];
    for (let a = i0; a <= i1; a++) {
      for (let c = j0; c <= j1; c++) {
        const i = a * a1;
        const j = c * a2;
        const lat = fix4(i * L.cell);
        const lon = fix4(j * L.cell);
        pts.push({ key: `${key}:${i}:${j}`, lattice: key, i, j, lat, lon, d: (lat - cLat) ** 2 + ((lon - cLon) * k) ** 2 });
      }
    }
    pts.sort((p, q) => p.d - q.d);
    return { si: a1, sj: a2, points: pts.map(({ d, ...p }) => p) };
  }
}

export function fieldVars(key) {
  const L = lattice(key);
  const v = [];
  for (const h of L.windHeights) v.push(`wind_speed_${h}m`, `wind_direction_${h}m`);
  for (const p of L.pressure) v.push(`wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`);
  return [...v, ...MAP.extra];
}

// Coût d'une demande pour Open-Meteo : chaque point compte, et 10 variables font un appel
export const fieldWeight = (key, n) => n * Math.max(1, fieldVars(key).length / 10);

// Une seule demande pour tout un lot de points (l'API accepte une liste de coordonnées)
export function buildFieldUrl(key, points) {
  const L = lattice(key);
  const p = new URLSearchParams({
    latitude: points.map((x) => x.lat.toFixed(4)).join(','),
    longitude: points.map((x) => x.lon.toFixed(4)).join(','),
    hourly: fieldVars(key).join(','),
    models: L.api,
    timezone: 'auto',
    forecast_hours: String(MAP.field.hours),
    wind_speed_unit: 'kmh',
  });
  return `${API_FORECAST}?${p}`;
}

// Points compacts : une série par variable (Float32Array, NaN = pas de valeur), heures partagées
// par les points d'un même lot. Retour : un point par réponse lisible.
export function parseFieldBatch(key, json, points, at = Date.now()) {
  const arr = Array.isArray(json) ? json : [json];
  if (arr.length !== points.length) throw new Error('réponse incomplète');
  const vars = fieldVars(key);
  const out = [];
  let times = null;
  let idx = null;
  points.forEach((p, n) => {
    const j = arr[n];
    const H = j && j.hourly;
    if (!H || !Array.isArray(H.time) || !H.time.length) return;
    if (!times || times.length !== H.time.length || times[0] !== H.time[0]) {
      times = H.time.slice();
      idx = new Map(times.map((t, k) => [t, k]));
    }
    const S = {};
    for (const v of vars) {
      const a = Array.isArray(H[v]) ? H[v] : [];
      const f = new Float32Array(times.length);
      for (let k = 0; k < times.length; k++) f[k] = isNum(a[k]) ? a[k] : NaN;
      S[v] = f;
    }
    out.push({
      key: p.key, lattice: key, i: p.i, j: p.j, lat: p.lat, lon: p.lon,
      glat: isNum(j.latitude) ? j.latitude : p.lat, glon: isNum(j.longitude) ? j.longitude : p.lon,
      elev: isNum(j.elevation) ? j.elevation : 0, tz: j.timezone || null, off: j.utc_offset_seconds || 0,
      times, idx, S, at,
    });
  });
  return out;
}

const val = (rec, v, k) => {
  const a = rec.S[v];
  const x = a ? a[k] : NaN;
  return Number.isFinite(x) ? x : null;
};

// Niveaux de vent d'une heure (même règle que les tableaux : un niveau de pression trop proche
// des niveaux « sol », ou sous le sol, est ignoré ; deux niveaux à moins d'un mètre n'en font qu'un)
export function levelsAt(rec, k) {
  const L = lattice(rec.lattice);
  const lv = [];
  const maxNS = Math.max(0, ...L.windHeights);
  for (const z of L.windHeights) {
    const s = val(rec, `wind_speed_${z}m`, k);
    const d = val(rec, `wind_direction_${z}m`, k);
    if (s != null && d != null) lv.push({ h: z, ...toUV(s, d), src: 'sol' });
  }
  for (const p of L.pressure) {
    const g = val(rec, `geopotential_height_${p}hPa`, k);
    if (g == null) continue;
    const agl = g - rec.elev;
    if (agl <= maxNS + 25) continue;
    const s = val(rec, `wind_speed_${p}hPa`, k);
    const d = val(rec, `wind_direction_${p}hPa`, k);
    if (s != null && d != null) lv.push({ h: agl, ...toUV(s, d), src: `${p} hPa`, p });
  }
  lv.sort((a, b) => a.h - b.h);
  const out = [];
  for (const x of lv) if (!out.length || Math.abs(x.h - out[out.length - 1].h) > 1) out.push(x);
  return out;
}

// Le point a-t-il un vent au sol calculé à l'heure t ?
export function hasWindAt(rec, t) {
  const k = rec && rec.idx.get(t);
  return k != null && val(rec, 'wind_speed_10m', k) != null;
}

// Vent prévu à un point, à l'heure t et à h mètres au-dessus du sol.
// null si le modèle ne calcule pas cette hauteur (aucune extrapolation).
export function windAt(rec, t, h) {
  if (!rec) return null;
  const k = rec.idx.get(t);
  if (k == null) return null;
  const r = interpolateProfile(levelsAt(rec, k), h);
  return r ? { speed: r.speed, dir: r.dir, exact: r.exact } : null;
}

// Valeurs « au sol » à l'heure t (rafales prudentes : jamais sous le vent moyen)
export function surfaceAt(rec, t) {
  if (!rec) return null;
  const k = rec.idx.get(t);
  if (k == null) return null;
  const w = val(rec, 'wind_speed_10m', k);
  const g0 = val(rec, 'wind_gusts_10m', k);
  const g = g0 != null ? Math.max(g0, w != null ? w : g0) : null;
  return { wind: w, gust: g, precip: val(rec, 'precipitation', k), clow: val(rec, 'cloud_cover_low', k) };
}

// Heures où au moins un point a un vent calculé (triées)
export function recordTimes(recs) {
  const set = new Set();
  for (const r of recs) r.times.forEach((t, k) => { if (Number.isFinite(r.S.wind_speed_10m[k])) set.add(t); });
  return [...set].sort();
}

// Le point le plus proche d'une position, parmi ceux qui répondent à keep(point)
export function nearestRecord(recs, lat, lon, keep = () => true) {
  let best = null;
  let bestD = Infinity;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (const p of recs) {
    if (!keep(p)) continue;
    const dy = p.lat - lat;
    const dx = (p.lon - lon) * cosLat;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = p; }
  }
  return best ? { rec: best, km: Math.sqrt(bestD) * KM_PER_DEG } : null;
}

// Comparaison avec les limites du pilote : 0 dans les limites, 1 proche (≥ 80 %), 2 au-delà.
// Au sol : vent moyen et rafales ; en l'air : limite « vent en l'air ».
export function limitLevel(limits, h, speed, gust) {
  if (!limits || !isNum(speed)) return null;
  if (h <= 10) {
    const g = isNum(gust) ? Math.max(gust, speed) : null;
    if (speed > limits.wind || (isNum(g) && g > limits.gust)) return 2;
    if (speed >= ORANGE_RATIO * limits.wind || (isNum(g) && g >= ORANGE_RATIO * limits.gust)) return 1;
    return 0;
  }
  if (speed > limits.aloft) return 2;
  if (speed >= ORANGE_RATIO * limits.aloft) return 1;
  return 0;
}

// ------------------------------------------------------------ quotas d'Open-Meteo
// Budget glissant : combien d'appels la carte peut encore faire dans la minute et dans l'heure.
// log : [{ t, w }] (gardé sur le téléphone, pour qu'un rechargement de l'appli ne le remette pas à zéro)
export function createBudget(perMin, perHour, log = []) {
  const L = Array.isArray(log) ? log.filter((x) => x && isNum(x.t) && isNum(x.w)) : [];
  const prune = (now) => { while (L.length && now - L[0].t >= 3600e3) L.shift(); };
  const waitFor = (entries, used, w, cap, span, now) => {
    if (used + w <= cap) return 0;
    let freed = 0;
    for (const x of entries) {
      freed += x.w;
      if (used - freed + w <= cap) return x.t + span - now;
    }
    return span;
  };
  return {
    // délai (ms) avant de pouvoir dépenser w appels
    wait(w, now = Date.now()) {
      prune(now);
      const minute = L.filter((x) => now - x.t < 60e3);
      const usedMin = minute.reduce((a, x) => a + x.w, 0);
      const usedHour = L.reduce((a, x) => a + x.w, 0);
      return Math.max(0, Math.ceil(Math.max(waitFor(minute, usedMin, w, perMin, 60e3, now), waitFor(L, usedHour, w, perHour, 3600e3, now))));
    },
    spend(w, now = Date.now()) { prune(now); L.push({ t: now, w }); },
    used(now = Date.now()) {
      prune(now);
      return { minute: L.filter((x) => now - x.t < 60e3).reduce((a, x) => a + x.w, 0), hour: L.reduce((a, x) => a + x.w, 0) };
    },
    log: () => L.slice(),
  };
}

// ------------------------------------------------------------ garde hors ligne
// Les points sont rangés en texte compact : séries arrondies au dixième, heures partagées.
export function serializeRecords(recs) {
  const timesList = [];
  const seen = new Map();
  const out = recs.map((r) => {
    let ti = seen.get(r.times);
    if (ti == null) { ti = timesList.length; timesList.push(r.times); seen.set(r.times, ti); }
    const S = {};
    for (const [v, a] of Object.entries(r.S)) S[v] = Array.from(a, (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null));
    return { key: r.key, lattice: r.lattice, i: r.i, j: r.j, lat: r.lat, lon: r.lon, glat: r.glat, glon: r.glon, elev: r.elev, tz: r.tz, off: r.off, at: r.at, ti, S };
  });
  return { v: 2, times: timesList, recs: out };
}

export function restoreRecords(obj) {
  if (!obj || obj.v !== 2 || !Array.isArray(obj.times) || !Array.isArray(obj.recs)) return [];
  const shared = obj.times.map((times) => ({ times, idx: new Map(times.map((t, k) => [t, k])) }));
  const out = [];
  for (const r of obj.recs) {
    const sh = shared[r.ti];
    if (!sh || !r.S || !lattice(r.lattice)) continue;
    const S = {};
    for (const v of fieldVars(r.lattice)) {
      const a = Array.isArray(r.S[v]) ? r.S[v] : [];
      const f = new Float32Array(sh.times.length);
      for (let k = 0; k < sh.times.length; k++) f[k] = isNum(a[k]) ? a[k] : NaN;
      S[v] = f;
    }
    const { ti, S: stored, ...rest } = r;
    out.push({ ...rest, times: sh.times, idx: sh.idx, S });
  }
  return out;
}
