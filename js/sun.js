// Jour aéronautique à partir des heures locales de lever et coucher du soleil
// (chaînes "AAAA-MM-JJTHH:MM" fournies par Open-Meteo dans le fuseau du lieu).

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
