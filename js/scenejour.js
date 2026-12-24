// RUIZ SKY — la journée entière d'un seul regard, sur grand écran (v1.8.0)
// De gauche à droite les heures du ruban, de bas en haut les hauteurs : le ciel de chaque heure, la part de la journée où
// le vent en l'air dépasse la limite du pilote, une manche à air par heure (vent au sol), les nuages bas à leur base, la
// pluie, les planchers d'espace aérien ; à l'heure choisie, le vent de chaque hauteur. Fonction pure : du texte SVG.
import { css, encreSur, filDuCiel, dard, TONS, ton, LIMITE_TYPE } from './teintes.js';
import { couche, nuage, averse, manche, haies, ordonnee, champ, contour } from './formes.js';
import { HAUTEURS, NOMS_H, lignes } from './scene.js';
import { isNum, esc } from './util.js';

const n1 = (v) => String(Math.round(v * 10) / 10);
const RGB = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// o : {
//   J : [{ h, passe, vents: [sept { kmh, dir } ou null, du sol vers le haut], bas (%), base (m), pluie (mm) }], sel (rang choisi)
//   W, H : taille ; haut : ordonnée où commence le ciel libre (sous les titres) ; x0, x1 : bords du ruban
//   unite : 'm' ou 'ft' ; limite : vent en l'air (km/h) ; textes : sept { texte, fort } de l'heure choisie
//   lever, coucher : heures décimales ; theme : 'sun' ou rien ; plafonds : [{ m, texte, non }] ; memo, cle : zones gardées
//   sol : hauteur du sol et de ses manches à air (62 sur un ordinateur, moins sur un téléphone couché)
// }
export function sceneJour(o) {
  const { J, sel, W, H, haut, x0, x1, unite = 'm', limite = LIMITE_TYPE, textes = [], lever, coucher, theme, plafonds = [], cle = '', sol = 62 } = o;
  const soleil = theme === 'sun';
  const n = J.length;
  const ecart = (x1 - x0) / n;
  const XS = J.map((_, i) => x0 + ecart * (i + 0.5));
  const xh = (h) => XS[0] + (h - J[0].h) * ecart;
  const h0 = J[0].h + (0 - XS[0]) / ecart;
  const h1 = J[0].h + (W - XS[0]) / ecart;
  const zs = HAUTEURS[unite];
  const kS = sol / 62;
  const yb = H - sol; // le vent au sol, au pied des manches à air
  const yh = haut + 14;
  const Y = lignes(yb, yh, sol < 62 ? 21 : 25);
  const yz = ordonnee(zs, Y);
  const fil = (k) => filDuCiel(k, h0, h1, { lever, coucher, theme });
  const degrade = (id, k) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="${n1(W)}" y1="0" y2="0">${fil(k).map(([h, c]) => `<stop offset="${n1(((h - h0) / (h1 - h0)) * 100)}%" stop-color="${c}"/>`).join('')}</linearGradient>`;
  const teinte = (k, h) => RGB(fil(k).reduce((b, q) => (Math.abs(q[0] - h) < Math.abs(b[0] - h) ? q : b))[1]);

  // Le ciel : trois couches derrière les titres, puis une par hauteur, chacune aux couleurs de son heure
  const bords = [haut * 0.42, haut * 0.7, haut * 0.97, ...[5, 4, 3, 2, 1, 0].map((i) => (Y[i] + Y[i + 1]) / 2)];
  const P = [`<rect width="${W}" height="${H}" fill="url(#sj0)"/>`, ...bords.map((y, k) => `<path d="${couche(y, k, W, H + 2, 5)}" fill="url(#sj${k + 1})"/>`)];
  // Le soleil se lève et se couche à son heure
  if (isNum(lever) && xh(lever) > -40) P.push(`<circle cx="${n1(xh(lever))}" cy="${n1(H - 58 * kS)}" r="${n1(42 * kS)}" fill="#FFF3C9" opacity="${soleil ? 0.9 : 1}"/>`);
  if (isNum(coucher) && xh(coucher) < W + 40) P.push(`<circle cx="${n1(xh(coucher))}" cy="${n1(H - 56 * kS)}" r="${n1(46 * kS)}" fill="#F26B4A"/>`);

  // Là où le vent dépasse la limite du pilote, et bien au-delà
  const memo = o.memo || new Map();
  const garder = (f) => { const c = `${cle}|${W}|${H}|${haut}|${limite}`; if (!memo.has(c)) { if (memo.size > 20) memo.clear(); memo.set(c, f()); } return memo.get(c); };
  const val = (i, b) => (J[i].vents[b] ? J[i].vents[b].kmh : null);
  const [zone, zone2] = garder(() => {
    const F = champ(val, XS, Y, [x0 - 70, yh - 70, x1 + 70, yb + 24], Math.min(14, Math.max(6, ecart / 6)));
    return [contour(F, limite), contour(F, limite * 1.4)];
  });
  const tient = 'clip-path="url(#sjz)"';
  if (zone) P.push(`<g ${tient}><path d="${zone}" fill="#F4B76E" fill-opacity="${soleil ? 1 : 0.92}" stroke="#0C1D33" stroke-width="1.5"/>${zone2 ? `<path d="${zone2}" fill="#E57F50" fill-opacity="${soleil ? 1 : 0.85}"/>` : ''}</g>`);

  // Pluie et nuages bas à leur base, quand elle est dans la coupe
  let pl = '';
  let nb = '';
  J.forEach((q, i) => {
    const vue = isNum(q.bas) && q.bas >= 25 && isNum(q.base) && q.base <= zs[6];
    if (q.pluie >= 0.05) pl += averse(XS[i], ecart / 2, (vue ? yz(Math.max(20, q.base)) : yh) + 8, H - 24, Math.min(6, Math.max(2, Math.round(2 + q.pluie * 2))));
    if (vue) nb += nuage(XS[i], yz(Math.max(20, q.base)) + 2, Math.min(3.4, (0.9 + q.bas / 55) * Math.min(1.5, ecart / 62)));
  });
  if (pl) P.push(`<path d="${pl}" stroke="${soleil ? '#2D6EA3' : '#4C7FA8'}" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>`);
  if (nb) P.push(`<path d="${nb}" fill="#B9CFDF" transform="translate(0 3)" opacity=".9"/><path d="${nb}" fill="#fff" opacity=".94"/>`);

  // Planchers d'espace aérien
  for (const p of plafonds) P.push(`<path d="M0 ${n1(yz(p.m))}H${W}" stroke="${p.non ? '#C7352B' : '#0C1D33'}" stroke-width="2" stroke-dasharray="8 5" opacity="${p.non ? 0.95 : 0.66}"/>`);

  // Le sol, et une manche à air par heure
  P.push(`<rect y="${H - 60}" width="${W}" height="60" fill="url(#sj10)" clip-path="url(#sjh)"/>`, `<path d="M0 ${H}V${n1(H - 20 * kS)}q${n1(W * 0.2)} -5 ${n1(W * 0.44)} -2q${n1(W * 0.28)} -4 ${n1(W * 0.56)} 1V${H}Z" fill="url(#sj11)"/>`);
  const em = Math.min(1.12, Math.max(0.6, ecart / 62)) * (kS < 1 ? 0.94 : 1);
  J.forEach((q, i) => {
    const w = q.vents[0];
    if (!w) return;
    const [a, b, c] = manche(w.kmh, 10.2, [8.5, 7.6, 6.7, 5.9, 5, 4.2]);
    const sens = isNum(w.dir) && Math.sin((w.dir * Math.PI) / 180) >= 0 ? -1 : 1;
    P.push(`<g transform="translate(${n1(XS[i])} ${n1(H - sol)}) scale(${n1(sens * em * 100) / 100} ${n1(em * 100) / 100}) translate(-14 0)"${q.passe ? ' opacity=".5"' : ''}><path d="M0 ${n1((sol - 10) / em)}V-6" stroke="#0C1D33" stroke-width="3" stroke-linecap="round"/><path d="${a}" fill="#FF6B17"/><path d="${b}" fill="#fff"/><path d="${c}" fill="#0C1D33" opacity=".16"/><ellipse rx="2.4" ry="8.5" fill="#7A2E08"/></g>`);
  });

  // L'heure choisie : son trait est posé par la page ; ses chiffres d'un côté, l'aile de l'autre
  const x = XS[sel];
  const LN = o.larg || 136; // place des pastilles
  const gauche = x - (o.bordGauche || 0) > LN + 8;
  const droiteLibre = W - (o.bordDroit || 0) - x - (gauche ? 0 : LN) > 190;
  const aile = droiteLibre ? { x: x + (gauche ? 24 : LN + 24) } : { x: x - (gauche ? LN : 0) - 24 - 128 };
  const niveaux = zs.map((_, i) => {
    const w = J[sel].vents[i];
    if (i === 0) return ''; // le vent au sol est écrit sous le ruban, contre les limites
    const t = textes[i] || {};
    if (!w) return `<span class="nv" style="top:${n1(Y[i] - 11)}px"><span>${esc(NOMS_H[unite][i])}</span><i></i><b>—</b></span>`;
    const c = ton(w.kmh, limite);
    const fl = w.kmh < 1 || !isNum(w.dir) ? '<circle r="3" fill="none" stroke="#51627A" stroke-width="1.6"/>'
      : `<g style="transform:rotate(${Math.round(w.dir + 180)}deg)"><path d="${dard(0, 0, w.kmh, 180, 0.92)}" fill="${TONS[c][0]}" stroke="${TONS[c][1]}" stroke-width=".9" stroke-linejoin="round"/></g>`;
    return `<span class="nv${t.fort ? ' fort' : ''}" style="top:${n1(Y[i] - 11)}px"><span>${esc(NOMS_H[unite][i])}</span><svg width="21" height="21" viewBox="-10.5 -10.5 21 21" aria-hidden="true"><circle r="10" fill="#fff"/>${fl}</svg><b>${esc(t.texte ?? '')}</b></span>`;
  }).join('');

  // Étiquettes : loin des chiffres de l'heure et de l'aile
  const pris = [gauche ? x - LN : x, gauche ? x + 170 : x + LN + 170];
  const libre = (a, b) => b < pris[0] || a > pris[1];
  const E = plafonds.map((p) => {
    const l = p.texte.length * 7 + 20;
    const [mg, md] = [28 + (o.bordGauche || 0), 28 + (o.bordDroit || 0)];
    const adroite = libre(W - md - l, W - md) || !libre(mg, mg + l);
    return `<span class="plaf${p.non ? ' non' : ''}" style="${adroite ? `right:${md}px;left:auto` : `left:${mg}px`};top:${n1(yz(p.m) - 26)}px">${esc(p.texte)}</span>`;
  });
  // La zone porte son nom, au milieu de sa plus longue suite d'heures au-delà de la limite
  let suite = null;
  for (let b = 6; b >= 4 && !suite; b--) {
    let a = -1;
    for (let i = 0; i <= n; i++) {
      const fort = i < n && (val(i, b) ?? 0) > limite;
      if (fort && a < 0) a = i;
      if (!fort && a >= 0) { if (!suite || i - a > suite.k) suite = { a, k: i - a, b }; a = -1; }
    }
  }
  if (suite && suite.k * ecart > 250) {
    const xm = (XS[suite.a] + XS[suite.a + suite.k - 1]) / 2;
    const y = (Y[suite.b] + Y[Math.max(1, suite.b - 1)]) / 2;
    if (libre(xm - 115, xm + 115) && !plafonds.some((p) => Math.abs(yz(p.m) - y) < 16)) E.push(`<span class="zlim" style="left:${n1(xm)}px;top:${n1(y - 10)}px">au-dessus de ta limite de ${esc(o.limiteTexte || String(limite))}</span>`);
  }

  const defs = Array.from({ length: 12 }, (_, k) => degrade(`sj${k}`, k)).join('');
  const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="La journée, heure par heure : ciel, vent au sol et vent en l’air"><defs>${defs}<clipPath id="sjz"><rect y="${n1(yh - 22)}" width="${W}" height="${n1(yb + 8 - yh + 22)}"/></clipPath><clipPath id="sjh">${haies(W, n1(H - 34 * kS), '#000')}</clipPath></defs>${P.join('')}</svg>`;
  return { svg, niveaux, etiquettes: E.join(''), x, gauche, aile, Y, yh, encre: encreSur(teinte(1, J[0].h + n / 2)), zenith: css(teinte(0, J[0].h + n / 2)) };
}
