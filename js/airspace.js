// RUIZ SKY — espaces aériens (lot 5)
// Fonctions sans affichage (testées hors navigateur) : lecture des zones, limites verticales,
// position par rapport aux zones, accès selon l'équipement du pilote, plafond au-dessus du terrain.
// Données : OpenAIP (importées des publications officielles, licence CC BY-NC 4.0), préparées
// chaque jour par la tâche automatique du dépôt. La référence reste la carte OACI et l'AIP du SIA.
import { isNum } from './util.js';
import { cardinal } from './units.js';

export const ACCESS = { FREE: 0, CARE: 1, NO: 2 };
export const ACCESS_NAME = ['Libre', 'Prudence', 'Interdit pour toi'];
export const FT_PER_M = 1 / 0.3048;
const FT_PER_HPA = 27; // près du sol, 1 hPa ≈ 27 ft (8,2 m)
const STD_HPA = 1013.25;
export const RELEVANT_AGL_FT = 3500; // zones dont le plancher est plus haut : hors de portée d'un paramoteur

// Types de zones (codes OpenAIP)
const TYPES = {
  0: ['Zone', 'Zone particulière'],
  1: ['R', 'Zone réglementée'],
  2: ['D', 'Zone dangereuse'],
  3: ['P', 'Zone interdite'],
  4: ['CTR', 'Zone de contrôle d’aérodrome'],
  5: ['TMZ', 'Zone à transpondeur obligatoire'],
  6: ['RMZ', 'Zone à radio obligatoire'],
  7: ['TMA', 'Région de contrôle terminale'],
  8: ['TRA', 'Zone réservée temporaire'],
  9: ['TSA', 'Zone ségréguée temporaire'],
  13: ['ATZ', 'Zone de circulation d’aérodrome'],
  14: ['MATZ', 'Zone de circulation d’aérodrome militaire'],
  16: ['MTR', 'Itinéraire d’entraînement militaire'],
  17: ['Alerte', 'Zone d’alerte'],
  18: ['Avertissement', 'Zone d’avertissement'],
  19: ['Protégée', 'Zone protégée'],
  20: ['HTZ', 'Zone de circulation d’hélicoptères'],
  21: ['Vol à voile', 'Secteur de vol à voile'],
  23: ['TIZ', 'Zone d’information de trafic'],
  24: ['TIA', 'Région d’information de trafic'],
  25: ['MTA', 'Zone d’entraînement militaire'],
  26: ['CTA', 'Région de contrôle'],
  28: ['Sport', 'Activité sportive (parachutage, voltige, vol libre)'],
  29: ['Survol réglementé', 'Parc ou réserve : survol réglementé'],
  30: ['MRT', 'Route militaire'],
  31: ['Couloir TSA/TRA', 'Couloir d’accès à une zone militaire temporaire'],
  32: ['Secteur VFR', 'Secteur VFR'],
  34: ['LTA', 'Région inférieure de contrôle'],
  36: ['MCTR', 'Zone de contrôle militaire'],
};
const CLASSES = { 0: 'A', 1: 'B', 2: 'C', 3: 'D', 4: 'E', 5: 'F', 6: 'G' };

export const typeShort = (z) => (TYPES[z.t] ? TYPES[z.t][0] : 'Zone');
export const typeLong = (z) => (TYPES[z.t] ? TYPES[z.t][1] : 'Zone');
export const className = (z) => CLASSES[z.c] || null;

// ------------------------------------------------------------------ limites verticales
// Limite = [valeur, unité (0 m, 1 ft, 6 FL), référence (0 sol, 1 mer, 2 standard)].
// Retour : altitude (ft au-dessus de la mer) pour un terrain à groundFt et un QNH donnés.
export function limitAmslFt(lim, groundFt = 0, qnh = STD_HPA) {
  if (!Array.isArray(lim)) return null;
  const [v, unit, ref] = lim;
  if (!isNum(v)) return null;
  if (unit === 6 || ref === 2) {
    const pa = unit === 6 ? v * 100 : unit === 0 ? v * FT_PER_M : v;
    return pa + (isNum(qnh) ? (qnh - STD_HPA) * FT_PER_HPA : 0);
  }
  const ft = unit === 0 ? v * FT_PER_M : v;
  return ref === 0 ? ft + groundFt : ft;
}

export const isSurface = (lim) => Array.isArray(lim) && lim[0] === 0 && lim[2] === 0;

// Plafond d'une zone (ft au-dessus de la mer). Un plafond donné en niveau de vol n'est jamais converti
// avec une pression plus basse que la pression standard : la pression retenue pour les planchers est la
// plus basse prévue (prudent pour un plancher), mais elle abaisserait à tort le haut des zones — et
// l'appli croirait qu'on passe au-dessus d'une zone alors qu'on est encore dedans.
export function topAmslFt(lim, groundFt = 0, qnh = STD_HPA) {
  return limitAmslFt(lim, groundFt, isNum(qnh) ? Math.max(qnh, STD_HPA) : STD_HPA);
}

// Plancher et plafond d'une zone (ft au-dessus de la mer) ; surface : la zone commence au sol.
// Une limite illisible n'écarte pas la zone : hypothèse prudente (plancher au sol, plafond illimité).
export const UNLIMITED_FT = 99900;
export function zoneBand(z, groundFt = 0, qnh = STD_HPA) {
  const lo = isSurface(z.lo) ? null : limitAmslFt(z.lo, groundFt, qnh);
  const hi = topAmslFt(z.hi, groundFt, qnh);
  const surface = !isNum(lo);
  return { floor: surface ? groundFt : lo, ceil: isNum(hi) ? hi : UNLIMITED_FT, surface };
}

const nf = (x) => Math.round(x).toLocaleString('fr-FR').replace(/ | /g, ' ');
const round50 = (ft) => Math.round(ft / 50) * 50;

// Texte d'une limite, tel que publié, avec sa conversion utile
export function limitText(lim, { groundFt = 0, qnh = STD_HPA } = {}) {
  if (!Array.isArray(lim)) return '?';
  const [v, unit, ref] = lim;
  if (isSurface(lim)) return 'sol';
  if (unit === 6) {
    if (v >= 999) return 'illimité';
    const amsl = limitAmslFt(lim, groundFt, qnh);
    return `FL ${String(v).padStart(3, '0')} (≈ ${nf(round50(amsl))} ft)`; // « FL 065 », comme sur les cartes
  }
  const ft = unit === 0 ? v * FT_PER_M : v;
  const m = unit === 0 ? v : v / FT_PER_M;
  const main = unit === 0 ? `${nf(v)} m` : `${nf(v)} ft`;
  const conv = unit === 0 ? `${nf(round50(ft))} ft` : `${nf(Math.round(m / 10) * 10)} m`;
  return `${main} ${ref === 0 ? 'sol' : ''}`.trim() + ` (${conv})`;
}

// ------------------------------------------------------------------ accès pour ce pilote
// profile : { radio: bool, transponder: bool }
export function access(z, profile = {}) {
  const radio = !!profile.radio;
  const xpdr = !!profile.transponder;
  // why : explication complète ; short : quelques mots pour la carte
  const NO = (why, short) => ({ level: ACCESS.NO, why, short });
  const CARE = (why, short) => ({ level: ACCESS.CARE, why, short });
  const FREE = (why, short) => ({ level: ACCESS.FREE, why, short });
  switch (z.t) {
    case 3: return NO('Zone interdite : survol interdit en permanence.', 'survol interdit');
    case 1: case 8: case 9: case 16: case 25: case 30: case 31:
      return NO('Zone réglementée : interdite quand elle est active. Son activité se vérifie par NOTAM (SOFIA-Briefing) ; sans certitude, considère-la active.', 'réglementée, considère-la active');
    case 28: return NO('Activité sportive (parachutage, voltige, vol libre) : à éviter quand elle est active ; sans certitude, considère-la active.', 'activité sportive, considère-la active');
    case 29: return NO('Parc ou réserve : vol interdit dans ce volume (respecte la hauteur minimale de survol).', 'vol interdit dans ce volume');
    case 5: return xpdr ? CARE('Transpondeur obligatoire (TMZ) : allume-le.', 'transpondeur obligatoire') : NO('Transpondeur obligatoire (TMZ) : interdit sans transpondeur.', 'transpondeur obligatoire');
    case 6: return radio ? CARE('Radio obligatoire (RMZ) : contact sur la fréquence avant d’entrer.', 'radio obligatoire') : NO('Radio obligatoire (RMZ) : interdit sans radio.', 'radio obligatoire');
    case 13: case 14: case 23: case 24:
      return radio ? CARE('Radio obligatoire : contact avant d’entrer.', 'radio obligatoire') : NO('Radio obligatoire : interdit sans radio.', 'radio obligatoire');
    case 2: return CARE('Zone dangereuse : activité possible (tirs, largages, essais). Renseigne-toi avant d’y entrer et évite-la si elle est active.', 'zone dangereuse, renseigne-toi');
    case 21: return CARE('Secteur de vol à voile : nombreux planeurs.', 'planeurs');
    default: break;
  }
  const cls = className(z);
  // Zone de contrôle d'aérodrome dont la classe manque dans les données : traitée comme contrôlée
  if ((z.t === 4 || z.t === 36) && !cls) {
    return radio
      ? CARE('Zone de contrôle d’aérodrome (CTR) : autorisation du contrôle obligatoire avant d’entrer.', 'autorisation du contrôle')
      : NO('Zone de contrôle d’aérodrome (CTR) : autorisation du contrôle par radio obligatoire, interdit sans radio.', 'autorisation radio obligatoire');
  }
  if (cls === 'A') return NO('Classe A : interdite aux vols à vue.', 'classe A');
  if (cls === 'B' || cls === 'C' || cls === 'D') {
    return radio
      ? CARE(`Classe ${cls} : autorisation du contrôle obligatoire avant d’entrer${xpdr ? '' : ' (transpondeur souvent exigé)'}.`, 'autorisation du contrôle')
      : NO(`Classe ${cls} : autorisation du contrôle par radio obligatoire, interdit sans radio.`, 'autorisation radio obligatoire');
  }
  if (cls === 'E') return CARE('Classe E : accessible en vol à vue sans radio, avec des minima météo plus stricts (5 km de visibilité ; 1 500 m des nuages horizontalement, 300 m verticalement) et du trafic aux instruments.', 'accessible sans radio, minima météo plus stricts');
  if (cls === 'F' || cls === 'G') return FREE('Classe G : pas d’autorisation nécessaire.', 'classe G');
  return CARE('Zone sans classe : vérifie ses conditions avant d’y entrer.', 'vérifie ses conditions');
}

// Couleur d'une zone sur la carte et sur la coupe d'une route : 0 bleu, 1 ambre, 2 rouge. Une zone de classe E (TMA, CTA)
// est ouverte au vol à vue sans radio : elle se dessine en bleu, sa règle reste écrite dans son détail.
export const zoneColor = (z, level) => (level === ACCESS.CARE && className(z) === 'E' && z.t !== 1 && z.t !== 2 ? ACCESS.FREE : level);

// ------------------------------------------------------------------ géométrie
const KM_PER_DEG = 111.32;

// Le point est-il dans la zone ? (règle pair-impair sur tous les anneaux : gère les trous)
export function inZone(z, lat, lon) {
  const b = z.b;
  if (b && (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3])) return false;
  let inside = false;
  for (const g of z.g) {
    const n = g.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = g[2 * i], yi = g[2 * i + 1];
      const xj = g[2 * j], yj = g[2 * j + 1];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

// Distance (km) et cap (°) du point au bord le plus proche de la zone
export function edgeDistance(z, lat, lon) {
  const cos = Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  let bx = 0;
  let by = 0;
  for (const g of z.g) {
    const n = g.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = (g[2 * i] - lon) * cos * KM_PER_DEG, ay = (g[2 * i + 1] - lat) * KM_PER_DEG;
      const cx = (g[2 * j] - lon) * cos * KM_PER_DEG, cy = (g[2 * j + 1] - lat) * KM_PER_DEG;
      const dx = cx - ax, dy = cy - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx, py = ay + t * dy;
      const d = Math.hypot(px, py);
      if (d < best) { best = d; bx = px; by = py; }
    }
  }
  let dir = (Math.atan2(bx, by) * 180) / Math.PI;
  if (dir < 0) dir += 360;
  return { km: best, dir };
}

// Distance rapide (km) au rectangle englobant : pour écarter les zones lointaines
export function bboxDistance(z, lat, lon) {
  const [w, s, e, n] = z.b;
  const cos = Math.cos((lat * Math.PI) / 180);
  const dx = lon < w ? w - lon : lon > e ? lon - e : 0;
  const dy = lat < s ? s - lat : lat > n ? lat - n : 0;
  return Math.hypot(dx * cos * KM_PER_DEG, dy * KM_PER_DEG);
}

// ------------------------------------------------------------------ analyse d'un terrain
// zones : liste du fichier ; loc : { lat, lon } ; groundFt : altitude du terrain (ft) ;
// profile : { radio, transponder } ; qnh : pression au niveau de la mer prévue (hPa)
export function analyse(zones, loc, { groundFt = 0, profile = {}, qnh = STD_HPA, radiusKm = 15 } = {}) {
  const here = [];
  const near = [];
  for (const z of zones) {
    if (!z.g || !z.b) continue;
    if (bboxDistance(z, loc.lat, loc.lon) > radiusKm) continue;
    const { floor, ceil } = zoneBand(z, groundFt, qnh);
    if (ceil <= groundFt) continue;
    const acc = access(z, profile);
    const item = { z, floor, ceil, acc, floorAgl: Math.max(0, floor - groundFt) };
    if (inZone(z, loc.lat, loc.lon)) {
      here.push(item);
    } else if (acc.level !== ACCESS.FREE && floor - groundFt < RELEVANT_AGL_FT) {
      const e = edgeDistance(z, loc.lat, loc.lon);
      if (e.km <= radiusKm) near.push({ ...item, km: e.km, dir: e.dir, card: cardinal(e.dir) });
    }
  }
  here.sort((a, b) => a.floor - b.floor || b.acc.level - a.acc.level);
  near.sort((a, b) => b.acc.level - a.acc.level || a.km - b.km);

  // Au-dessus du terrain : zone interdite dès le sol ? plafond (plus bas plancher interdit) ?
  const blocked = here.filter((x) => x.acc.level === ACCESS.NO && x.floor <= groundFt + 50);
  const noAbove = here.filter((x) => x.acc.level === ACCESS.NO && x.floor > groundFt + 50);
  const careAbove = here.filter((x) => x.acc.level === ACCESS.CARE);
  const ceiling = noAbove.length ? noAbove.reduce((a, b) => (b.floor < a.floor ? b : a)) : null;
  const careFrom = careAbove.length ? careAbove.reduce((a, b) => (b.floor < a.floor ? b : a)) : null;
  return { here, near, blocked, ceiling, care: careFrom, groundFt, qnh };
}

// Raisons à ajouter au verdict de chaque heure (même effet toute la journée)
export function verdictReasons(an) {
  if (!an) return [];
  const out = [];
  if (an.blocked.length) {
    const x = an.blocked[0];
    out.push({ level: 2, text: `Espace aérien : ton terrain est dans ${nomZone(x.z.n)} (${limitText(x.z.lo)} → ${limitText(x.z.hi)}). ${x.acc.why}` });
    return out;
  }
  if (an.ceiling) {
    const agl = an.ceiling.floor - an.groundFt;
    if (agl < 500) out.push({ level: 2, text: `Espace aérien : plafond à ${nf(round50(agl))} ft au-dessus du terrain (${nomZone(an.ceiling.z.n)}), trop bas pour voler en sécurité.` });
    else if (agl < 1000) out.push({ level: 1, text: `Espace aérien : plafond bas, ${nf(round50(agl))} ft (${nf(Math.round(agl / FT_PER_M / 10) * 10)} m) au-dessus du terrain (${nomZone(an.ceiling.z.n)}).` });
  }
  return out;
}

// Nom publié d'une zone, en minuscules lisibles : « TMA LA ROCHELLE 3 » → « TMA La Rochelle 3 ». Les sigles, les
// numéros (LF-R49 A1) et ce qui est entre parenthèses (horaires, NOTAM) restent tels que publiés.
const SIGLES = new Set('TMA CTR CTA RMZ TMZ SIV ATZ ZRT ZIT ZSM CBA TRA TSA FIR UIR LF ULM VFR IFR AD UAV EMS HX DEP ARR NOTAM RTBA MTMA MCTR AWY FW VV NM FL APP APCH GND ATIS TWR FIS AFIS SAMU CHU CHR CRS PPR PCL PRV II'.split(' '));
const PETITS = new Set('DE DU DES SUR SOUS EN ET AU AUX'.split(' '));
export function nomZone(n) {
  let avant = '';
  return String(n || '').trim().replace(/\([^)]*\)|[^\s()]+/g, (mot) => {
    const debut = !avant || SIGLES.has(avant); // premier mot du nom, seul ou après « TMA », « CTR »…
    avant = mot;
    if (mot[0] === '(' || /[\d_]/.test(mot)) return mot;
    return mot.replace(/\p{L}+/gu, (l, j) => {
      const petit = PETITS.has(l) || (/^[DL]$/.test(l) && /['’´`]/.test(mot[j + 1] || '')); // « Saint Pierre d'Oleron »
      if (petit) return debut && j === 0 ? l[0] + l.slice(1).toLowerCase() : l.toLowerCase();
      return l.length < 2 || !/^\p{Lu}+$/u.test(l) || SIGLES.has(l) ? l : l[0] + l.slice(1).toLowerCase();
    });
  }).replace(/(\p{Ll} )([DL]) (?=[AEIOUYHÀÂÉÈÊÎÔ]\p{Ll})/gu, (_, a, l) => `${a}${l.toLowerCase()}'`); // « Sables D Olonne » → « Sables d'Olonne »
}

// Texte court : « 2 000 ft (610 m) »
export function heightText(ft) {
  return `${nf(round50(ft))} ft (${nf(Math.round(ft / FT_PER_M / 10) * 10)} m)`;
}

// Hauteur d'un plancher ou d'un plafond de zone (m), dans l'unité du pilote, à 10 m ou 50 ft près : un plancher
// s'arrondit vers le bas, un plafond vers le haut. L'appli n'annonce jamais plus de place qu'il n'y en a.
export function hauteurZone(m, unite, plafond = false) {
  const [v, pas, u] = unite === 'ft' ? [m * FT_PER_M, 50, 'ft'] : [m, 10, 'm'];
  const n = (plafond ? Math.ceil(v / pas - 1e-6) : Math.floor(v / pas + 1e-6)) * pas;
  return `${String(n).replace(/(\d)(\d{3})$/, '$1\u00a0$2')}\u00a0${u}`;
}

// Fichier de données : âge et validité
export function dataAgeDays(data, nowMs = Date.now()) {
  const t = Date.parse((data && (data.sourceDate || data.generated)) || '');
  return Number.isFinite(t) ? (nowMs - t) / 86400e3 : null;
}

// ------------------------------------------------------------------ aérodromes
// Un paramoteur sans radio reste à l'écart des circuits de piste, et loin des largages de parachutistes.
// Aérodromes à surveiller : tous sauf les hélistations (4, 7), les terrains fermés (8) et le terrain de
// départ lui-même. Rayons à valider avec le moniteur.
export const APT = {
  radiusKm: 2.5,   // circuit de piste
  paraKm: 4,       // terrain avec parachutage
  homeKm: 1.5,     // un aérodrome aussi près du terrain de départ est ce terrain : pas d'alerte
  aboveM: 600,     // au-dessus de cette hauteur sol, on passe au-dessus des circuits (pas des parachutistes)
};

const aptPos = (ap) => (Array.isArray(ap.p) && isNum(ap.p[0]) && isNum(ap.p[1]) ? { lat: ap.p[1], lon: ap.p[0] } : null);
const flatKm = (aLat, aLon, bLat, bLon) => Math.hypot((bLat - aLat) * KM_PER_DEG, (bLon - aLon) * KM_PER_DEG * Math.cos((aLat * Math.PI) / 180));

export function airportsToWatch(airports, home = null) {
  if (!Array.isArray(airports)) return [];
  return airports.filter((ap) => {
    const p = aptPos(ap);
    if (!p || ap.t === 4 || ap.t === 7 || ap.t === 8) return false;
    return !(home && isNum(home.lat) && isNum(home.lon) && flatKm(home.lat, home.lon, p.lat, p.lon) < APT.homeKm);
  });
}

export const airportRadiusKm = (ap) => (ap.sk ? APT.paraKm : APT.radiusKm);
export const airportName = (ap) => `${nomZone(ap.n)}${ap.icao ? ` (${ap.icao})` : ''}`;

// Aérodromes dont on est trop près, à la hauteur sol donnée (m) : [{ ap, km, dir }], le plus proche d'abord.
// Au-dessus de APT.aboveM, seuls les terrains avec parachutage comptent (les largages viennent d'en haut).
export function airportsNear(list, lat, lon, heightM = 0) {
  const out = [];
  for (const ap of list || []) {
    const p = aptPos(ap);
    if (!p) continue;
    if (!ap.sk && isNum(heightM) && heightM >= APT.aboveM) continue;
    const km = flatKm(lat, lon, p.lat, p.lon);
    if (km > airportRadiusKm(ap)) continue;
    let dir = (Math.atan2((p.lon - lon) * Math.cos((lat * Math.PI) / 180), p.lat - lat) * 180) / Math.PI;
    if (dir < 0) dir += 360;
    out.push({ ap, km, dir });
  }
  return out.sort((a, b) => a.km - b.km);
}
