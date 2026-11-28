// Stockage local (sur le téléphone uniquement)
const NS = 'ruizsky.';
const CACHE_MAX = 3; // nombre de lieux dont on garde la dernière prévision

export function load(key, def) {
  try {
    const s = localStorage.getItem(NS + key);
    return s == null ? def : JSON.parse(s);
  } catch (e) {
    return def;
  }
}

export function save(key, val) {
  try {
    localStorage.setItem(NS + key, JSON.stringify(val));
    return true;
  } catch (e) {
    return false;
  }
}

export function remove(key) {
  try { localStorage.removeItem(NS + key); } catch (e) { /* rien */ }
}

export function clearAll() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(NS)).forEach((k) => localStorage.removeItem(k));
  } catch (e) { /* rien */ }
}

// Supprime les clés qui commencent par prefix, sauf keep
export function removeOthers(prefix, keep) {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(NS + prefix) && k !== NS + keep).forEach((k) => localStorage.removeItem(k));
  } catch (e) { /* rien */ }
}

export const locKey = (loc) => `${(+loc.lat).toFixed(3)},${(+loc.lon).toFixed(3)}`;

// Garde la dernière prévision brute d'un lieu (pour l'affichage hors ligne)
// payload : { raw, meta, rawEns }
export function saveForecast(loc, payload, fetchedAt) {
  const key = locKey(loc);
  const entry = { loc, ...payload, fetchedAt };
  const index = load('cacheIndex', []).filter((k) => k !== key);
  let ok = save(`fc.${key}`, entry);
  // Place insuffisante : on supprime les plus anciennes et on réessaie
  while (!ok && index.length) {
    remove(`fc.${index.pop()}`);
    ok = save(`fc.${key}`, entry);
  }
  const next = ok ? [key, ...index] : index;
  while (next.length > CACHE_MAX) remove(`fc.${next.pop()}`);
  save('cacheIndex', next);
  return ok;
}

export function loadForecast(loc) {
  return load(`fc.${locKey(loc)}`, null);
}
