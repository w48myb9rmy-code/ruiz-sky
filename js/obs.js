// RUIZ SKY — mesures réelles (lot 3) : balises OpenWindMap, METAR, comparaison avec la prévision
import { OBS, MODELS, API_FORECAST } from './config.js';
import { isNum } from './util.js';
import { fetchJson } from './net.js';

const KT = 1.852;

export function distanceKm(a, b) {
  const R = 6371;
  const r = Math.PI / 180;
  const dLa = (b.lat - a.lat) * r;
  const dLo = (b.lon - a.lon) * r;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

async function getJson(url, timeout = 15000) {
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

// Récupère les deux sources ; chacune peut échouer sans bloquer l'autre
export async function fetchObsRaw() {
  const [pp, metar] = await Promise.allSettled([getJson(OBS.pioupiouUrl), getJson(OBS.metarUrl)]);
  return {
    pioupiou: pp.status === 'fulfilled' ? slimPioupiou(pp.value) : null,
    metar: metar.status === 'fulfilled' ? metar.value : null,
    errors: [pp.status === 'rejected' ? 'balises indisponibles' : null, metar.status === 'rejected' ? 'METAR indisponibles' : null].filter(Boolean),
  };
}

// Ne garde que l'utile (stockage hors ligne)
function slimPioupiou(j) {
  return {
    attribution: j.attribution || '',
    data: (j.data || []).map((s) => ({
      id: s.id,
      name: s.meta && s.meta.name,
      lat: s.location && s.location.latitude,
      lon: s.location && s.location.longitude,
      state: s.status && s.status.state,
      m: s.measurements ? { t: s.measurements.date, avg: s.measurements.wind_speed_avg, max: s.measurements.wind_speed_max, min: s.measurements.wind_speed_min, dir: s.measurements.wind_heading } : null,
    })).filter((s) => isNum(s.lat) && isNum(s.lon) && s.m && s.m.t),
  };
}

// Stations au format commun : vent et rafales en km/h, direction d'où vient le vent
export function normalizeStations(raw) {
  const out = [];
  if (raw && raw.pioupiou) {
    for (const s of raw.pioupiou.data) {
      if (s.state === 'off' || !isNum(s.m.avg)) continue;
      out.push({ src: 'balise', id: `pp${s.id}`, name: (s.name || `Balise ${s.id}`).trim(), lat: s.lat, lon: s.lon, t: s.m.t, wind: s.m.avg, gust: isNum(s.m.max) ? s.m.max : null, dir: isNum(s.m.dir) ? s.m.dir : null, vis: null });
    }
  }
  if (raw && raw.metar && Array.isArray(raw.metar.stations)) {
    for (const s of raw.metar.stations) {
      const o = s.obs && s.obs[0];
      if (!o || !isNum(o.wspd)) continue;
      out.push({
        src: 'METAR', id: s.id, name: shortName(s.name, s.id), lat: s.lat, lon: s.lon, t: o.t,
        wind: o.wspd * KT, gust: isNum(o.wgst) ? o.wgst * KT : null, dir: isNum(o.wdir) ? o.wdir : null,
        vis: isNum(o.vis) ? o.vis : null, raw: o.raw || '',
      });
    }
  }
  return out;
}

function shortName(name, id) {
  const n = String(name || '').split(',')[0].replace(/\b(Arpt|Airport|Aerodrome|Ab)\b\.?/gi, '').trim();
  return n ? `${n} (${id})` : id;
}

// Stations proches d'un lieu, mesures récentes uniquement
export function nearbyStations(stations, loc, { radiusKm = OBS.radiusKm, maxAgeMin = OBS.maxAgeMin, nowMs = Date.now() } = {}) {
  return stations.map((s) => {
    const d = distanceKm(loc, s);
    const ageMin = (nowMs - new Date(s.t).getTime()) / 60000;
    return { ...s, d, ageMin };
  }).filter((s) => s.d <= radiusKm && s.ageMin >= -10 && s.ageMin <= maxAgeMin).sort((a, b) => a.d - b.d);
}

// Prévision des modèles au point de chaque station, pour les dernières heures (heures UTC)
export function stationForecastUrl(model, stations) {
  const src = model.sources[0];
  const p = new URLSearchParams({
    latitude: stations.map((s) => s.lat.toFixed(4)).join(','),
    longitude: stations.map((s) => s.lon.toFixed(4)).join(','),
    hourly: 'wind_speed_10m,wind_gusts_10m',
    models: src.api,
    timezone: 'GMT',
    past_hours: '3',
    forecast_hours: '2',
    wind_speed_unit: 'kmh',
  });
  return `${API_FORECAST}?${p}`;
}

export async function fetchStationForecasts(stations) {
  if (!stations.length) return {};
  const out = {};
  await Promise.all(MODELS.map(async (m) => {
    try {
      const j = await fetchJson(stationForecastUrl(m, stations), { timeout: 15000, prio: 4 });
      const arr = Array.isArray(j) ? j : [j];
      out[m.key] = arr.map((x) => (x && x.hourly ? { time: x.hourly.time, w: x.hourly.wind_speed_10m, g: x.hourly.wind_gusts_10m } : null));
    } catch (e) {
      out[m.key] = null;
    }
  }));
  return out;
}

// Heure UTC la plus proche d'une mesure, au format des heures Open-Meteo (AAAA-MM-JJTHH:00)
export function nearestHourUtc(iso) {
  const d = new Date(iso);
  d.setUTCMinutes(d.getUTCMinutes() + 30, 0, 0);
  return `${d.toISOString().slice(0, 13)}:00`;
}

// Compare chaque station à la prévision la plus forte des modèles (même lieu, même heure)
export function compareStations(stations, fc, ids) {
  return stations.map((s, i) => {
    const j = ids ? ids.indexOf(s.id) : i;
    const hour = nearestHourUtc(s.t);
    let maxW = null;
    let maxG = null;
    let n = 0;
    for (const m of MODELS) {
      const f = j >= 0 && fc && fc[m.key] && fc[m.key][j];
      if (!f) continue;
      const k = f.time.indexOf(hour);
      if (k < 0) continue;
      const w = f.w[k];
      const g = f.g[k];
      if (!isNum(w)) continue;
      n++;
      maxW = maxW == null ? w : Math.max(maxW, w);
      const ge = isNum(g) ? Math.max(g, w) : w;
      maxG = maxG == null ? ge : Math.max(maxG, ge);
    }
    const ratioW = n && s.wind >= OBS.minWind && maxW > 0 ? s.wind / maxW : null;
    const ratioG = n && isNum(s.gust) && s.gust >= OBS.minGust && maxG > 0 ? s.gust / maxG : null;
    return { ...s, hour, fcW: maxW, fcG: maxG, nModels: n, ratioW, ratioG };
  });
}

// Majoration de la prévision du jour si une station proche mesure plus fort que prévu
export function recalage(compared) {
  let best = null;
  for (const s of compared) {
    if (s.d > OBS.recalRadiusKm || s.ageMin > OBS.maxAgeMin) continue;
    const r = Math.max(s.ratioW || 0, s.ratioG || 0);
    if (r > OBS.ratioTrigger && (!best || r > best.ratio)) best = { ratio: r, station: s };
  }
  if (!best) return null;
  const factor = Math.min(OBS.maxFactor, best.ratio);
  const s = best.station;
  const useGust = (s.ratioG || 0) >= (s.ratioW || 0);
  const mes = useGust ? `rafales ${Math.round(s.gust)} km/h` : `vent ${Math.round(s.wind)} km/h`;
  const prev = useGust ? Math.round(s.fcG) : Math.round(s.fcW);
  return {
    factor,
    station: s,
    text: `Vent mesuré plus fort que prévu à ${s.name} (${Math.round(s.d)} km) : ${mes} contre ${prev} prévus. Prévisions d'aujourd'hui majorées de ${Math.round((factor - 1) * 100)} %.`,
  };
}

// Mesure assez proche et récente pour juger l'heure en cours. S'il y en a plusieurs, la plus forte
// (vent ou rafale) : une balise abritée tout près ne doit pas masquer une balise exposée un peu plus loin.
export function liveObservation(compared) {
  const near = (compared || []).filter((x) => x.d <= OBS.liveRadiusKm && x.ageMin <= OBS.liveMaxAgeMin && isNum(x.wind));
  if (!near.length) return null;
  const top = (x) => Math.max(x.wind, isNum(x.gust) ? x.gust : 0);
  const s = near.reduce((a, b) => (top(b) > top(a) ? b : a));
  return { name: s.name, d: s.d, ageMin: s.ageMin, wind: s.wind, gust: s.gust, dir: s.dir, count: near.length };
}

// ------------------------------------------------------------------ fiabilité locale (lot 8)
// Historique des comparaisons mesure / prévision la plus forte, pour un terrain.
// Entrée : { k: station + heure, t (ms), s : nom, d (km), r : rapport mesure / prévision (le plus fort du vent et des rafales) }
export const REL = { days: 30, max: 300, minCount: 5 };

export function recordComparisons(history, compared, nowMs = Date.now(), radiusKm = OBS.recalRadiusKm) {
  const list = Array.isArray(history) ? history.slice() : [];
  const keys = new Set(list.map((e) => e.k));
  for (const s of compared || []) {
    if (!s.nModels || s.d > radiusKm || s.ageMin > OBS.maxAgeMin) continue;
    const r = Math.max(s.ratioW || 0, s.ratioG || 0);
    if (!r) continue;
    const k = `${s.id}|${s.hour}`;
    if (keys.has(k)) continue;
    keys.add(k);
    list.push({ k, t: nowMs, s: s.name, d: Math.round(s.d * 10) / 10, r: Math.round(r * 1000) / 1000 });
  }
  const since = nowMs - REL.days * 86400e3;
  return list.filter((e) => e.t >= since).slice(-REL.max);
}

export function reliabilitySummary(history, nowMs = Date.now()) {
  const since = nowMs - REL.days * 86400e3;
  const list = (history || []).filter((e) => e.t >= since && e.r > 0);
  if (list.length < REL.minCount) return { n: list.length, enough: false };
  const rs = list.map((e) => e.r).sort((a, b) => a - b);
  const mid = rs.length >> 1;
  const median = rs.length % 2 ? rs[mid] : (rs[mid - 1] + rs[mid]) / 2;
  const over = rs.filter((r) => r > OBS.ratioTrigger).length;
  return { n: list.length, enough: true, median, over, share: over / list.length };
}
