// Petits outils partagés
export const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const $ = (sel, root = document) => root.querySelector(sel);

// Grand écran (ordinateur, tablette couchée) : onglets en haut, journée entière dans le ciel, panneau à droite de la carte
// (la même condition que dans css/app.css)
export const GRAND = '(min-width: 1000px) and (min-height: 560px)';
export const grandEcran = () => window.matchMedia(GRAND).matches;
// Téléphone couché : la journée entière aussi, plus serrée
export const COUCHE = '(orientation: landscape) and (max-height: 500px) and (min-width: 560px)';
export const ecranCouche = () => window.matchMedia(COUCHE).matches;

// Icône du dessin commun (voir le début d'index.html)
export const icon = (id, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;

// Met à jour un morceau de page sans le remplacer quand sa structure n'a pas changé : une flèche tourne, une jauge
// glisse, un bouton garde le focus ; sinon, il est remplacé.
export function muer(el, html) {
  const neuf = document.createElement('template');
  neuf.innerHTML = html;
  const N = neuf.content;
  const pareil = (a, b) => a.nodeType === b.nodeType && a.nodeName.toLowerCase() === b.nodeName.toLowerCase() && a.childNodes.length === b.childNodes.length
    && [...a.childNodes].every((x, i) => pareil(x, b.childNodes[i]));
  if (el.childNodes.length !== N.childNodes.length || ![...el.childNodes].every((x, i) => pareil(x, N.childNodes[i]))) { el.innerHTML = html; return; }
  const maj = (a, b) => {
    if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return; }
    if (a.nodeType !== 1) return;
    for (const t of b.attributes) if (a.getAttribute(t.name) !== t.value) a.setAttribute(t.name, t.value);
    for (const t of [...a.attributes]) if (!b.hasAttribute(t.name)) a.removeAttribute(t.name);
    a.childNodes.forEach((x, i) => maj(x, b.childNodes[i]));
  };
  el.childNodes.forEach((x, i) => maj(x, N.childNodes[i]));
}

// Typographie française, à l'affichage seulement : espace insécable avant « : ; ! ? », dans les guillemets et
// entre un nombre et son unité (« 1 500 m » ne se coupe plus en fin de ligne), apostrophe courbe.
// Aucune valeur n'est modifiée. fr : texte seul ; frHtml : le texte d'un morceau de page, jamais ses balises.
const NBSP = '\u00a0';
export const fr = (t) => String(t ?? '')
  .replace(/ ([:;!?»])/g, `${NBSP}$1`)
  .replace(/« /g, `«${NBSP}`)
  .replace(/ (·|→|›)(?= )/g, `${NBSP}$1`) // un séparateur reste en fin de ligne, jamais en début
  .replace(/≈ (?=\d)/g, `≈${NBSP}`)
  .replace(/(classe) (?=[A-G]\b)/g, `$1${NBSP}`)
  .replace(/(limite|cap|FL|dès|maille) (?=\d)/g, `$1${NBSP}`)
  .replace(/(ta) (?=limite\u00a0\d)/g, `$1${NBSP}`)
  .replace(/au-(?=del|dessus|dessous)/g, 'au\u2011')
  .replace(/(\p{L})'(?=\p{L})/gu, '$1’')
  .replace(/(^|[^\d.,])(\d{1,2})(\d{3})(?=[ \u00a0](?:m|ft)(?!\p{L}))/gu, `$1$2${NBSP}$3`) // « 1 500 m », comme partout ailleurs
  .replace(/(\d) (?=(?:\d{3}(?!\d)|km\/h|km|m|ft|h|min|s|%|°C|hPa|L|J\/kg|kg)(?!\p{L}))/gu, `$1${NBSP}`)
  .replace(/(\d\u00a0h) (?=\d\d(?!\d))/g, `$1${NBSP}`)
  .replace(/(\d\d) (?=\d\d(?![\d.,]))/g, `$1${NBSP}`); // numéro de téléphone
export const frHtml = (h) => String(h ?? '').replace(/(<[^>]*>)|([^<]+)/g, (m, tag, txt) => tag || fr(txt.replace(/&#39;/g, "'")));

// Date/heure "murale" d'un fuseau, au format AAAA-MM-JJTHH:MM (gère l'heure d'été).
const FMT = new Map(); // un seul formateur par fuseau (leur création est lente)
function formatter(timeZone) {
  let f = FMT.get(timeZone);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('sv-SE', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      });
    } catch (e) { f = null; /* fuseau inconnu : repli sur le décalage fixe */ }
    FMT.set(timeZone, f);
  }
  return f;
}

export function zonedIso(ms, timeZone, offsetSec = 0) {
  const f = timeZone ? formatter(timeZone) : null;
  if (f) {
    try {
      const m = f.format(new Date(ms)).match(/(\d{4})-(\d{2})-(\d{2})\D+(\d{2}):(\d{2})/);
      if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
    } catch (e) { /* date illisible : repli */ }
  }
  return new Date(ms + offsetSec * 1000).toISOString().slice(0, 16);
}

// ------------------------------------------------------------ heures d'Open-Meteo
// Open-Meteo écrit toutes les heures d'une réponse avec le décalage horaire du moment de la demande
// (utc_offset_seconds), sans tenir compte d'un changement d'heure dans la période. L'instant réel
// d'une heure reçue est donc : heure écrite − ce décalage.
const naiveMs = (iso) => Date.parse(`${String(iso).slice(0, 16)}:00Z`);
export const instantOf = (iso, offsetSec = 0) => naiveMs(iso) - offsetSec * 1000;

// Heure murale réelle (celle de la montre, heure d'été ou d'hiver comprise) d'une heure reçue d'Open-Meteo
export function wallTime(iso, offsetSec = 0, timeZone = null) {
  const ms = instantOf(iso, offsetSec);
  return Number.isFinite(ms) ? zonedIso(ms, timeZone, offsetSec) : iso;
}

// Toute une série d'heures. Sans changement d'heure dans la période (le cas de presque tous les jours),
// la série est rendue telle quelle ; sinon les heures d'après le changement sont remises à l'heure murale.
export function wallTimes(times, offsetSec = 0, timeZone = null) {
  if (!Array.isArray(times) || !times.length || !timeZone) return times;
  const n = times.length;
  if (wallTime(times[0], offsetSec, timeZone) === times[0] && wallTime(times[n - 1], offsetSec, timeZone) === times[n - 1]) return times;
  return times.map((t) => wallTime(t, offsetSec, timeZone));
}

// Instant (ms) d'une heure murale du fuseau. offsetSec : décalage supposé au départ (affiné ensuite).
export function wallToMs(iso, timeZone, offsetSec = 0) {
  const naive = naiveMs(iso);
  if (!Number.isFinite(naive)) return NaN;
  let ms = naive - offsetSec * 1000;
  for (let i = 0; i < 3; i++) {
    const diff = naive - naiveMs(zonedIso(ms, timeZone, offsetSec));
    if (!diff) break;
    ms += diff;
  }
  return ms;
}

// Heure murale pleine suivante (« 2026-10-25T02:00 » après « 01:00 », changement d'heure compris)
export function nextHourLabel(iso, timeZone, offsetSec = 0) {
  const ms = wallToMs(iso, timeZone, offsetSec);
  if (!Number.isFinite(ms)) return null;
  let next = `${zonedIso(ms + 3600e3, timeZone, offsetSec).slice(0, 13)}:00`;
  if (next === `${String(iso).slice(0, 13)}:00`) next = `${zonedIso(ms + 2 * 3600e3, timeZone, offsetSec).slice(0, 13)}:00`; // heure doublée d'octobre
  return next;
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

// Une heure s'écrit partout de la même façon : « 8 h 40 »
export const heureFr = (hhmm) => `${Number(hhmm.slice(0, 2))} h ${hhmm.slice(3, 5)}`;

export function shortDateTime(iso) {
  const d = noon(iso.slice(0, 10));
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} à ${heureFr(iso.slice(11, 16))}`;
}

// Moment d'un téléchargement, dit simplement : « à 17 h 02 » le jour même, « hier à 23 h 50 », « le jeu. 24 à 22 h 58 »
export function whenLabel(ms, nowMs, timeZone, offsetSec = 0) {
  const iso = zonedIso(ms, timeZone, offsetSec);
  const [jour, ce] = [iso.slice(0, 10), zonedIso(nowMs, timeZone, offsetSec).slice(0, 10)];
  const n = Math.round((noon(ce) - noon(jour)) / 864e5);
  const m = iso.slice(14, 16);
  return `${n > 1 ? `le ${dayLabel(jour, ce)} ` : n === 1 ? 'hier ' : ''}à ${Number(iso.slice(11, 13))} h${m === '00' ? '' : ` ${m}`}`;
}

// « ARPEGE », « ARPEGE et ECMWF », « ARPEGE, ICON-EU et ECMWF »
export const enListe = (L) => (L.length > 1 ? `${L.slice(0, -1).join(', ')} et ${L[L.length - 1]}` : L[0] || '');

// Âge d'une mesure ou d'une image, partout le même : « à l'instant », « il y a 12 min », « il y a 1 h 05 », « il y a 7 h », « il y a 3 j »
export function ageText(min) {
  const m = Math.max(0, Math.round(min));
  if (m < 1) return 'à l’instant';
  if (m < 60) return `il y a ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 6) return `il y a ${h} h ${String(m % 60).padStart(2, '0')}`;
  return h < 48 ? `il y a ${h} h` : `il y a ${Math.floor(h / 24)} j`;
}

export function fmtDec(v, digits = 1) {
  return v.toFixed(digits).replace('.', ',');
}
