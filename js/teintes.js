// RUIZ SKY — couleurs qui veulent dire quelque chose : le ciel de l'heure et la force du vent (v1.8.0)
//  - ciel : dix couches du zénith à l'horizon, plus deux plans de sol, pour chaque moment de la journée.
//    Les teintes sont calées sur le lever et le coucher réels du jour : un 17 h de décembre a les couleurs
//    d'un 21 h 40 de juin.
//  - vent : neuf teintes calées sur TA limite de vent en l'air (Réglages › Mes limites) : turquoise, calme ;
//    vert, dans la limite ; jaune, tout près ; orange, au-delà ; rouge et violet, fort et très fort.
// Fonctions pures, sans navigateur.
import { isNum } from './util.js';

const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex2 = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0').toUpperCase();
export const css = (c) => `#${c.map(hex2).join('')}`;
export const mix = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);

// ------------------------------------------------------------------ ciel
// Heures « types » d'un 13 juin à Arvert (lever 6 h 13, coucher 21 h 50) ; voir heureCiel()
export const LEVER_TYPE = 6 + 13 / 60;
export const COUCHER_TYPE = 21 + 50 / 60;
const NUIT = '0A1024 0E1730 131E3B 182646 1D2C4F 233459 293C62 30456B 384D73 41567A 16222F 0B121C';
const cles = (L) => L.map(([h, s]) => [h, s.split(' ').map(rgb)]);
const CIEL = cles([
  [4.4, NUIT],
  [6, '1B3560 2C4A7C 44638F 6680AC 8E9CBF B5B0C4 D8C2C2 EFCFB8 F9DDB3 FDE8C2 55688A 2A3C57'],
  [8, '1B5489 27659C 3877AE 5B97C6 7BB0D6 9CC6E2 BBD8EA D3E5EC E6ECE4 F5EBD0 4F8088 21505A'],
  [12, '125E9C 1F6DAE 2C7ABB 549CD0 7CB6DE A1CEE9 C0DFF1 D7EAF5 E6F2F6 F0F6F3 4C8A84 1F5A55'],
  [17, '125E9C 1F6DAE 2C7ABB 549CD0 7CB6DE A1CEE9 C0DFF1 D7EAF5 E6F2F6 F0F6F3 4C8A84 1F5A55'],
  [20, '2B5A8C 3C6997 4F78A1 859FB9 B2B6BE D3C2B6 ECCBA4 F8D794 FDE3A0 FFEDBE 6B7A72 2F4A4C'],
  [21, '2A3A6E 414A80 645B90 947799 BC8A9C DB9F96 F0B486 F9C985 FDDB98 FEE9B4 5A5670 2B2E4C'],
  [22, '1A1F42 2A2B58 43396F 684B80 8F5E86 B8747F D98F76 ECAB74 F5C689 F9DAA8 433F60 1C1D38'],
  [23.4, NUIT],
]);
// Fond du windgram en thème sombre : cinq couches sourdes, lueur à l'aube et au couchant
const SOMBRE = cles([
  [4.4, '0C1326 101A31 15213B 1A2844 20304D'],
  [6, '1E2A50 2B3259 3F3D66 5B4C70 7C5F75'],
  [8, '1B2F52 1F375C 254166 2D4B6E 385672'],
  [12, '183052 1B385D 204267 274D71 305878'],
  [17, '183052 1B385D 204267 274D71 305878'],
  [20, '232C54 30355F 473F69 684C6E 8C5E6C'],
  [21, '29274F 3C2E5B 5C3A65 844A65 AE6059'],
  [22, '1F1F42 2F264D 4C3057 733F5A 9C5452'],
  [23.4, '0C1326 101A31 15213B 1A2844 20304D'],
]);
// Thème « plein soleil » : ciel presque blanc, tout le reste à l'encre
const SOLEIL = 'DCEBF8 E6F1FA EEF6FC F4F9FD F8FBFE FBFDFE FFFFFF FFFFFF FFFFFF FFFFFF 9DB4AF 4A6A66'.split(' ').map(rgb);

// Heure « type » d'une heure réelle (décimale) : l'aube et le couchant durent autant toute l'année,
// c'est le milieu de la journée qui s'allonge ou se raccourcit
export function heureCiel(h, lever = LEVER_TYPE, coucher = COUCHER_TYPE) {
  if (!isNum(lever) || !isNum(coucher) || coucher - lever < 7.2) return h;
  const a = lever + 2;
  const b = coucher - 5;
  if (h <= a) return LEVER_TYPE + (h - lever);
  if (h >= b) return COUCHER_TYPE + (h - coucher);
  return LEVER_TYPE + 2 + ((h - a) / (b - a)) * (COUCHER_TYPE - 5 - LEVER_TYPE - 2);
}

function entre(L, h) {
  if (h <= L[0][0]) return L[0][1];
  for (let i = 1; i < L.length; i++) {
    if (h <= L[i][0]) {
      const f = (h - L[i - 1][0]) / (L[i][0] - L[i - 1][0]);
      return L[i - 1][1].map((c, k) => mix(c, L[i][1][k], f));
    }
  }
  return L[L.length - 1][1];
}

// Les douze teintes du ciel à une heure réelle (décimale) ; theme 'sun' : plein soleil
export function ciel(h, { lever, coucher, theme } = {}) {
  if (theme === 'sun') return SOLEIL;
  return entre(CIEL, heureCiel(h, lever, coucher));
}

// Ciel couvert : les mêmes teintes, éteintes (couvert : part du ciel cachée, en %)
export function voiler(C, couvert) {
  const f = Math.min(1, Math.max(0, ((isNum(couvert) ? couvert : 0) - 55) / 45)) * 0.55;
  return f ? C.map((c) => { const g = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; return mix(c, [g * 0.96, g * 1.0, g * 1.06], f); }) : C;
}

// Une couche du ciel au fil des heures : dégradé horizontal [ [heure, '#RRGGBB'], … ], lissé
//  k : rang de la couche (0 à 9 ; 0 à 4 en sombre) ; vers, part : teinte à laquelle la mêler (blanc, nuit)
export function filDuCiel(k, h0, h1, { lever, coucher, theme, sombre = false, pas = 0.5, vers = null, part = 0 } = {}) {
  const L = sombre ? SOMBRE : CIEL;
  const at = (h) => { const c = theme === 'sun' && !sombre ? SOLEIL[k] : entre(L, heureCiel(h, lever, coucher))[k]; return vers ? mix(c, vers, part) : c; };
  const out = [];
  for (let h = h0; h <= h1 + 1e-6; h += pas) {
    // moyenne sur une heure autour : pas de cassure visible entre deux teintes
    const s = [-0.6, -0.3, 0, 0.3, 0.6].map((d) => at(h + d));
    out.push([h, css(s[0].map((_, i) => (s[0][i] + 2 * s[1][i] + 3 * s[2][i] + 2 * s[3][i] + s[4][i]) / 9))]);
  }
  return out;
}

const lin = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
export const luminance = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
export const ENCRE = '#0C1D33';
const L_ENCRE = luminance(rgb('0C1D33'));
// Encre la plus lisible sur une teinte : blanche ou bleu nuit
export function encreSur(c) {
  const l = luminance(c);
  return 1.05 / (l + 0.05) >= (l + 0.05) / (L_ENCRE + 0.05) ? '#FFFFFF' : ENCRE;
}

// ------------------------------------------------------------------ vent
// [remplissage, contour] ; les mêmes, éclaircies, sur le ciel de nuit du thème sombre
export const TONS = [
  ['#A5DEDA', '#3B8A8B'], ['#66C6C0', '#1C7072'], ['#6CC98F', '#1B6B41'], ['#23A35D', '#0A4D2A'], ['#F5B624', '#7A4E00'],
  ['#FF8C2E', '#8A3B00'], ['#F1622B', '#7D2609'], ['#D73732', '#6B1012'], ['#8F2D8D', '#45104A'],
];
export const TONS_NUIT = ['#A5DEDA', '#66C6C0', '#6CC98F', '#38BC74', '#F5B624', '#FF9A45', '#FF7438', '#FF5A5F', '#CB80E0'];
// Seuils pour une limite de 25 km/h en l'air ; ils suivent la limite du pilote
const SEUILS = [8, 11, 16, 20, 25, 30, 35, 45];
export const LIMITE_TYPE = 25;
export const seuils = (limite) => { const k = (isNum(limite) && limite > 0 ? limite : LIMITE_TYPE) / LIMITE_TYPE; return SEUILS.map((s) => s * k); };
// Comme le verdict : « près de ta limite » dès 80 %, « au-delà » seulement au-dessus de la limite, pas à égalité
export function ton(kmh, limite = LIMITE_TYPE) {
  if (!isNum(kmh)) return null;
  const S = seuils(limite);
  let c = 0;
  while (c < S.length && (c === 4 ? kmh > S[c] : kmh >= S[c])) c++;
  return c;
}
// Famille d'un ton, en mots : 0 calme, 1 dans la limite, 2 près de la limite, 3 au-delà, 4 fort, 5 très fort
export const FAMILLES = ['calme', 'dans ta limite', 'près de ta limite', 'au-delà', 'fort', 'très fort'];
export const famille = (c) => (c < 2 ? 0 : c < 4 ? 1 : c < 5 ? 2 : c < 7 ? 3 : c < 8 ? 4 : 5);

const n1 = (v) => (Math.round(v * 10) / 10).toString();
// Flèche effilée qui va là où va l'air. Elle grandit avec la force jusqu'à 36 km/h ; ensuite seule la couleur change.
//  x, y : son milieu ; kmh : force ; dir : direction d'où vient le vent (°) ; e : échelle
export function dard(x, y, kmh, dir, e = 1) {
  const w = Math.min(kmh, 36);
  const L = (9.5 + 0.25 * w) * e;
  const l = (2.7 + 0.055 * w) * e;
  const t = (5.6 + 0.062 * w) * e;
  const a = ((dir + 90) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return `M${[[-L / 2, -0.5 * e], [L / 2 - t, -l / 2], [L / 2 - t - e, -t * 0.76], [L / 2, 0], [L / 2 - t - e, t * 0.76], [L / 2 - t, l / 2], [-L / 2, 0.5 * e]]
    .map(([p, q]) => `${n1(x + p * c - q * s)} ${n1(y + p * s + q * c)}`).join('L')}Z`;
}
// La même en petite image, à sa couleur (calme : un point). Les teintes sont celles du thème (--f0 à --f8 et --g0 à --g8,
// css/app.css) ; sur sa pastille blanche (rond), elle garde celles du jour.
export function flecheSvg(kmh, dir, limite, { t = 21, e = 1, rond = false } = {}) {
  const m = n1(t / 2);
  const fond = rond ? `<circle r="${n1(t / 2 - 0.5)}" fill="#fff"/>` : '';
  const vb = `<svg class="fl" width="${t}" height="${t}" viewBox="-${m} -${m} ${t} ${t}" aria-hidden="true">${fond}`;
  if (!isNum(kmh) || !isNum(dir) || kmh < 1) return `${vb}<circle r="3" fill="none" stroke="${rond ? '#51627A' : 'currentColor'}" stroke-width="1.6"/></svg>`;
  const c = ton(kmh, limite);
  return `${vb}<path d="${dard(0, 0, kmh, dir, e)}" style="${rond ? `fill:${TONS[c][0]};stroke:${TONS[c][1]}` : `fill:var(--f${c});stroke:var(--g${c})`}" stroke-width=".9" stroke-linejoin="round"/></svg>`;
}

const VENTS = ['de nord', 'de nord-nord-est', 'de nord-est', 'd’est-nord-est', 'd’est', 'd’est-sud-est', 'de sud-est', 'de sud-sud-est', 'de sud', 'de sud-sud-ouest', 'de sud-ouest', 'd’ouest-sud-ouest', 'd’ouest', 'd’ouest-nord-ouest', 'de nord-ouest', 'de nord-nord-ouest'];
// « vent d'ouest-sud-ouest »
export const ventDe = (dir, kmh) => (isNum(kmh) && kmh < 1 ? 'vent calme' : !isNum(dir) ? 'direction variable' : `vent ${VENTS[Math.round((((dir % 360) + 360) % 360) / 22.5) % 16]}`);
