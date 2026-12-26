// RUIZ SKY — données du Windgram : ce que chaque modèle calcule du sol à 4 000 m, et la physique de l'air
// Le dessin est dans wgscene.js, l'écran dans vuewg.js. Fonctions pures, sauf le téléchargement complémentaire.
import { MODELS, FORECAST_DAYS, API_FORECAST } from './config.js';
import { toUV, dewPoint } from './wind.js';
import { DRY_LAPSE } from './thermal.js';
import { isNum, wallTimes } from './util.js';
import { getJson, friendlyError } from './meteo.js';

// Modèles qui calculent le vent en altitude (AROME HD s'arrête à 100 m)
export const WG_MODELS = ['arome', 'arpege', 'iconeu', 'ecmwf'];
// Niveaux de pression ajoutés pour le windgram : jusqu'à 600 hPa, soit environ 4 200 m
export const WG_EXTRA = { arome: [750, 650, 600], arpege: [750, 650, 600], iconeu: [600], ecmwf: [600] };

const byH = (a, b) => a.h - b.h;

// ------------------------------------------------------------ physique de l'air
// Pression standard (hPa) à une altitude (m)
export function pressureAt(alt) {
  return 1013.25 * Math.pow(1 - 2.25577e-5 * Math.max(0, alt), 5.25588);
}
// Pression de vapeur saturante (hPa), formule de Magnus
export function satVapor(tc) {
  return 6.112 * Math.exp((17.67 * tc) / (tc + 243.5));
}
// Point de rosée (°C) à partir de la température (°C) et de l'humidité relative (%)
export { dewPoint };
// Refroidissement d'une bulle d'air saturée qui monte (°C par mètre)
export function moistLapse(tc, p) {
  const T = tc + 273.15;
  const es = satVapor(tc);
  const rs = (0.622 * es) / Math.max(1, p - es);
  const Lv = 2.501e6;
  const Rd = 287.05;
  return (9.81 * (1 + (Lv * rs) / (Rd * T))) / (1005 + (Lv * Lv * rs * 0.622) / (Rd * T * T));
}

// Couches du sondage : 'abs' l'air se refroidit plus vite que l'adiabatique sèche (instabilité absolue),
// 'cond' entre l'adiabatique humide et la sèche (instable si l'air est saturé), 'stable' sinon.
export function stability(temp, elev = 0) {
  const L = (temp || []).filter((x) => isNum(x.t) && isNum(x.h)).sort(byH);
  const out = [];
  for (let i = 0; i < L.length - 1; i++) {
    const a = L[i];
    const b = L[i + 1];
    const dz = b.h - a.h;
    if (dz <= 0) continue;
    const lapse = (a.t - b.t) / dz;
    const moist = moistLapse((a.t + b.t) / 2, pressureAt(elev + (a.h + b.h) / 2));
    const kind = lapse > DRY_LAPSE + 1e-4 ? 'abs' : lapse > moist ? 'cond' : 'stable';
    out.push({ h0: a.h, h1: b.h, t0: a.t, t1: b.t, lapse, kind });
  }
  return out;
}

// Hauteur (m sol) où la température passe sous 0 °C en montant, ou null
export function freezingLevel(temp) {
  const L = (temp || []).filter((x) => isNum(x.t) && isNum(x.h)).sort(byH);
  if (L.length && L[0].t <= 0) return L[0].h;
  for (let i = 0; i < L.length - 1; i++) {
    const a = L[i];
    const b = L[i + 1];
    if (a.t > 0 && b.t <= 0) return a.h + ((b.h - a.h) * a.t) / (a.t - b.t);
  }
  return null;
}

// ------------------------------------------------------------ données complémentaires
// Le windgram demande en plus, pour le modèle choisi : humidité, nuages, température et géopotentiel
// de chaque niveau de pression, et le vent des niveaux ajoutés (WG_EXTRA). Ce téléchargement est
// séparé de la prévision : s'il échoue, le windgram s'affiche quand même avec la prévision.
export const wgSource = (model) => (model && model.sources.find((s) => s.pressure && s.pressure.length)) || null;

// mode : 'full' (niveaux ajoutés compris), 'lite' (niveaux de la prévision seulement), 'min' (sans les nuages)
export function extrasVars(src, extra, mode = 'full') {
  const added = mode === 'full' ? (extra || []).filter((p) => !src.pressure.includes(p)) : [];
  const v = [];
  for (const p of [...src.pressure, ...added]) {
    v.push(`temperature_${p}hPa`, `relative_humidity_${p}hPa`);
    if (mode !== 'min') v.push(`cloud_cover_${p}hPa`);
    v.push(`geopotential_height_${p}hPa`);
  }
  for (const p of added) v.push(`wind_speed_${p}hPa`, `wind_direction_${p}hPa`);
  return v;
}

export function buildExtrasUrl(loc, modelKey, mode = 'full') {
  const model = MODELS.find((m) => m.key === modelKey);
  const src = wgSource(model);
  if (!src) return null;
  const p = new URLSearchParams({
    latitude: (+loc.lat).toFixed(4),
    longitude: (+loc.lon).toFixed(4),
    hourly: extrasVars(src, WG_EXTRA[modelKey], mode).join(','),
    models: src.api,
    timezone: 'auto',
    forecast_days: String(FORECAST_DAYS),
    wind_speed_unit: 'kmh',
  });
  return `${API_FORECAST}?${p}`;
}

// Essai complet, puis allégé si le serveur refuse la demande (sans les niveaux ajoutés, puis sans les nuages)
export async function fetchExtras(loc, modelKey, opts = {}) {
  let last = null;
  for (const mode of ['full', 'lite', 'min']) {
    const url = buildExtrasUrl(loc, modelKey, mode);
    if (!url) return { ok: false, error: 'pas de données en altitude pour ce modèle' };
    try {
      const j = await getJson(url, { prio: 3, ...opts });
      if (!j || !j.hourly || !Array.isArray(j.hourly.time)) throw new Error('réponse vide');
      return { ok: true, mode, json: { elevation: j.elevation, timezone: j.timezone, utc_offset_seconds: j.utc_offset_seconds, hourly: j.hourly } };
    } catch (e) {
      last = e;
      const m = String((e && e.message) || e);
      if ((e && (e.name === 'AbortError' || e.limit || e.busy)) || /failed to fetch|networkerror|load failed|network|too many|concurrent|limit exceeded/i.test(m)) break;
    }
  }
  return { ok: false, error: friendlyError(last) };
}

// Niveaux complémentaires rangés par heure du modèle : [{ p, h (m sol), t, rh, td, cc, u?, v? }]
export function parseExtras(md, json) {
  if (!md || !json || !json.hourly || !Array.isArray(json.hourly.time)) return null;
  const H = json.hourly;
  const pres = [...new Set(Object.keys(H).map((k) => k.match(/^geopotential_height_(\d+)hPa$/)).filter(Boolean).map((m) => +m[1]))];
  // Heures murales réelles, comme la prévision (changement d'heure compris)
  const off = isNum(json.utc_offset_seconds) ? json.utc_offset_seconds : md.utcOffset || 0;
  const at = new Map(wallTimes(H.time, off, json.timezone || md.timezone || null).map((t, i) => [t, i]));
  const val = (name, i) => (Array.isArray(H[name]) && isNum(H[name][i]) ? H[name][i] : null);
  const elev = isNum(md.elevation) ? md.elevation : 0;
  return md.times.map((t) => {
    const i = at.get(t);
    if (i == null) return null;
    const lv = [];
    for (const p of pres) {
      const g = val(`geopotential_height_${p}hPa`, i);
      if (g == null || g - elev <= 0) continue; // niveau sous le sol du modèle
      const L = { p, h: g - elev, t: val(`temperature_${p}hPa`, i), rh: val(`relative_humidity_${p}hPa`, i), cc: val(`cloud_cover_${p}hPa`, i) };
      L.td = L.t != null && L.rh != null ? dewPoint(L.t, L.rh) : null;
      const ws = val(`wind_speed_${p}hPa`, i);
      const wd = val(`wind_direction_${p}hPa`, i);
      if (ws != null && wd != null) Object.assign(L, toUV(ws, wd));
      lv.push(L);
    }
    return lv.sort(byH);
  });
}

// Profil complet d'une heure : vent, température, point de rosée et nuages par hauteur (m sol)
export function profileAt(md, ext, k) {
  const wind = [...((md.levels && md.levels[k]) || [])];
  const temp = [...((md.temps && md.temps[k]) || [])];
  const hum = [];
  const cloud = [];
  if (isNum(md.td2[k])) hum.push({ h: 2, td: md.td2[k], t: md.t2[k] });
  const xl = ext && ext[k];
  if (xl && xl.length) {
    const windP = new Set(wind.filter((x) => x.p).map((x) => x.p));
    const tempP = new Set(temp.filter((x) => x.p).map((x) => x.p));
    const windNS = Math.max(0, ...wind.filter((x) => !x.p).map((x) => x.h));
    const tempNS = Math.max(2, ...temp.filter((x) => !x.p).map((x) => x.h));
    for (const L of xl) {
      if (isNum(L.u) && !windP.has(L.p) && L.h > windNS + 25) wind.push({ h: L.h, u: L.u, v: L.v, src: `${L.p} hPa`, p: L.p });
      if (isNum(L.t) && !tempP.has(L.p) && L.h > tempNS + 25) temp.push({ h: L.h, t: L.t, p: L.p });
      if (isNum(L.td) && L.h > 25) hum.push({ h: L.h, td: L.td, t: L.t, p: L.p });
      if (isNum(L.cc)) cloud.push({ h: L.h, cc: L.cc, p: L.p });
    }
    wind.sort(byH);
    temp.sort(byH);
    hum.sort(byH);
    cloud.sort(byH);
  }
  return { wind, temp, hum, cloud, elev: isNum(md.elevation) ? md.elevation : 0 };
}
