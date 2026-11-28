// RUIZ SKY — accès réseau à Open-Meteo : file d'attente et nouvelles tentatives.
// Open-Meteo refuse les demandes trop nombreuses en même temps (« Too many concurrent
// requests », code 429). On en envoie donc au plus OM_MAX à la fois, les plus utiles
// d'abord (prio basse = plus urgent), et quand le serveur est saturé on réessaie plus
// tard, avec un délai qui s'allonge, au lieu d'abandonner le modèle.

export const OM_MAX = 3;
// Délais avant chaque nouvel essai quand le serveur est saturé (ms), plus un peu de hasard
export const RETRY_DELAYS = [1500, 4000, 9000];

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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function busyError(reason, retryAfterS) {
  const e = new Error(reason || 'Too many concurrent requests');
  e.busy = true;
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
    if (r.status === 429 || /too many|concurrent|limit exceeded/i.test(reason)) {
      throw busyError(reason, Number(r.headers && r.headers.get && r.headers.get('retry-after')));
    }
    if (j && j.error) throw new Error(reason || 'erreur du serveur');
    if (!r.ok || !j) throw new Error(`erreur ${r.status}`);
    return j;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// Télécharge un JSON. Pour Open-Meteo : passe par la file d'attente et réessaie si saturé.
export async function fetchJson(url, { signal, timeout = 20000, prio = 5 } = {}) {
  const om = isOpenMeteo(url);
  for (let attempt = 0; ; attempt++) {
    let pause = 0;
    if (om) await acquire(prio);
    try {
      if (signal && signal.aborted) throw new DOMException('Annulé', 'AbortError');
      return await once(url, timeout, signal);
    } catch (e) {
      if (!om || !e.busy || attempt >= RETRY_DELAYS.length) throw e;
      pause = Math.max(RETRY_DELAYS[attempt], (e.retryAfter || 0) * 1000) + Math.random() * 500;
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
