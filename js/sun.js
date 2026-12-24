// Jour aéronautique à partir des heures locales de lever et coucher du soleil
// (chaînes "AAAA-MM-JJTHH:MM" à l'heure murale du lieu, voir meteo.js).
import { isNum, wallToMs } from './util.js';

export function minutesOf(iso) {
  return Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
}

export function hhmm(iso) {
  return iso.slice(11, 16);
}

export function minToHHMM(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// Fenêtre de vol de jour : du lever − marge au coucher + marge (minutes depuis minuit)
export function aeroWindow(sunrise, sunset, margin = 30) {
  if (!sunrise || !sunset) return null;
  return { start: minutesOf(sunrise) - margin, end: minutesOf(sunset) + margin };
}

export function isAeroDay(iso, win) {
  if (!win) return true;
  const m = minutesOf(iso);
  return m >= win.start && m <= win.end;
}

// Instants (ms) du lever et du coucher d'un jour : ceux gardés avec la prévision, sinon recalculés
// depuis l'heure murale. null si le jour est inconnu.
export function sunInstants(sun, timeZone, offsetSec = 0) {
  if (!sun || !sun.sunrise || !sun.sunset) return null;
  const riseMs = isNum(sun.sunriseMs) ? sun.sunriseMs : wallToMs(sun.sunrise, timeZone, offsetSec);
  const setMs = isNum(sun.sunsetMs) ? sun.sunsetMs : wallToMs(sun.sunset, timeZone, offsetSec);
  return Number.isFinite(riseMs) && Number.isFinite(setMs) ? { riseMs, setMs } : null;
}

// Lever et coucher approchés (heures décimales du téléphone), à un quart d'heure près. Ne sert qu'à teinter le ciel des
// écrans d'attente, avant toute prévision ; le jour aéronautique vient toujours des heures données avec la prévision.
export function soleilApprox(lat, lon, date = new Date()) {
  const n = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 0)) / 864e5);
  const dec = (-23.44 * Math.PI / 180) * Math.cos((2 * Math.PI * (n + 10)) / 365);
  const x = -Math.tan((lat * Math.PI) / 180) * Math.tan(dec);
  const demi = (Math.acos(Math.min(1, Math.max(-1, x))) * 12) / Math.PI;
  const midi = 12 - lon / 15 - date.getTimezoneOffset() / 60;
  return { lever: midi - demi - 0.07, coucher: midi + demi + 0.07 };
}
