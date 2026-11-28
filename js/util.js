// Petits outils partagés
export const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const $ = (sel, root = document) => root.querySelector(sel);

// Date/heure "murale" d'un fuseau, au format AAAA-MM-JJTHH:MM (gère l'heure d'été).
export function zonedIso(ms, timeZone, offsetSec = 0) {
  try {
    const s = new Intl.DateTimeFormat('sv-SE', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(ms));
    const m = s.match(/(\d{4})-(\d{2})-(\d{2})\D+(\d{2}):(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
  } catch (e) { /* fuseau inconnu : repli sur le décalage fixe */ }
  return new Date(ms + offsetSec * 1000).toISOString().slice(0, 16);
}

const WD = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const WD_FULL = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const noon = (date) => new Date(`${date}T12:00:00Z`);

export function dayLabel(date, today) {
  const diff = Math.round((noon(date) - noon(today)) / 864e5);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return 'Demain';
  if (diff === -1) return 'Hier';
  const d = noon(date);
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()}`;
}

export function fullDate(date) {
  const d = noon(date);
  return `${WD_FULL[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export function shortDateTime(iso) {
  const d = noon(iso.slice(0, 10));
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} à ${iso.slice(11, 16)}`;
}

export function fmtDec(v, digits = 1) {
  return v.toFixed(digits).replace('.', ',');
}
