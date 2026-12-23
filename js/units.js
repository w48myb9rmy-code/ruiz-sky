// Conversions d'unités et directions
import { isNum, fmtDec } from './util.js';

export const KMH_PER_KT = 1.852;
export const M_PER_FT = 0.3048;

export function speedFromKmh(kmh, unit) {
  if (!isNum(kmh)) return null;
  if (unit === 'kt') return kmh / KMH_PER_KT;
  if (unit === 'ms') return kmh / 3.6;
  return kmh;
}

export function speedLabel(unit) {
  if (unit === 'kt') return 'nœuds';
  if (unit === 'ms') return 'm/s';
  return 'km/h';
}

export function fmtSpeed(kmh, unit) {
  const v = speedFromKmh(kmh, unit);
  if (v == null) return '—';
  if (unit === 'ms' && v < 10) return fmtDec(v, 1);
  return String(Math.round(v));
}

export const mToFt = (m) => m / M_PER_FT;
export const ftToM = (ft) => ft * M_PER_FT;

// Hauteur arrondie : 50 m ou 100 ft
export function fmtHeight(m, unit) {
  if (!isNum(m)) return '—';
  if (unit === 'ft') return `${Math.round(mToFt(m) / 100) * 100} ft`;
  return `${Math.round(m / 50) * 50} m`;
}

const CARD = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
// Direction d'où vient le vent (°) → point cardinal (16 secteurs)
export function cardinal(dir) {
  const d = ((dir % 360) + 360) % 360;
  return CARD[Math.round(d / 22.5) % 16];
}

// D'où vient le vent, en mots : « du NNE », « du NNE (020°) », « calme » sous 1 km/h (un METAR « 00000KT » porte
// quand même la direction 000 : pas de « du N » pour un vent nul), « direction variable » sans direction mesurée
export function windFrom(dir, speed, { deg = false } = {}) {
  if (isNum(speed) && speed < 1) return 'calme';
  if (!isNum(dir)) return 'direction variable';
  return `du ${cardinal(dir)}${deg ? ` (${windDeg(dir)}°)` : ''}`;
}

// Direction d'un vent en trois chiffres. Le nord s'écrit 360, comme dans un METAR, où 000 veut dire « calme ».
export function windDeg(dir) {
  const d = Math.round(((dir % 360) + 360) % 360) % 360;
  return String(d || 360).padStart(3, '0');
}
