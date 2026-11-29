// RUIZ SKY — quota du serveur météo gratuit (Open-Meteo).
// Le serveur gratuit refuse les demandes d'une même connexion au-delà de 600 appels par minute,
// 5 000 par heure et 10 000 par jour. L'appli compte donc tout ce qu'elle lui demande (compte gardé
// 24 h sur le téléphone) :
//  - la prévision, le windgram et les balises passent toujours ;
//  - la carte, de loin la plus gourmande, ne se sert que s'il reste de la marge (plafonds plus bas,
//    pour elle seule et pour le total), pour que la prévision trouve toujours de la place.
// Quand le serveur refuse quand même (« limite atteinte »), on note laquelle et jusqu'à quand :
// la carte s'arrête, la prévision réessaie d'elle-même au bon moment.
import { ENSEMBLES } from './config.js';

export const OM_LIMITS = { minute: 600, hour: 5000, day: 10000 };
// Ce que la carte peut dépenser à elle seule…
export const MAP_CAPS = { minute: 400, hour: 2000, day: 4500 };
// … et le total (toute l'appli) au-delà duquel elle attend son tour
export const TOTAL_CAPS = { minute: 520, hour: 4200, day: 8500 };
// Après un refus « limite atteinte » : délai avant de redemander
export const BLOCK_MS = { minute: 65e3, hour: 30 * 60e3, day: 30 * 60e3 };

const SPAN = { minute: 60e3, hour: 3600e3, day: 24 * 3600e3 };
const KEY = 'ruizsky.omUse';
const r2 = (v) => Math.round(v * 100) / 100;

// ------------------------------------------------------------- poids d'une demande
// Comme Open-Meteo : une demande = un appel, en fraction au-delà de 10 variables ou de 2 semaines
// de données ; chaque lieu compte. Prévisions d'ensemble : chaque membre compté comme une variable
// (par prudence). Fichiers statiques (heure de calcul des modèles) : pas comptés.
export function omWeight(url) {
  let u;
  try { u = new URL(url); } catch { return 1; }
  if (/\/static\//.test(u.pathname)) return 0;
  const sp = u.searchParams;
  const n = Math.max(1, (sp.get('latitude') || '').split(',').filter(Boolean).length);
  const vars = ['hourly', 'daily', 'current', 'minutely_15']
    .flatMap((k) => sp.getAll(k).join(',').split(','))
    .filter(Boolean).length;
  let members = 1;
  if (/ensemble/i.test(u.hostname)) {
    const e = ENSEMBLES.find((x) => x.api === sp.get('models'));
    members = e ? e.members : 50;
  }
  const hours = Number(sp.get('forecast_hours'));
  const days = (Number(sp.get('forecast_days')) || (hours > 0 ? hours / 24 : 7)) + (Number(sp.get('past_days')) || 0);
  return r2(n * Math.max(1, (Math.max(1, vars) * members) / 10) * Math.max(1, days / 14));
}

// ------------------------------------------------------------- compte (gardé 24 h)
let S = null; // { log: [[t, w, carte ? 1 : 0]], block: { scope, until, reason } | null }
let saveTimer = null;

function state() {
  if (S) return S;
  S = { log: [], block: null };
  try {
    const o = JSON.parse(globalThis.localStorage.getItem(KEY));
    if (o && Array.isArray(o.log)) {
      S.log = o.log.filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]));
      if (o.block && Number.isFinite(o.block.until)) S.block = o.block;
    }
  } catch { /* pas de stockage (tests) ou données abîmées : on repart de zéro */ }
  return S;
}

// Les entrées de plus de 2 minutes sont regroupées par minute (le compte tient en peu de place)
function compact(now) {
  const L = state().log;
  while (L.length && now - L[0][0] >= SPAN.day) L.shift();
  const out = [];
  for (const x of L) {
    const prev = out[out.length - 1];
    const old = now - x[0] > 120e3;
    if (old && prev && now - prev[0] > 120e3 && Math.floor(prev[0] / 60e3) === Math.floor(x[0] / 60e3) && prev[2] === x[2]) prev[1] = r2(prev[1] + x[1]);
    else out.push([x[0], x[1], x[2]]);
  }
  S.log = out;
}

function save() {
  if (saveTimer) return;
  const write = () => {
    saveTimer = null;
    try { globalThis.localStorage.setItem(KEY, JSON.stringify({ log: state().log, block: state().block })); } catch { /* plein ou absent */ }
  };
  if (typeof setTimeout === 'function' && globalThis.localStorage) saveTimer = setTimeout(write, 1500);
  else write();
}

// Une demande envoyée à Open-Meteo (kind 'map' pour la carte)
export function recordUse(w, kind = 'core', now = Date.now()) {
  if (!(w > 0)) return;
  state().log.push([now, r2(w), kind === 'map' ? 1 : 0]);
  compact(now);
  save();
}

// Appels dépensés sur la dernière minute, heure et journée : au total et par la carte
export function usage(now = Date.now()) {
  compact(now);
  const u = { minute: 0, hour: 0, day: 0, map: { minute: 0, hour: 0, day: 0 } };
  for (const [t, w, m] of state().log) {
    for (const k of ['minute', 'hour', 'day']) {
      if (now - t < SPAN[k]) {
        u[k] += w;
        if (m) u.map[k] += w;
      }
    }
  }
  for (const k of ['minute', 'hour', 'day']) { u[k] = r2(u[k]); u.map[k] = r2(u.map[k]); }
  return u;
}

// Délai (ms) avant que la fenêtre ne libère assez pour dépenser w sans dépasser cap
function waitFor(entries, used, w, cap, span, now) {
  if (used + w <= cap) return 0;
  let freed = 0;
  for (const [t, x] of entries) {
    if (now - t >= span) continue;
    freed += x;
    if (used - freed + w <= cap) return t + span - now;
  }
  return span;
}

// Délai (ms) avant que la carte puisse dépenser w appels ; 0 : tout de suite
export function mapWait(w, now = Date.now()) {
  const b = limitState(now);
  if (b) return b.until - now;
  const u = usage(now);
  const L = state().log;
  const mine = L.filter((x) => x[2]);
  let wait = 0;
  for (const k of ['minute', 'hour', 'day']) {
    wait = Math.max(wait, waitFor(mine, u.map[k], w, MAP_CAPS[k], SPAN[k], now), waitFor(L, u[k], w, TOTAL_CAPS[k], SPAN[k], now));
  }
  return Math.max(0, Math.ceil(wait));
}

// ------------------------------------------------------------- refus du serveur
// Raison donnée par Open-Meteo quand une limite est atteinte → 'minute', 'hour', 'day' ; sinon null
export function limitScope(reason) {
  const r = String(reason || '');
  if (/daily/i.test(r)) return 'day';
  if (/hourly/i.test(r)) return 'hour';
  if (/minutely/i.test(r)) return 'minute';
  return null;
}

export function noteLimit(scope, reason = '', now = Date.now()) {
  if (!BLOCK_MS[scope]) return;
  state().block = { scope, until: now + BLOCK_MS[scope], reason: String(reason || '') };
  save();
  try {
    if (typeof window !== 'undefined' && window.dispatchEvent) window.dispatchEvent(new CustomEvent('omlimit', { detail: { ...S.block } }));
  } catch { /* hors navigateur */ }
}

// Une demande a réussi : plus de limite en cours
export function clearLimit() {
  if (!state().block) return;
  S.block = null;
  save();
}

// Limite en cours (et jusqu'à quand), ou null
export function limitState(now = Date.now()) {
  const b = state().block;
  return b && now < b.until ? b : null;
}

// Pour les tests
export function _resetQuota(log = [], block = null) {
  S = { log: log.map((x) => [...x]), block };
}
