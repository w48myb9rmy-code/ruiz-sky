// RUIZ SKY — le Windgram dessiné : une journée de vent au-dessus du terrain, du sol à 1 500 ou 4 000 m (v1.8.0)
// De gauche à droite, les heures du ruban ; de bas en haut, dix hauteurs. Une flèche va là où va l'air ; sa couleur et sa
// taille disent sa force, le chiffre à côté la donne. Derrière elles : le ciel de chaque heure, les nuages à leur hauteur,
// la pluie, l'air brassé par les thermiques, les créneaux où le verdict est bon, et un trait : au-dessus, le vent dépasse
// la limite du pilote. Fonctions pures : du texte SVG, sans navigateur.
import { interpolateProfile, cloudBaseAt } from './wind.js';
import { thermalAt } from './thermal.js';
import { profileAt } from './windgram.js';
import { fmtSpeed } from './units.js';
import { isNum, esc, fmtDec } from './util.js';
import { filDuCiel, dard, ton, TONS, TONS_NUIT, LIMITE_TYPE } from './teintes.js';
import { courbe, couche, nuage, averse, haies, ordonnee, champ, contour } from './formes.js';

const n1 = (v) => String(Math.round(v * 10) / 10);
const HT = (t) => Number(t.slice(11, 13));
const FT = 0.3048;

// Dix hauteurs (m au-dessus du sol), du sol vers le haut, pour chaque portée et chaque unité
export const PORTEES = {
  m: { 1500: [0, 100, 200, 300, 400, 500, 750, 1000, 1250, 1500], 4000: [0, 100, 300, 500, 750, 1000, 1500, 2000, 3000, 4000] },
  ft: { 1500: [0, 300, 600, 1000, 1500, 2000, 2500, 3000, 4000, 5000].map((x) => x * FT), 4000: [0, 300, 1000, 1500, 2500, 3500, 5000, 7000, 10000, 13000].map((x) => x * FT) },
};
export const porteeDe = (v) => (Number(v) >= 2000 ? 4000 : 1500);
const mille = (v) => String(v).replace(/(\d)(\d{3})$/, '$1\u00a0$2');
export const nomHauteur = (z, unite, avec = false) => (z < 5 ? 'sol' : `${mille(Math.round(unite === 'ft' ? z / FT / 10 : z / 10) * 10)}${avec ? `\u00a0${unite}` : ''}`);

// Données de chaque heure du jour pour un modèle : vent aux dix hauteurs, thermiques, nuages, pluie
export function journee({ md, ext = null, times, zs, niveau = () => null, passe = () => false }) {
  return times.map((t) => {
    const k = md.idx.get(t);
    const o = { t, h: HT(t), level: niveau(t), passe: passe(t), vents: zs.map(() => null), th: null, bas: 0, moy: 0, haut: 0, base: null, pluie: 0, nues: null };
    if (k == null) return o;
    const pr = profileAt(md, ext, k);
    o.vents = zs.map((z) => { const r = z < 5 ? (isNum(md.w10[k]) && isNum(md.d10[k]) ? { speed: md.w10[k], dir: md.d10[k] } : null) : interpolateProfile(pr.wind, z); return r ? { v: r.speed, d: r.dir } : null; });
    const th = thermalAt(md, k);
    if (th && th.cls) o.th = th;
    const q = (a) => (md[a] && isNum(md[a][k]) ? md[a][k] : 0);
    o.bas = q('clow');
    o.moy = q('cmid');
    o.haut = q('chigh');
    o.pluie = q('precip');
    o.base = (cloudBaseAt(md, k) || {}).base ?? null;
    if (pr.cloud.length > 1) {
      // Couverture nuageuse à chaque hauteur, entre les niveaux du modèle
      o.nues = zs.map((z) => {
        const L = pr.cloud;
        if (z <= L[0].h) return z < 60 && L[0].h > 90 ? 0 : L[0].cc;
        if (z >= L[L.length - 1].h) return L[L.length - 1].cc;
        let i = 0;
        while (z > L[i + 1].h) i++;
        return L[i].cc + ((L[i + 1].cc - L[i].cc) * (z - L[i].h)) / (L[i + 1].h - L[i].h);
      });
    }
    return o;
  });
}

// Un nombre rond d'heures entre deux colonnes, pour que flèche et chiffre ne se touchent jamais
export const pasColonnes = (ecart) => (ecart >= 33 ? 1 : ecart * 2 >= 38 ? 2 : ecart * 3 >= 38 ? 3 : 4);

const ENCRES = {
  jour: { encre: '#0C1D33', fond: '#FFFFFF', perle: '#FFFFFF', bord: '#0C1D33', trace: '#0C1D33', therm: '#FFCF33', tho: 0.3, pluie: '#2D6EA3', zf: '#FFE3C2', zf2: '#FFCFB4', zo: 0.78, cr: '#12995A', cro: 0.13, nb: '#FFFFFF', nb2: '#B9CFDF', no: 0.88, champ: 0.62, sol1: '#4F8088', sol2: '#21505A', pf: 'rgba(255,255,255,.86)', gris: '#51627A', cercle: 'rgba(12,29,51,.5)' },
  nuit: { encre: '#EDF2F8', fond: '#0B1626', perle: '#14243B', bord: '#5E7796', trace: '#EDF2F8', therm: '#8A6A2A', tho: 0.42, pluie: '#8CC3EC', zf: '#6A3A22', zf2: '#7A2B2A', zo: 0.62, cr: '#3CCB84', cro: 0.16, nb: '#6F839C', nb2: '#495D78', no: 0.6, champ: 0.5, sol1: '#1D3A40', sol2: '#12282E', pf: 'rgba(11,22,38,.84)', gris: '#A3B4C8', cercle: 'rgba(12,29,51,.5)' },
};
ENCRES.soleil = { ...ENCRES.jour, encre: '#000000', bord: '#000000', trace: '#000000', gris: '#1D2B3D', sol1: '#9DB4AF', sol2: '#4A6A66', nb2: '#8FA9BD', therm: '#FFC400' };
export const encresWg = (theme) => ENCRES[theme] || ENCRES.jour;

// o : { J (journee), zs, W, H, YS (dix ordonnées, sol d'abord), bord (haut de l'herbe), x0, x1 (bords du ruban), nues (ordonnée
//       des nuages hauts), sel (rang de l'heure), rang (hauteur lue), limite, unit, unite, theme ('jour', 'nuit', 'soleil'),
//       lever, coucher, plafonds [{ m, texte, non }], titres (bas des titres : le ciel change de couche au-dessus), portee, axe }
export function sceneWg(o) {
  const { J, zs, W, H, YS, bord, x0, x1, nues, sel, rang, limite = LIMITE_TYPE, unit, unite = 'm', theme = 'jour', lever, coucher, plafonds = [], titres = 0, axe = 30 } = o;
  const E = encresWg(theme);
  const nuit = theme === 'nuit';
  const n = J.length;
  const ecart = (x1 - x0) / n;
  const XS = J.map((_, i) => x0 + ecart * (i + 0.5));
  const yz = ordonnee(zs, YS);
  const haut = zs[zs.length - 1];
  const demi = ecart / 2;
  const pas = o.pas || pasColonnes(ecart);
  // Assez de place, et l'axe a sa marge : l'heure choisie est encadrée ; sinon elle a sa règle de pastilles
  const large = pas === 1 && ecart >= 39 && x0 > axe;
  const e = Math.min(1.02, (ecart * pas) / 41);
  const lp = large ? 0 : Math.min(42, Math.max(39, ecart * pas + 1)); // largeur d'une pastille de la règle
  const rang1 = YS[1] - YS[2]; // écart entre deux lignes
  const hp = Math.min(26, rang1 - 1.5); // hauteur d'une pastille
  // L'axe des hauteurs à gauche, sauf quand l'heure choisie l'y toucherait
  const droite = !large && XS[sel] - lp / 2 < axe + 4;
  const cache = (i) => (large ? false : (i - sel) % pas !== 0 || i === sel || (droite ? XS[i] + 21 > W - axe - 2 : XS[i] - 11 < axe + 2));
  // Une colonne trop proche de la règle ou de l'axe s'en écarte de quelques points
  const glisse = (i) => {
    if (large) return 0;
    const d = XS[i] - XS[sel];
    const min = lp / 2 + 20 * e;
    let g = Math.abs(d) < min ? Math.sign(d) * Math.min(3.5, min - Math.abs(d)) : 0;
    if (!droite && XS[i] - 12 < axe + 4) g = Math.max(g, 3);
    if (droite && XS[i] + 20 > W - axe - 4) g = Math.min(g, -3);
    return g;
  };
  const xh = (h) => XS[0] + (h - J[0].h) * ecart;
  const BL = [255, 255, 255];
  const NU = [11, 22, 38];
  const h0 = J[0].h - 0.5;
  const h1 = J[0].h + n - 0.5;
  const fil = (id, k, opt) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n1(xh(h0))}" x2="${n1(xh(h1))}" y1="0" y2="0">${filDuCiel(k, h0, h1, { lever, coucher, theme: theme === 'soleil' ? 'sun' : undefined, ...opt }).map(([h, c]) => `<stop offset="${n1(((h - h0) / (h1 - h0)) * 100)}%" stop-color="${c}"/>`).join('')}</linearGradient>`;
  const defs = nuit
    ? [fil('wh0', 0, { vers: NU, part: 0.5 }), fil('wh1', 1, { vers: NU, part: 0.5 }), fil('wh2', 2, { vers: NU, part: 0.5 }), fil('wh3', 0, { sombre: true, vers: BL, part: 0.06 }), ...[0, 1, 2, 3, 4].map((k) => fil(`wb${k}`, k, { sombre: true }))]
    : [fil('wh0', 0), fil('wh1', 1), fil('wh2', 2), fil('wh3', 4), ...[[5, 0.3], [6, 0.36], [7, 0.4], [8, 0.3], [9, 0.1]].map(([k, p], i) => fil(`wb${i}`, k, { vers: BL, part: p }))];

  const P = [];
  const yh = YS[YS.length - 1];
  const d = YS[0] - yh;
  // Le bas du ciel : cinq couches claires, pour lire les flèches
  P.push(`<rect y="${n1(yh - 36)}" width="${W}" height="${n1(H - yh + 36)}" fill="url(#wb0)"/>`, ...[0.19, 0.42, 0.64, 0.84].map((q, i) => `<path d="${couche(yh + d * q, i + 2, W, H, 4)}" fill="url(#wb${i + 1})"/>`));
  // Nuages en altitude (humidité du modèle, quand elle est téléchargée) : à leur hauteur, à leur heure
  const val = (i, b) => (J[i].vents[b] ? J[i].vents[b].v : null);
  const B = [Math.min(-14, x0 - 36), yh - 46, Math.max(W + 14, x1 + 38), bord + 16]; // jusqu'aux bords de l'écran : pas de trait vertical sur les hauteurs
  const nuageux = J.some((q) => q.nues);
  // Les zones ne dépendent pas de l'heure choisie : elles sont calculées une fois par journée, modèle et taille
  const memo = o.memo || new Map();
  const garder = (k, f) => { const c = `${k}|${o.cle || ''}|${W}|${H}|${yh}|${limite}`; if (!memo.has(c)) { if (memo.size > 40) memo.clear(); memo.set(c, f()); } return memo.get(c); };
  if (nuageux) {
    const Z = garder('n', () => { const C = champ((i, b) => (J[i].nues ? J[i].nues[b] : null), XS, YS, B); return [contour(C, 45), contour(C, 80)]; });
    Z.forEach((c, i) => { if (c) P.push(`<path d="${c}" fill="${E.nb}" fill-opacity="${(nuit ? 0.5 : 1) * (i ? 0.6 : 0.5)}"/>`); });
  }
  // Zone où le vent dépasse la limite, et bien au-delà
  const [zone, zone2] = garder('v', () => { const F = champ(val, XS, YS, B); return [contour(F, limite), contour(F, limite * 1.4)]; });
  if (zone) P.push(`<path d="${zone}" fill="${E.zf}" fill-opacity="${E.zo}"/>`);
  if (zone2) P.push(`<path d="${zone2}" fill="${E.zf2}" fill-opacity="${E.zo}"/>`);
  // Créneaux : là où le verdict est bon, du sol jusque sous le premier plancher d'espace aérien
  const plancher = plafonds.length ? Math.min(...plafonds.map((p) => p.m)) : null;
  const yc = plancher && plancher < haut ? yz(plancher) + 3 : yh - 12;
  for (let i = 0; i < n; i++) {
    if (J[i].level !== 0 || (i && J[i - 1].level === 0)) continue;
    let q = i;
    while (q < n - 1 && J[q + 1].level === 0) q++;
    const a = XS[i] - demi + 0.9;
    const b = XS[q] + demi - 0.9;
    P.push(`<path d="M${n1(a)} ${bord + 4}V${n1(yc + 8)}a8 8 0 0 1 8 -8H${n1(b - 8)}a8 8 0 0 1 8 8V${bord + 4}Z" fill="${E.cr}" fill-opacity="${E.cro}" stroke="${E.cr}" stroke-width="1.5" stroke-opacity=".75"/>`);
  }
  // L'air brassé par les thermiques, du sol à leur plafond
  const TH = J.map((q, i) => (q.th ? i : -1)).filter((i) => i >= 0);
  const suites = TH.reduce((L, i) => { const s = L[L.length - 1]; if (s && s[s.length - 1] === i - 1) s.push(i); else L.push([i]); return L; }, []);
  for (const s of suites) {
    for (const f of [1, 0.62]) {
      const L = [[XS[s[0]] - ecart * 1.1, bord], ...s.map((i) => [XS[i], bord - (bord - yz(Math.min(J[i].th.top, haut))) * f]), [XS[s[s.length - 1]] + ecart * 1.1, bord]];
      P.push(`<path d="${courbe(L)}Z" fill="${E.therm}" fill-opacity="${E.tho}"/>`);
    }
  }
  // Pluie, sous les nuages ; nuages bas à leur base quand la couverture par hauteur n'est pas connue
  const kx = Math.min(1.35, demi / 10.3);
  let nb = '';
  let pl = '';
  J.forEach((q, i) => {
    if (!nuageux && q.bas >= 25 && isNum(q.base) && q.base <= haut) nb += nuage(XS[i], yz(q.base) + 2, (0.5 + q.bas / 85) * kx);
    if (q.pluie >= 0.05) pl += averse(XS[i], demi, yz(Math.min(haut, isNum(q.base) ? q.base : 400)) + 10, YS[0] + 9, Math.min(5, Math.max(1, Math.round((1 + q.pluie) * Math.min(1.5, kx)))));
  });
  if (pl) P.push(`<path d="${pl}" stroke="${E.pluie}" stroke-width="1.5" stroke-linecap="round" opacity=".5"/>`);
  if (nb) P.push(`<path d="${nb}" fill="${E.nb2}" transform="translate(0 2.2)"/><path d="${nb}" fill="${E.nb}"/>`);
  if (zone) P.push(`<path d="${zone}" fill="none" stroke="${E.trace}" stroke-width="1.5"/>`);
  for (const p of plafonds) if (p.m < haut) P.push(`<path d="M0 ${n1(yz(p.m))}H${W}" stroke="${p.non ? (nuit ? '#FF9A8F' : '#C7352B') : E.trace}" stroke-width="1.4" stroke-dasharray="7 4" opacity=".8"/>`);
  // Au-dessus du dernier niveau calculé par le modèle : hachures
  const connus = zs.map((_, b) => J.some((q) => q.vents[b]));
  const rc = connus.lastIndexOf(true);
  if (rc >= 0 && rc < zs.length - 1) P.push(`<rect y="${n1(yh - 36)}" width="${W}" height="${n1((YS[rc] + YS[rc + 1]) / 2 - yh + 36)}" fill="url(#wha)"/>`);
  // Les titres sont posés sur le haut du ciel, plus foncé
  if (titres) P.push([[titres + 32, 3], [titres + 5, 2], [titres * 0.72, 1], [titres * 0.42, 0]].map(([y, k]) => `<path d="${couche(y, k + 3, W, 0, 4.4)}" fill="url(#wh${k})"/>`).join(''));
  // Nuages hauts (traits) et moyens (petits ronds), au-dessus de la dernière hauteur
  let nh = '';
  let nm = '';
  J.forEach((q, i) => {
    const x = XS[i];
    for (let a = 0; a < 2; a++) if (q.haut > 20 + a * 40) { const w = (6 + q.haut / 9) * kx; nh += `M${n1(x - w / 2 + ((a * 5 + i * 3) % 7) - 3)} ${n1(nues + a * 6)}h${n1(w)}`; }
    if (q.moy >= 4) { const w = 1.3 + q.moy / 16; for (let a = 0; a < 3; a++) nm += `M${n1(x + (a - 1) * 6 * kx - w)} ${n1(nues + 15 + (a % 2) * 2.5)}a${n1(w)} ${n1(w * 0.8)} 0 1 0 ${n1(2 * w)} 0a${n1(w)} ${n1(w * 0.8)} 0 1 0 ${n1(-2 * w)} 0Z`; }
  });
  const blanc = theme === 'soleil' ? '#7C93A8' : '#FFFFFF';
  if (nh) P.push(`<path d="${nh}" stroke="${blanc}" stroke-width="2.2" stroke-linecap="round" opacity="${E.no}"/>`);
  if (nm) P.push(`<path d="${nm}" fill="${blanc}" opacity="${E.no}"/>`);
  // Le soleil se lève et se couche à son heure
  if (isNum(lever) && xh(lever) > -10) P.push(`<circle cx="${n1(xh(lever))}" cy="${bord - 6}" r="15" fill="#FFF1BF" opacity="${nuit ? 0.5 : 1}"/>`);
  if (isNum(coucher) && xh(coucher) < W + 10) P.push(`<circle cx="${n1(xh(coucher))}" cy="${bord - 6}" r="16" fill="#F26B4A"/>`);
  P.push(haies(W, bord - 18, E.sol1), `<path d="M0 ${H}V${bord - 5}q${n1(W * 0.2)} -4 ${n1(W * 0.44)} -2q${n1(W * 0.28)} -3 ${n1(W * 0.56)} 1V${H}Z" fill="${E.sol2}"/>`);
  if (large) P.push(`<rect x="${n1(XS[sel] - ecart / 2)}" y="${n1(yh - 13)}" width="${n1(ecart)}" height="${n1(YS[0] - yh + 27)}" rx="9" fill="${E.perle}" fill-opacity=".5" stroke="#FF6B17" stroke-width="2.6"/>`);

  // Flèches, réunies par teinte ; les heures passées sont pâles
  const G = TONS.map(() => ['', '']);
  const chiffres = [];
  const dy = 9;
  J.forEach((q, i) => {
    if (cache(i)) return;
    const g = glisse(i);
    q.vents.forEach((w, b) => {
      if (!w) return;
      const x = XS[i] + g - (large ? 9.5 : 9.5 * e);
      if (w.v < 1) { P.push(`<circle cx="${n1(x)}" cy="${n1(YS[b])}" r="3" fill="none" stroke="${E.encre}" stroke-width="1.5" opacity="${q.passe ? 0.4 : 0.8}"/>`); } else G[ton(w.v, limite)][q.passe ? 1 : 0] += dard(x, YS[b], w.v, w.d, e);
      chiffres.push(`<span style="left:${n1(XS[i] + g + 1.3)}px;top:${n1(YS[b] - dy)}px${q.passe ? ';opacity:.5' : ''}">${esc(fmtSpeed(w.v, unit))}</span>`);
    });
  });
  const contourF = (c) => (nuit ? 'rgba(6,14,26,.55)' : TONS[c][1]);
  const rempli = (c) => (nuit ? TONS_NUIT[c] : TONS[c][0]);
  for (const k of [1, 0]) { const t = G.map((q, c) => (q[k] ? `<path d="${q[k]}" fill="${rempli(c)}" stroke="${contourF(c)}"/>` : '')).join(''); if (t) P.push(`<g stroke-width=".9" stroke-linejoin="round"${k ? ' opacity=".38"' : ''}>${t}</g>`); }

  // Pluie de l'heure, en chiffres, dans l'herbe
  const mm = J.map((q, i) => (q.pluie >= 0.1 && (i - sel) % pas === 0 ? `<span class="mm" style="left:${n1(XS[i] + (i === sel && !large ? 14 : 0))}px;top:${bord + (H - bord - 12) / 2 - 2}px">${esc(q.pluie < 10 ? fmtDec(q.pluie, 1) : String(Math.round(q.pluie)))}</span>` : '')).join('');

  // Règle : à l'heure choisie, chaque hauteur dans sa pastille ; celle qu'on lit est cerclée d'orange
  const regle = large ? '' : J[sel].vents.map((w, b) => {
    const on = b === rang;
    const c = w ? ton(w.v, limite) : 0;
    const fonce = nuit !== on; // pastille foncée
    const fl = !w ? '' : w.v < 1 ? `<circle r="3" fill="none" stroke="${fonce ? '#EDF2F8' : '#51627A'}" stroke-width="1.6"/>` : `<g style="transform:rotate(${Math.round(w.d + 180)}deg)"><path d="${dard(0, 0, w.v, 180, lp < 41 ? 0.88 : 1)}" fill="${fonce && !on ? TONS_NUIT[c] : TONS[c][0]}" stroke="${fonce && !on ? 'rgba(12,29,51,.5)' : TONS[c][1]}" stroke-width="1" stroke-linejoin="round"/></g>`;
    return `<span class="rgl${on ? ' lu' : ''}" style="left:${n1(XS[sel] - lp / 2)}px;top:${n1(YS[b] - hp / 2)}px;width:${n1(lp)}px;height:${n1(hp)}px;line-height:${n1(hp)}px;background:${on ? E.encre : E.perle};color:${on ? E.fond : E.encre};--rb:${on ? '#FF6B17' : E.bord}"><svg width="22" height="22" viewBox="-11 -11 22 22" aria-hidden="true"${lp < 41 ? ' style="left:-1px"' : ''}>${on && !nuit ? '<circle r="10.5" fill="#fff"/>' : ''}${fl}</svg><b>${w ? esc(fmtSpeed(w.v, unit)) : '—'}</b></span>`;
  }).join('');
  const axeHtml = zs.map((z, b) => {
    const on = b === rang;
    return `<span class="hz${on ? ' lu' : ''}" style="${droite ? `right:${on ? 1 : 3}px` : `right:${n1(W - (on ? axe + 4 : axe))}px`};top:${n1(YS[b] - 9)}px${haut > 3000 && z > 900 && !large ? ';font-size:10.3px;letter-spacing:-.5px' : ''}">${esc(nomHauteur(z, unite).replace('\u00a0', '\u202f'))}</span>`;
  }).join('');

  // Téléphone couché : les heures s'écrivent dans l'herbe, le ruban est plus bas
  const heures = o.heures ? J.map((q, i) => `<span class="hh${i === sel ? ' on' : ''}" style="left:${n1(XS[i])}px;top:${bord + 1}px">${q.h}</span>`).join('') : '';

  // Étiquettes : elles ne passent jamais sous la règle, ni (à droite) sous l'encoche d'un téléphone couché
  const md = 8 + (o.marge || 0);
  const place = (x, w) => {
    if (large) return Math.min(W - md - w, Math.max(axe + w + 8, x));
    const a = XS[sel] - lp / 2 - 2;
    const b = XS[sel] + lp / 2 + 2;
    const q = Math.min(W - w - 4, Math.max((droite ? 4 : axe + 6) + w, x));
    if (q + w < a || q - w > b) return q;
    return b + 4 + 2 * w < W && (q >= XS[sel] || a - 4 - 2 * w < 0) ? b + 4 + w : a - 4 - w;
  };
  const et = [];
  const boites = []; // étiquettes déjà posées : [gauche, haut, droite, bas]
  // Une étiquette tient entre deux lignes de chiffres, sans en couvrir une : plus fine quand elles sont serrées
  const he = rang1 < 30 ? 13 : 17;
  const fin = he === 13 ? ' fin' : '';
  const lc = fin ? 0.86 : 1;
  const entre = (y) => {
    let b = 0;
    while (b < YS.length - 2 && y < YS[b + 1]) b++;
    const a = YS[b + 1] + 6 + he / 2;
    const c = YS[b] - 6 - he / 2;
    return (a > c ? (a + c) / 2 : Math.min(c, Math.max(a, y))) - he / 2;
  };
  const gauche = XS[sel] > W * 0.52;
  for (const p of plafonds) {
    if (p.m >= haut) continue;
    const t = p.court || p.texte;
    const l = (t.length * 6.4 + 16) * lc;
    const x = gauche ? (x0 > axe ? axe + 10 : 8) : W - md - l;
    const y = entre(yz(p.m));
    boites.push([x, y, x + l, y + he]);
    et.push(`<span class="et plafw${p.non ? ' non' : ''}${fin}" style="${gauche ? `left:${n1(x)}px` : `right:${n1(md)}px`};top:${n1(y)}px">${esc(t)}</span>`);
  }
  let basY = -1;
  let basX = 0;
  for (let i = 0; i < n; i++) for (let b = 1; b < zs.length; b++) if ((val(i, b) ?? 0) > limite) { if (YS[b] > basY && i > 0 && i < n - 1) { basY = YS[b]; basX = XS[i]; } break; }
  if (basY > 0 && zone) {
    const x = place(basX, 48 * lc);
    const y = entre(basY + 15);
    boites.push([x - 48 * lc, y, x + 48 * lc, y + he]);
    et.push(`<span class="et limw${fin}" style="left:${n1(x)}px;top:${n1(y)}px">ta limite, ${esc(fmtSpeed(limite, unit))}</span>`);
  }
  let hm = -1;
  J.forEach((q, i) => { if (q.th && (hm < 0 || q.th.top > J[hm].th.top)) hm = i; });
  if (hm >= 0) {
    // Entre deux lignes de chiffres, au plus près du sommet de la bosse, sans couvrir une autre étiquette
    const x = place(XS[hm], 62 * lc);
    const y0 = yz(Math.min(haut, J[hm].th.top)) - 9;
    const y = YS.slice(1, -1).map((q, b) => (q + YS[b + 2] - he) / 2).sort((p, q) => Math.abs(p + he / 2 - y0) - Math.abs(q + he / 2 - y0))
      .find((q) => !boites.some(([a, b, c, d]) => x - 62 * lc < c && x + 62 * lc > a && q < d + 1 && q + he > b - 1));
    if (y != null) et.push(`<span class="et therm${fin}" style="left:${n1(x)}px;top:${n1(y)}px">thermiques ${esc(fmtDec(Math.max(...J.map((q) => (q.th ? q.th.w : 0))), 1))} m/s</span>`);
  }

  const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.resume || 'Windgram')}"><defs>${defs.join('')}<pattern id="wha" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V7" stroke="${E.gris}" stroke-width="1" opacity=".4"/></pattern></defs>${P.join('')}</svg>`;
  return { svg, chiffres: `<div class="chiffres${nuit ? ' nuit' : ''}" aria-hidden="true">${chiffres.join('')}${mm}</div>`, regle: rc < 0 ? '' : regle, axe: axeHtml + heures, etiquettes: et.join(''), XS, YS, ecart, large, droite, pas, bord, xsel: XS[sel], E, vide: rc < 0 };
}

// Heure et hauteur sous le doigt
export const heureSous = (x, sc) => Math.min(sc.XS.length - 1, Math.max(0, Math.round((x - sc.XS[0]) / sc.ecart)));
export const hauteurSous = (y, sc) => sc.YS.reduce((b, q, k) => (Math.abs(q - y) < Math.abs(sc.YS[b] - y) ? k : b), 0);

// ------------------------------------------------------------------ l'air, étage par étage (émagramme)
// o : { profils (profileAt de chaque heure du jour), i (heure), W, top (m sol), unite, theme, therm, inversion, base, vents [{ z, v, d }], limite, unit }
export function airSvg(o) {
  const { profils, i, W, top, unite, theme = 'jour', therm = null, inversion = null, vents = [], limite, unit } = o;
  const E = encresWg(theme);
  const nuit = theme === 'nuit';
  const H = 344;
  const YT = 26;
  const Y0 = 312;
  const Y = (z) => Y0 - ((Y0 - YT) * z) / top;
  const pr = profils[i];
  if (!pr) return null;
  // Température et point de rosée jusqu'en haut du dessin (coupés juste au-dessus, entre deux niveaux)
  const ligne = (L, k) => {
    const P = L.filter((q) => isNum(q[k])).map((q) => [q.h, q[k]]);
    const out = [];
    for (let a = 0; a < P.length; a++) {
      if (P[a][0] <= top) { out.push(P[a]); continue; }
      if (a) { const f = (top - P[a - 1][0]) / (P[a][0] - P[a - 1][0]); out.push([top, P[a - 1][1] + f * (P[a][1] - P[a - 1][1])]); }
      break;
    }
    return out;
  };
  const T = ligne(pr.temp, 't');
  const R = ligne(pr.hum, 'td');
  if (T.length < 2) return null;
  // Échelle des températures : la même toute la journée ; un air très sec est coupé au bord
  const tt = profils.filter(Boolean).flatMap((q) => ligne(q.temp, 't').map((x) => x[1]));
  const rr = profils.filter(Boolean).flatMap((q) => ligne(q.hum, 'td').map((x) => x[1]));
  const bas = Math.min(...tt);
  const t0 = Math.floor(Math.max(Math.min(bas, ...rr), bas - 18) / 5) * 5;
  const t1 = Math.ceil((Math.max(...tt) + 1) / 5) * 5;
  const xg = 54;
  const xd = W - 78;
  const X = (t) => xg + ((Math.max(t, t0) - t0) / (t1 - t0)) * (xd - xg);
  const pts = (L) => L.map(([z, t]) => [X(t), Y(z)]);
  const lig = (L) => `M${L.map((q) => `${n1(q[0])} ${n1(q[1])}`).join('L')}`;
  const it = (L, z) => { let a = 0; while (a < L.length - 2 && z > L[a + 1][0]) a++; const [q, s] = [L[a], L[a + 1] || L[a]]; return s[0] === q[0] ? q[1] : q[1] + ((s[1] - q[1]) * Math.min(1, Math.max(0, (z - q[0]) / (s[0] - q[0])))); };
  const grad = [];
  const pasT = t1 - t0 > 45 ? 10 : 5;
  for (let t = Math.ceil(t0 / pasT) * pasT; t <= t1; t += pasT) grad.push(t);
  const bandeZ = (a, b) => `M0 ${n1(Y(a))}H${W}V${n1(Y(b))}q${n1(-W / 4)} -5 ${n1(-W / 2)} 0t${n1(-W / 2)} 0Z`;
  const F = nuit ? ['#152A47', '#1A3150', '#203859', '#283F5E', '#33455F'] : theme === 'soleil' ? ['#EAF3FA', '#F1F7FB', '#F7FAFC', '#FFFFFF', '#FFFFFF'] : ['#C4DFF1', '#D3E8F5', '#E2F0F7', '#EEF4F0', '#F7F0DC'];
  const P = [`<rect width="${W}" height="${H}" fill="${F[0]}"/>`, ...[92, 168, 238, 288].map((y, k) => `<path d="${couche(y, k + 1, W, H, 4)}" fill="${F[k + 1]}"/>`)];
  if (therm) P.push(`<path d="${bandeZ(0, Math.min(therm.top, top))}" fill="${E.therm}" fill-opacity="${nuit ? 0.5 : 0.4}"/>`);
  if (inversion) P.push(`<path d="${bandeZ(Math.max(0, inversion.base <= 2 ? 0 : inversion.base), Math.min(inversion.top, top))}" fill="${nuit ? '#8E7CC3' : '#8E7CC3'}" fill-opacity=".26"/>`);
  P.push(`<path d="${grad.map((t) => `M${n1(X(t))} 0V${Y0}`).join('')}" stroke="${E.encre}" stroke-opacity=".12"/>`);
  // Nuages du modèle : une nappe à chaque niveau couvert
  for (let a = 0; a < pr.cloud.length; a++) {
    const c = pr.cloud[a];
    if (c.cc < 25 || c.h > top) continue;
    const zb = a ? (pr.cloud[a - 1].h + c.h) / 2 : Math.max(0, c.h - 120);
    const zh = a < pr.cloud.length - 1 ? (pr.cloud[a + 1].h + c.h) / 2 : c.h + 200;
    const y1 = Y(Math.min(top, zh));
    const y2 = Y(zb);
    P.push(`<rect x="0" y="${n1(y1)}" width="${W}" height="${n1(Math.max(2, y2 - y1))}" rx="6" fill="${E.nb}" fill-opacity="${n1((nuit ? 0.12 : 0.2) + (c.cc / 100) * (nuit ? 0.35 : 0.6))}"/>`);
  }
  const A = pts(T);
  const Bp = pts(R);
  if (Bp.length > 1) P.push(`<path d="${lig(A.concat(Bp.slice().reverse()))}Z" fill="${E.nb}" fill-opacity="${nuit ? 0.14 : 0.34}"/>`);
  // L'air du sol qui monte dans les thermiques, jusqu'où il s'arrête
  if (therm) {
    const zc = Math.min(therm.top, top);
    const tc = it(T, zc);
    if (zc >= 100) P.push(`<path d="M${[0, 0.25, 0.5, 0.75, 1].map((u) => `${n1(X(tc + 0.0098 * zc * (1 - u)))} ${n1(Y(zc * u))}`).join('L')}" fill="none" stroke="${nuit ? '#FFB454' : '#C75A00'}" stroke-width="2.4" stroke-dasharray="3 5" stroke-linecap="round"/>`);
  }
  const bleu = nuit ? '#7FB9E4' : '#2F6FA8';
  if (Bp.length > 1) P.push(`<path d="${lig(Bp)}" fill="none" stroke="${bleu}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
  P.push(`<path d="${lig(A)}" fill="none" stroke="${E.encre}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="${couche(Y0 + 5, 7, W, H, 2)}" fill="${E.sol2}"/>`);
  if (Bp.length) P.push(`<circle cx="${n1(Bp[0][0])}" cy="${Y0}" r="4.5" fill="${bleu}" stroke="${E.fond}" stroke-width="2"/>`);
  P.push(`<circle cx="${n1(A[0][0])}" cy="${Y0}" r="4.5" fill="${E.encre}" stroke="${E.fond}" stroke-width="2"/>`);
  const S = [];
  const pasZ = unite === 'ft' ? (top > 2000 ? 2000 * FT : 1000 * FT) : top > 2000 ? 1000 : 250;
  for (let z = pasZ; z <= top + 1; z += pasZ) S.push(`<span class="az" style="top:${n1(Y(z) - 8)}px">${esc(nomHauteur(z, unite))}</span>`);
  for (const t of grad) if (X(t) > 30 && X(t) < W - 30) S.push(`<span class="at" style="left:${n1(X(t))}px;top:${Y0 + 11}px">${t}°</span>`);
  for (const w of vents) S.push(`<span class="av" style="top:${n1(Y(w.z) - 11)}px"><svg width="24" height="24" viewBox="-12 -12 24 24" aria-hidden="true"><circle r="11.5" fill="#fff"/>${w.v < 1 ? '<circle r="3" fill="none" stroke="#51627A" stroke-width="1.6"/>' : `<path d="${dard(0, 0, w.v, w.d, 1.02)}" fill="${TONS[ton(w.v, limite)][0]}" stroke="${TONS[ton(w.v, limite)][1]}" stroke-width="1" stroke-linejoin="round"/>`}</svg><b>${esc(fmtSpeed(w.v, unit))}</b></span>`);
  const zT = top * 0.83;
  S.push(`<span class="et tempe" style="left:${n1(Math.min(W - 160, X(it(T, zT)) + 9))}px;top:${n1(Y(zT) - 9)}px">température</span>`);
  if (Bp.length > 1) S.push(`<span class="et rosee" style="left:${n1(Math.max(48, X(it(R, top * 0.66)) - 103))}px;top:${n1(Y(top * 0.66) - 9)}px">point de rosée</span>`);
  if (inversion) S.push(`<span class="et inver" style="left:52px;top:${n1(Math.min(Y0 - 21, (Y(inversion.base) + Y(Math.min(top, inversion.top))) / 2 - 9))}px">inversion</span>`);
  if (therm && therm.top >= top * 0.09) S.push(`<span class="et therm" style="left:52px;transform:none;top:${n1(Math.max(6, Y(Math.min(therm.top, top)) + 5))}px">thermiques</span>`);
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Température et point de rosée de l’air, du sol à ${esc(nomHauteur(top, unite, true))}">${P.join('')}</svg><div aria-hidden="true">${S.join('')}</div>`;
}
