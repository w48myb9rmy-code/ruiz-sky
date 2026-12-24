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

// Nom d'un aérodrome : à droite de son rond, sinon à gauche, au-dessous ou au-dessus si un voisin gêne, sinon effacé (sauf
// parachutage : il reste écrit). A : [{ x, y, w (largeur du nom), para }] en pixels, du plus important au moins important ;
// pris : boîtes du terrain. Renvoie 'd', 'g', 'b', 'h' ou '' pour chacun
export function cotesAerodromes(A, pris = []) {
  const ronds = A.map(({ x, y }) => [x - 10, y - 10, x + 10, y + 10]);
  const poses = pris.slice();
  return A.map(({ x, y, w, para }, n) => {
    if (!w) return 'd';
    const places = { d: [x + 13, y - 8, x + 13 + w, y + 8], g: [x - 13 - w, y - 8, x - 13, y + 8], b: [x - w / 2, y + 11, x + w / 2, y + 27], h: [x - w / 2, y - 27, x + w / 2, y - 11] };
    const libre = ([a, b, c, d]) => !ronds.some(([e, f, g, i], k) => k !== n && a < g && c > e && b < i && d > f) && !poses.some(([e, f, g, i]) => a < g && c > e && b < i && d > f);
    const cote = ['d', 'g', 'b', 'h'].find((k) => libre(places[k])) || (para ? 'd' : '');
    if (cote) poses.push(places[cote]);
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

// ------------------------------------------------------------------ noms de lieux
const TAILLES = { 1: 17, 2: 16, 3: 14.5, 4: 13, 5: 12.5, 6: 12, 7: 11.5, 8: 11.5, 9: 11.5, 10: 11 };
// Rang le plus petit écrit à chaque zoom
const rangMax = (z) => (z <= 7 ? 3 : z <= 9 ? 5 : z <= 11 ? 6 : z === 12 ? 9 : 10);
let mesure = null;
function largeurTexte(t, taille, gras) {
  if (!mesure) mesure = document.createElement('canvas').getContext('2d');
  mesure.font = `${gras ? 600 : 500} ${taille}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif`;
  return mesure.measureText(t).width;
}
// Un long nom de forêt ou de pointe tient sur deux lignes
function couper(t, max, taille) {
  const mots = t.split(' ');
  if (mots.length < 2 || largeurTexte(t, taille, false) <= max) return [t];
  let best = null;
  for (let i = 1; i < mots.length; i++) {
    const L = [mots.slice(0, i).join(' '), mots.slice(i).join(' ')];
    const w = Math.max(...L.map((x) => largeurTexte(x, taille, false)));
    if (!best || w < best.w) best = { w, L };
  }
  return best.L;
}

// Choisit la place de chaque nom. L : [{ nom, genre, rang, angle, x, y (px dans la vue) }] ; pris : boîtes déjà occupées ;
// doux : boîtes à éviter s'il y a de la place à côté (les flèches du vent)
export function placerNoms(L, { W, H, z, pris = [], doux = [], max = 40 }) {
  const boites = pris.slice();
  const libre = ([a, b, c, d]) => a > -30 && c < W + 30 && !boites.some(([e, f, g, h]) => a < g && c > e && b < h && d > f);
  const dessous = ([a, b, c, d]) => doux.filter(([e, f, g, h]) => a < g && c > e && b < h && d > f).length;
  const calme = (q) => !dessous(q);
  const out = [];
  const vus = new Set();
  const villes = [];
  for (const q of L.slice().sort((a, b) => a.rang - b.rang || a.nom.length - b.nom.length)) {
    if (out.length >= max || q.rang > rangMax(z)) continue;
    if (q.x < -40 || q.y < -20 || q.x > W + 40 || q.y > H + 20) continue;
    const cle = `${q.nom}|${q.genre}`;
    if (vus.has(cle)) continue;
    // L'IGN pose parfois au même point la commune et son hameau : la commune seule, même quand elle n'a pas trouvé sa place
    if (q.genre === 'ville') {
      if (villes.some((v) => v.nom !== q.nom && Math.abs(v.x - q.x) < 2 && Math.abs(v.y - q.y) < 2)) continue;
      villes.push(q);
    }
    const taille = TAILLES[q.rang] || 11;
    if (q.genre === 'ville') {
      const w = largeurTexte(q.nom, taille, q.rang <= 5) + 4;
      const h = taille + 5;
      const pt = z < 13 && q.rang <= 6;
      const p = pt ? 7 : 0;
      const point = [q.x - 3, q.y - 3, q.x + 3, q.y + 3];
      const vu = pt && calme(point) && libre(point);
      const places = pt ? [['d', q.x + p, q.y - h / 2], ['g', q.x - p - w, q.y - h / 2], ['h', q.x - w / 2, q.y - h - 3], ['b', q.x - w / 2, q.y + 4],
        ['hd', q.x + 2, q.y - h - 2], ['hg', q.x - w - 2, q.y - h - 2], ['bd', q.x + 2, q.y + 3], ['bg', q.x - w - 2, q.y + 3],
        // plus loin, seulement si le point de la ville se voit : sinon le nom flotterait
        ...(vu ? [9, 13, 17, 21] : [9]).flatMap((d) => [-w / 2, 4, -w - 4, -w * 0.25, -w * 0.75].flatMap((e) => [['H', q.x + e, q.y - h - d], ['B', q.x + e, q.y + d + 1]]))] : [['c', q.x - w / 2, q.y - h / 2]];
      const bons = places.filter(([, a, b]) => a > 2 && a + w < W - 2 && libre([a - 3, b - 2, a + w + 3, b + h + 2]));
      const net = bons.find(([, a, b]) => calme([a, b, a + w, b + h]));
      let bon = net;
      if (!bon && q.rang <= 3 && bons.length) {
        // Une grande ville s'écrit par-dessus une flèche, qui s'efface ; plus d'une, seulement pour les plus grandes
        const [n, moins] = bons.map((p) => [dessous([p[1], p[2], p[1] + w, p[2] + h]), p]).reduce((x, y) => (y[0] < x[0] ? y : x));
        if (n === 1 || q.rang <= 2) bon = moins;
      }
      if (!bon) continue;
      vus.add(cle);
      boites.push([bon[1] - 3, bon[2] - 2, bon[1] + w + 3, bon[2] + h + 2]);
      if (pt) boites.push([q.x - 5, q.y - 5, q.x + 5, q.y + 5]);
      // Le point de la ville s'efface sous une flèche, une pastille ou une étiquette : le nom, à côté, suffit
      out.push({ ...q, taille, lignes: [q.nom], gauche: bon[1], haut: bon[2], l: w, h, pt: vu, net: !!net });
      continue;
    }
    const plat = q.genre !== 'eau' || Math.abs(q.angle) <= 4;
    const coupe = plat ? couper(q.nom, 92, taille) : [q.nom];
    const formes = (coupe.length > 1 && q.genre === 'eau' ? [coupe, [q.nom]] : [coupe]).map((lignes) => {
      const w = Math.max(...lignes.map((t) => largeurTexte(t, taille, false))) + 4;
      const h = lignes.length * (taille + 3) + 2;
      const a = (Math.abs(q.angle) * Math.PI) / 180;
      return { lignes, w, h, bw: w * Math.cos(a) + h * Math.sin(a), bh: w * Math.sin(a) + h * Math.cos(a) };
    });
    // La mer est grande : son nom glisse entre deux rangées de flèches plutôt que d'en couvrir une
    const loin = !plat || q.genre !== 'eau' ? 0 : q.rang === 1 ? 48 : 16;
    let mis = null;
    for (let r = 0; r <= loin && !(mis && mis.calme); r += 8) {
      for (const [dx, dy] of r ? [[0, -r], [0, r], [-r, 0], [r, 0], [-r, -r], [r, -r], [-r, r], [r, r]] : [[0, 0]]) {
        for (const f of formes) {
          const x = q.x + dx;
          const y = q.y + dy;
          const b = [x - f.bw / 2 - 4, y - f.bh / 2 - 3, x + f.bw / 2 + 4, y + f.bh / 2 + 3];
          if (b[0] < 0 || b[2] > W || !libre(b)) continue;
          if (calme(b)) { mis = { f, x, y, b, calme: true }; break; }
          if (!mis && q.rang <= 3) mis = { f, x, y, b, calme: false };
        }
        if (mis && mis.calme) break;
      }
    }
    if (!mis) continue;
    vus.add(cle);
    boites.push(mis.b);
    out.push({ ...q, taille, lignes: mis.f.lignes, gauche: mis.x - mis.f.w / 2, haut: mis.y - mis.f.h / 2, l: mis.f.w, h: mis.f.h, pt: false, net: mis.calme });
  }
  return out;
}
