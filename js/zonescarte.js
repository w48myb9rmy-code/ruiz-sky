// RUIZ SKY — zones aériennes sur la carte : tracé des cartes aéronautiques et étiquettes placées (v1.8.0)
// Couleur : rouge, interdit pour toi ; ambre, prudence ; bleu, tu peux y voler sous conditions.
// Bord en peigne vers l'intérieur : la zone part du sol. Tirets : elle commence plus haut, à l'altitude écrite.
import { Canvas } from '../vendor/leaflet/leaflet.js';
import { ACCESS, hauteurZone, isSurface, limitAmslFt, nomZone, typeShort, zoneColor } from './airspace.js';
import { isNum } from './util.js';

const COULEURS = {
  jour: { 0: '#1B5489', 1: '#B66A00', 2: '#C7352B' },
  nuit: { 0: '#6FA9DC', 1: '#E09A35', 2: '#FF7468' },
  soleil: { 0: '#003F8A', 1: '#8A4B00', 2: '#A80F0A' },
};

// Tracé : le contour, et des dents vers l'intérieur
export const Peigne = Canvas.extend({
  _fillStroke(c, layer) {
    const o = layer.options;
    if (o.fill) {
      c.globalAlpha = o.fillOpacity;
      c.fillStyle = o.fillColor || o.color;
      c.fill('evenodd');
    }
    c.lineJoin = 'round';
    c.lineCap = 'butt';
    c.strokeStyle = o.color;
    if (o.dents) {
      c.save();
      c.clip('evenodd');
      c.globalAlpha = 0.9;
      c.setLineDash([1.4, o.dents]);
      c.lineWidth = 15;
      c.stroke();
      c.restore();
      c.strokeStyle = o.color;
    }
    c.setLineDash(o.tirets || []);
    c.globalAlpha = o.opacity;
    c.lineWidth = o.weight;
    c.stroke();
    c.setLineDash([]);
  },
});

export function styleZone(z, niveau, palette = 'jour') {
  const color = (COULEURS[palette] || COULEURS.jour)[zoneColor(z, niveau)];
  const trait = { color, weight: niveau === ACCESS.NO ? 1.9 : 1.7, opacity: 1 };
  if (isSurface(z.lo)) return { ...trait, dents: niveau === ACCESS.NO ? 5 : 6, fill: niveau === ACCESS.NO, fillOpacity: 0.08 };
  return { ...trait, tirets: [9, 4], fill: false };
}

// Altitude d'une limite, dans l'unité du pilote ; un niveau de vol reste un niveau de vol
function alt(lim, ft, plafond = false) {
  if (isSurface(lim)) return 'sol';
  if (lim[1] === 6) return `FL\u00a0${String(lim[0]).padStart(3, '0')}`;
  const a = limitAmslFt(lim);
  if (!isNum(a)) return '?';
  return hauteurZone(a * 0.3048, ft ? 'ft' : 'm', plafond);
}

// Étiquette d'une zone : son nom, et jusqu'où elle va. Une TMA au-dessus de la tête se résume à son plancher.
export function texteZone(z, ft) {
  const nom = nomZone(z.n).replace(/^LF[- ]?/, '');
  if (isSurface(z.lo)) return [nom, `sol à ${alt(z.hi, ft, true)}`];
  const t = typeShort(z);
  return ['TMA', 'CTA', 'LTA'].includes(t) ? [`${t} dès ${alt(z.lo, ft)}`] : [nom, `dès ${alt(z.lo, ft)}`];
}

const dedans = (R, x, y) => {
  let d = false;
  for (const r of R) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = r[i]; const [c, e] = r[j]; if ((b > y) !== (e > y) && x < ((c - a) * (y - b)) / (e - b) + a) d = !d; }
  return d;
};
const distance = (R, x, y) => {
  let m = Infinity;
  for (const r of R) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = r[i];
    const dx = r[j][0] - a;
    const dy = r[j][1] - b;
    const t = Math.min(1, Math.max(0, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1)));
    m = Math.min(m, Math.hypot(x - a - t * dx, y - b - t * dy));
  }
  return m;
};

// Place chaque étiquette dans sa zone, contre un bord visible, sans rien couvrir.
//  L : [{ R (anneaux en px), lignes, ...}] par ordre d'importance ; pris : boîtes occupées ; doux : à éviter si possible ;
//  vue : [gauche, haut, droite, bas]
export function placerZones(L, { vue, pris = [], doux = [], max = 6, mesurer }) {
  const boites = pris.slice();
  const out = [];
  const PAS = 18;
  // Bords de toutes les zones, sur un quadrillage de 8 px : une étiquette n'en traverse aucun
  const C = 8;
  const nx = Math.ceil(vue[2] / C) + 1;
  const bords = new Set();
  for (const q of L) for (const r of q.R) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = r[j];
    const [c, d] = r[i];
    if (Math.max(a, c) < vue[0] || Math.min(a, c) > vue[2] || Math.max(b, d) < vue[1] || Math.min(b, d) > vue[3]) continue;
    const n = Math.min(4000, Math.ceil(Math.hypot(c - a, d - b) / 5));
    for (let k = 0; k <= n; k++) { const x = a + ((c - a) * k) / n; const y = b + ((d - b) * k) / n; if (x >= 0 && y >= 0 && x <= vue[2] && y <= vue[3]) bords.add(Math.floor(y / C) * nx + Math.floor(x / C)); }
  }
  const traverse = (x, y, w, h) => { let n = 0; for (let b = Math.floor((y - 2) / C); b <= Math.floor((y + h + 2) / C); b++) for (let a = Math.floor(x / C); a <= Math.floor((x + w) / C); a++) if (bords.has(b * nx + a)) n++; return n; };
  for (const q of L) {
    if (out.length >= max) break;
    const w = Math.max(...q.lignes.map(mesurer)) + 8;
    const h = q.lignes.length * 14 + 4;
    let bon = null;
    for (let x = vue[0] + 4; x + w < vue[2] - 4; x += PAS) {
      for (let y = vue[1] + 4; y + h < vue[3] - 4; y += PAS) {
        if (boites.some(([a, b, c, d]) => x < c + 3 && x + w > a - 3 && y < d + 3 && y + h > b - 3)) continue;
        const cx = x + w / 2;
        const cy = y + h / 2;
        if (!dedans(q.R, cx, cy) || ![[x, y], [x + w, y], [x, y + h], [x + w, y + h]].every(([a, b]) => dedans(q.R, a, b))) continue;
        const bord = Math.min(distance(q.R, cx, cy), distance(q.R, x + 4, cy), distance(q.R, x + w - 4, cy));
        const marge = q.dents ? h / 2 + 11 : h / 2 + 4;
        if (bord < Math.min(marge, w / 2)) continue;
        // Ni sur le bord d'une autre zone, ni dans une zone plus basse qui prendrait l'étiquette pour elle
        const note = bord + 26 * doux.filter(([a, b, c, d]) => x < c && x + w > a && y < d && y + h > b).length + 30 * traverse(x, y, w, h)
          + (L.some((o) => o !== q && o.bas <= q.bas && dedans(o.R, cx, cy) && !(o.bas === q.bas && o.R[0].length > q.R[0].length)) ? 70 : 0);
        if (!bon || note < bon.note) bon = { x, y, bord, note };
      }
    }
    if (!bon || bon.bord > 90 || bon.note > 170) continue; // aucun bord de cette zone en vue : elle couvre tout, la bulle le dit
    boites.push([bon.x, bon.y, bon.x + w, bon.y + h]);
    out.push({ ...q, x: bon.x, y: bon.y, w, h });
  }
  return { etiquettes: out, boites };
}
