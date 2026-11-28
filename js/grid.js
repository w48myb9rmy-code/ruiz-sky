// RUIZ SKY — grille de vent de la carte (lot 4)
// Fonctions sans affichage (testées hors navigateur) : points de la grille, requête,
// mise en forme, vent à une hauteur donnée, comparaison avec les limites du pilote.
import { MAP, API_FORECAST } from './config.js';
import { parseModel } from './meteo.js';
import { interpolateProfile } from './wind.js';
import { ORANGE_RATIO } from './verdict.js';
import { isNum } from './util.js';

// Le modèle de la carte, décrit comme les autres modèles pour réutiliser le même calcul
export const GRID_MODEL = {
  key: 'map',
  label: MAP.label,
  sources: [{ api: MAP.api, meta: MAP.meta, windHeights: MAP.windHeights, tempHeights: [], pressure: MAP.pressure }],
};

const KM_PER_DEG = 111.32;

// n × n points espacés de stepKm, centrés sur center. Ligne 0 = nord, colonne 0 = ouest.
export function gridPoints(center, n = MAP.n, stepKm = MAP.stepKm) {
  const dLat = stepKm / KM_PER_DEG;
  const dLon = stepKm / (KM_PER_DEG * Math.cos((center.lat * Math.PI) / 180));
  const h = (n - 1) / 2;
  const pts = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      pts.push({ r, c, lat: +(center.lat + (h - r) * dLat).toFixed(4), lon: +(center.lon + (c - h) * dLon).toFixed(4) });
    }
  }
  return pts;
}

export function gridVars() {
  const v = [];
  for (const h of MAP.windHeights) v.push(`wind_speed_${h}m`, `wind_direction_${h}m`);
  for (const p of MAP.pressure) v.push(`wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`);
  return [...v, ...MAP.extra];
}

// Une seule requête pour tous les points (l'API accepte une liste de coordonnées)
export function buildGridUrl(points) {
  const p = new URLSearchParams({
    latitude: points.map((x) => x.lat.toFixed(4)).join(','),
    longitude: points.map((x) => x.lon.toFixed(4)).join(','),
    hourly: gridVars().join(','),
    models: MAP.api,
    timezone: 'auto',
    forecast_days: String(MAP.days),
    wind_speed_unit: 'kmh',
  });
  return `${API_FORECAST}?${p}`;
}

// Ne garde que l'utile de la réponse (un objet par point)
export function slimGrid(json) {
  const arr = Array.isArray(json) ? json : [json];
  return arr.map((j) => ({
    latitude: j && j.latitude,
    longitude: j && j.longitude,
    elevation: j && j.elevation,
    timezone: j && j.timezone,
    utc_offset_seconds: j && j.utc_offset_seconds,
    hourly: j && j.hourly,
  }));
}

// Met en forme la grille.
// Retour : { center, points: [{ r, c, lat, lon, glat, glon, elev, md }], times, utcOffset, timezone }
export function parseGrid(raw, points, center) {
  if (!Array.isArray(raw) || raw.length !== points.length) throw new Error('grille incomplète');
  const pts = points.map((p, i) => {
    const j = raw[i];
    let md = null;
    if (j && j.hourly && Array.isArray(j.hourly.time)) {
      try { md = parseModel(GRID_MODEL, [j]); } catch (e) { md = null; }
    }
    return { ...p, glat: j ? j.latitude : null, glon: j ? j.longitude : null, elev: md ? md.elevation : null, md };
  });
  const first = pts.find((p) => p.md);
  if (!first) throw new Error('aucune donnée');
  // Heures où au moins un point a un vent calculé (AROME s'arrête vers +51 h)
  const times = first.md.times.filter((t) => pts.some((p) => {
    if (!p.md) return false;
    const k = p.md.idx.get(t);
    return k != null && isNum(p.md.w10[k]);
  }));
  return { center, points: pts, times, utcOffset: first.md.utcOffset, timezone: first.md.timezone };
}

// Vent prévu à un point de la grille, à l'heure t et à h mètres au-dessus du sol.
// null si le modèle ne calcule pas cette hauteur (aucune extrapolation).
export function windAt(pt, t, h) {
  const md = pt && pt.md;
  if (!md) return null;
  const k = md.idx.get(t);
  if (k == null) return null;
  const r = interpolateProfile(md.levels[k], h);
  return r ? { speed: r.speed, dir: r.dir, exact: r.exact } : null;
}

// Valeurs "au sol" à l'heure t (rafales prudentes : jamais sous le vent moyen)
export function surfaceAt(pt, t) {
  const md = pt && pt.md;
  if (!md) return null;
  const k = md.idx.get(t);
  if (k == null) return null;
  const w = md.w10[k];
  const g = isNum(md.gust[k]) ? Math.max(md.gust[k], isNum(w) ? w : md.gust[k]) : null;
  return { wind: isNum(w) ? w : null, gust: g, precip: isNum(md.precip[k]) ? md.precip[k] : null, clow: isNum(md.clow[k]) ? md.clow[k] : null };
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

// Pas d'affichage (1 = tous les points, 2 = un sur deux…) pour que les étiquettes ne se chevauchent pas
export function decimation(pixelSpacing, minPx = 58) {
  if (!isNum(pixelSpacing) || pixelSpacing <= 0) return 1;
  let s = 1;
  while (pixelSpacing * s < minPx && s < 8) s *= 2;
  return s;
}

// Le point de la grille le plus proche d'une position
export function nearestPoint(grid, lat, lon) {
  let best = null;
  let bestD = Infinity;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (const p of grid.points) {
    if (!p.md) continue;
    const dy = p.lat - lat;
    const dx = (p.lon - lon) * cosLat;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = p; }
  }
  return best ? { point: best, km: Math.sqrt(bestD) * KM_PER_DEG } : null;
}
