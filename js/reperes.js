// RUIZ SKY — ce qui est posé sur la carte : vent prévu, mesures, aérodromes, terrain (v1.8.0)
// Une flèche seule est une prévision ; dans une pastille, une mesure.
import { fmtSpeed, speedLabel, windFrom } from './units.js';
import { flecheSvg } from './teintes.js';
import { isNum, esc, icon } from './util.js';
import { VERDICT_ICON } from './ui.js';

// Vent d'un point de la maille du modèle : la flèche sur le point, sa force à côté
export const ventHtml = (w, unit, limite, niveau) => `<div class="vmk">${flecheSvg(w.speed, w.dir, limite, { t: 22, e: 1.02 })}<b${niveau ? ` class="lim${niveau}"` : ''}>${esc(fmtSpeed(w.speed, unit))}</b></div>`;

export function mesureHtml(s, unit, limite) {
  const g = isNum(s.gust) ? Math.max(s.gust, s.wind) : null;
  return `<div class="sta" role="img" aria-label="${esc(`${s.name} : ${fmtSpeed(s.wind, unit)} ${speedLabel(unit)}${g == null ? '' : `, rafales ${fmtSpeed(g, unit)}`}, ${windFrom(s.dir, s.wind)}`)}">${flecheSvg(s.wind, s.dir, limite, { t: 21, rond: true })}<b>${esc(fmtSpeed(s.wind, unit))}</b>${g == null ? '' : `<small>${esc(fmtSpeed(g, unit))}</small>`}</div>`;
}

// Nom d'un aérodrome : à droite de son rond, à gauche si un voisin gêne, sinon effacé (sauf parachutage : il reste écrit).
// A : [{ x, y, w (largeur du nom), para }] en pixels, du plus important au moins important. Renvoie 'd', 'g' ou '' pour chacun
export function cotesAerodromes(A) {
  const ronds = A.map(({ x, y }) => [x - 10, y - 10, x + 10, y + 10]);
  const poses = [];
  return A.map(({ x, y, w, para }, n) => {
    if (!w) return 'd';
    const droite = [x + 13, y - 8, x + 13 + w, y + 8];
    const gauche = [x - 13 - w, y - 8, x - 13, y + 8];
    const libre = ([a, b, c, d]) => !ronds.some(([e, f, g, i], k) => k !== n && a < g && c > e && b < i && d > f) && !poses.some(([e, f, g, i]) => a < g && c > e && b < i && d > f);
    const cote = libre(droite) ? 'd' : libre(gauche) ? 'g' : para ? 'd' : '';
    if (cote) poses.push(cote === 'g' ? gauche : droite);
    return cote;
  });
}

// Une pastille reste à l'endroit exact de la mesure, sauf si elle y couvre un aérodrome, l'étiquette du terrain ou une autre
// pastille : elle se décale alors juste assez, et sa pointe montre l'endroit. P : [{ x, y, w }] en pixels, pris : boîtes
// occupées [gauche, haut, droite, bas] ; dessus : celles qui la cacheraient (repère et étiquette du terrain). Renvoie [dx, dy]
// pour chacune, ou null si elle ne tient nulle part et serait à moitié cachée (carte très dézoomée)
export function decalerPastilles(P, pris, dessus = [], h = 26, loin = 64) {
  const posees = [];
  const touche = ([a, b, c, d], L) => L.some(([e, f, g, i]) => a < g && c > e && b < i && d > f);
  const libre = (q) => !touche(q, dessus) && !touche(q, pris) && !touche(q, posees);
  return P.map(({ x, y, w }) => {
    const boite = ([dx, dy]) => [x + dx - w / 2, y + dy - h / 2, x + dx + w / 2, y + dy + h / 2];
    let d = [0, 0];
    if (!libre(boite(d))) {
      // Au plus près : au-dessus, au-dessous, puis de biais et de côté
      cherche: for (let n = 2; n <= loin; n += 1) {
        const a = Math.round(n * 0.6);
        const b = Math.round(n * 0.8);
        for (const q of [[0, -n], [0, n], [a, -b], [-a, -b], [a, b], [-a, b], [n, 0], [-n, 0]]) if (libre(boite(q))) { d = q; break cherche; }
      }
      if (!d[0] && !d[1] && touche(boite(d), dessus)) return null;
    }
    posees.push(boite(d));
    return d;
  });
}

// Orientation de la piste principale : « 04 », « 10L »… → 40, 100
function cap(rw) {
  const n = Array.isArray(rw) && rw.length ? parseInt(rw[0], 10) : NaN;
  return Number.isFinite(n) ? (n * 10) % 180 : 0;
}
export function aeroHtml(ap) {
  const heli = ap.t === 4 || ap.t === 7;
  const ulm = ap.t === 6;
  const nom = heli ? '' : ap.icao || (ulm ? 'ULM' : ap.t === 10 ? 'Hydro' : ap.n.split(/[\s-]/)[0].slice(0, 8).toLowerCase().replace(/^./, (c) => c.toUpperCase()));
  const dessin = heli ? '<circle r="8"/><path d="M-2.8 -4V4M2.8 -4V4M-2.8 0H2.8"/>' : `<circle r="8"/><path class="piste" d="M0 -9.5V9.5" transform="rotate(${cap(ap.rw)})"/>`;
  return `<div class="amk${heli ? ' heli' : ulm ? ' ulm' : ''}"><svg width="22" height="22" viewBox="-11 -11 22 22" aria-hidden="true">${dessin}</svg>${nom || ap.sk ? `<span>${esc(nom)}${ap.sk ? '<em>PARA</em>' : ''}</span>` : ''}</div>`;
}

const PIN = '<svg class="pin" width="36" height="44" viewBox="4 1 16 22" aria-hidden="true"><path d="M12 1.9a7.2 7.2 0 0 0-7.2 7.2c0 5.3 7.2 13.1 7.2 13.1s7.2-7.8 7.2-13.1A7.2 7.2 0 0 0 12 1.9Z"/><circle cx="12" cy="9.1" r="2.6"/></svg>';
// Le terrain : son axe de décollage, l'épingle, et ce que dit la prévision à l'heure choisie
export function terrainHtml({ axe = null, niveau = null, vent = null, ou = '' }) {
  const piste = isNum(axe) ? `<svg class="axe" width="64" height="64" viewBox="-32 -32 64 64" aria-hidden="true"><g transform="rotate(${Math.round(axe)})"><path d="M0 -26V26"/><path class="b" d="M0 -26V26"/></g></svg>` : '';
  const bulle = vent ? `<span class="tbul">${niveau == null ? '' : `<i class="vk v${niveau}">${icon(VERDICT_ICON[niveau])}</i>`}<b>${esc(vent)}</b> <small>${esc(ou)}</small></span>` : '';
  return `<div class="tmk">${piste}${PIN}${bulle}</div>`;
}
