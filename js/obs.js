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

async function getJson(url, timeout = 15000, cache = 'no-store') {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache });
    if (!r.ok) throw new Error(`erreur ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

// Récupère les sources ; chacune peut échouer sans bloquer les autres. Les METAR viennent de deux
// endroits à la fois (voir plus bas) : il suffit que l'un réponde.
export async function fetchObsRaw() {
  const [pp, file, live] = await Promise.allSettled([getJson(OBS.pioupiouUrl), getJson(OBS.metarUrl), fetchLiveMetar()]);
  const metar = mergeMetar(file.status === 'fulfilled' ? file.value : null, live.status === 'fulfilled' ? live.value : null);
  return {
    pioupiou: pp.status === 'fulfilled' ? slimPioupiou(pp.value) : null,
    metar,
    errors: [pp.status === 'rejected' ? 'balises indisponibles' : null, metar ? null : 'METAR indisponibles'].filter(Boolean),
  };
}

// Heure du dernier relevé d'un aérodrome (ms), ou NaN
const obsTime = (s) => (s && Array.isArray(s.obs) && s.obs[0] ? Date.parse(s.obs[0].t) : NaN);

// Mesures gardées d'une actualisation à la suivante (kept : ce qu'on avait ; fresh : ce qui vient d'arriver).
// Une source qui répond remplace ce qu'on avait d'elle ; pour les METAR, par aérodrome, le relevé le plus
// récent reste : le fichier de secours, souvent vieux de plusieurs heures, ne doit pas effacer un relevé lu
// en direct quelques minutes plus tôt. Une source muette n'efface rien de ce qui peut encore s'afficher
// (mesures de moins de 90 min) : elles restent, avec leur âge, et la note le signale. Une mesure forte
// relevée il y a dix minutes ne doit pas disparaître, ni le verdict se détendre, parce qu'un serveur n'a
// pas répondu cette fois-ci.
export function keepObs(kept, fresh, nowMs = Date.now()) {
  const k = kept || {};
  // Une réponse vide (aucune balise, aucun aérodrome) est une réponse en panne, pas un ciel sans mesures
  const full = (x, list) => (x && Array.isArray(x[list]) && x[list].length ? x : null);
  const f = { pioupiou: full(fresh && fresh.pioupiou, 'data'), metar: full(fresh && fresh.metar, 'stations') };
  const shown = (ms) => Number.isFinite(ms) && ms - nowMs <= 10 * 60000 && nowMs - ms <= OBS.maxAgeMin * 60000;
  const beacons = k.pioupiou && Array.isArray(k.pioupiou.data) ? k.pioupiou.data.filter((s) => shown(Date.parse(s && s.m && s.m.t))) : [];
  const aeros = k.metar && Array.isArray(k.metar.stations) ? k.metar.stations.filter((s) => shown(obsTime(s))) : [];
  const oldBeacons = beacons.length ? { ...k.pioupiou, data: beacons } : null;
  const oldMetar = aeros.length ? { ...k.metar, stations: aeros } : null;
  const errors = [];
  if (!f.pioupiou) errors.push(oldBeacons ? 'balises non actualisées' : 'balises indisponibles');
  if (!f.metar) errors.push(oldMetar ? 'METAR non actualisés' : 'METAR indisponibles');
  return {
    pioupiou: f.pioupiou || oldBeacons,
    metar: f.metar && oldMetar ? mergeMetar(f.metar, oldMetar) : f.metar || oldMetar,
    errors,
  };
}

// Lecture en direct des METAR. Elle ne doit jamais faire attendre longtemps l'affichage de la prévision :
// délai court, et après un échec qui a fait attendre (service muet ou très lent) elle est mise en pause
// quelques minutes ; le fichier de secours sert en attendant. Un refus immédiat (téléphone sans réseau, par
// exemple) ne retarde rien : il est simplement retenté à l'actualisation suivante.
let liveOffUntil = 0;
export function pauseLiveMetar(untilMs) { liveOffUntil = untilMs; }
export const liveMetarPaused = (now = Date.now()) => now < liveOffUntil;
function fetchLiveMetar() {
  if (liveMetarPaused()) return Promise.reject(new Error('lecture en direct en pause'));
  const t0 = Date.now();
  // Le service garde ses réponses 2 min et demande qu'on respecte ce cache (pas de « no-store »)
  return getJson(OBS.metarLiveUrl, OBS.metarLiveTimeoutMs, 'default').then((j) => metarFromIem(j)).catch((e) => {
    if (Date.now() - t0 >= OBS.metarLiveSlowMs) liveOffUntil = Date.now() + OBS.metarLivePauseMs;
    throw e;
  });
}

// ------------------------------------------------------------------ METAR : deux sources
// 1. En direct : Iowa Environmental Mesonet (université d'État de l'Iowa), qui relaie en quelques minutes
//    le dernier METAR de chaque aérodrome français et qu'un navigateur peut lire directement.
// 2. En secours : le fichier préparé par la tâche automatique du dépôt (aviationweather.gov, France et
//    pays voisins). GitHub ne lance cette tâche que quelques fois par jour au lieu de toutes les 20 min :
//    seule, elle laissait l'appli sans METAR récent la plus grande partie de la journée.
// Par aérodrome, le relevé le plus récent des deux est gardé.
const SM = 1609.344; // mille terrestre, en mètres
const MPS_KT = 3.6 / KT;
const r1 = (x) => Math.round(x * 10) / 10;
const fToC = (f) => (isNum(f) ? r1((f - 32) / 1.8) : null);
// Noms du service en direct, à la casse inégale (« DAX SEYRESSE », « Mont-de-marsan ») → « Mont-de-Marsan »
const SMALL = new Set(['de', 'du', 'des', 'd', 'le', 'la', 'les', 'l', 'sur', 'sous', 'en', 'et', 'aux', 'lès', 'lez']);
export const tidyName = (n) => String(n).toLowerCase().replace(/[a-zà-öø-ÿ]+/g, (w, i) => (i > 0 && SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1)));

// Groupe du vent d'un METAR : 25007KT, VRB02KT, 21015G27KT, 00000KT, 18005MPS
export function metarWind(raw) {
  const m = String(raw || '').match(/(?:^| )(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)(?: |$)/);
  if (!m) return null;
  const k = m[4] === 'MPS' ? MPS_KT : 1;
  return { dir: m[1] === 'VRB' ? null : +m[1] % 360, spd: +m[2] * k, gust: m[3] ? +m[3] * k : null };
}

// Réponse du service en direct → même forme que le fichier de secours (vent en nœuds, visibilité en mètres).
// Un relevé n'est gardé que si le texte du METAR porte le même aérodrome, la même heure et le même vent
// que les valeurs décodées : au moindre désaccord, il est écarté plutôt qu'affiché faux. Un relevé daté de
// plus de 10 min dans le futur l'est aussi (il passerait devant les vrais relevés de l'aérodrome).
export function metarFromIem(j, nowMs = Date.now()) {
  const rows = j && Array.isArray(j.data) ? j.data : null;
  if (!rows) throw new Error('réponse inattendue');
  const stations = [];
  for (const r of rows) {
    if (!r) continue;
    const id = String(r.station || '');
    const t = Date.parse(r.utc_valid);
    const raw = typeof r.raw === 'string' ? r.raw.trim() : '';
    const head = raw.match(/^(?:(?:METAR|SPECI) )?(?:COR )?([A-Z]{4}) (\d{2})(\d{2})(\d{2})Z /);
    if (!/^[A-Z]{4}$/.test(id) || !isNum(r.lat) || !isNum(r.lon) || !Number.isFinite(t) || !head || !isNum(r.sknt)) continue;
    const d = new Date(t);
    if (t - nowMs > 10 * 60000) continue; // daté du futur : erreur de la source
    if (head[1] !== id || +head[2] !== d.getUTCDate() || +head[3] !== d.getUTCHours() || +head[4] !== d.getUTCMinutes()) continue;
    const w = metarWind(raw);
    const near = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) <= 1);
    const drct = isNum(r.drct) ? r.drct % 360 : null;
    if (!w || !near(w.spd, r.sknt) || !near(w.gust, isNum(r.gust) ? r.gust : null) || (w.spd > 0 && w.dir !== drct)) continue;
    stations.push({
      id, name: tidyName(String(r.name || id).trim()), lat: r.lat, lon: r.lon,
      obs: [{
        t: d.toISOString(), wdir: w.dir, wspd: r.sknt, wgst: isNum(r.gust) ? r.gust : null,
        vis: isNum(r.vsby) ? Math.min(9999, Math.round(r.vsby * SM)) : null, temp: fToC(r.tmpf), dewp: fToC(r.dwpf), raw,
      }],
    });
  }
  return { generated: new Date(nowMs).toISOString(), source: 'mesonet.agron.iastate.edu', stations };
}

// Réunit les deux sources : par aérodrome, le relevé le plus récent passe en tête (à heure égale, le premier
// reçu reste). Le nom et la position restent ceux de la première source qui connaît l'aérodrome.
export function mergeMetar(...sources) {
  const ok = sources.filter((m) => m && Array.isArray(m.stations));
  if (!ok.length) return null;
  const by = new Map();
  for (const m of ok) {
    for (const s of m.stations) {
      const t = obsTime(s);
      if (!s || !s.id || !Number.isFinite(t)) continue;
      const cur = by.get(s.id);
      if (!cur) by.set(s.id, s);
      else if (t > obsTime(cur)) by.set(s.id, { ...cur, obs: [s.obs[0], ...cur.obs] });
    }
  }
  const stations = [...by.values()];
  const gen = ok.map((m) => Date.parse(m.generated)).filter(Number.isFinite);
  const last = stations.map(obsTime);
  return {
    generated: gen.length ? new Date(Math.max(...gen)).toISOString() : null,
    latest: last.length ? new Date(Math.max(...last)).toISOString() : null, // relevé le plus récent, tous aérodromes
    source: [...new Set(ok.flatMap((m) => String(m.source || '').split(' + ')).filter(Boolean))].join(' + '),
    stations,
  };
}

// Heure du relevé METAR le plus récent d'un jeu de données (ms), ou null
export function metarLatest(metar) {
  if (!metar || !Array.isArray(metar.stations)) return null;
  const ts = metar.stations.map(obsTime).filter(Number.isFinite);
  return ts.length ? Math.max(...ts) : null;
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
      const j = await fetchJson(stationForecastUrl(m, stations), { timeout: 15000, prio: 4, insist: 0 });
      const arr = Array.isArray(j) ? j : [j];
      out[m.key] = arr.map((x) => (x && x.hourly ? { time: x.hourly.time, w: x.hourly.wind_speed_10m, g: x.hourly.wind_gusts_10m } : null));
    } catch (e) {
      out[m.key] = null;
    }
  }));
  return out;
}

// Un modèle qui n'arrive pas aux stations garde sa prévision d'avant, station par station (même règle que
// keepModels). Elle ne couvre que quelques heures : trop vieille, elle ne sert plus d'elle-même.
export function keepStationFc(kept, fresh) {
  if (!kept || !kept.fc || !Array.isArray(kept.ids)) return fresh;
  const fc = { ...fresh.fc };
  for (const m of MODELS) {
    const old = kept.fc[m.key];
    if (fc[m.key] || !Array.isArray(old)) continue;
    const L = fresh.ids.map((id) => old[kept.ids.indexOf(id)] || null);
    if (L.some(Boolean)) fc[m.key] = L;
  }
  return { ids: fresh.ids, fc };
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
