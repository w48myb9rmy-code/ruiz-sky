// RUIZ SKY — les blocs de la page Prévision (v1.8.0)
// Fonctions pures : des données déjà calculées vers du texte HTML ou SVG. L'heure choisie commande tout.
import { MODELS, FRESH_MIN } from './config.js';
import { fmtSpeed, speedLabel, cardinal, fmtHeight } from './units.js';
import { isNum, esc, fmtDec, zonedIso, whenLabel, enListe } from './util.js';
import { cloudBaseAt, findInversion } from './wind.js';
import { TH_NAMES } from './thermal.js';
import { courbe, bande, nuage, averse, haies, couche } from './formes.js';
import { filDuCiel, flecheSvg, css, ciel } from './teintes.js';
import { vitesse } from './phrases.js';
import { isSurface, typeShort, nomZone, hauteurZone } from './airspace.js';
import { runIsLate } from './verdict.js';

const n1 = (v) => String(Math.round(v * 10) / 10);
const HT = (t) => Number(t.slice(11, 13));
export const MARGE = 20; // marge de page (px) : le ruban, les courbes et le ciel partagent la même échelle des heures
// Abscisse du milieu de l'heure i parmi n, sur une largeur W
export const xHeure = (i, n, W) => MARGE + ((W - 2 * MARGE) / Math.max(1, n)) * (i + 0.5);

// ------------------------------------------------------------------ vent au sol contre les limites
// L : { nom, kmh, limite, note (à la place de la limite), x (détail à ouvrir) ou aller (feuille à ouvrir) }
export function mesuresHtml(L, unit) {
  return L.map((m) => {
    const ok = isNum(m.kmh);
    const f = ok && m.limite > 0 ? m.kmh / m.limite : 0;
    const s = !ok ? '' : m.kmh > m.limite ? ' s2' : f >= 0.8 ? ' s1' : '';
    const l = Math.min(100, f * 60);
    return `<button type="button" class="mes${s}${ok ? '' : ' manque'}" ${m.aller ? `data-aller="${m.aller}"` : `data-x="${m.x}"`}><span>${esc(m.nom)}</span>`
      + `<b>${ok ? esc(vitesse(m.kmh, unit, m.limite)) : '?'}${ok ? `<small> ${esc(speedLabel(unit))}</small>` : ''}</b>`
      + `<span class="jauge"><i style="width:${n1(l)}%"></i><u></u></span><span>${esc(m.note || `ta limite ${fmtSpeed(m.limite, unit)}`)}</span></button>`;
  }).join('');
}

// ------------------------------------------------------------------ les jours
// L : [{ nom, etats: [{ level, passe }], texte, cls }]
export const joursHtml = (L, sel) => L.map((d, i) => `<button type="button" class="jour" data-day="${i}" aria-pressed="${i === sel}"><span>${esc(d.nom)}</span>`
  + `<span class="jr" aria-hidden="true">${d.etats.map((e) => `<i class="n${e.level == null ? 'x' : e.level}${e.passe ? ' passe' : ''}"></i>`).join('')}</span>`
  + `<b class="${d.cls}">${esc(d.texte)}</b></button>`).join('');

// ------------------------------------------------------------------ courbes du vent au sol
// H : une ligne par heure { t, maxW, minW, maxG, minG } (km/h) ; sel : heure choisie (rang) ; lim : { wind, gust }
export function ventGraphe({ H, sel, lim, unit, W }) {
  const n = H.length;
  const HA = 186;
  const top = Math.max(lim.gust * 1.28, 26, ...H.map((h) => Math.max(h.maxG || 0, h.maxW || 0) * 1.05));
  const Y = (v) => HA - 6 - (v / top) * (HA - 18);
  const X = (i) => xHeure(i, n, W);
  const g = (k) => H.map((h, i) => (isNum(h[k]) ? [X(i), Y(h[k])] : null)).filter(Boolean);
  const vx = g('maxW');
  const gx = g('maxG');
  const pas = unit === 'kt' ? 5 * 1.852 : unit === 'ms' ? 5 * 3.6 : 10;
  let grille = '';
  for (let v = pas; v < top; v += pas) grille += `M${MARGE} ${n1(Y(v))}H${n1(W - MARGE)}`;
  const s = H[sel];
  let bulles = '';
  if (s && isNum(s.maxW)) {
    const x = X(sel);
    const droite = x > W * 0.68;
    const vy = Y(s.maxW) - 11;
    const gy = isNum(s.maxG) ? Math.min(Y(s.maxG) - 11, vy - 25) : null;
    const place = droite ? `right:${n1(W - x + 8)}px` : `left:${n1(x + 8)}px`;
    bulles = `<span class="now" style="left:${n1(x)}px;height:${n1(Y(0))}px"></span>`
      + (gy != null ? `<span class="bulle r${s.maxG > lim.gust ? ' hors' : ''}" style="${place};top:${n1(Math.max(0, gy))}px">${esc(vitesse(s.maxG, unit, lim.gust))}</span>` : '')
      + `<span class="bulle v${s.maxW > lim.wind ? ' hors' : ''}" style="${place};top:${n1(vy)}px">${esc(vitesse(s.maxW, unit, lim.wind))}</span>`;
  }
  const lab = (v, c) => (v < top ? `<span class="glim ${c}" style="top:${n1(Y(v) - 7)}px" aria-hidden="true">${esc(fmtSpeed(v, unit))}</span>` : '');
  return `<svg width="${W}" height="${HA}" viewBox="0 0 ${W} ${HA}" role="img" aria-label="Vent moyen et rafales prévus par les modèles, heure par heure, comparés à tes limites">`
    + `<defs><clipPath id="gv"><rect width="${W}" height="${n1(Math.max(0, Y(lim.wind)))}"/></clipPath><clipPath id="gr"><rect width="${W}" height="${n1(Math.max(0, Y(lim.gust)))}"/></clipPath></defs>`
    + `<path class="gr" d="${grille}"/><path class="axe" d="M${MARGE} ${n1(Y(0))}H${n1(W - MARGE)}"/>`
    + `<path class="br" d="${bande(gx, g('minG'))}"/><path class="bv" d="${bande(vx, g('minW'))}"/>`
    + `<path class="lr" d="${courbe(gx)}"/><path class="lv" d="${courbe(vx)}"/>`
    + `<g clip-path="url(#gr)"><path class="lr hors" d="${courbe(gx)}"/></g><g clip-path="url(#gv)"><path class="lv hors" d="${courbe(vx)}"/></g>`
    + (lim.gust < top ? `<path class="mr" d="M${MARGE} ${n1(Y(lim.gust))}H${n1(W - MARGE)}"/>` : '') + (lim.wind < top ? `<path class="mv" d="M${MARGE} ${n1(Y(lim.wind))}H${n1(W - MARGE)}"/>` : '')
    + `</svg>${lab(lim.gust, 'r')}${lab(lim.wind, 'v')}${bulles}`;
}

// ------------------------------------------------------------------ cinq heures autour de celle choisie, modèle par modèle
export function cinqHeures({ d, H, sel, lim, unit, limite }) {
  const n = H.length;
  const k = Math.min(5, n);
  const i0 = Math.max(0, Math.min(n - k, sel - 1));
  const vues = H.slice(i0, i0 + k);
  const on = (i) => (i0 + i === sel ? ' on' : '');
  const case5 = (w, g, i, t) => {
    if (!isNum(w)) return `<td class="na${on(i)}">—</td>`;
    const hors = w > lim.wind || (isNum(g) && g > lim.gust);
    const [vw, vg] = [vitesse(w, unit, lim.wind), isNum(g) ? vitesse(g, unit, lim.gust) : '—'];
    // « 11 20,2 » : avec une décimale, un peu plus petit pour tenir sur un téléphone
    return `<td class="${`${hors ? 'hors' : on(i).trim()}${vw.length + vg.length > 4 ? ' long' : ''}`.trim()}"${t ? ` data-x="${t}"` : ''}><b>${esc(vw)}</b> ${esc(vg)}</td>`;
  };
  let h = `<table class="t5"><thead><tr><th scope="col">vent, rafales</th>${vues.map((v, i) => `<th scope="col" class="${on(i).trim()}">${HT(v.t)} h</th>`).join('')}</tr></thead><tbody>`;
  h += `<tr class="dir"><th scope="row">Il vient<small>le plus fort</small></th>${vues.map((v, i) => `<td class="${on(i).trim()}">${isNum(v.dir) ? `${flecheSvg(v.maxW, v.dir, limite, { t: 20 })}<small>${v.maxW < 1 ? 'calme' : `du ${cardinal(v.dir)}`}</small>` : '—'}</td>`).join('')}</tr>`;
  for (const m of MODELS) {
    const md = d.models[m.key];
    if (!md) continue;
    h += `<tr><th scope="row">${esc(m.label)}<small>${esc(m.res)}</small></th>${vues.map((v, i) => { const q = md.idx.get(v.t); const w = q == null ? null : md.w10[q]; const g = q == null ? null : md.gust[q]; return case5(w, isNum(g) && isNum(w) ? Math.max(g, w) : g, i, isNum(w) ? `s|${m.key}|${v.t}` : ''); }).join('')}</tr>`;
  }
  h += `<tr><th scope="row">Le plus fort<small>des modèles</small></th>${vues.map((v, i) => case5(v.maxW, v.maxG, i, isNum(v.maxW) ? `x|${v.t}` : '')).join('')}</tr>`;
  return `${h}</tbody></table>`;
}

// ------------------------------------------------------------------ le ciel, heure par heure
// o : { md, times, sel, W, lever, coucher (heures décimales), theme }
export function cielBande({ md, times, sel, W, lever, coucher, theme }) {
  const n = times.length;
  const X = (i) => xHeure(i, n, W);
  const HA = 172;
  const h0 = HT(times[0]);
  const h1 = HT(times[n - 1]);
  const larg = X(Math.min(1, n - 1)) - X(0) || 20;
  const kx = Math.min(1.5, larg / 20.6);
  let hauts = '';
  let moyens = '';
  let bas = '';
  let pluie = '';
  const v = (a, i) => { const k = md.idx.get(times[i]); const q = k == null || !md[a] ? null : md[a][k]; return isNum(q) ? q : 0; };
  for (let i = 0; i < n; i++) {
    const x = X(i);
    const h = v('chigh', i);
    const m = v('cmid', i);
    const b = v('clow', i);
    for (let q = 0; q < 3; q++) if (h > 18 + q * 26) { const w = (7 + h / 9) * kx; hauts += `M${n1(x - w / 2 + ((q * 5 + i * 3) % 7) - 3)} ${26 + q * 8}h${n1(w)}`; }
    if (m >= 3) { const r = (1.6 + m / 11) * Math.min(1.2, kx); for (let q = 0; q < 3; q++) moyens += `M${n1(x + (q - 1) * 5.5 * kx - r)} ${80 + (q % 2) * 5}a${n1(r)} ${n1(r * 0.78)} 0 1 0 ${n1(2 * r)} 0a${n1(r)} ${n1(r * 0.78)} 0 1 0 ${n1(-2 * r)} 0Z`; }
    if (b >= 5) bas += nuage(x, 134, (0.34 + b / 42) * Math.min(1.25, kx));
    const p = v('precip', i);
    if (p >= 0.05) pluie += averse(x, larg / 2, 138, 160, Math.min(4, 1 + Math.round(p)));
  }
  const stops = filDuCiel(4, h0, Math.max(h0 + 1, h1), { lever, coucher, theme });
  const et = (y, t) => { const x = X(sel); const dr = x > W * 0.66; return `<span class="et" style="${dr ? `right:${n1(W - x + 8)}px` : `left:${n1(x + 8)}px`};top:${y}px">${t}</span>`; };
  const pc = (a) => { const k = md.idx.get(times[sel]); const q = k == null || !md[a] ? null : md[a][k]; return isNum(q) ? `${Math.round(q)} %` : '—'; };
  const pasT = n > 13 ? 3 : n > 8 ? 2 : 1;
  const deg = times.map((t, i) => { const k = md.idx.get(t); const q = k == null ? null : md.t2[k]; return isNum(q) && HT(t) % pasT === 0 ? `<span style="left:${n1(X(i))}px">${Math.round(q)}°</span>` : ''; }).join('');
  const terre = theme === 'sun' ? '#4A6A66' : css(ciel(Math.min(Math.max((h0 + h1) / 2, lever || 8), coucher || 18), { lever, coucher })[11]);
  return `<svg width="${W}" height="${HA}" viewBox="0 0 ${W} ${HA}" role="img" aria-label="Nuages hauts, moyens et bas, heure par heure"><defs><linearGradient id="cb" gradientUnits="userSpaceOnUse" x1="${n1(X(0))}" x2="${n1(X(n - 1) + 0.1)}" y1="0" y2="0">${stops.map(([h, c]) => `<stop offset="${n1(((h - h0) / Math.max(1, h1 - h0)) * 100)}%" stop-color="${c}"/>`).join('')}</linearGradient></defs>`
    + `<rect width="${W}" height="${HA}" fill="url(#cb)"/><path d="${couche(58, 1, W, HA)}" fill="#fff" opacity=".16"/><path d="${couche(108, 4, W, HA)}" fill="#fff" opacity=".2"/>`
    + `<path d="${hauts}" stroke="#fff" stroke-width="2.6" stroke-linecap="round" fill="none"/><path d="${moyens}" fill="#fff"/><path d="${pluie}" stroke="#2D6EA3" stroke-width="1.6" stroke-linecap="round"/><path d="${bas}" fill="#B9CFDF" transform="translate(0 2)"/><path d="${bas}" fill="#fff"/>`
    + `${haies(W, HA - 21, terre)}<rect y="${HA - 8}" width="${W}" height="8" fill="${terre}"/></svg>`
    + `<span class="now" style="left:${n1(X(sel))}px;height:${HA - 8}px"></span>${et(24, `hauts ${pc('chigh')}`)}${et(72, `moyens ${pc('cmid')}`)}${et(116, `bas ${pc('clow')}`)}`
    + `<div class="degres" aria-hidden="true">${deg}</div>`;
}

// Les faits du ciel à l'heure choisie. Température, base et inversion : modèle choisi ; pluie, visibilité,
// humidité, instabilité et thermiques : le pire des modèles, comme le verdict
export function cielFaits({ d, t, md, r, lim, hu }) {
  const k = md ? md.idx.get(t) : null;
  const w = (r && r.worst) || {};
  const L = [];
  const add = (nom, val, note, s = 0) => L.push(`<div class="s${s}"><dt>${esc(nom)}</dt><dd>${esc(val)}${note ? `<small>${esc(note)}</small>` : ''}</dd></div>`);
  const nomMd = md ? (MODELS.find((m) => d.models[m.key] === md) || {}).label : '';
  if (k != null && isNum(md.t2[k])) add('Température', `${Math.round(md.t2[k])} °C`, isNum(md.td2[k]) ? `point de rosée ${Math.round(md.td2[k])} °C, ${nomMd}` : nomMd);
  const base = k != null ? (cloudBaseAt(md, k) || {}).base : null;
  if (isNum(base)) {
    const peu = isNum(md.clow[k]) && md.clow[k] < 25;
    add('Base des nuages', base > 3000 ? `plus de ${hu === 'ft' ? '9 800 ft' : '3 000 m'}` : `≈ ${fmtHeight(base, hu)}`, peu ? 'peu de nuages bas' : `ton minimum ${fmtHeight(lim.base, hu)}`, !peu && base < lim.base ? 2 : !peu && base < lim.base * 1.5 ? 1 : 0);
  }
  const th = w.therm && w.therm.v && w.therm.v.therm;
  if (th) add('Thermiques estimés', th.cls ? `${TH_NAMES[th.cls]}, ${fmtDec(th.w, 1)} m/s` : 'calmes', th.cls ? `${th.capped ? 'au-delà de' : 'jusqu\'à'} ${fmtHeight(th.top, hu)}, ${w.therm.m.label}` : 'air calme', th.w >= lim.thermMax ? 2 : th.w >= lim.thermWarn ? 1 : 0);
  if (w.precip) add('Pluie', w.precip.val < 0.05 ? 'pas de pluie' : `${fmtDec(w.precip.val, 1)} mm/h`, w.precip.val < 0.05 ? 'chez tous les modèles' : w.precip.m.label, w.precip.val >= 0.1 ? 2 : w.precip.val > 0 ? 1 : 0);
  if (w.vis) { const km = w.vis.val / 1000; add('Visibilité', km >= 20 ? 'plus de 20 km' : `${fmtDec(km, 1).replace(',0', '')} km`, `ton minimum ${String(lim.vis).replace('.', ',')} km`, km < lim.vis ? 2 : km < lim.vis * 1.6 ? 1 : 0); }
  if (w.spreadT) add('Humidité', w.spreadT.val <= 1 ? 'air saturé' : w.spreadT.val <= 2 ? 'air très humide' : w.spreadT.val <= 5 ? 'air humide' : 'air sec', `écart ${fmtDec(Math.max(0, w.spreadT.val), 1)} °C avec le point de rosée`, w.spreadT.val <= 1 ? 2 : w.spreadT.val <= 2 ? 1 : 0);
  if (w.cape) add('Instabilité', w.cape.val >= lim.capeMax ? 'forte' : w.cape.val >= lim.capeWarn ? 'modérée' : 'faible', `CAPE ${Math.round(w.cape.val)} J/kg, ${w.cape.m.label}`, w.cape.val >= lim.capeMax ? 2 : w.cape.val >= lim.capeWarn ? 1 : 0);
  if (k != null && md.temps[k] && md.temps[k].length >= 2) {
    const inv = findInversion(md.temps[k]);
    const f = (h) => (h <= 2 ? 'du sol' : `de ${fmtHeight(h, hu)}`);
    add('Inversion', inv ? `${f(inv.base)} à ${fmtHeight(inv.top, hu)}` : 'aucune', inv ? 'il fait plus doux en haut qu\'en bas' : hu === 'ft' ? 'sous 3 300 ft' : 'sous 1 000 m');
  }
  return L.join('');
}

// ------------------------------------------------------------------ l'espace aérien, en coupe
// À gauche, ce qui est à l'ouest du terrain ; à droite, ce qui est à l'est ; chaque zone à sa vraie distance
// (bord le plus proche) et à ses vraies hauteurs. an : analyse du terrain (airspace.js)
// Étiquette d'une zone, au plus court : « R49 A1 », « D18A4 », « RMZ Rochefort »
export function sigleZone(z, max = 14) {
  const m = String(z.n).match(/^LF-?\s?([RDP])[\s-]?(\d+[A-Z]*\d*)/i);
  if (m) return `${m[1].toUpperCase()}${m[2]}`;
  const n = nomZone(z.n);
  return n.length <= max ? n : typeShort(z).length <= 4 ? typeShort(z) : `${n.slice(0, max - 1).trim()}…`;
}
export function coupeAir({ an, W, C, nom, unite = 'm', croisiere = 300 }) {
  if (!an || an.blocked.length) return '';
  const HA = 206;
  const SOL = 176;
  const m = (ft) => (ft - an.groundFt) * 0.3048;
  const planchers = [an.ceiling, an.care].filter(Boolean).map((x) => m(x.floor)).filter((z) => z > 0);
  const premier = planchers.length ? Math.min(...planchers) : null;
  const zmax = Math.min(2400, Math.max(900, premier ? premier * 1.9 : 1150));
  const Z = (z) => SOL - (Math.min(z, zmax * 1.05) / zmax) * SOL;
  const KM = 15;
  const X = (km) => W / 2 + (km / (KM + 1.8)) * (W / 2);
  const cs = C.map(css);
  const P = [];
  const E = [];
  P.push(`<rect width="${W}" height="${HA}" fill="${cs[4]}"/><path d="${couche(Z(zmax * 0.56), 2, W, HA, 3)}" fill="${cs[7]}"/><path d="${couche(128, 3, W, HA, 3)}" fill="${cs[8]}"/><path d="${couche(156, 5, W, HA, 3)}" fill="${cs[9]}"/>`);
  const STY = [['ea', '#1B5489', '#D3E5EC'], ['eo', '#B66A00', '#FBE7C6'], ['er', '#C7352B', '#FBE3E1']];
  // Au-dessus du terrain : du plancher vers le haut
  const vus = new Set();
  let yPris = -99;
  for (const x of an.here) {
    if (an.ceiling && x.floor >= an.ceiling.floor && x !== an.ceiling) continue;
    const z = m(x.floor);
    if (z > zmax || z < 15) continue;
    const s = STY[x.acc.level];
    const y0 = Math.max(0, Z(m(x.ceil)));
    P.push(`<rect y="${n1(y0)}" width="${W}" height="${n1(Math.max(0, Z(z) - y0))}" fill="url(#${s[0]})"/><path d="M0 ${n1(Z(z))}H${W}" stroke="${s[1]}" stroke-width="2"${x.acc.level === 1 ? ' stroke-dasharray="7 4"' : ''}/>`);
    const y = Math.max(4, Z(z) - 21);
    if (Math.abs(y - yPris) > 19) { E.push(`<span class="et ${['af', 'ac', 'an'][x.acc.level]}" style="left:50%;transform:translateX(-50%);top:${n1(y)}px">${esc(`${nomZone(x.z.n)}, dès ${hauteurZone(z, unite)} sol`)}</span>`); yPris = y; }
    vus.add(x.z.id);
  }
  // De chaque côté : les plus gênantes d'abord, deux au plus par côté
  const cote = { o: 0, e: 0 };
  for (const x of an.near.slice().sort((a, b) => b.acc.level - a.acc.level || a.km - b.km)) {
    const est = x.dir < 180;
    const c = est ? 'e' : 'o';
    if (cote[c] >= 2) continue;
    const z0 = isSurface(x.z.lo) ? 0 : m(x.floor);
    if (z0 > zmax * 0.95) continue;
    const s = STY[x.acc.level];
    const xb = X((est ? 1 : -1) * Math.max(0.6, x.km));
    const y1 = Math.max(0, Z(m(x.ceil)));
    const y0 = z0 <= 0 ? SOL + 2 : Z(z0);
    if (y0 - y1 < 8) continue;
    const [a, b] = est ? [xb, W] : [0, xb];
    P.push(`<rect x="${n1(a)}" y="${n1(y1)}" width="${n1(b - a)}" height="${n1(y0 - y1)}" fill="${s[2]}" fill-opacity=".82"/><rect x="${n1(a)}" y="${n1(y1)}" width="${n1(b - a)}" height="${n1(y0 - y1)}" fill="url(#${s[0]})"/>`
      + `<path d="M${n1(est ? W : 0)} ${n1(y1)}H${n1(xb)}V${n1(y0)}${z0 > 0 ? `H${n1(est ? W : 0)}` : ''}" fill="none" stroke="${s[1]}" stroke-width="2"${x.acc.level === 1 ? ' stroke-dasharray="7 4"' : ''}/>`);
    const ty = Math.min(150, Math.max(y1 + 6, Math.min(y0 - 22, (y0 + y1) / 2 - 8 + cote[c] * 20)));
    E.push(`<span class="et ${['af', 'ac', 'an'][x.acc.level]}" style="${est ? 'right' : 'left'}:5px;top:${n1(ty)}px;max-width:${n1(Math.max(52, W * 0.34))}px">${esc(sigleZone(x.z))}</span>`);
    cote[c] += 1;
  }
  P.push(`<path d="${couche(SOL, 7, W, HA + 2, 2)}" fill="${cs[11]}"/>${haies(W, SOL - 8, cs[11])}<path d="M0 ${SOL + 12}H${W}V${HA}H0Z" fill="${cs[11]}"/>`);
  const haut = premier && premier < croisiere * 1.25 ? Math.max(80, premier * 0.55) : croisiere;
  P.push(`<path d="M${n1(W / 2)} ${SOL}V${n1(Z(haut) + 18)}" stroke="#FF6B17" stroke-width="2.4" stroke-dasharray="3 4"/>`);
  const defs = STY.map(([id, c]) => `<pattern id="${id}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V7" stroke="${c}" stroke-width="1.6" opacity="${id === 'ea' ? 0.34 : 0.5}"/></pattern>`).join('');
  return `<svg width="${W}" height="${HA}" viewBox="0 0 ${W} ${HA}" role="img" aria-label="Coupe de l'espace aérien, d'ouest en est, jusqu'à ${KM} km"><defs>${defs}</defs>${P.join('')}</svg>${E.join('')}`
    + `<img src="img/aile.svg" alt="" width="46" height="52" style="left:${n1(W / 2 - 23)}px;top:${n1(Z(haut) - 30)}px"><span style="left:${n1(W / 2 + 30)}px;top:${n1(Z(haut) - 9)}px">toi, ${unite === 'ft' ? `${Math.round(haut / 0.3048 / 50) * 50} ft` : `${Math.round(haut / 10) * 10} m`}</span>`
    + `<span class="bas" style="left:8px">ouest, ${KM} km</span><span class="bas" style="left:50%;transform:translateX(-50%)">${esc(nom)}</span><span class="bas" style="right:8px">est, ${KM} km</span>`;
}

// ------------------------------------------------------------------ fraîcheur, en une phrase
const NB = ['Aucun', 'Un', 'Deux', 'Trois', 'Quatre', 'Cinq'];

// Modèles non reçus à la dernière demande, gardés d'une demande précédente (voir keepModels) : lesquels, et de quand.
//   perimes : seulement ceux reçus il y a plus de FRESH_MIN, et dont un calcul plus récent existe peut-être (pour les
//   autres, rien n'est perdu)
export function phraseGardes(d, { now = Date.now(), perimes = false } = {}) {
  const L = MODELS.filter((m) => d.kept && d.kept[m.key]).map((m) => ({ nom: m.label, ...d.kept[m.key] }));
  const dire = (l, fin) => {
    if (!l.length) return '';
    const un = l.length === 1;
    const recus = l.map((x) => whenLabel(x.at, now, d.timezone, d.utcOffset));
    const quand = recus.every((x) => x === recus[0]) ? recus[0] : `(${l.map((x, i) => `${x.nom} ${recus[i]}`).join(', ')})`;
    return `${enListe(l.map((x) => x.nom))} ${un ? 'n\'est pas arrivé' : 'ne sont pas arrivés'}${fin(un, `${un ? 'sa version reçue' : 'leurs versions reçues'} ${quand}`)}.`;
  };
  const vieux = L.filter((x) => !x.last && (!perimes || now - x.at > FRESH_MIN * 60e3));
  return [
    dire(vieux, (un, v) => ` : l'appli garde ${v}`),
    dire(perimes ? [] : L.filter((x) => x.last), (un, v) => `, mais ${v} ${un ? 'est toujours la plus récente' : 'sont toujours les plus récentes'}`),
  ].filter(Boolean).join(' ');
}

export function fraicheur({ d, meta, fetchedAt, now = Date.now(), vieux = false, frais = FRESH_MIN }) {
  const heure = (ms) => { const s = zonedIso(ms, d.timezone, d.utcOffset); const m = s.slice(14, 16); return `${Number(s.slice(11, 13))} h${m === '00' ? '' : ` ${m}`}`; };
  const kept = d.kept || {};
  const run = (m) => (meta ? meta[m.sources[0].meta] : null);
  const la = MODELS.filter((m) => d.models[m.key]);
  const neufs = la.filter((m) => !kept[m.key]);
  // Un modèle gardé dont un calcul plus récent existe n'est pas « en retard » : c'est sa réception qui l'est
  const retard = la.filter((m) => !(kept[m.key] && !kept[m.key].last) && runIsLate(run(m), now) === true);
  const manque = MODELS.filter((m) => !d.models[m.key]);
  const inits = [...new Set(neufs.map(run).filter(Boolean).map((r) => r.init * 1000))].sort((a, b) => a - b);
  const age = fetchedAt ? (now - fetchedAt) / 60000 : Infinity;
  const s = neufs.length > 1 ? 's' : '';
  let texte = `${NB[neufs.length] || neufs.length} modèle${s} téléchargé${s}${fetchedAt ? ` ${whenLabel(fetchedAt, now, d.timezone, d.utcOffset)}` : ''}`;
  if (inits.length) texte += inits.length === 1 ? `, calculé${s} à ${heure(inits[0])}` : `, calculés entre ${heure(inits[0])} et ${heure(inits[inits.length - 1])}`;
  texte += '.';
  const gardes = phraseGardes(d, { now });
  if (gardes) texte += ` ${gardes}`;
  if (manque.length) texte += ` ${manque.length > 1 ? 'Manquent' : 'Manque'} : ${manque.map((m) => m.label).join(', ')}.`;
  if (retard.length) texte += ` En retard : ${retard.map((m) => m.label).join(', ')}.`;
  const depasse = Object.values(kept).some((x) => !x.last);
  const titre = vieux ? 'Prévision trop ancienne' : age > frais ? 'Prévision à actualiser' : manque.length || retard.length || depasse ? 'Fraîcheur des données' : 'Tout est à jour';
  return { titre, texte };
}
