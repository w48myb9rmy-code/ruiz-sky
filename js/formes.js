// RUIZ SKY — formes dessinées : courbes, nuages, manche à air, haies, zone de vent (v1.8.0)
// Fonctions pures : elles renvoient des tracés SVG (attribut « d ») et se testent sans navigateur.
const n1 = (v) => String(Math.round(v * 10) / 10);
const pt = (p) => `${n1(p[0])} ${n1(p[1])}`;

// Courbe lisse et fidèle : elle passe par tous les points et ne dépasse jamais (aucune pointe inventée)
export function courbe(P, debut = 'M') {
  const n = P.length;
  if (!n) return '';
  if (n < 3) return `${debut}${P.map(pt).join('L')}`;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((P[i + 1][1] - P[i][1]) / (P[i + 1][0] - P[i][0] || 1e-6));
  const m = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  m.push(d[n - 2]);
  let s = `${debut}${pt(P[0])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = (P[i + 1][0] - P[i][0]) / 3;
    s += `C${pt([P[i][0] + h, P[i][1] + m[i] * h])} ${pt([P[i + 1][0] - h, P[i + 1][1] - m[i + 1] * h])} ${pt(P[i + 1])}`;
  }
  return s;
}

// Bande entre deux courbes (haut de gauche à droite, bas de droite à gauche)
export const bande = (haut, bas) => (haut.length ? `${courbe(haut)}${courbe(bas.slice().reverse(), 'L')}Z` : '');

// Bord ondulé d'une couche de ciel, de x0 à x1, fermé en bas à y1 (ou en haut si y1 < y)
export function couche(y, k, W, y1, ampl = 4) {
  const n = Math.max(3, Math.round(W / 96));
  const P = Array.from({ length: n + 1 }, (_, i) => [(W * i) / n, y + ampl * (0.72 * Math.sin(i * 2.1 + k * 1.7) + 0.4 * Math.sin(i * 3.7 + k * 0.9))]);
  return `${courbe(P)}V${n1(y1)}H0Z`;
}

// Nuage à fond plat ; x : milieu, y : sa base, k : taille (1 ≈ 20 px)
export function nuage(x, y, k) {
  const r = (...a) => a.map((v) => n1(v * k)).join(' ');
  return `M${n1(x - 10 * k)} ${n1(y)}a${r(4.4, 4.4)} 0 0 1 ${r(1.6, -8.6)}a${r(6.4, 6.4)} 0 0 1 ${r(12.2, -1.2)}a${r(5, 5)} 0 0 1 ${r(5, 9.8)}Z`;
}

// Traînées de pluie sous un nuage, de y0 à y1
export function averse(x, demi, y0, y1, q) {
  let s = '';
  for (let t = 0; t < q; t++) for (let y = y0 + ((t * 11) % 17); y < y1; y += 19) s += `M${n1(x + demi * (-0.8 + (1.6 * (t + 0.5)) / q) + 2)} ${n1(y)}l-2.4 8`;
  return s;
}

// Manche à air : cinq bandes qui se gonflent l'une après l'autre avec le vent (km/h), comme la vraie (vers 28 km/h,
// elle est à l'horizontale). Renvoie [bandes orange, bandes blanches, ombre], pour un mât à l'origine, vent vers la droite
export function manche(kmh, L = 11.5, R = [9, 8, 7, 6.1, 5.2, 4.4]) {
  const n = kmh / 5.5;
  const P = [[0, 0]];
  const A = [];
  for (let i = 0; i < 5; i++) {
    const f = Math.min(1, Math.max(0, n - i + 0.3));
    const a = Math.max(A[i - 1] || 0, ((80 - 74 * f) * Math.PI) / 180);
    A.push(a);
    P.push([P[i][0] + Math.cos(a) * L, P[i][1] + Math.sin(a) * L]);
  }
  const C = P.map((p, i) => {
    const a = i === 0 ? 0 : i === 5 ? A[4] : (A[i - 1] + A[i]) / 2;
    const r = R[i] * Math.min(1, Math.max(0.62, 0.62 + 0.38 * (n - i + 1.3)));
    const x = -Math.sin(a);
    const y = Math.cos(a);
    return { h: [p[0] - x * r, p[1] - y * r], b: [p[0] + x * r, p[1] + y * r], m: [p[0] + x * r * 0.35, p[1] + y * r * 0.35] };
  });
  const b = (i) => `M${pt(C[i].h)}L${pt(C[i + 1].h)}L${pt(C[i + 1].b)}L${pt(C[i].b)}Z`;
  return [b(0) + b(2) + b(4), b(1) + b(3), `M${C.map((c) => pt(c.m)).join('L')}L${C.slice().reverse().map((c) => pt(c.b)).join('L')}Z`];
}

// Haie au bord du terrain, dessinée pour 390 px de large (haut des arbres vers -11) ; voir haies()
const HAIE = 'M0 24V8q6 -7 11 -2q4 -9 10 -3q6 -8 11 1q5 -6 9 2l13 3q24 3 60 2q50 1 96 0l24 -1q4 -6 9 -1q5 -8 11 -2q6 -9 12 0q4 -7 9 0q7 -10 13 -2q6 -7 11 0q5 -9 12 -1q6 -8 12 -1q5 -6 10 1q6 -9 13 -1q5 -7 11 0q6 -8 12 -1q6 -6 11 1H390V24Z';
// Les haies sur toute la largeur : le même dessin, répété et retourné une fois sur deux sur grand écran
export function haies(W, y, fond) {
  const n = Math.max(1, Math.round(W / 470));
  const l = W / n;
  return Array.from({ length: n }, (_, i) => `<path transform="translate(${n1(i % 2 ? (i + 1) * l : i * l)} ${n1(y)}) scale(${(i % 2 ? -1 : 1) * Math.round((l / 390) * 1e4) / 1e4} 1)" d="${HAIE}" fill="${fond}"/>`).join('');
}

// ------------------------------------------------------------------ zone de vent
// Hauteur (m) → ordonnée, par morceaux : les lignes gardent un écart régulier, le bas du ciel prend plus de place
export function ordonnee(zs, ys) {
  return (z) => {
    let k = 0;
    while (k < zs.length - 2 && z > zs[k + 1]) k++;
    return ys[k] + ((ys[k + 1] - ys[k]) * (z - zs[k])) / (zs[k + 1] - zs[k]);
  };
}

// Vent sur une grille fine à partir de ses valeurs par heure (xs) et par hauteur (ys, de bas en haut), adouci.
//  lire(i, r) : km/h, ou null (pas de donnée : la case ne compte pas dans la zone)
export function champ(lire, xs, ys, [x0, y0, x1, y1], p = 6) {
  const w = Math.ceil((x1 - x0) / p) + 1;
  const h = Math.ceil((y1 - y0) / p) + 1;
  const doux = (t) => t * t * (3 - 2 * t);
  const v = (i, r) => { const q = lire(i, r); return q == null || Number.isNaN(q) ? 0 : q; };
  const n = xs.length - 1;
  let F = Array.from({ length: h }, (_, b) => Array.from({ length: w }, (_, a) => {
    const x = x0 + a * p;
    const y = y0 + b * p;
    let i = 0;
    let f = 0;
    if (n > 0) {
      const u = Math.max(0, Math.min(n, (x - xs[0]) / (xs[1] - xs[0])));
      i = Math.min(n - 1, Math.floor(u));
      f = doux(u - i);
    }
    const j = Math.min(n, i + 1);
    let r = 0;
    while (r < ys.length - 2 && y < ys[r + 1]) r++;
    const g = Math.max(0, Math.min(1, (ys[r] - y) / (ys[r] - ys[r + 1])));
    return (v(i, r) * (1 - f) + v(j, r) * f) * (1 - g) + (v(i, r + 1) * (1 - f) + v(j, r + 1) * f) * g;
  }));
  const q = (a, m) => Math.max(0, Math.min(m - 1, a));
  for (let t = 0; t < 4; t++) {
    F = F.map((l) => l.map((c, a) => (l[q(a - 1, w)] + 2 * c + l[q(a + 1, w)]) / 4));
    F = F.map((l, b) => l.map((c, a) => (F[q(b - 1, h)][a] + 2 * c + F[q(b + 1, h)][a]) / 4));
  }
  return { F, x0, y0, p, w, h };
}

const SEG = { 1: [[3, 0]], 2: [[0, 1]], 4: [[1, 2]], 8: [[2, 3]], 3: [[3, 1]], 6: [[0, 2]], 12: [[1, 3]], 9: [[2, 0]], 7: [[3, 2]], 14: [[0, 3]], 13: [[1, 0]], 11: [[2, 1]], 5: [[3, 0], [1, 2]], 10: [[0, 1], [2, 3]] };
// Contour lissé de la zone où le vent dépasse un seuil (vide si elle n'existe pas)
export function contour({ F, x0, y0, p, w, h }, seuil) {
  const v = (a, b) => (a < 1 || b < 1 || a > w - 2 || b > h - 2 ? -60 : F[b][a]) - seuil;
  const N = {};
  const P = {};
  for (let b = 0; b < h - 1; b++) {
    for (let a = 0; a < w - 1; a++) {
      const A = v(a, b);
      const B = v(a + 1, b);
      const C = v(a + 1, b + 1);
      const D = v(a, b + 1);
      const k = (A > 0) + 2 * (B > 0) + 4 * (C > 0) + 8 * (D > 0);
      if (!SEG[k]) continue;
      const id = [`h${a},${b}`, `v${a + 1},${b}`, `h${a},${b + 1}`, `v${a},${b}`];
      const m = (q, r) => q / (q - r);
      const pts = [() => [a + m(A, B), b], () => [a + 1, b + m(B, C)], () => [a + m(D, C), b + 1], () => [a, b + m(A, D)]];
      for (const [d, e] of SEG[k]) { N[id[d]] = id[e]; P[id[d]] = pts[d](); P[id[e]] = pts[e](); }
    }
  }
  const vu = {};
  let o = '';
  for (const d of Object.keys(N)) {
    if (vu[d]) continue;
    let c = [];
    for (let e = d; e && !vu[e]; e = N[e]) { vu[e] = 1; c.push(P[e]); }
    if (c.length < 8) continue;
    c = c.filter((_, i) => i % 3 === 0).map(([a, b]) => [x0 + a * p, y0 + b * p]);
    const mi = (q, r) => [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2];
    o += `M${pt(mi(c[c.length - 1], c[0]))}${c.map((q, i) => `Q${pt(q)} ${pt(mi(q, c[(i + 1) % c.length]))}`).join('')}Z`;
  }
  return o;
}
