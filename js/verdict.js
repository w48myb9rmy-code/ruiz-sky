// RUIZ SKY — verdict Go / No-Go (lot 2)
// Règle de base : l'appli ne doit jamais dire « vert » à tort.
//  - chaque critère est évalué sur le PIRE des modèles disponibles à cette heure ;
//  - un critère à 80 % ou plus de la limite passe en orange ;
//  - un désaccord entre modèles, un seul modèle, ou une donnée manquante empêchent le vert ;
//  - des données trop anciennes donnent un verdict « ? » (gris).
import { MODELS } from './config.js';
import { interpolateProfile, toUV, cloudBaseAt } from './wind.js';
import { isAeroDay } from './sun.js';
import { isNum } from './util.js';
import { thermalAt, TH_NAMES, thermalClass } from './thermal.js';

export const LEVEL = { GREEN: 0, ORANGE: 1, RED: 2, UNKNOWN: 3 };
export const ORANGE_RATIO = 0.8;
export const MODEL_SPREAD_ORANGE = 10; // km/h d'écart de rafales entre modèles
export const PROBA_ORANGE = 0.2;
export const PROBA_RED = 0.5;
// Part du ciel couverte de nuages bas (%) à partir de laquelle la base des nuages est jugée
export const LOW_CLOUD_MIN = 25;

// Préréglages prudents, à faire valider par le moniteur.
export const PRESETS = {
  debutant: { wind: 15, gust: 20, spread: 8, cross: 5, aloft: 25, shear: 12, base: 500, vis: 5, capeWarn: 100, capeMax: 300, thermWarn: 1.2, thermMax: 2 },
  confirme: { wind: 20, gust: 28, spread: 12, cross: 10, aloft: 35, shear: 18, base: 300, vis: 3, capeWarn: 300, capeMax: 800, thermWarn: 1.8, thermMax: 2.8 },
  expert: { wind: 25, gust: 35, spread: 15, cross: 12, aloft: 40, shear: 22, base: 300, vis: 1.5, capeWarn: 500, capeMax: 1200, thermWarn: 2.5, thermMax: 3.5 },
};
export const LEVEL_NAMES = { debutant: 'Débutant', confirme: 'Confirmé', expert: 'Expérimenté' };

export const LIMIT_FIELDS = [
  { key: 'wind', label: 'Vent moyen au sol, maximum', unit: 'km/h', step: 1 },
  { key: 'gust', label: 'Rafales au sol, maximum', unit: 'km/h', step: 1 },
  { key: 'spread', label: 'Écart rafales − vent moyen, maximum', unit: 'km/h', step: 1 },
  { key: 'cross', label: 'Vent de travers au décollage, maximum', unit: 'km/h', step: 1 },
  { key: 'aloft', label: "Vent en l'air (50 à 300 m), maximum", unit: 'km/h', step: 1 },
  { key: 'shear', label: 'Écart de vent entre 10 et 150 m, maximum', unit: 'km/h', step: 1 },
  { key: 'base', label: 'Base des nuages, minimum', unit: 'm sol', step: 50 },
  { key: 'vis', label: 'Visibilité, minimum', unit: 'km', step: 0.5 },
  { key: 'capeWarn', label: 'Instabilité (CAPE) : prudence à partir de', unit: 'J/kg', step: 50 },
  { key: 'capeMax', label: 'Instabilité (CAPE) : non au-delà de', unit: 'J/kg', step: 50 },
  { key: 'thermWarn', label: 'Thermiques estimés : prudence à partir de', unit: 'm/s', step: 0.1 },
  { key: 'thermMax', label: 'Thermiques estimés : non au-delà de', unit: 'm/s', step: 0.1 },
];

export function defaultProfile() {
  return { level: 'debutant', launch: 'pied', limits: { ...PRESETS.debutant }, custom: false, radio: false, transponder: false };
}

// Complète un profil enregistré (champs manquants, valeurs invalides → préréglage)
export function normalizeProfile(p) {
  const base = defaultProfile();
  if (!p || typeof p !== 'object') return base;
  const level = PRESETS[p.level] ? p.level : 'debutant';
  const limits = { ...PRESETS[level] };
  if (p.limits) for (const f of LIMIT_FIELDS) if (isNum(p.limits[f.key]) && p.limits[f.key] >= 0) limits[f.key] = p.limits[f.key];
  return {
    level,
    launch: p.launch === 'chariot' ? 'chariot' : 'pied',
    limits,
    custom: !!p.custom,
    radio: !!p.radio,
    transponder: !!p.transponder,
  };
}

const D2R = Math.PI / 180;

// Valeurs utiles d'un modèle à une heure (k = indice dans ce modèle)
export function modelValues(md, k, terrain) {
  const w = md.w10[k];
  const dir = md.d10[k];
  if (!isNum(w) || !isNum(dir)) return null;
  const gRaw = md.gust[k];
  const g = isNum(gRaw) ? Math.max(gRaw, w) : null; // une rafale ne peut pas être sous le vent moyen
  const lv = md.levels[k] || [];
  let aloft = null;
  let aloftH = null;
  for (const h of [50, 100, 150, 200, 300]) {
    const r = interpolateProfile(lv, h);
    if (r && (aloft == null || r.speed > aloft)) { aloft = r.speed; aloftH = h; }
  }
  // Les niveaux calculés par le modèle dans cette tranche comptent aussi : entre deux niveaux dont le vent
  // tourne, l'interpolation donne un vent plus faible que chacun d'eux (un niveau à 250 m serait manqué)
  for (const l of lv) {
    if (!(l.h >= 50 && l.h <= 300)) continue;
    const sp = Math.hypot(l.u, l.v);
    if (aloft == null || sp > aloft + 1e-9) { aloft = sp; aloftH = Math.round(l.h / 10) * 10; }
  }
  let shear = null;
  let shearH = null;
  const r10 = interpolateProfile(lv, 10);
  for (const h of [150, 100]) {
    const r = interpolateProfile(lv, h);
    if (r && r10) {
      const a = toUV(r10.speed, r10.dir);
      const b = toUV(r.speed, r.dir);
      shear = Math.hypot(b.u - a.u, b.v - a.v);
      shearH = h;
      break;
    }
  }
  let cross = null;
  if (terrain && terrain.anyDir) cross = 0;
  else if (terrain && isNum(terrain.axis)) cross = (isNum(g) ? g : w) * Math.abs(Math.sin((dir - terrain.axis) * D2R));
  const t2 = md.t2[k];
  const td = md.td2[k];
  return {
    w, dir, g,
    spread: isNum(g) ? g - w : null,
    aloft, aloftH, shear, shearH, cross,
    spreadT: isNum(t2) && isNum(td) ? t2 - td : null,
    base: (cloudBaseAt(md, k) || {}).base ?? null,
    clow: md.clow[k],
    vis: md.vis ? md.vis[k] : null,
    precip: md.precip[k],
    cape: md.cape[k],
    therm: thermalAt(md, k),
  };
}

// Sens de décollage conseillé (face au vent) pour une piste d'axe donné
export function takeoffHeading(axis, windFrom) {
  if (!isNum(axis) || !isNum(windFrom)) return null;
  const a = ((axis % 360) + 360) % 360;
  const b = (a + 180) % 360;
  const diff = (h) => Math.abs(((windFrom - h + 540) % 360) - 180);
  return diff(a) <= diff(b) ? a : b;
}

// Probabilité (part des scénarios) de dépasser les limites de vent ou de rafales
export function ensembleProba(ens, t, limits) {
  if (!ens) return null;
  let best = null;
  for (const key of Object.keys(ens)) {
    const e = ens[key];
    const k = e.idx.get(t);
    if (k == null) continue;
    let n = 0;
    let over = 0;
    e.members.forEach((m) => {
      const w = m.w[k];
      const gRaw = m.g[k];
      if (!isNum(w)) return;
      const g = isNum(gRaw) ? Math.max(gRaw, w) : w;
      n++;
      if (w > limits.wind || g > limits.gust) over++;
    });
    if (n >= 10) {
      const p = over / n;
      if (!best || p > best.p) best = { p, n, label: e.label, at: e.at || null };
    }
  }
  return best;
}

const fmt = (v) => String(Math.round(v));
// Valeur affichée : une décimale si l'arrondi la rendrait égale à la limite (« 20,3 » et non « 20 »)
const fv = (v, limit) => (isNum(limit) && Math.round(v) === Math.round(limit) && v !== limit ? v.toFixed(1).replace('.', ',') : fmt(v));

export function evaluateHour(d, t, profile, terrain, opts = {}) {
  const L = profile.limits;
  const reasons = [];
  // tag : famille de la raison (voir REASON_LABELS), pour dire d'un mot pourquoi un jour est rouge
  const add = (level, text, tag = 'autre') => reasons.push({ level, text, tag });

  if (opts.stale) add(LEVEL.UNKNOWN, 'Prévision trop ancienne : actualise avant de décider.', 'stale');
  if (opts.win && !isAeroDay(t, opts.win)) add(LEVEL.RED, 'Nuit aéronautique : le vol de nuit est interdit en ULM.', 'night');
  // Lever et coucher du soleil inconnus pour ce jour : la nuit ne peut pas être exclue
  if (opts.noSun) add(LEVEL.ORANGE, 'Heures de lever et de coucher du soleil inconnues pour ce jour : jour aéronautique non vérifié.', 'nosun');
  // Espace aérien au-dessus du terrain (zone interdite dès le sol, plafond trop bas)
  if (Array.isArray(opts.air)) for (const r of opts.air) add(r.level, r.text, r.tag || 'air');

  const vals = [];
  for (const m of MODELS) {
    const md = d.models[m.key];
    const k = md ? md.idx.get(t) : undefined;
    if (k == null) continue;
    const v = modelValues(md, k, terrain);
    if (v) vals.push({ m, v });
  }
  if (!vals.length) {
    return { level: LEVEL.UNKNOWN, reasons: [{ level: LEVEL.UNKNOWN, text: 'Aucun modèle disponible à cette heure.', tag: 'nodata' }], n: 0, worst: {} };
  }
  if (vals.length < 2) add(LEVEL.ORANGE, 'Un seul modèle disponible à cette heure : prévision moins sûre.', 'single');

  // Correction par les mesures du jour : uniquement à la hausse, jamais à la baisse
  if (opts.adjust && isNum(opts.adjust.factor) && opts.adjust.factor > 1) {
    const f = opts.adjust.factor;
    for (const x of vals) {
      const v = x.v;
      v.w *= f;
      if (isNum(v.g)) v.g *= f;
      v.spread = isNum(v.g) ? v.g - v.w : null;
      if (isNum(v.cross)) v.cross *= f;
      if (isNum(v.aloft)) v.aloft *= f;
      if (isNum(v.shear)) v.shear *= f;
    }
    add(LEVEL.ORANGE, opts.adjust.text, 'recal');
  }

  const pick = (f, wantMax = true) => {
    let best = null;
    for (const x of vals) {
      const val = f(x.v);
      if (!isNum(val)) continue;
      if (!best || (wantMax ? val > best.val : val < best.val)) best = { val, m: x.m, v: x.v };
    }
    return best;
  };
  const checkMax = (best, limit, text, tag) => {
    if (!best || !isNum(limit)) return;
    if (best.val > limit) add(LEVEL.RED, `${text(best)} · ta limite ${fmt(limit)}`, tag);
    else if (best.val >= ORANGE_RATIO * limit) add(LEVEL.ORANGE, `${text(best)} · proche de ta limite ${fmt(limit)}`, tag);
  };

  const worst = {
    w: pick((v) => v.w),
    g: pick((v) => v.g),
    spread: pick((v) => v.spread),
    aloft: pick((v) => v.aloft),
    shear: pick((v) => v.shear),
    cross: pick((v) => v.cross),
    precip: pick((v) => v.precip),
    cape: pick((v) => v.cape),
    therm: pick((v) => (v.therm ? v.therm.w : null)),
    vis: pick((v) => v.vis, false),
    spreadT: pick((v) => v.spreadT, false),
  };

  // Donnée essentielle absente chez tous les modèles : le critère ne peut pas être jugé, pas de vert
  if (!worst.g) add(LEVEL.ORANGE, 'Rafales non fournies par les modèles à cette heure : prévision incomplète.', 'nodata');
  if (!worst.aloft) add(LEVEL.ORANGE, 'Vent en l\'air (50 à 300 m) non fourni par les modèles à cette heure : prévision incomplète.', 'nodata');

  checkMax(worst.w, L.wind, (b) => `Vent moyen ${fv(b.val, L.wind)} km/h (${b.m.label})`, 'wind');
  checkMax(worst.g, L.gust, (b) => `Rafales ${fv(b.val, L.gust)} km/h (${b.m.label})`, 'gust');
  // Écart rafales − vent moyen : un vent irrégulier ne met au rouge que si les rafales comptent
  // (au moins 80 % de la limite de rafales). Sinon — 6 km/h de vent et 15 de rafales, par exemple —
  // c'est une mise en garde : ce cas est plus doux qu'un vent de 12 km/h avec 19 de rafales, qui est orange.
  if (isNum(L.spread)) {
    let red = null;
    let weak = null;
    let near = null;
    for (const x of vals) {
      const sp = x.v.spread;
      if (!isNum(sp)) continue;
      if (sp > L.spread) {
        if (!isNum(L.gust) || x.v.g >= ORANGE_RATIO * L.gust) { if (!red || sp > red.val) red = { val: sp, m: x.m, v: x.v }; }
        else if (!weak || sp > weak.val) weak = { val: sp, m: x.m, v: x.v };
      } else if (sp >= ORANGE_RATIO * L.spread && (!near || sp > near.val)) near = { val: sp, m: x.m, v: x.v };
    }
    const what = (b) => `Écart rafales − vent moyen ${fv(b.val, L.spread)} km/h (${b.m.label})`;
    if (red) add(LEVEL.RED, `${what(red)} · ta limite ${fmt(L.spread)}`, 'spread');
    else if (weak) add(LEVEL.ORANGE, `${what(weak)} · ta limite ${fmt(L.spread)}, mais rafales faibles (${fmt(weak.v.g)} km/h)`, 'spread');
    else if (near) add(LEVEL.ORANGE, `${what(near)} · proche de ta limite ${fmt(L.spread)}`, 'spread');
  }
  checkMax(worst.aloft, L.aloft, (b) => `Vent en l'air ${fv(b.val, L.aloft)} km/h à ${b.v.aloftH} m (${b.m.label})`, 'aloft');
  checkMax(worst.shear, L.shear, (b) => `Le vent forcit de ${fv(b.val, L.shear)} km/h entre 10 et ${b.v.shearH} m (${b.m.label})`, 'shear');

  // Vent de travers : sans axe renseigné, on ne peut pas l'exclure
  if (terrain && (terrain.anyDir || isNum(terrain.axis))) {
    checkMax(worst.cross, L.cross, (b) => `Vent de travers ${fv(b.val, L.cross)} km/h en rafales (${b.m.label})`, 'cross');
  } else {
    // Sans rafales annoncées, le vent moyen sert de repère
    const ref = worst.g || worst.w;
    if (ref && ref.val >= L.cross) add(LEVEL.ORANGE, `Axe de décollage non renseigné : le vent de travers pourrait atteindre ${fmt(ref.val)} km/h · ta limite ${fmt(L.cross)}`, 'axis');
  }

  // Décollage à pied sans vent : tous les modèles sous 5 km/h
  if (profile.launch === 'pied' && worst.w && worst.w.val < 5) {
    add(LEVEL.ORANGE, 'Vent quasi nul : décollage à pied plus difficile (course plus longue).', 'calm');
  }

  // Pluie
  if (worst.precip && worst.precip.val >= 0.1) add(LEVEL.RED, `Pluie prévue (${worst.precip.val.toFixed(1).replace('.', ',')} mm/h, ${worst.precip.m.label}) : ne pas voler avec une aile mouillée.`, 'rain');
  else if (worst.precip && worst.precip.val > 0) add(LEVEL.ORANGE, `Bruine possible (${worst.precip.m.label}).`, 'rain');

  // Brouillard, brume : chaque modèle est regardé avec son propre vent (un modèle saturé mais venté
  // ne doit pas masquer un autre, saturé lui aussi et sans vent)
  let fog = null;
  for (const x of vals) {
    const sp = x.v.spreadT;
    if (isNum(sp) && sp <= 1 && x.v.w <= 10 && (!fog || sp < fog.val)) fog = { val: sp, m: x.m };
  }
  if (fog) add(LEVEL.RED, `Brouillard probable : air saturé et vent faible (${fog.m.label}).`, 'fog');
  else if (worst.spreadT && worst.spreadT.val <= 2) add(LEVEL.ORANGE, `Air très humide : brume ou nuages bas possibles (${worst.spreadT.m.label}).`, 'humid');

  // Visibilité (modèles qui la calculent)
  if (worst.vis) {
    const km = worst.vis.val / 1000;
    if (km < L.vis) add(LEVEL.RED, `Visibilité ${km.toFixed(1).replace('.', ',')} km (${worst.vis.m.label}) · ton minimum ${L.vis} km`, 'vis');
    else if (km < L.vis * 1.6) add(LEVEL.ORANGE, `Visibilité ${km.toFixed(1).replace('.', ',')} km (${worst.vis.m.label}) · proche de ton minimum ${L.vis} km`, 'vis');
  }

  // Base des nuages : jugée seulement pour un modèle qui annonce des nuages bas (au moins un quart
  // du ciel) ; sans nuage, il n'y a pas de plafond, et l'air très humide est déjà signalé ci-dessus
  let baseLevel = LEVEL.GREEN;
  let baseHit = null;
  for (const x of vals) {
    const b = x.v.base;
    if (!isNum(b)) continue;
    if (isNum(x.v.clow) && x.v.clow < LOW_CLOUD_MIN) continue;
    const cloudy = isNum(x.v.clow) && x.v.clow >= 50;
    let lvl = LEVEL.GREEN;
    if (b < L.base) lvl = cloudy ? LEVEL.RED : LEVEL.ORANGE;
    else if (b < 1.5 * L.base && cloudy) lvl = LEVEL.ORANGE;
    if (lvl > baseLevel || (lvl === baseLevel && lvl > 0 && baseHit && b < baseHit.b)) { baseLevel = lvl; baseHit = { b, m: x.m, cloudy }; }
  }
  if (baseHit && baseLevel > LEVEL.GREEN) {
    add(baseLevel, `Base des nuages estimée vers ${Math.round(baseHit.b / 50) * 50} m (${baseHit.m.label}${baseHit.cloudy ? ', ciel bas couvert' : ''}) · ton minimum ${fmt(L.base)} m`, 'base');
  }

  // Instabilité
  if (worst.cape && worst.cape.val >= L.capeMax) add(LEVEL.RED, `Air instable (CAPE ${fmt(worst.cape.val)} J/kg, ${worst.cape.m.label}) : thermiques forts, averses possibles.`, 'cape');
  else if (worst.cape && worst.cape.val >= L.capeWarn) add(LEVEL.ORANGE, `Air un peu instable (CAPE ${fmt(worst.cape.val)} J/kg, ${worst.cape.m.label}) : turbulences thermiques possibles.`, 'cape');

  // Thermiques estimés (soleil + profil de température) : turbulences
  if (worst.therm) {
    const th = worst.therm.v.therm;
    const f1 = (v) => v.toFixed(1).replace('.', ',');
    const what = `≈ ${f1(worst.therm.val)} m/s jusqu'à ${Math.round(th.top / 50) * 50} m sol, ${worst.therm.m.label}`;
    if (isNum(L.thermMax) && worst.therm.val >= L.thermMax) add(LEVEL.RED, `Thermiques forts estimés (${what}) : air turbulent · ta limite ${f1(L.thermMax)} m/s`, 'therm');
    else if (isNum(L.thermWarn) && worst.therm.val >= L.thermWarn) add(LEVEL.ORANGE, `Thermiques ${TH_NAMES[thermalClass(worst.therm.val)]} estimés (${what}) : turbulences · prudence dès ${f1(L.thermWarn)} m/s`, 'therm');
  }

  // Désaccord entre modèles sur les rafales
  const gusts = vals.map((x) => x.v.g).filter(isNum);
  if (gusts.length >= 2) {
    const spr = Math.max(...gusts) - Math.min(...gusts);
    if (spr >= MODEL_SPREAD_ORANGE) add(LEVEL.ORANGE, `Les modèles ne sont pas d'accord : ${fmt(spr)} km/h d'écart sur les rafales.`, 'models');
  }

  // Mesure en direct d'une station proche (heure en cours et suivante)
  if (opts.live && isNum(opts.live.wind)) {
    const o = opts.live;
    const head = `Mesuré à ${o.name} (${Math.round(o.d)} km) il y a ${Math.max(0, Math.round(o.ageMin))} min`;
    const g = isNum(o.gust) ? Math.max(o.gust, o.wind) : null;
    if (o.wind > L.wind) add(LEVEL.RED, `${head} : vent ${fv(o.wind, L.wind)} km/h · ta limite ${fmt(L.wind)}`, 'live');
    else if (isNum(g) && g > L.gust) add(LEVEL.RED, `${head} : rafales ${fv(g, L.gust)} km/h · ta limite ${fmt(L.gust)}`, 'live');
    else if (o.wind >= ORANGE_RATIO * L.wind || (isNum(g) && g >= ORANGE_RATIO * L.gust)) add(LEVEL.ORANGE, `${head} : ${fmt(o.wind)} km/h${isNum(g) ? `, rafales ${fmt(g)}` : ''} · proche de tes limites`, 'live');
    if (isNum(g) && g - o.wind > L.spread) add(LEVEL.ORANGE, `${head} : vent irrégulier (écart ${fmt(g - o.wind)} km/h entre moyen et maximum).`, 'live');
  }

  // Scénarios des prévisions d'ensemble
  const proba = ensembleProba(opts.ens, t, L);
  if (proba) {
    const pct = Math.round(proba.p * 100);
    if (proba.p >= PROBA_RED) add(LEVEL.RED, `${pct} % des scénarios ${proba.label} dépassent tes limites de vent ou de rafales.`, 'ens');
    else if (proba.p >= PROBA_ORANGE) add(LEVEL.ORANGE, `${pct} % des scénarios ${proba.label} dépassent tes limites de vent ou de rafales.`, 'ens');
  }

  reasons.sort((a, b) => b.level - a.level);
  const level = reasons.length ? reasons[0].level : LEVEL.GREEN;
  let heading = null;
  if (terrain && isNum(terrain.axis) && !terrain.anyDir) {
    const ref = pick((v) => v.w); // modèle au vent le plus fort
    if (ref) heading = { deg: takeoffHeading(terrain.axis, ref.v.dir), head: ref.v.w * Math.cos((ref.v.dir - takeoffHeading(terrain.axis, ref.v.dir)) * D2R) };
  }
  return { level, reasons, n: vals.length, worst, proba, heading };
}

// ---------------------------------------------------------------- pourquoi un jour est rouge
// Nom court de chaque famille de raisons, dans l'ordre où elles sont citées à égalité d'heures
export const REASON_LABELS = {
  stale: 'prévision trop ancienne',
  nodata: 'prévision incomplète',
  fog: 'brouillard',
  vis: 'visibilité',
  base: 'nuages bas',
  rain: 'pluie',
  wind: 'vent',
  gust: 'rafales',
  spread: 'vent irrégulier',
  aloft: 'vent en l\'air',
  shear: 'vent qui forcit en montant',
  cross: 'vent de travers',
  live: 'vent mesuré',
  ens: 'scénarios défavorables',
  cape: 'air instable',
  therm: 'thermiques',
  air: 'espace aérien',
  zones: 'zones aériennes non vérifiées',
  humid: 'air très humide',
  nosun: 'heures du soleil inconnues',
  late: 'modèles en retard',
  recal: 'vent mesuré plus fort que prévu',
  models: 'modèles en désaccord',
  single: 'un seul modèle',
  calm: 'vent quasi nul',
  axis: 'axe de décollage à renseigner',
  night: 'nuit',
  autre: 'autre raison',
};
// Familles citées en dernier, quel que soit leur nombre d'heures : elles accompagnent les autres
const WHY_LAST = new Set(['models', 'single', 'calm', 'axis', 'recal', 'late', 'nosun']);

// Raisons principales d'un ensemble d'heures (celles d'un jour, déjà limitées au jour aéronautique
// et aux heures à venir) : pour chaque couleur présente, les familles qui touchent le plus d'heures.
//   evals : [{ level, reasons: [{ level, tag }] }]
// Retour : { red: [noms], orange: [noms], unknown: [noms] } (tableaux vides si rien)
export function dayWhy(evals, max = 3) {
  const order = Object.keys(REASON_LABELS);
  const top = (level) => {
    const count = new Map();
    for (const e of evals || []) {
      if (!e || e.level !== level) continue;
      const seen = new Set();
      for (const r of e.reasons || []) {
        if (r.level !== level || seen.has(r.tag)) continue;
        seen.add(r.tag);
        count.set(r.tag, (count.get(r.tag) || 0) + 1);
      }
    }
    return [...count.entries()]
      .sort((a, b) => (WHY_LAST.has(a[0]) - WHY_LAST.has(b[0])) || (b[1] - a[1]) || (order.indexOf(a[0]) - order.indexOf(b[0])))
      .slice(0, max)
      .map(([tag]) => REASON_LABELS[tag] || REASON_LABELS.autre);
  };
  return { red: top(LEVEL.RED), orange: top(LEVEL.ORANGE), unknown: top(LEVEL.UNKNOWN) };
}

// Calcul d'un modèle « en retard » : publié depuis plus longtemps que son rythme habituel + 3 h.
// r : { avail (s), interval (s) } lu dans le fichier « heure de calcul » d'Open-Meteo ; null si inconnu.
export function runIsLate(r, nowMs = Date.now()) {
  if (!r || !isNum(r.avail) || !isNum(r.interval)) return null;
  return (nowMs - r.avail * 1000) / 3600e3 > r.interval / 3600 + 3;
}

// Tous les modèles reçus (au moins deux d'heure de calcul connue) sont-ils en retard ? La prévision
// affichée date alors de calculs anciens : elle ne doit pas donner de vert.
export function allRunsLate(d, meta, nowMs = Date.now()) {
  if (!d || !meta) return false;
  const st = MODELS.filter((m) => d.models[m.key]).map((m) => runIsLate(meta[m.sources[0].meta], nowMs)).filter((x) => x != null);
  return st.length >= 2 && st.every(Boolean);
}

// Verdict « maintenant » : l'instant présent est entre deux heures de prévision. On retient le pire de
// l'heure en cours (h0) et de l'heure pleine suivante (h1) quand celle-ci est encore de jour : à 12 h 50,
// c'est surtout la prévision de 13 h qui compte, et ses rafales sont celles de l'heure qui s'écoule.
// get(heure) → verdict { level } ou rien. Retour : { level, hours } ou null.
export function nowLevel(get, h0, h1, h1IsDay) {
  const v0 = get(h0);
  if (!v0) return null;
  const v1 = h1 && h1IsDay ? get(h1) : null;
  return v1 ? { level: Math.max(v0.level, v1.level), hours: [h0, h1] } : { level: v0.level, hours: [h0] };
}

// Créneaux d'une journée : plages consécutives du meilleur niveau atteint (dans le jour aéronautique)
export function daySlots(evals) {
  // evals : [{ t, level }] dans l'ordre des heures
  const bestLevel = Math.min(...evals.map((e) => e.level).filter((l) => l <= LEVEL.RED), LEVEL.RED);
  const ranges = [];
  let cur = null;
  for (const e of evals) {
    if (e.level === bestLevel) {
      if (cur && cur.end === prevHour(e.t)) cur.end = e.t;
      else { cur = { start: e.t, end: e.t }; ranges.push(cur); }
    } else cur = null;
  }
  return { bestLevel, ranges, greens: evals.filter((e) => e.level === LEVEL.GREEN).length };
}

function prevHour(t) {
  const d = new Date(`${t}:00Z`);
  return new Date(d.getTime() - 3600e3).toISOString().slice(0, 16);
}
