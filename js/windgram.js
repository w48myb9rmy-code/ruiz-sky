// RUIZ SKY — windgram et sondage, présentés comme dans les outils de vol libre (Meteo-Parapente, RASP)
//  - windgram : altitude au-dessus de la mer de bas en haut, heures de gauche à droite.
//    En haut, les nuages hauts, moyens et bas (gris d'autant plus foncé que le ciel est couvert).
//    Flèches de vent (là où va l'air) : plus épaisses et plus chaudes quand le vent forcit
//    (vert, jaune, orange, rouge, violet). Thermiques estimés en jaune, du sol à leur plafond
//    (plus c'est foncé, plus ils sont forts). Nuages en altitude en gris, sol du modèle en gris.
//    En bas : pluie de l'heure (mm) puis les heures ; l'heure choisie est en gras.
//  - sondage (émagramme simplifié) : altitude en mètres sur une échelle linéaire, isothermes obliques,
//    température en trait plein (rouge : instabilité absolue, vert : instabilité conditionnelle),
//    point de rosée en bleu, couches instables en jaune, plafond des thermiques en pointillé,
//    vent par altitude à droite.
// Fonctions pures : elles renvoient du texte SVG et se testent sans navigateur.
import { MODELS, FORECAST_DAYS, API_FORECAST } from './config.js';
import { toUV, interpolateProfile } from './wind.js';
import { thermalAt, DRY_LAPSE } from './thermal.js';
import { fmtSpeed, speedFromKmh, speedLabel, fmtHeight, M_PER_FT } from './units.js';
import { isNum, esc, fmtDec } from './util.js';
import { getJson, friendlyError } from './meteo.js';

// Modèles qui calculent le vent en altitude (AROME HD s'arrête à 100 m)
export const WG_MODELS = ['arome', 'arpege', 'iconeu', 'ecmwf'];
// Niveaux de pression ajoutés pour le windgram : jusqu'à 600 hPa, soit environ 4 200 m
export const WG_EXTRA = { arome: [750, 650, 600], arpege: [750, 650, 600], iconeu: [600], ecmwf: [600] };
export const WG_TOPS = [2000, 4000];
// Couleurs du vent (km/h) : vert sous 20, jaune puis orange de 20 à 40, rouge de 40 à 60, violet au-delà
export const WG_STEPS = [10, 20, 30, 40, 50, 60];
// Inclinaison des isothermes (°C par mètre) : un air qui se refroidit de 6,5 °C par km paraît vertical
export const SKEW = 0.0065;
const ROWS = 16; // lignes de flèches sur la hauteur du graphique

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const byH = (a, b) => a.h - b.h;

export function wgClass(kmh) {
  if (!isNum(kmh)) return null;
  let c = 0;
  while (c < WG_STEPS.length && kmh >= WG_STEPS[c]) c++;
  return c;
}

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
export function dewPoint(tc, rh) {
  const r = clamp(rh, 1, 100);
  const a = 17.62;
  const b = 243.12;
  const g = Math.log(r / 100) + (a * tc) / (b + tc);
  return (b * g) / (a - g);
}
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
      return { ok: true, mode, json: { elevation: j.elevation, hourly: j.hourly } };
    } catch (e) {
      last = e;
      const m = String((e && e.message) || e);
      if ((e && e.name === 'AbortError') || /failed to fetch|networkerror|load failed|network|too many|concurrent|limit exceeded/i.test(m)) break;
    }
  }
  return { ok: false, error: friendlyError(last) };
}

// Niveaux complémentaires rangés par heure du modèle : [{ p, h (m sol), t, rh, td, cc, u?, v? }]
export function parseExtras(md, json) {
  if (!md || !json || !json.hourly || !Array.isArray(json.hourly.time)) return null;
  const H = json.hourly;
  const pres = [...new Set(Object.keys(H).map((k) => k.match(/^geopotential_height_(\d+)hPa$/)).filter(Boolean).map((m) => +m[1]))];
  const at = new Map(H.time.map((t, i) => [t, i]));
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

// ------------------------------------------------------------ mise en page commune
// Lignes de flèches : une au sol (vent à 10 m), puis une par tranche de hauteur
export function rowsFor(elev, top) {
  const step = top / ROWS;
  const rows = [{ ground: true, h: 10, alt: elev + 10 }];
  for (let j = 1; j <= ROWS; j++) {
    const alt = (j - 0.5) * step;
    if (alt < elev + step) continue; // tranche trop proche du sol : la ligne « sol » la représente
    rows.push({ ground: false, h: alt - elev, alt });
  }
  return { step, rows };
}

// Graduations de l'axe des altitudes
export function axisTicks(top, unit) {
  const out = [];
  if (unit === 'ft') {
    const step = top > 3000 ? 2000 : 1000;
    for (let ft = step; ft * M_PER_FT <= top + 1; ft += step) out.push({ alt: ft * M_PER_FT, label: String(ft) });
  } else {
    const step = top / 8;
    for (let m = step; m <= top + 0.5; m += step) out.push({ alt: m, label: String(Math.round(m)) });
  }
  return out;
}

// Flèche de vent : là où va l'air ; épaisseur et couleur selon la force.
// Un liseré couleur du fond la garde lisible sur le jaune des thermiques et le gris des nuages.
function arrowSvg(cx, cy, dir, kmh, L) {
  if (!isNum(dir) || !isNum(kmh)) return '';
  if (kmh < 1) return `<circle class="wgcalm" cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(Math.max(2, L * 0.2))}"/>`;
  const sw = 1.15 + 2.35 * Math.min(1, kmh / 60);
  const h = L / 2;
  const hw = L * 0.3;
  const rot = Math.round((dir + 180) % 360);
  const d = `M0 ${r1(h)}V${r1(-h)}M${r1(-hw)} ${r1(-h + hw)}L0 ${r1(-h)}L${r1(hw)} ${r1(-h + hw)}`;
  return `<g transform="translate(${r1(cx)} ${r1(cy)}) rotate(${rot})"><path class="wgah" stroke-width="${r1(sw + 1.6)}" d="${d}"/><path class="wga g${wgClass(kmh)}" stroke-width="${r1(sw)}" d="${d}"/></g>`;
}

const cloudAlpha = (v) => r2(0.12 + 0.7 * clamp(v, 0, 100) / 100);

function cumulus(cx, cy, s) {
  return `<g class="wgcu"><circle cx="${r1(cx - s * 0.55)}" cy="${r1(cy)}" r="${r1(s * 0.5)}"/><circle cx="${r1(cx + s * 0.1)}" cy="${r1(cy - s * 0.3)}" r="${r1(s * 0.62)}"/><circle cx="${r1(cx + s * 0.62)}" cy="${r1(cy + s * 0.05)}" r="${r1(s * 0.42)}"/></g>`;
}

// ------------------------------------------------------------ windgram
// Deux dessins côte à côte : l'axe des altitudes (fixe) et le graphique, qui défile sur le côté
// quand les heures ne tiennent pas dans la largeur de l'écran.
export const WG_ROW = 26; // hauteur d'une ligne de flèches (px)
export const WG_MIN_COL = 34; // largeur minimale d'une heure : la flèche et sa vitesse

// o : { md, ext, cols (buildColumns), st (réglages), top (m), sel (heure choisie), width (place disponible), label }
export function renderWindgram(o) {
  const { md, ext = null, cols, st, top = 4000, sel = null, width = 360, label = '' } = o;
  const unit = st.height === 'ft' ? 'ft' : 'm';
  const W = Math.max(280, Math.round(width));
  const padL = unit === 'ft' ? 52 : 46; // axe : place pour « 4000 m » ou « 12000 ft »
  const padR = 2;
  const n = Math.max(1, cols.list.length);
  // L'écran montre toujours un nombre entier d'heures : aucune colonne coupée au bord
  const avail = W - padL - padR;
  const fit = Math.max(1, Math.floor(avail / WG_MIN_COL));
  const cw = avail / Math.min(n, fit);
  const BW = Math.ceil(n * cw + padR);
  const bandTop = 2;
  const bandRow = 9;
  const chartTop = bandTop + 3 * bandRow + 8;
  const rowH = WG_ROW;
  const chartH = ROWS * rowH;
  const chartBot = chartTop + chartH;
  const precipY = chartBot + 15;
  const hourY = precipY + 18;
  const H = hourY + 6;
  const elev = isNum(md.elevation) ? md.elevation : 0;
  const y = (alt) => chartTop + chartH * (1 - clamp(alt, 0, top) / top);
  const { step, rows } = rowsFor(elev, top);
  const L = Math.min(cw * 0.46, rowH * 0.8, 17);
  const drawY = (row) => (row.ground ? y(elev + step / 2) : y(row.alt));
  const xOf = (ci) => ci * cw;
  const cwp = r1(cw + 0.4); // léger recouvrement : pas de fente entre deux colonnes
  const full = r1(n * cw);

  const colData = cols.list.map((c, ci) => {
    const k = md.idx.get(c.t);
    if (k == null) return { c, ci, k: null, pr: null, th: null };
    return { c, ci, k, pr: profileAt(md, ext, k), th: thermalAt(md, k) };
  });
  const hasData = colData.some((cd) => cd.pr && cd.pr.wind.length);
  // Jour aéronautique (lever − 30 min → coucher + 30 min) : ses heures, quand le lever et le coucher sont connus
  const ja = cols.win ? colData.filter((cd) => !cd.c.night).map((cd) => cd.ci) : [];
  const dayTop = hourY - 13; // pastille ambrée derrière les heures du jour aéronautique
  const dayH = 18;

  // Axe des altitudes (reste en place quand le graphique défile)
  const A = [];
  const ticks = axisTicks(top, unit);
  A.push(`<text class="wglab" x="${padL - 5}" y="${r1(bandTop + 1.5 * bandRow + 3.6)}" text-anchor="end">nuages</text>`);
  ticks.forEach((tk, i) => {
    A.push(`<text class="wgax" x="${padL - 5}" y="${r1(y(tk.alt) + 4)}" text-anchor="end">${tk.label}${i === ticks.length - 1 ? ` ${unit}` : ''}</text>`);
  });
  A.push(`<text class="wgax" x="${padL - 5}" y="${r1(drawY(rows[0]) + 4)}" text-anchor="end">sol</text>`);
  A.push(`<text class="wglab" x="${padL - 5}" y="${precipY}" text-anchor="end">pluie</text>`);
  const axis = `<svg class="wgsvg" viewBox="0 0 ${padL} ${H}" width="${padL}" height="${H}" aria-hidden="true">${A.join('')}</svg>`;

  const P = [];
  P.push('<defs><pattern id="wgHatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V5" class="wghl"/></pattern></defs>');

  // Nuages hauts, moyens, bas
  P.push(`<rect class="wgband" x="0" y="${bandTop}" width="${full}" height="${3 * bandRow}" rx="2"/>`);
  for (const cd of colData) {
    if (cd.k == null) continue;
    ['chigh', 'cmid', 'clow'].forEach((key, j) => {
      const v = md[key] && md[key][cd.k];
      if (!isNum(v) || v < 5) return;
      P.push(`<rect class="wgcl" x="${r1(xOf(cd.ci))}" y="${bandTop + j * bandRow}" width="${cwp}" height="${bandRow}" fill-opacity="${cloudAlpha(v)}"/>`);
    });
  }

  // Thermiques estimés : du sol au plafond, plus foncé quand ils sont plus forts
  for (const cd of colData) {
    if (!cd.th || !cd.th.cls) continue;
    const yt = y(elev + cd.th.top);
    const yb = y(elev);
    if (yb - yt < 0.5) continue;
    P.push(`<rect class="wgth th${cd.th.cls}" x="${r1(xOf(cd.ci))}" y="${r1(yt)}" width="${cwp}" height="${r1(yb - yt)}"/>`);
  }

  // Nuages en altitude (humidité du modèle, quand elle est téléchargée)
  for (const cd of colData) {
    const cl = cd.pr ? cd.pr.cloud : [];
    for (let i = 0; i < cl.length; i++) {
      const v = cl[i].cc;
      if (!isNum(v) || v < 10) continue;
      const lo = elev + (i ? (cl[i - 1].h + cl[i].h) / 2 : Math.max(0, cl[i].h - 150));
      const hi = elev + (i < cl.length - 1 ? (cl[i].h + cl[i + 1].h) / 2 : cl[i].h + 250);
      if (lo >= top) continue;
      const yt = y(hi);
      const yb = y(lo);
      if (yb - yt < 0.5) continue;
      P.push(`<rect class="wgcl" x="${r1(xOf(cd.ci))}" y="${r1(yt)}" width="${cwp}" height="${r1(yb - yt)}" fill-opacity="${r2(cloudAlpha(v) * 0.85)}"/>`);
    }
  }

  // Au-dessus du dernier niveau calculé : hachures (pas de donnée)
  for (const cd of colData) {
    const maxAlt = cd.pr && cd.pr.wind.length ? elev + cd.pr.wind[cd.pr.wind.length - 1].h : elev;
    if (maxAlt >= top - 1) continue;
    P.push(`<rect class="wgna" x="${r1(xOf(cd.ci))}" y="${chartTop}" width="${cwp}" height="${r1(y(maxAlt) - chartTop)}" fill="url(#wgHatch)"/>`);
  }

  // Sol du modèle et graduations
  if (elev > 0) P.push(`<rect class="wgground" x="0" y="${r1(y(elev))}" width="${full}" height="${r1(chartBot - y(elev))}"/>`);
  P.push(`<line class="wgsoil" x1="0" x2="${full}" y1="${r1(y(elev))}" y2="${r1(y(elev))}"/>`);
  for (const tk of ticks) {
    const yy = r1(y(tk.alt));
    P.push(`<line class="wggrid" x1="0" x2="${full}" y1="${yy}" y2="${yy}"/>`);
  }

  // Plafond des thermiques (pointillé) et cumulus quand ils l'arrêtent
  for (const cd of colData) {
    if (!cd.th || !cd.th.cls || cd.th.capped) continue;
    const a = elev + cd.th.top;
    if (a >= top) continue;
    const yy = r1(y(a));
    const x = xOf(cd.ci);
    P.push(`<line class="wgceil" x1="${r1(x + 0.6)}" x2="${r1(x + cw - 0.6)}" y1="${yy}" y2="${yy}"/>`);
    if (cd.th.cu != null) P.push(cumulus(x + cw / 2, yy - 4, Math.min(cw * 0.3, 8)));
  }

  // Flèches de vent et leur vitesse, comme sur les sites de vol libre
  for (const cd of colData) {
    if (!cd.pr) continue;
    const ax = xOf(cd.ci) + cw * 0.3;
    const nx = xOf(cd.ci) + cw * 0.74;
    for (const row of rows) {
      const r = interpolateProfile(cd.pr.wind, row.h);
      if (!r) continue;
      const yy = drawY(row);
      P.push(arrowSvg(ax, yy, r.dir, r.speed, L));
      P.push(`<text class="wgsp" x="${r1(nx)}" y="${r1(yy + 3.8)}" text-anchor="middle">${r.speed < 1 ? '0' : fmtSpeed(r.speed, st.speed)}</text>`);
    }
  }

  // Nuit aéronautique : colonnes grisées, pour que le jour aéronautique ressorte
  for (const cd of colData) {
    if (cd.c.night) P.push(`<rect class="wgnight" x="${r1(xOf(cd.ci))}" y="${bandTop}" width="${cwp}" height="${r1(precipY + 5 - bandTop)}"/>`);
  }
  // Jour aéronautique : un trait ambré à chaque bord (entre nuit et jour), du haut du graphique
  // jusqu'à la pastille ambrée qui regroupe ses heures en bas
  if (ja.length) {
    const edges = [];
    if (ja[0] > 0) edges.push(xOf(ja[0]));
    if (ja[ja.length - 1] < n - 1) edges.push(xOf(ja[ja.length - 1] + 1));
    for (const x of edges) P.push(`<line class="wgja" x1="${r1(x)}" x2="${r1(x)}" y1="${bandTop}" y2="${r1(dayTop)}"/>`);
    const x0 = xOf(ja[0]) + 1.5;
    const x1 = xOf(ja[ja.length - 1]) + cw - 1.5;
    P.push(`<rect class="wgday" x="${r1(x0)}" y="${r1(dayTop)}" width="${r1(Math.max(4, x1 - x0))}" height="${dayH}" rx="${dayH / 2}"/>`);
  }

  // Heure choisie : encadrée, chiffre en gras
  const si = sel ? cols.list.findIndex((c) => c.t === sel) : -1;
  if (si >= 0) P.push(`<rect class="wgsel" x="${r1(xOf(si) + 0.8)}" y="${bandTop - 1}" width="${r1(Math.max(2, cw - 1.6))}" height="${r1(hourY + 5 - bandTop)}" rx="5"/>`);

  // Pluie de l'heure (mm) et heures
  for (const cd of colData) {
    const cx = r1(xOf(cd.ci) + cw / 2);
    const v = cd.k != null ? md.precip[cd.k] : null;
    if (isNum(v) && v >= 0.05) P.push(`<text class="wgrain" x="${cx}" y="${precipY}" text-anchor="middle">${v < 10 ? fmtDec(v, 1) : Math.round(v)}</text>`);
    const cls = `wghr${ja.length ? (cd.c.night ? ' nt' : ' day') : ''}${cd.c.t === sel ? ' on' : ''}${cd.c.now ? ' now' : ''}`;
    P.push(`<text class="${cls}" x="${cx}" y="${hourY}" text-anchor="middle">${Number(cd.c.t.slice(11, 13))}</text>`);
  }
  P.push(`<rect class="wgframe" x="0.5" y="${chartTop}" width="${r1(n * cw - 1)}" height="${chartH}"/>`);

  // Zones à toucher : une par heure
  for (const cd of colData) P.push(`<rect class="wghit" data-t="${esc(cd.c.t)}" x="${r1(xOf(cd.ci))}" y="0" width="${r1(cw)}" height="${H}"/>`);

  const aria = `Windgram ${label} : vent et sa vitesse, thermiques et nuages de 0 à ${top} m d'altitude, heure par heure`;
  const body = `<svg class="wgsvg" viewBox="0 0 ${BW} ${H}" width="${BW}" height="${H}" role="img" aria-label="${esc(aria)}" data-top="${top}" data-ct="${chartTop}" data-ch="${chartH}">${P.join('')}</svg>`;
  return { axis, body, svg: axis + body, hasData, chartTop, chartH, height: H, cw, bodyWidth: BW, axisWidth: padL };
}

// ------------------------------------------------------------ sondage
export const skewX = (t, alt) => t + SKEW * alt;

// Bornes de l'axe des températures pour une journée (le graphique ne saute pas d'une heure à l'autre)
export function soundingRange(md, ext, ks, top) {
  let tlo = Infinity;
  let thi = -Infinity;
  let dlo = Infinity;
  for (const k of ks) {
    if (k == null) continue;
    const pr = profileAt(md, ext, k);
    for (const x of pr.temp) {
      const alt = pr.elev + x.h;
      if (!isNum(x.t) || alt > top) continue;
      const X = skewX(x.t, alt);
      tlo = Math.min(tlo, X);
      thi = Math.max(thi, X);
    }
    for (const x of pr.hum) {
      const alt = pr.elev + x.h;
      if (!isNum(x.td) || alt > top) continue;
      dlo = Math.min(dlo, skewX(x.td, alt));
    }
  }
  if (!Number.isFinite(tlo)) return null;
  // Point de rosée très bas (air sec) : coupé au bord plutôt que d'écraser la température
  let lo = Math.floor(Math.max(Math.min(tlo, dlo), tlo - 22) - 3);
  let hi = Math.ceil(thi + 3);
  if (hi - lo < 30) {
    const m = (lo + hi) / 2;
    lo = Math.floor(m - 15);
    hi = Math.ceil(m + 15);
  }
  return [lo, hi];
}

// o : { md, ext, k, st, top, width, xr }
export function renderSounding(o) {
  const { md, ext = null, k, st, top = 4000, width = 360, xr = null } = o;
  if (k == null || !md) return { svg: '', ok: false };
  const unit = st.height === 'ft' ? 'ft' : 'm';
  const W = Math.max(280, Math.round(width));
  const H = Math.round(clamp(W * 1.08, 320, 540));
  const padL = unit === 'ft' ? 52 : 46; // place pour « 4000 m » ou « 12000 ft »
  const padR = 50;
  const padT = 8;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const pr = profileAt(md, ext, k);
  const elev = pr.elev;
  const range = xr || soundingRange(md, ext, [k], top) || [-10, 30];
  const [xa, xb] = range;
  const y = (alt) => padT + plotH * (1 - clamp(alt, 0, top) / top);
  const px = (X) => padL + ((X - xa) / (xb - xa)) * plotW;
  const P = [];
  P.push(`<defs><clipPath id="sdClip"><rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}"/></clipPath></defs>`);

  // Couches instables en jaune
  const segs = stability(pr.temp, elev);
  for (const s of segs) {
    if (s.kind === 'stable') continue;
    const a0 = elev + s.h0;
    const a1 = elev + s.h1;
    if (a0 >= top) continue;
    const yt = y(a1);
    const yb = y(a0);
    if (yb - yt < 0.3) continue;
    P.push(`<rect class="sdu ${s.kind}" x="${padL}" y="${r1(yt)}" width="${plotW}" height="${r1(yb - yt)}"/>`);
  }
  // Sol du modèle
  if (elev > 0) P.push(`<rect class="wgground" x="${padL}" y="${r1(y(elev))}" width="${plotW}" height="${r1(padT + plotH - y(elev))}"/>`);

  // Isothermes obliques
  const iso = [];
  for (let T = -70; T <= 50; T += 10) {
    iso.push(`<line class="sdiso${T === 0 ? ' zero' : ''}" x1="${r1(px(T))}" y1="${r1(y(0))}" x2="${r1(px(T + SKEW * top))}" y2="${r1(y(top))}"/>`);
  }
  P.push(`<g clip-path="url(#sdClip)">${iso.join('')}</g>`);

  // Graduations
  const ticks = axisTicks(top, unit);
  ticks.forEach((tk, i) => {
    const yy = r1(y(tk.alt));
    P.push(`<line class="wggrid" x1="${padL}" x2="${padL + plotW}" y1="${yy}" y2="${yy}"/>`);
    P.push(`<text class="wgax" x="${padL - 4}" y="${r1(yy + 3.5)}" text-anchor="end">${tk.label}${i === ticks.length - 1 ? ` ${unit}` : ''}</text>`);
  });

  // Température (couleur selon la stabilité) et point de rosée
  const lines = [];
  for (const s of segs) {
    const a0 = elev + s.h0;
    const a1 = elev + s.h1;
    lines.push(`<line class="sdt ${s.kind}" x1="${r1(px(skewX(s.t0, a0)))}" y1="${r1(y(a0))}" x2="${r1(px(skewX(s.t1, a1)))}" y2="${r1(y(a1))}"/>`);
  }
  const dew = pr.hum.filter((x) => isNum(x.td));
  if (dew.length >= 2) {
    lines.push(`<polyline class="sdd" points="${dew.map((x) => `${r1(px(skewX(x.td, elev + x.h)))},${r1(y(elev + x.h))}`).join(' ')}"/>`);
  } else if (dew.length === 1) {
    lines.push(`<circle class="sddot" cx="${r1(px(skewX(dew[0].td, elev + dew[0].h)))}" cy="${r1(y(elev + dew[0].h))}" r="3"/>`);
  }
  P.push(`<g clip-path="url(#sdClip)">${lines.join('')}</g>`);

  // Plafond des thermiques estimé
  const th = thermalAt(md, k);
  if (th && th.cls && !th.capped && elev + th.top < top) {
    const yy = r1(y(elev + th.top));
    const txt = th.cu != null ? `base des cumulus ≈ ${fmtHeight(th.top, unit)} sol` : `plafond ≈ ${fmtHeight(th.top, unit)} sol`;
    P.push(`<line class="sdceil" x1="${padL}" x2="${padL + plotW}" y1="${yy}" y2="${yy}"/>`);
    P.push(`<text class="sdceilt" x="${padL + plotW - 4}" y="${r1(yy - 4)}" text-anchor="end">${esc(txt)}</text>`);
  }

  // Vent par altitude, à droite
  const { step, rows } = rowsFor(elev, top);
  const rowH = plotH / ROWS;
  const Ls = Math.max(7, Math.min(rowH * 0.9, 15));
  const xw = W - padR + 11;
  for (const row of rows) {
    const r = interpolateProfile(pr.wind, row.h);
    if (!r) continue;
    const yy = row.ground ? y(elev + step / 2) : y(row.alt);
    P.push(arrowSvg(xw, yy, r.dir, r.speed, Ls));
    P.push(`<text class="sdws" x="${xw + 10}" y="${r1(yy + 3.4)}">${fmtSpeed(r.speed, st.speed)}</text>`);
  }
  P.push(`<text class="wglab" x="${W - padR / 2}" y="${H - 7}" text-anchor="middle">${esc(speedLabel(st.speed) === 'nœuds' ? 'nd' : speedLabel(st.speed))}</text>`);

  // Températures des isothermes en bas
  for (let T = -70; T <= 50; T += 10) {
    const xx = px(T);
    if (xx < padL + 8 || xx > padL + plotW - 8) continue;
    P.push(`<text class="sdlab" x="${r1(xx)}" y="${H - 7}" text-anchor="middle">${T} °C</text>`);
  }
  P.push(`<rect class="wgframe" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}"/>`);

  const svg = `<svg class="wgsvg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(`Sondage : température, point de rosée et vent de 0 à ${top} m d'altitude`)}">${P.join('')}</svg>`;
  return { svg, ok: true, th, segs, profile: pr };
}

// Légende des couleurs du vent dans l'unité choisie
export function wgScale(unit) {
  const edges = [0, ...WG_STEPS];
  return edges.map((lo, i) => {
    const hi = edges[i + 1];
    const a = Math.round(speedFromKmh(lo, unit));
    const txt = hi == null ? `≥ ${a}` : `${a}–${Math.round(speedFromKmh(hi, unit))}`;
    const sw = r1(1.4 + i * 0.3);
    return `<span class="chip wgk"><svg class="wgsw g${i}" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 11V1.5M2.6 4.9 6 1.5l3.4 3.4" stroke-width="${sw}"/></svg>${txt}</span>`;
  }).join('');
}
