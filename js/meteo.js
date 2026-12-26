// Téléchargement et mise en forme des prévisions Open-Meteo
import { API_FORECAST, API_GEOCODE, API_ENSEMBLE, apiMeta, MODELS, ENSEMBLES, SURFACE_VARS, FORECAST_DAYS, STALE_HOURS } from './config.js';
import { toUV } from './wind.js';
import { isNum, wallTime, wallTimes, instantOf } from './util.js';
import { fetchJson } from './net.js';

export function sourceVars(src, primary) {
  const v = primary ? [...SURFACE_VARS] : [];
  for (const h of src.windHeights) v.push(`wind_speed_${h}m`, `wind_direction_${h}m`);
  for (const h of src.tempHeights) v.push(`temperature_${h}m`);
  for (const p of src.pressure) {
    v.push(`wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`, `temperature_${p}hPa`);
  }
  return v;
}

export function buildUrl(loc, src, primary) {
  const p = new URLSearchParams({
    latitude: (+loc.lat).toFixed(4),
    longitude: (+loc.lon).toFixed(4),
    hourly: sourceVars(src, primary).join(','),
    models: src.api,
    timezone: 'auto',
    forecast_days: String(FORECAST_DAYS),
    wind_speed_unit: 'kmh',
  });
  if (primary) p.set('daily', 'sunrise,sunset');
  return `${API_FORECAST}?${p}`;
}

// Open-Meteo passe par une file d'attente (voir net.js) ; prio : 0 = le plus urgent
export function getJson(url, { signal, timeout = 20000, prio = 5, kind = 'core', insist } = {}) {
  return fetchJson(url, { signal, timeout, prio, kind, insist });
}

// Limites du serveur météo gratuit : ce que le pilote doit savoir
export const LIMIT_TEXT = {
  minute: 'trop de demandes en une minute au serveur météo gratuit ; nouvel essai automatique dans une minute',
  hour: 'limite horaire du serveur météo gratuit atteinte ; nouvel essai automatique dans 30 min',
  day: 'limite du jour du serveur météo gratuit atteinte (10 000 demandes par jour depuis ta connexion) ; nouvel essai automatique toutes les 30 min',
};

// Hors du domaine du modèle (AROME HD loin de la France, par exemple) : le redemander n'y changera rien
export const NO_DATA_HERE = 'pas de données pour ce lieu';

export function friendlyError(e) {
  if (e && e.name === 'AbortError') return 'délai dépassé';
  if (e && LIMIT_TEXT[e.limit]) return LIMIT_TEXT[e.limit];
  const m = String((e && e.message) || e);
  if (/no data is available/i.test(m)) return NO_DATA_HERE;
  if (/too many|concurrent|limit exceeded|overload/i.test(m)) return 'serveur Open-Meteo saturé, réessaie dans une minute';
  if (/^erreur 50[234]$/.test(m)) return 'serveur saturé ou en panne, réessaie dans une minute';
  // La demande n'a pas abouti : panne du serveur ou du réseau ? Cette seule demande ne le dit pas (voir looksOffline)
  if (/failed to fetch|networkerror|load failed|network/i.test(m)) return 'pas de réponse';
  return m;
}

// La prévision n'est pas arrivée : est-ce la connexion du téléphone, ou le serveur météo seul ?
// Les mesures viennent d'autres serveurs : si elles sont arrivées, le réseau marche et c'est le serveur météo
// qui ne répond pas ; si rien n'a répondu nulle part, c'est la connexion (même quand le téléphone se dit en ligne).
export function looksOffline(error, othersAnswered, onLine) {
  if (!onLine) return true;
  return !othersAnswered && (error === 'pas de réponse' || error === 'délai dépassé');
}

// Ne garde que ce qui sert (pour le stockage hors ligne)
const slim = (j) => ({
  latitude: j.latitude, longitude: j.longitude, elevation: j.elevation,
  timezone: j.timezone, utc_offset_seconds: j.utc_offset_seconds,
  hourly: j.hourly, daily: j.daily || null,
});

// Une requête par source : un modèle en panne ne bloque pas les autres.
export async function fetchRaw(loc, opts = {}) {
  const entries = await Promise.all(MODELS.map(async (m) => {
    try {
      const jsons = await Promise.all(m.sources.map((src, si) => getJson(buildUrl(loc, src, si === 0), { prio: 1, ...opts })));
      return [m.key, { ok: true, jsons: jsons.map(slim) }];
    } catch (e) {
      return [m.key, { ok: false, error: friendlyError(e), limit: (e && e.limit) || null }];
    }
  }));
  return Object.fromEntries(entries);
}

// ---------------------------------------------------------------- modèle qui n'arrive pas
// Une demande qui échoue ne doit pas effacer ce qu'on savait déjà : le verdict suit le modèle le plus sévère, il
// se détendrait parce qu'un serveur n'a pas répondu cette fois-ci (même règle que les mesures, voir keepObs).
// Un modèle non reçu garde donc sa dernière version, avec l'heure où elle a été reçue (at), tant qu'elle a moins de
// STALE_HOURS : au-delà, une prévision est trop ancienne pour décider, partout dans l'appli.

// Une réponse sans une seule valeur de vent est une réponse en panne, pas une prévision
export const hasForecast = (r) => {
  const w = r && r.ok && r.jsons && r.jsons[0] && r.jsons[0].hourly && r.jsons[0].hourly.wind_speed_10m;
  return Array.isArray(w) && w.some(isNum);
};

const recent = (at, nowMs) => isNum(at) && at - nowMs <= 60e3 && nowMs - at <= STALE_HOURS * 3600e3;

// prev : la prévision en mémoire pour ce même lieu { raw, meta, rawEns, fetchedAt } ; next : ce qui vient
// d'arriver { raw, meta, rawEns }. Version gardée : { ok: true, jsons, at, error (raison de l'échec),
// last (vrai si le serveur n'a pas de calcul plus récent : rien n'est perdu) }, avec l'heure de calcul d'alors.
export function keepModels(prev, next, nowMs = Date.now()) {
  const raw = { ...next.raw };
  const rawEns = next.rawEns ? { ...next.rawEns } : {};
  let meta = next.meta || null;
  if (!prev) return { raw, meta, rawEns };
  const init = (x, id) => (x && x[id] && isNum(x[id].init) ? x[id].init : null);
  for (const m of MODELS) {
    const old = prev.raw && prev.raw[m.key];
    if (hasForecast(raw[m.key]) || !hasForecast(old)) continue;
    const at = old.at || prev.fetchedAt;
    if (!recent(at, nowMs)) continue;
    const ids = m.sources.map((s) => s.meta);
    const last = ids.every((id) => init(next.meta, id) != null && init(next.meta, id) === init(prev.meta, id));
    raw[m.key] = { ok: true, jsons: old.jsons, at, error: (raw[m.key] && raw[m.key].error) || 'réponse vide', last };
    meta = { ...meta, ...Object.fromEntries(ids.map((id) => [id, (prev.meta && prev.meta[id]) || null])) };
  }
  for (const e of ENSEMBLES) {
    const old = prev.rawEns && prev.rawEns[e.key];
    if ((rawEns[e.key] && rawEns[e.key].ok) || !old || !old.ok) continue;
    const at = old.at || prev.fetchedAt;
    if (recent(at, nowMs)) rawEns[e.key] = { ok: true, json: old.json, at, error: (rawEns[e.key] && rawEns[e.key].error) || 'indisponible' };
  }
  return { raw, meta, rawEns };
}

// Versions gardées qui ont dépassé l'âge permis (appli restée ouverte, ou rouverte plus tard) : le modèle manque.
// Rend l'objet reçu, tel quel, si rien ne change.
export function dropOldKept(raw, nowMs = Date.now()) {
  if (!raw) return raw;
  const old = Object.keys(raw).filter((k) => raw[k] && raw[k].ok && raw[k].at && !recent(raw[k].at, nowMs));
  return old.length ? { ...raw, ...Object.fromEntries(old.map((k) => [k, { ok: false, error: raw[k].error || 'indisponible' }])) } : raw;
}

// Reste-t-il quelque chose à redemander ? Un modèle, ou ses scénarios, dont la dernière demande a échoué
export const isIncomplete = (raw, rawEns) => [...Object.values(raw || {}), ...Object.values(rawEns || {})].some((r) => !!(r && r.error && r.error !== NO_DATA_HERE));

// Prévisions d'ensemble (vent et rafales à 10 m de chaque scénario)
export function buildEnsembleUrl(loc, ens) {
  const p = new URLSearchParams({
    latitude: (+loc.lat).toFixed(4),
    longitude: (+loc.lon).toFixed(4),
    hourly: 'wind_speed_10m,wind_gusts_10m',
    models: ens.api,
    timezone: 'auto',
    forecast_days: String(FORECAST_DAYS),
    wind_speed_unit: 'kmh',
  });
  return `${API_ENSEMBLE}?${p}`;
}

export async function fetchEnsembles(loc, opts = {}) {
  const entries = await Promise.all(ENSEMBLES.map(async (e) => {
    try {
      const j = await getJson(buildEnsembleUrl(loc, e), { prio: 2, ...opts });
      return [e.key, { ok: true, json: { latitude: j.latitude, longitude: j.longitude, timezone: j.timezone, utc_offset_seconds: j.utc_offset_seconds, hourly: j.hourly } }];
    } catch (err) {
      return [e.key, { ok: false, error: friendlyError(err) }];
    }
  }));
  return Object.fromEntries(entries);
}

// { clé: { label, grid, idx: Map(heure → indice), members: [{ w: [...], g: [...] }] } }
// zone : { timezone, utcOffset } de la prévision, pour d'anciennes données gardées sans leur fuseau
export function parseEnsembles(raw, zone = null) {
  const out = {};
  if (!raw) return out;
  for (const e of ENSEMBLES) {
    const r = raw[e.key];
    if (!r || !r.ok || !r.json || !r.json.hourly) continue;
    const H = r.json.hourly;
    const suffixes = Object.keys(H).filter((k) => /^wind_speed_10m(_member\d+)?$/.test(k)).map((k) => k.slice('wind_speed_10m'.length));
    const members = suffixes.map((sfx) => ({ w: H[`wind_speed_10m${sfx}`] || [], g: H[`wind_gusts_10m${sfx}`] || [] }));
    if (!members.length) continue;
    // Heures murales réelles (voir parseModel)
    const off = isNum(r.json.utc_offset_seconds) ? r.json.utc_offset_seconds : (zone && zone.utcOffset) || 0;
    const T = wallTimes(H.time, off, r.json.timezone || (zone && zone.timezone) || null);
    out[e.key] = { label: e.label, at: r.at || null, grid: { lat: r.json.latitude, lon: r.json.longitude }, idx: new Map(T.map((t, i) => [t, i])), members };
  }
  return out;
}

// Heure de calcul de chaque modèle (fichiers meta.json d'Open-Meteo)
export async function fetchMeta(opts = {}) {
  const ids = [...new Set(MODELS.flatMap((m) => m.sources.map((s) => s.meta)))];
  const out = {};
  await Promise.all(ids.map(async (id) => {
    try {
      const j = await getJson(apiMeta(id), { prio: 3, insist: 1, ...opts });
      out[id] = {
        init: j.last_run_initialisation_time,
        avail: j.last_run_availability_time,
        interval: j.update_interval_seconds,
        end: j.data_end_time,
      };
    } catch (e) {
      out[id] = null;
    }
  }));
  return out;
}

function dedupe(list) {
  const out = [];
  for (const x of list) {
    if (!out.length || Math.abs(x.h - out[out.length - 1].h) > 1) out.push(x);
  }
  return out;
}

// Met en forme un modèle (une ou plusieurs sources fusionnées)
export function parseModel(model, jsons) {
  const P = jsons[0];
  const H = P.hourly;
  // Open-Meteo écrit toutes les heures avec le décalage horaire du jour de la demande : après un
  // changement d'heure (fin mars, fin octobre), elles seraient fausses d'une heure. On les remet à
  // l'heure murale réelle du lieu (aucun effet les autres jours).
  const off = P.utc_offset_seconds || 0;
  const times = wallTimes(H.time, off, P.timezone);
  const n = times.length;
  const col = (name) => (Array.isArray(H[name]) ? H[name] : new Array(n).fill(null));
  const elevation = isNum(P.elevation) ? P.elevation : 0;
  const maxWindNS = Math.max(0, ...model.sources.flatMap((s) => s.windHeights));
  const maxTempNS = Math.max(2, ...model.sources.flatMap((s) => s.tempHeights));
  // Correspondance des heures pour les sources secondaires
  const idxMaps = model.sources.map((_, si) => {
    if (si === 0) return null;
    const J = jsons[si];
    const T = J && J.hourly && J.hourly.time;
    return T ? new Map(wallTimes(T, isNum(J.utc_offset_seconds) ? J.utc_offset_seconds : off, J.timezone || P.timezone).map((t, k) => [t, k])) : new Map();
  });

  const md = {
    key: model.key,
    times,
    idx: new Map(times.map((t, i) => [t, i])),
    elevation,
    grid: { lat: P.latitude, lon: P.longitude },
    timezone: P.timezone,
    utcOffset: off,
    daily: P.daily,
    w10: col('wind_speed_10m'),
    d10: col('wind_direction_10m'),
    gust: col('wind_gusts_10m'),
    t2: col('temperature_2m'),
    td2: col('dew_point_2m'),
    clow: col('cloud_cover_low'),
    cmid: col('cloud_cover_mid'),
    chigh: col('cloud_cover_high'),
    precip: col('precipitation'),
    cape: col('cape'),
    swr: col('shortwave_radiation'),
    vis: col('visibility'),
    pmsl: col('pressure_msl'),
    levels: new Array(n),
    temps: new Array(n),
    plev: new Array(n), // niveaux de pression au-dessus du sol : [{ p, h (m sol), t }]
  };

  for (let i = 0; i < n; i++) {
    const lv = [];
    const tl = [];
    const pl = [];
    model.sources.forEach((src, si) => {
      const J = jsons[si];
      if (!J || !J.hourly) return;
      const h = J.hourly;
      const k = si === 0 ? i : idxMaps[si].get(times[i]);
      if (k == null) return;
      for (const z of src.windHeights) {
        const s = h[`wind_speed_${z}m`] && h[`wind_speed_${z}m`][k];
        const d = h[`wind_direction_${z}m`] && h[`wind_direction_${z}m`][k];
        if (isNum(s) && isNum(d)) lv.push({ h: z, ...toUV(s, d), src: 'sol' });
      }
      for (const z of src.tempHeights) {
        const t = h[`temperature_${z}m`] && h[`temperature_${z}m`][k];
        if (isNum(t)) tl.push({ h: z, t });
      }
      for (const p of src.pressure) {
        const g = h[`geopotential_height_${p}hPa`] && h[`geopotential_height_${p}hPa`][k];
        if (!isNum(g)) continue;
        const agl = g - elevation;
        const t = h[`temperature_${p}hPa`] && h[`temperature_${p}hPa`][k];
        if (isNum(t) && agl > 0) pl.push({ p, h: agl, t });
        if (isNum(t) && agl > maxTempNS + 25) tl.push({ h: agl, t, p });
        // Un niveau de pression trop proche des niveaux "sol" (ou sous le sol) est ignoré
        if (agl <= maxWindNS + 25) continue;
        const s = h[`wind_speed_${p}hPa`] && h[`wind_speed_${p}hPa`][k];
        const d = h[`wind_direction_${p}hPa`] && h[`wind_direction_${p}hPa`][k];
        if (isNum(s) && isNum(d)) lv.push({ h: agl, ...toUV(s, d), src: `${p} hPa`, p });
      }
    });
    if (isNum(md.t2[i])) tl.push({ h: 2, t: md.t2[i] });
    lv.sort((a, b) => a.h - b.h);
    tl.sort((a, b) => a.h - b.h);
    md.levels[i] = dedupe(lv);
    md.temps[i] = dedupe(tl);
    md.plev[i] = pl.sort((a, b) => a.h - b.h);
  }
  return md;
}

// ---------------------------------------------------------------- humidité en altitude
// Pour situer la base des nuages, le verdict lit l'humidité des niveaux de pression bas de chaque
// modèle (jusqu'à 850 hPa, environ 1 500 m). C'est un téléchargement à part, léger et facultatif :
// s'il échoue, la base des nuages reste estimée depuis le sol, ce qui est le choix prudent.
export const HUM_MIN_P = 850;
// AROME HD ne diffuse pas l'altitude : il reprend le profil d'AROME (même modèle, grille de 2,5 km)
const HUM_FROM = { aromehd: 'arome' };

export const humiditySource = (model) => (model && model.sources.find((x) => x.pressure && x.pressure.length)) || null;

export function buildHumidityUrl(loc, model) {
  const src = humiditySource(model);
  if (!src) return null;
  const ps = src.pressure.filter((p) => p >= HUM_MIN_P);
  if (!ps.length) return null;
  const p = new URLSearchParams({
    latitude: (+loc.lat).toFixed(4),
    longitude: (+loc.lon).toFixed(4),
    hourly: ps.map((x) => `relative_humidity_${x}hPa`).join(','),
    models: src.api,
    timezone: 'auto',
    forecast_days: String(FORECAST_DAYS),
  });
  return `${API_FORECAST}?${p}`;
}

// { clé du modèle : { timezone, utc_offset_seconds, hourly } } ou null si rien n'a pu être téléchargé
export async function fetchHumidity(loc, opts = {}) {
  const out = {};
  await Promise.all(MODELS.map(async (m) => {
    const url = buildHumidityUrl(loc, m);
    if (!url) return;
    try {
      const j = await getJson(url, { prio: 4, timeout: 12000, ...opts });
      if (j && j.hourly && Array.isArray(j.hourly.time)) out[m.key] = { timezone: j.timezone, utc_offset_seconds: j.utc_offset_seconds, hourly: j.hourly };
    } catch (e) { /* facultatif : le verdict garde l'estimation depuis le sol */ }
  }));
  return Object.keys(out).length ? out : null;
}

// Humidité des modèles gardés (voir keepModels) : celle de leur propre téléchargement, pour ne pas mêler deux calculs
export function keptHumidity(kept, rawHum) {
  const L = Object.keys(kept || {}).filter((k) => rawHum && rawHum[k]);
  return L.length ? Object.fromEntries(L.map((k) => [k, rawHum[k]])) : null;
}

// Range l'humidité reçue dans chaque modèle : md.hum[heure] = [{ p, h (m sol), t, rh }], du bas vers le haut.
// Sans données pour un modèle, md.hum est retiré (estimation depuis le sol).
export function attachHumidity(d, rawHum) {
  if (!d || !d.models) return d;
  const built = {};
  for (const m of MODELS) {
    const md = d.models[m.key];
    if (!md) continue;
    delete md.hum;
    const r = rawHum && rawHum[m.key];
    if (!r || !r.hourly || !Array.isArray(r.hourly.time) || !md.plev) continue;
    const H = r.hourly;
    const off = isNum(r.utc_offset_seconds) ? r.utc_offset_seconds : md.utcOffset || 0;
    const at = new Map(wallTimes(H.time, off, r.timezone || md.timezone || null).map((t, i) => [t, i]));
    let any = false;
    const hum = md.times.map((t, i) => {
      const k = at.get(t);
      if (k == null) return null;
      const lv = [];
      for (const L of md.plev[i] || []) {
        const col = H[`relative_humidity_${L.p}hPa`];
        const rh = col ? col[k] : null;
        if (isNum(rh)) lv.push({ p: L.p, h: L.h, t: L.t, rh });
      }
      if (lv.length) any = true;
      return lv.length ? lv : null;
    });
    if (any) built[m.key] = md.hum = hum;
  }
  // Modèles sans altitude propre : profil du modèle parent, heure par heure. Pas celui d'un parent gardé d'un
  // calcul plus ancien : l'humidité sert à relever la base des nuages, on ne la relève pas sur la foi du passé.
  const vieux = (k) => !!(d.kept && d.kept[k] && !d.kept[k].last);
  for (const [key, from] of Object.entries(HUM_FROM)) {
    const md = d.models[key];
    const src = d.models[from];
    if (!md || md.hum || !src || !built[from] || (vieux(from) && !vieux(key))) continue;
    md.hum = md.times.map((t) => { const k = src.idx.get(t); return k == null ? null : src.hum[k]; });
    md.humFrom = from;
  }
  return d;
}

// Met en forme toutes les réponses
export function parseAll(raw) {
  const models = {};
  const errors = {};
  const kept = {}; // modèles gardés d'un téléchargement précédent (voir keepModels) : { at, last }
  for (const m of MODELS) {
    const r = raw && raw[m.key];
    if (r && r.ok) {
      try {
        models[m.key] = parseModel(m, r.jsons);
        if (r.at) kept[m.key] = { at: r.at, last: !!r.last };
      } catch (e) {
        errors[m.key] = 'données illisibles';
      }
    } else {
      errors[m.key] = (r && r.error) || 'indisponible';
    }
  }
  const list = MODELS.map((m) => models[m.key]).filter(Boolean);
  const fresh = list.filter((md) => !kept[md.key]);
  const first = fresh[0] || list[0];
  if (!first) return { models, errors, kept, times: [], dates: [], sun: {}, elevation: null, utcOffset: 0, timezone: null };

  const tset = new Set();
  list.forEach((md) => md.times.forEach((t) => tset.add(t)));
  let times = [...tset].sort();
  // Version gardée reçue avant minuit : ses heures de la veille ne rouvrent pas un jour passé
  if (fresh.length) {
    const debut = fresh.map((md) => md.times[0]).sort()[0];
    times = times.filter((t) => t >= debut);
  }
  const group = (ts) => {
    const out = [];
    ts.forEach((t, i) => {
      const date = t.slice(0, 10);
      if (!out.length || out[out.length - 1].date !== date) out.push({ date, idx: [] });
      out[out.length - 1].idx.push(i);
    });
    return out;
  };
  let dates = group(times);
  // Après un passage à l'heure d'été, la dernière heure reçue tombe à minuit du jour suivant :
  // ce « jour » en trop, d'une heure, n'est pas affiché
  const last = dates[dates.length - 1];
  if (dates.length > FORECAST_DAYS && last.idx.length < 6) {
    times = times.slice(0, last.idx[0]);
    dates = group(times);
  }

  // Lever et coucher du soleil, à l'heure murale réelle, avec leur instant exact (ms)
  const sun = {};
  for (const md of list) {
    const d = md.daily;
    if (!d || !Array.isArray(d.sunrise) || !Array.isArray(d.sunset)) continue;
    d.sunrise.forEach((r0, j) => {
      const s0 = d.sunset[j];
      if (!r0 || !s0) return;
      const sunrise = wallTime(r0, md.utcOffset, md.timezone);
      const day = sunrise.slice(0, 10);
      if (!sun[day]) sun[day] = { sunrise, sunset: wallTime(s0, md.utcOffset, md.timezone), sunriseMs: instantOf(r0, md.utcOffset), sunsetMs: instantOf(s0, md.utcOffset) };
    });
  }
  return { models, errors, kept, times, dates, sun, elevation: first.elevation, utcOffset: first.utcOffset, timezone: first.timezone };
}

// Recherche de communes (France en premier)
export async function searchPlaces(q, opts = {}) {
  const p = new URLSearchParams({ name: q, count: '10', language: 'fr', format: 'json' });
  const j = await getJson(`${API_GEOCODE}?${p}`, { prio: 0, ...opts });
  const res = (j.results || []).map((r) => ({
    name: r.name,
    sub: [r.admin2, r.admin1, r.country_code !== 'FR' ? r.country : null].filter(Boolean).join(', '),
    lat: r.latitude,
    lon: r.longitude,
    elev: isNum(r.elevation) ? r.elevation : null,
    fr: r.country_code === 'FR',
  }));
  return res.sort((a, b) => Number(b.fr) - Number(a.fr));
}

// Lecture de coordonnées tapées à la main : "45.62, -1.03", "45,62 -1,03", "45.62;-1.03"
export function parseCoords(s) {
  const str = String(s || '').replace(/°/g, '').trim();
  if (!str) return null;
  let parts;
  if (str.includes(';')) parts = str.split(';');
  else if (/,\s/.test(str)) parts = str.split(/,\s+/); // « 45.62, -1.03 », « 45,62, -1,03 »
  else if (/\s/.test(str)) parts = str.split(/\s+/); // « 45,62 -1,03 »
  else {
    parts = str.split(','); // « 45.62,-1.03 »
    if (parts.length === 4) parts = [`${parts[0]},${parts[1]}`, `${parts[2]},${parts[3]}`]; // « 45,62,-1,03 »
  }
  if (parts.length !== 2) return null;
  // Deux nombres écrits en entier : « 45.62, » (saisie en cours) n'est pas « 45.62, 0 »
  const num = (p) => { const t = p.trim().replace(',', '.'); return /^[+-]?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN; };
  const [a, b] = parts.map(num);
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: a, lon: b };
}
