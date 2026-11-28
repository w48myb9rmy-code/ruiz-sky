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
