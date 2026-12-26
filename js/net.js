// RUIZ SKY — accès réseau à Open-Meteo : file d'attente, nouvelles tentatives et quota.
// Open-Meteo refuse les demandes trop nombreuses en même temps (« Too many concurrent
// requests », code 429), et il arrive qu'il soit débordé quelques secondes (code 503). On en
// envoie donc au plus OM_MAX à la fois, les plus utiles d'abord (prio basse = plus urgent), et
// quand le serveur est saturé on réessaie plus tard, avec un délai qui s'allonge, au lieu
// d'abandonner le modèle.
// Chaque demande est comptée (quota.js). Si le serveur répond qu'une limite de la minute, de
// l'heure ou du jour est atteinte, on ne s'acharne pas : limite de la minute → la prévision
// patiente une minute puis réessaie une fois ; limite de l'heure ou du jour → plus de demande
// avant le délai noté (la prévision réessaie d'elle-même plus tard, la carte s'arrête).
import { omWeight, recordUse, limitScope, noteLimit, clearLimit, limitState } from './quota.js';

export const OM_MAX = 3;
// Délais avant chaque nouvel essai quand le serveur est saturé (ms), plus un peu de hasard
export const RETRY_DELAYS = [1500, 4000, 9000];
// Serveur débordé ou en panne (« The service is overloaded », codes 502 à 504) : deux nouveaux essais, pas plus,
// pour ne pas faire attendre l'écran ; ensuite, le modèle garde sa dernière version (keepModels) et sera redemandé
const DOWN_STATUS = [502, 503, 504];
export const DOWN_RETRIES = 2;
// Le serveur demande d'attendre plus longtemps que cela (s) : ce sera aussi pour plus tard
export const MAX_WAIT_S = 20;

let active = 0;
const queue = [];

function acquire(prio) {
  if (active < OM_MAX) {
    active++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let i = queue.findIndex((q) => q.prio > prio);
    if (i < 0) i = queue.length;
    queue.splice(i, 0, { prio, resolve });
  });
}

function release() {
  const next = queue.shift();
  if (next) next.resolve(); // la place passe directement à la demande suivante
  else active--;
}

export const isOpenMeteo = (url) => /^https:\/\/([a-z0-9-]+\.)*open-meteo\.com\//i.test(String(url));
// Serveurs de prévision (comptés et soumis aux limites) ; la recherche de lieux a ses propres règles
export const isWeatherApi = (url) => /^https:\/\/(api|ensemble-api|customer-api)\.open-meteo\.com\//i.test(String(url));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Limite du serveur atteinte (scope : 'minute', 'hour' ou 'day')
export function limitError(scope, reason) {
  const e = new Error(reason || `${scope} API request limit exceeded`);
  e.limit = scope;
  return e;
}

function busyError(reason, retryAfterS, down = false) {
  const e = new Error(reason || 'Too many concurrent requests');
  e.busy = true;
  e.down = down;
  e.retryAfter = retryAfterS > 0 ? retryAfterS : 0;
  return e;
}

async function once(url, timeout, signal) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const onAbort = () => ctl.abort();
  if (signal) signal.addEventListener('abort', onAbort);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    const j = await r.json().catch(() => null);
    const reason = j && j.error ? String(j.reason || '') : '';
    const scope = limitScope(reason);
    if (scope) throw limitError(scope, reason);
    const after = Number(r.headers && r.headers.get && r.headers.get('retry-after'));
    if (r.status === 429 || /too many|concurrent|limit exceeded/i.test(reason)) throw busyError(reason, after);
    if (DOWN_STATUS.includes(r.status) || /overload/i.test(reason)) throw busyError(reason || `erreur ${r.status}`, after, true);
    if (j && j.error) throw new Error(reason || 'erreur du serveur');
    if (!r.ok || !j) throw new Error(`erreur ${r.status}`);
    return j;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// Télécharge un JSON. Pour Open-Meteo : passe par la file d'attente, compte la demande et réessaie
// si saturé. kind : 'map' pour la carte (elle n'attend pas : la prochaine fois suffira), 'core' sinon.
// insist : nouveaux essais si le serveur est débordé ou en panne (0 pour ce dont l'affichage peut se passer).
export async function fetchJson(url, { signal, timeout = 20000, prio = 5, kind = 'core', insist = DOWN_RETRIES } = {}) {
  const om = isOpenMeteo(url);
  // Fichiers statiques (heure de calcul des modèles) : ni comptés ni bloqués, et leur réussite ne lève pas une limite
  const metered = isWeatherApi(url) && !/\/static\//.test(url);
  let minuteRetried = false;
  for (let attempt = 0; ; attempt++) {
    if (metered) {
      const lim = limitState();
      if (lim) {
        // Limite de la minute : la prévision patiente ; heure, jour (ou carte) : pas de demande
        if (lim.scope === 'minute' && kind !== 'map' && !minuteRetried) {
          minuteRetried = true;
          // Attente par petites tranches : si une autre demande réussit entre-temps, on repart aussitôt
          for (let l = lim; l && l.scope === 'minute'; l = limitState()) await wait(Math.min(1000, Math.max(0, l.until - Date.now())));
        } else {
          throw limitError(lim.scope, lim.reason);
        }
      }
    }
    let pause = 0;
    if (om) await acquire(prio);
    try {
      if (signal && signal.aborted) throw new DOMException('Annulé', 'AbortError');
      if (metered) recordUse(omWeight(url), kind);
      const j = await once(url, timeout, signal);
      if (metered) clearLimit();
      return j;
    } catch (e) {
      if (metered && e.limit) {
        noteLimit(e.limit, e.message);
        // Limite de la minute : un seul nouvel essai, après la minute (en haut de la boucle)
        if (e.limit !== 'minute' || kind === 'map' || minuteRetried) throw e;
      } else if (!om || !e.busy || attempt >= (e.down ? insist : RETRY_DELAYS.length) || e.retryAfter > MAX_WAIT_S) {
        throw e;
      } else {
        pause = Math.max(RETRY_DELAYS[attempt], (e.retryAfter || 0) * 1000) + Math.random() * 500;
      }
    } finally {
      if (om) release();
    }
    await wait(pause);
  }
}

// Pour les tests : état de la file
export function _queueState() {
  return { active, waiting: queue.length };
}
