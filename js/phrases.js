// RUIZ SKY — le verdict et les données de l'heure dits en une phrase (v1.8.0)
// Rien n'est recalculé ici : les raisons, leurs niveaux et leurs valeurs viennent de verdict.js, avec
// toutes les raisons écrites en entier dans le détail (toucher le verdict). Ces phrases ne font que les résumer.
import { isNum, fmtDec } from './util.js';
import { speedFromKmh, speedLabel, fmtSpeed } from './units.js';
import { REASON_LABELS } from './verdict.js';
import { TH_NAMES } from './thermal.js';

export const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const VENT = ['wind', 'gust', 'cross', 'aloft', 'spread', 'shear'];
// Ordre de lecture : ce qui interdit de voler d'abord, puis ce qui le rend trop dur, puis les doutes
const ORDRE = ['stale', 'nodata', 'night', 'air', 'rain', 'fog', 'vis', 'base', 'vent', 'live', 'cape', 'therm', 'ens', 'humid', 'recal', 'calm', 'axis', 'models', 'single', 'nosun', 'zones', 'late', 'autre'];

// Vitesse dans l'unité choisie ; une décimale quand l'arrondi la rendrait égale à la limite
export function vitesse(kmh, unit, limite = null) {
  const v = speedFromKmh(kmh, unit);
  if (v == null) return '?';
  if (isNum(limite) && kmh !== limite) {
    const L = speedFromKmh(limite, unit);
    if (fmtSpeed(kmh, unit) === fmtSpeed(limite, unit) && Math.abs(v - L) >= 0.05) return fmtDec(v, 1);
  }
  return fmtSpeed(kmh, unit);
}

const debut = (t) => String(t || '').split(' · ')[0].replace(/\.$/, '');

// Une phrase par famille de raisons ; tags : les raisons de ce niveau, déjà réunies par famille
function dire(fam, liste, r, L, unit) {
  const w = r.worst || {};
  const val = (k) => (w[k] && isNum(w[k].val) ? w[k].val : null);
  if (fam === 'vent') {
    const mots = [];
    const a = (tag) => liste.some((x) => x.tag === tag);
    if (a('gust') && val('g') != null) mots.push(`rafales ${vitesse(val('g'), unit, L.gust)}`);
    if (a('wind') && val('w') != null) mots.push(`vent ${vitesse(val('w'), unit, L.wind)}`);
    if (a('cross') && val('cross') != null) mots.push(`vent de travers ${vitesse(val('cross'), unit, L.cross)}`);
    if (a('aloft') && val('aloft') != null) mots.push(`${vitesse(val('aloft'), unit, L.aloft)} en l'air`);
    if (a('spread')) mots.push('vent irrégulier');
    if (a('shear')) mots.push('vent qui forcit en montant');
    const t = cap(mots.slice(0, 2).join(', '));
    return r.level === 2 ? `${t} : trop pour toi.` : `${t}${mots.length > 1 ? ' : proche de tes limites.' : ', proche de ta limite.'}`;
  }
  const x = liste[0];
  switch (fam) {
    case 'night': return 'Nuit aéronautique : le vol de nuit est interdit en ULM.';
    case 'rain': return r.level === 2 && val('precip') != null ? `Pluie prévue, ${fmtDec(val('precip'), 1)} mm/h : pas de vol.` : 'Bruine possible.';
    case 'fog': return 'Brouillard probable.';
    case 'vis': return val('vis') != null ? `Visibilité ${fmtDec(val('vis') / 1000, 1).replace(',0', '')} km, ton minimum est ${String(L.vis).replace('.', ',')} km.` : 'Visibilité trop faible.';
    case 'base': { const m = String(x.text).match(/vers (\d+) m/); return m ? `Nuages à ${m[1]} m, ton minimum est ${Math.round(L.base)} m.` : 'Nuages bas.'; }
    case 'cape': return r.level === 2 ? 'Air instable : averses possibles.' : 'Air un peu instable.';
    case 'therm': return w.therm && w.therm.v && w.therm.v.therm ? `Thermiques ${TH_NAMES[w.therm.v.therm.cls] || ''}, ≈ ${fmtDec(w.therm.val, 1)} m/s.` : 'Thermiques.';
    case 'ens': return r.proba ? `${Math.round(r.proba.p * 100)} % des scénarios dépassent tes limites.` : 'Scénarios défavorables.';
    case 'humid': return 'Air très humide : brume possible.';
    case 'recal': return 'Vent mesuré plus fort que prévu : prévision relevée.';
    case 'calm': return 'Vent presque nul : course plus longue à pied.';
    case 'axis': return 'Axe de décollage à renseigner pour juger le travers.';
    case 'models': return 'Les modèles ne sont pas d\'accord sur les rafales.';
    case 'single': return 'Un seul modèle à cette heure.';
    case 'zones': return 'Espace aérien pas encore vérifié.';
    case 'late': return 'Tous les modèles sont en retard.';
    case 'nosun': return 'Heures du soleil inconnues pour ce jour.';
    default: return `${debut(x.text)}.`;
  }
}

// Résumé d'un verdict : { texte, reste } ; reste : nombre de raisons du même niveau pas encore dites
export function phraseVerdict(r, limits, unit = 'kmh') {
  if (!r) return { texte: '', reste: 0 };
  if (!r.level) return { texte: 'Tout est sous tes limites, au sol et en l\'air.', reste: 0 };
  const du = (r.reasons || []).filter((x) => x.level === r.level);
  const fam = new Map();
  for (const x of du) { const f = VENT.includes(x.tag) ? 'vent' : ORDRE.includes(x.tag) ? x.tag : 'autre'; if (!fam.has(f)) fam.set(f, []); fam.get(f).push(x); }
  const rang = [...fam.keys()].sort((a, b) => ORDRE.indexOf(a) - ORDRE.indexOf(b));
  const dits = rang.slice(0, 1);
  let texte = rang.length ? dire(rang[0], fam.get(rang[0]), r, limits, unit) : '';
  // Une deuxième famille, si la phrase reste courte
  if (rang.length > 1) {
    const deux = dire(rang[1], fam.get(rang[1]), r, limits, unit);
    if (texte.length + deux.length < 78) { texte = `${texte} ${deux}`; dits.push(rang[1]); }
  }
  return { texte, reste: rang.length - dits.length };
}

// L'heure suivante est moins bonne : on le dit tout de suite (un verdict ne vaut que pour son heure)
export function phraseSuivante(r, suivant, h) {
  if (!r || !suivant || suivant.level <= r.level || r.level > 1 || suivant.level > 2) return '';
  const x = (suivant.reasons || []).find((q) => q.level === suivant.level);
  const mot = x ? REASON_LABELS[x.tag] || '' : '';
  return `À ${h} h, ${suivant.level === 2 ? 'hors limites' : 'limite'}${mot ? ` : ${mot}` : ''}.`;
}

const HT = (t) => Number(t.slice(11, 13));
// Résumé très court d'un jour, sous son relief : « vers 8 h », « 8–10 h », « 2 créneaux », « limite », « aucun »
export function jourCourt(day) {
  if (!day || !day.evals.length) return { cls: 'v3', texte: 'pas de données' };
  const s = day.slots;
  if (!s) return { cls: 'v3', texte: 'terminé' };
  if (!s.ranges.length || s.bestLevel >= 2) return { cls: 'v2', texte: 'aucun' };
  if (s.bestLevel === 1) return { cls: 'v1', texte: 'limite' };
  if (s.ranges.length > 1) return { cls: 'v0', texte: `${s.ranges.length} créneaux` };
  const r = s.ranges[0];
  return { cls: 'v0', texte: r.start === r.end ? `vers ${HT(r.start)} h` : `${HT(r.start)}–${HT(r.end)} h` };
}

// Meilleure heure d'un jour : au milieu de son premier meilleur créneau, sinon null
export function meilleureHeure(day) {
  const s = day && day.slots;
  if (!s || !s.ranges.length || s.bestLevel >= 2) return null;
  const r = s.ranges[0];
  return Math.floor((HT(r.start) + HT(r.end)) / 2);
}

// « Le vent au sol » : le plus fort des modèles et leur accord à une heure
export function phraseVent(h, s, unit) {
  if (!s || !s.n) return `Pas de donnée à ${h} h.`;
  const u = speedLabel(unit);
  const un = s.n === 1;
  const NB = ['', 'un', 'deux', 'trois', 'quatre', 'cinq'];
  const tete = `À ${h} h, ${fmtSpeed(s.maxW, unit)} ${u}${un ? '' : ' au plus fort'}${isNum(s.maxG) ? ` et ${fmtSpeed(s.maxG, unit)} en rafales` : ''}.`;
  if (un) return `${tete} Un seul modèle donne cette heure.`;
  const e = s.maxW - s.minW;
  const les = `Les ${NB[s.n] || s.n} modèles`;
  return `${tete} ${e <= 3 ? `${les} sont d'accord, à ${fmtSpeed(Math.max(e, unit === 'ms' ? 0.36 : 1), unit)} ${u} près.` : `${les} s'écartent de ${fmtSpeed(e, unit)} ${u}.`}`;
}
