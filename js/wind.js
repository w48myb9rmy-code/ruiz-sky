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
