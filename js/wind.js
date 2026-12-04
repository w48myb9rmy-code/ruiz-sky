// Calculs de vent : composantes, interpolation verticale, indicateurs simples
import { WIND_STEPS, SPREAD_STEPS } from './config.js';
import { isNum } from './util.js';

const D2R = Math.PI / 180;

// Convention météo : la direction est celle D'OÙ vient le vent (0° = vent du nord).
// u > 0 : l'air va vers l'est ; v > 0 : l'air va vers le nord.
export function toUV(speed, dirFrom) {
  const r = dirFrom * D2R;
  return { u: -speed * Math.sin(r), v: -speed * Math.cos(r) };
}

export function fromUV(u, v) {
  const speed = Math.hypot(u, v);
  let dir = Math.atan2(-u, -v) / D2R;
  if (dir < 0) dir += 360;
  if (dir >= 360) dir -= 360;
  return { speed, dir };
}

// Vent à la hauteur h (m sol) à partir des niveaux du modèle [{h,u,v}] triés.
// Interpolation linéaire des composantes u/v (jamais des directions, pour éviter
// l'erreur 350° → 10° qui donnerait 180°). Aucune extrapolation : hors des
// niveaux calculés par le modèle, la réponse est null.
export function interpolateProfile(levels, h, tol = 0.5) {
  if (!levels || !levels.length) return null;
  const lo = levels[0];
  const hi = levels[levels.length - 1];
  if (h < lo.h - tol || h > hi.h + tol) return null;
  for (const L of levels) {
    if (Math.abs(L.h - h) <= tol) return { ...fromUV(L.u, L.v), exact: true, level: L };
  }
  for (let i = 0; i < levels.length - 1; i++) {
    const a = levels[i];
    const b = levels[i + 1];
    if (h > a.h && h < b.h) {
      const f = (h - a.h) / (b.h - a.h);
      return { ...fromUV(a.u + f * (b.u - a.u), a.v + f * (b.v - a.v)), exact: false, below: a, above: b };
    }
  }
  return null;
}

// Classe de couleur 0..8 selon la vitesse en km/h
export function windClass(kmh) {
  if (!isNum(kmh)) return 'na';
  let c = 0;
  while (c < WIND_STEPS.length && kmh >= WIND_STEPS[c]) c++;
  return c;
}

export function spreadClass(kmh) {
  if (!isNum(kmh)) return 'na';
  if (kmh >= SPREAD_STEPS[1]) return 'sp2';
  if (kmh >= SPREAD_STEPS[0]) return 'sp1';
  return 'sp0';
}

// Première inversion de température sous maxH (m sol) : la température
// augmente avec la hauteur d'au moins minDelta °C.
export function findInversion(levels, maxH = 1000, minDelta = 0.5) {
  const L = (levels || []).filter((l) => isNum(l.t) && isNum(l.h) && l.h <= maxH).sort((a, b) => a.h - b.h);
  for (let i = 0; i < L.length - 1; i++) {
    if (L[i + 1].t - L[i].t >= minDelta) {
      let j = i + 1;
      while (j < L.length - 1 && L[j + 1].t >= L[j].t) j++;
      return { base: L[i].h, top: L[j].h, delta: L[j].t - L[i].t };
    }
  }
  return null;
}

// Hauteur de condensation de l'air de surface (formule d'Espy : 125 m par °C d'écart)
export function condensationHeight(t, td) {
  if (!isNum(t) || !isNum(td)) return null;
  return 125 * Math.max(0, t - td);
}

// Point de rosée (°C) d'après la température et l'humidité relative (formule de Magnus)
export function dewPoint(tc, rh) {
  const r = Math.min(100, Math.max(1, rh));
  const a = 17.62;
  const b = 243.12;
  const g = Math.log(r / 100) + (a * tc) / (b + tc);
  return (b * g) / (a - g);
}

// ---------------------------------------------------------------- base des nuages
// Humidité à partir de laquelle un niveau du modèle est dans une couche nuageuse (ou juste dessous)
export const CLOUD_RH = 94;
// Au-delà de cette hauteur, une couche n'est plus un « nuage bas »
const CLOUD_TOP_M = 3000;

// Base de la couche nuageuse la plus basse d'un modèle, en m au-dessus du sol.
//   s0     : écart température − point de rosée à 2 m (°C)
//   levels : [{ h (m sol), t (°C), rh (%) }] — humidité des niveaux de pression du modèle
// Retour : { base, method } ; method = 'sol' (125 m par °C d'écart au sol) ou 'profil'.
//
// L'estimation depuis le sol suppose que l'air du sol monte jusqu'au nuage. Elle est juste quand
// l'air est brassé, trop basse quand une mince couche humide et froide colle au sol sous une
// couche de nuages plus haute (fréquent l'hiver, le matin et le soir). Le profil d'humidité du
// modèle permet de le voir. Elle n'est abandonnée que si les trois conditions sont réunies :
//   1. l'air n'est pas saturé au sol (écart de plus de 1 °C) ;
//   2. le premier niveau au-dessus du sol, situé à la hauteur de cette base ou en dessous, est
//      nettement plus sec que ne le serait l'air du sol monté jusque-là ;
//   3. le modèle montre une couche saturée plus haut : c'est elle, la couche de nuages.
// Un niveau humide sous cette couche garde sa propre base possible (nuage mince entre deux niveaux).
// Dans tous les autres cas, l'estimation depuis le sol, la plus basse, est gardée.
export function cloudBase(s0, levels) {
  if (!isNum(s0)) return null;
  const b0 = 125 * Math.max(0, s0);
  const L = (levels || [])
    .filter((l) => l && isNum(l.h) && isNum(l.t) && isNum(l.rh) && l.h >= 30 && l.h <= CLOUD_TOP_M)
    .sort((a, b) => a.h - b.h)
    .map((l) => {
      const s = Math.max(0, l.t - dewPoint(l.t, l.rh));
      return { h: l.h, rh: l.rh, b: l.h + 125 * s, sat: l.rh >= CLOUD_RH };
    });
  if (s0 <= 1 || !L.length) return { base: b0, method: 'sol' };
  const c = L.findIndex((l) => l.sat);
  if (c < 0) return { base: b0, method: 'sol' }; // aucune couche repérée : on ne sait pas où est le nuage
  const first = L[0];
  const decoupled = !first.sat && first.h <= b0 + 100 && first.b >= b0 + 200;
  const cands = decoupled ? [] : [b0];
  // Niveaux non saturés sous la couche : un nuage mince caché avant le niveau suivant reste possible
  for (let j = 0; j < c - 1; j++) if (L[j].b <= L[j + 1].h - 100) cands.push(L[j].b);
  if (c === 0) cands.push(Math.min(first.h, b0));
  else {
    // Base de la couche repérée, à partir du dernier niveau non saturé en dessous : là où cet air
    // se condense s'il est brassé ; sinon, là où l'humidité atteint le seuil entre les deux niveaux
    const a = L[c - 1];
    const top = L[c];
    cands.push(a.b <= top.h + 125 ? Math.min(a.b, top.h) : a.h + ((CLOUD_RH - a.rh) / (top.rh - a.rh)) * (top.h - a.h));
  }
  const base = Math.min(...cands);
  return { base, method: decoupled || base < b0 ? 'profil' : 'sol' };
}

// Base des nuages d'un modèle à une heure (m sol) : { base, method } ou null
export function cloudBaseAt(md, k) {
  if (!md || k == null) return null;
  const t = md.t2[k];
  const td = md.td2[k];
  if (!isNum(t) || !isNum(td)) return null;
  return cloudBase(t - td, md.hum && md.hum[k]);
}
