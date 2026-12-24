// RUIZ SKY — la coupe du ciel au-dessus du terrain, à l'heure choisie (v1.8.0)
// Tout ce qui y figure est une donnée : la teinte du ciel (heure du soleil), le vent à chaque hauteur, la manche à
// air (vent au sol), les nuages à leur base, la pluie, la brume, le premier plancher d'espace aérien. L'aile vole
// quand le verdict le permet ; elle reste au sol, pilote à côté de sa machine, quand il dit non.
import { css, encreSur, dard, TONS, ton } from './teintes.js';
import { couche, nuage, averse, manche, haies, ordonnee } from './formes.js';
import { isNum, esc } from './util.js';

const n1 = (v) => String(Math.round(v * 10) / 10);
// Hauteurs montrées à droite (m sol), et la part du ciel où chacune est écrite
export const HAUTEURS = { m: [10, 100, 200, 300, 500, 750, 1000], ft: [10, 91.44, 213.36, 304.8, 457.2, 762, 1066.8] };
export const NOMS_H = { m: ['sol', '100 m', '200 m', '300 m', '500 m', '750 m', '1 000 m'], ft: ['sol', '300 ft', '700 ft', '1 000 ft', '1 500 ft', '2 500 ft', '3 500 ft'] };
const PART = [0, 0.2315, 0.379, 0.4926, 0.67, 0.847, 1];

// Ordonnées des sept lignes, du sol (yb) au plus haut (yh) : jamais plus serrées que « mini » px
export function lignes(yb, yh, mini = 20) {
  const d = yb - yh;
  const serre = Math.min(...PART.slice(1).map((p, i) => p - PART[i]));
  const a = Math.min(1, Math.max(0, (mini / Math.max(d, 1) - serre) / (1 / 6 - serre)));
  return PART.map((p, i) => yb - d * (p * (1 - a) + (i / 6) * a));
}

// Filets de vent dans une couche : ils défilent dans le sens du vent, plus vite quand il est fort
function filets(y, kmh, dir, W, larg, k) {
  if (!isNum(kmh) || !isNum(dir) || kmh < 1) return '';
  const s = -Math.sin((dir * Math.PI) / 180);
  const q = Math.max(0.35, Math.abs(s));
  const l1 = Math.min(70, 8 + kmh * 1.5);
  const l2 = Math.min(44, 4 + kmh * 0.9);
  const r = Math.max(30, W - l1 - l2);
  const a = [l1, r * (k % 2 ? 0.3 : 0.42), l2, r * (k % 2 ? 0.7 : 0.58)].map(n1).join(' ');
  const tour = l1 + l2 + r;
  return `<g clip-path="url(#scv)"><path class="filet ${s < 0 ? 'ouest' : 'est'}" style="--t:${n1(tour / (kmh * q * 3))}s;--w:${n1(tour)}px" d="M${n1(-tour)} ${n1(y)}H${n1(W + tour)}" stroke-dasharray="${a}"/></g>`;
}

// o : {
//   W, H : taille ; haut : ordonnée où commence le ciel libre (sous les titres) ; larg : place gardée à droite aux chiffres
//   C : douze teintes (teintes.js) ; unite : 'm' ou 'ft'
//   niveaux : sept { kmh, dir, texte, fort } du sol vers le haut ; limite : vent en l'air (km/h)
//   sol : { kmh, dir } manche à air ; soleil : { t (0 au lever, 1 au coucher), haut (° à midi) }
//   plafonds : [{ m, texte, court, non }] planchers d'espace aérien ; ciel : { bas (%), base (m), pluie, brume, couvert (%) } ; phare
// }
export function sceneSvg(o) {
  const { W, H, haut, larg = 128, C, unite = 'm', niveaux, limite, sol = {}, soleil = null, plafonds = [], ciel = {}, phare = false } = o;
  const cs = C.map(css);
  const yb = H - 39;
  const yh = haut + 12;
  const Y = lignes(yb, yh);
  const zs = HAUTEURS[unite];
  const yz = ordonnee(zs, Y);
  // Dix couches : trois derrière les titres, puis une par hauteur, chaque bord à mi-chemin de deux lignes
  const bords = [haut * 0.433, haut * 0.717, haut * 0.983, ...[5, 4, 3, 2, 1, 0].map((i) => (Y[i] + Y[i + 1]) / 2)];
  const P = [`<rect width="${W}" height="${H}" fill="${cs[0]}"/>`];
  bords.forEach((y, k) => {
    P.push(`<path d="${couche(y, k, W, H + 2, k < 3 ? 5 : 3.4)}" fill="${cs[k + 1]}"/>`);
    if (k >= 2 && k < 9) { const r = 8 - k; const nv = niveaux[r]; if (nv) P.push(filets((y + (k < 8 ? bords[k + 1] : Y[0] - 14)) / 2 + (k % 2 ? 4 : -3), nv.kmh, nv.dir, W, larg, k)); }
  });
  // Étoiles, la nuit seulement
  if (soleil && (soleil.t < -0.04 || soleil.t > 1.04)) {
    P.push(`<g fill="#fff" opacity=".8">${Array.from({ length: 26 }, (_, i) => `<circle cx="${n1(((i * 137.5) % 100) / 100 * W)}" cy="${n1(14 + ((i * 61.8) % 100) / 100 * (haut + 60))}" r="${i % 5 ? 0.9 : 1.5}"/>`).join('')}</g>`);
  }
  if (soleil && soleil.t > 0 && soleil.t < 1 && !(ciel.couvert >= 85)) {
    const el = soleil.haut * Math.sin(Math.PI * soleil.t);
    if (el < 34) {
      const k = (yb - yh) / 203;
      P.push(`<circle cx="${n1((W - larg - 24) * (1 - soleil.t) * 0.86 + 26)}" cy="${n1(H - 20 - el * 3.1 * Math.min(1, k))}" r="24" fill="${el < 9 ? '#F26B4A' : el < 20 ? '#FFDC94' : '#FFF4D2'}"/>`);
    }
  }
  // Nuages bas à leur base, quand elle est dans la coupe (plus haut, ils passeraient derrière les titres), et pluie
  const place = W - larg;
  const sombre = ciel.pluie >= 0.1;
  const vue = isNum(ciel.bas) && ciel.bas >= 12 && isNum(ciel.base) && ciel.base <= zs[6];
  const yn = vue ? Math.min(yb - 8, yz(Math.max(20, ciel.base))) : yh;
  if (ciel.pluie >= 0.05) P.push(`<path d="${[0.1, 0.3, 0.5, 0.7, 0.9].map((x) => averse(x * place, 22, yn + 8, H - 20, ciel.pluie >= 1 ? 3 : 2)).join('')}" stroke="${cs[3]}" stroke-width="1.6" stroke-linecap="round" opacity=".7"/>`);
  if (vue) {
    const n = ciel.bas >= 85 ? 8 : ciel.bas >= 60 ? 6 : ciel.bas >= 35 ? 4 : 2;
    // Un nuage ne monte jamais jusqu'aux titres
    const k = (i) => Math.max(0.8, Math.min(1.5 + ciel.bas / 62 + (i % 2) * 0.5, (yn - haut - 4) / 12));
    const d = [0.12, 0.62, 0.36, 0.86, 0.24, 0.74, 0.49, 0.99].slice(0, n).map((x, i) => nuage(x * place, yn + (i % 3) * 3 - 3, k(i))).join('');
    P.push(`<path d="${d}" fill="${sombre ? '#8DA3B8' : '#B9CFDF'}" transform="translate(0 3)" opacity=".9"/><path d="${d}" fill="${sombre ? '#D5DEE7' : '#fff'}" opacity="${ciel.bas >= 60 ? 0.96 : 0.9}"/>`);
  }
  // Planchers d'espace aérien
  const e4 = encreSur(C[4]);
  for (const p of plafonds) {
    const y = yz(p.m);
    P.push(`<path d="M0 ${n1(y)}H${n1(W - larg)}" stroke="${p.non ? '#C7352B' : e4}" stroke-width="${p.non ? 2 : 1.5}" stroke-dasharray="7 4" opacity="${p.non ? 0.95 : 0.75}"/>`);
  }
  // Le sol : haies, phare de la Coubre quand on est chez lui, prairie et eau
  P.push(haies(W, H - 23, cs[10]));
  // (à côté de la manche à air tendue : elle va jusqu'à 60 px de son mât)
  const xp = Math.max(W * 0.385, W * 0.2 + 68);
  if (phare) P.push(`<path d="M${n1(xp)} ${H - 20}h4v-27h-4z" fill="#fff"/><path d="M${n1(xp - 0.4)} ${H - 34}h4.8v-10h-4.8zM${n1(xp + 0.4)} ${H - 47}l1.6 -5l1.6 5z" fill="#C7352B"/>`);
  P.push(`<path d="M0 ${H}V${H - 13}q${n1(W * 0.2)} -4 ${n1(W * 0.44)} -2q${n1(W * 0.28)} -3 ${n1(W * 0.56)} 1V${H}Z" fill="${cs[11]}"/>`);
  P.push(`<path d="M${n1(W * 0.25)} ${H - 9}h74q-20 3 -40 3q-22 0 -34 -3zM${n1(W * 0.61)} ${H - 8}h96q-30 4 -58 3.5q-26 0 -38 -3.5z" fill="${cs[6]}" opacity=".85"/>`);
  if (ciel.brume) P.push(`<rect y="${n1(Y[2])}" width="${W}" height="${n1(H - Y[2])}" fill="url(#scb)"/>`);
  // Manche à air
  const [m0, m1, m2] = manche(isNum(sol.kmh) ? sol.kmh : 0);
  const sens = isNum(sol.dir) && Math.sin((sol.dir * Math.PI) / 180) >= 0 ? -1 : 1;
  const mx = n1(W * 0.2);
  P.push(`<path d="M${mx} ${H - 6}V${H - 70}" stroke="#0C1D33" stroke-width="3" stroke-linecap="round"/><g transform="translate(${mx} ${H - 66}) scale(${sens} 1)"><g class="manche"><path d="${m0}" fill="#FF6B17"/><path d="${m1}" fill="#fff"/><path d="${m2}" fill="#0C1D33" opacity=".16"/><ellipse rx="2.8" ry="9" fill="#7A2E08"/></g></g><circle cx="${mx}" cy="${H - 71}" r="2.6" fill="#0C1D33"/>`);
  const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><clipPath id="scv"><rect width="${n1(W - larg + 12)}" height="${H}"/></clipPath><linearGradient id="scb" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".45" stop-color="#fff" stop-opacity=".72"/><stop offset="1" stop-color="#fff" stop-opacity=".9"/></linearGradient></defs>${P.join('')}</svg>`;
  // Chiffres de chaque hauteur : l'encre suit la couche derrière eux
  const rangC = [9, 8, 7, 6, 5, 4, 3];
  const lignesHtml = niveaux.map((v, i) => {
    const enc = encreSur(C[rangC[i]]);
    if (!v || !isNum(v.kmh)) return `<span class="nv" style="top:${n1(Y[i] - 10)}px;color:${enc}"><span>${esc(NOMS_H[unite][i])}</span><i></i><b>—</b></span>`;
    const c = ton(v.kmh, limite);
    const fl = v.kmh < 1 || !isNum(v.dir) ? '<circle r="3" fill="none" stroke="#51627A" stroke-width="1.6"/>'
      : `<g style="transform:rotate(${Math.round(v.dir + 180)}deg)"><path d="${dard(0, 0, v.kmh, 180, 0.92)}" fill="${TONS[c][0]}" stroke="${TONS[c][1]}" stroke-width=".9" stroke-linejoin="round"/></g>`;
    return `<span class="nv${v.fort ? ' fort' : ''}" style="top:${n1(Y[i] - 10)}px;color:${enc}"><span>${esc(NOMS_H[unite][i])}</span><svg width="21" height="21" viewBox="-10.5 -10.5 21 21" aria-hidden="true"><circle r="10" fill="#fff"/>${fl}</svg><b>${esc(v.texte)}</b></span>`;
  }).join('');
  // Le nom entier s'il tient (css : largeur de l'écran moins 150 px), sinon le sigle et la hauteur : jamais une hauteur coupée
  const plaf = plafonds.map((p) => `<span class="plaf${p.non ? ' non' : ''}" style="top:${n1(yz(p.m) - 20)}px">${esc(p.court && p.texte.length * 6.4 + 14 > W - 150 ? p.court : p.texte)}</span>`).join('');
  return { svg, niveaux: lignesHtml, plafonds: plaf, Y, sens, encre: encreSur(C[1]) };
}

// Le ciel seul (accueil, attente, Prévol) : les couches de l'heure et, si on veut, le sol
//  fins : où finit chacune des neuf premières couches, en part de la hauteur
export function decorSvg({ W, H, C, sol = true, fins = [0.12, 0.24, 0.36, 0.47, 0.57, 0.66, 0.74, 0.82, 0.9] }) {
  const cs = C.map(css);
  const P = [`<rect width="${W}" height="${H}" fill="${cs[0]}"/>`, ...fins.map((f, k) => `<path d="${couche(H * f, k, W, H + 2, 5)}" fill="${cs[k + 1]}"/>`)];
  if (sol) P.push(haies(W, H - 23, cs[10]), `<path d="M0 ${H}V${H - 13}q${n1(W * 0.2)} -4 ${n1(W * 0.44)} -2q${n1(W * 0.28)} -3 ${n1(W * 0.56)} 1V${H}Z" fill="${cs[11]}"/>`);
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${P.join('')}</svg>`;
}
