// RUIZ SKY — la route vue de côté : distance en bas, hauteur vraie, zones et aérodromes rencontrés (v1.8.0)
// Fonctions pures : du texte SVG, sans navigateur (testées hors navigateur).
import { access, ACCESS, inZone, isSurface, zoneBand, zoneColor, nomZone, hauteurZone, airportRadiusKm, APT } from './airspace.js';
import { distanceKm, lerp } from './nav.js';
import { flecheSvg } from './teintes.js';
import { couche, haies } from './formes.js';
import { fmtHeight } from './units.js';
import { esc } from './util.js';

const f1 = (v) => Math.round(v * 10) / 10;

// Ce que la route rencontre, échantillonné tout du long. Retour : { km (longueur), zones: [{ z, acc, a, b, bas, haut }], apts: [{ ap, a, b }] }
//  a, b : début et fin (km depuis le départ) ; bas, haut : hauteurs au-dessus du terrain de départ (m)
export function rencontres(points, { zones = [], airports = [], profile = {}, groundFt = 0, qnh, maxM = 1000, pas = 0.4 }) {
  const P = [];
  let km = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const d = distanceKm(points[i], points[i + 1]);
    const n = Math.max(1, Math.ceil(d / pas));
    for (let k = i ? 1 : 0; k <= n; k++) P.push({ ...lerp(points[i], points[i + 1], k / n), km: km + (d * k) / n });
    km += d;
  }
  const suites = (dans) => {
    const L = [];
    let s = null;
    P.forEach((p) => { if (dans(p)) { if (!s) s = { a: p.km, b: p.km }; s.b = p.km; } else if (s) { L.push(s); s = null; } });
    if (s) L.push(s);
    return L;
  };
  const boite = P.reduce((b, p) => [Math.min(b[0], p.lon), Math.min(b[1], p.lat), Math.max(b[2], p.lon), Math.max(b[3], p.lat)], [180, 90, -180, -90]);
  const Z = [];
  for (const z of zones) {
    if (!z.b || !z.g || z.b[2] < boite[0] || z.b[0] > boite[2] || z.b[3] < boite[1] || z.b[1] > boite[3]) continue;
    const { floor, ceil } = zoneBand(z, groundFt, qnh);
    const bas = Math.max(0, (floor - groundFt) * 0.3048);
    if (bas >= maxM) continue;
    const acc = access(z, profile);
    if (acc.level === ACCESS.FREE) continue;
    for (const s of suites((p) => inZone(z, p.lat, p.lon))) Z.push({ z, acc, teinte: zoneColor(z, acc.level), ...s, bas, haut: Math.min(maxM * 2, (ceil - groundFt) * 0.3048) });
  }
  const A = [];
  for (const ap of airports) {
    const c = { lat: ap.p[1], lon: ap.p[0] };
    if (Math.abs(c.lat - (boite[1] + boite[3]) / 2) > (boite[3] - boite[1]) / 2 + 0.05 || Math.abs(c.lon - (boite[0] + boite[2]) / 2) > (boite[2] - boite[0]) / 2 + 0.07) continue;
    for (const s of suites((p) => distanceKm(p, c) <= airportRadiusKm(ap))) A.push({ ap, ...s });
  }
  return { km, zones: Z.sort((x, y) => y.acc.level - x.acc.level || x.bas - y.bas), apts: A };
}

const TEINTE = { jour: ['#1B5489', '#B66A00', '#C7352B'], nuit: ['#8FC0F0', '#F0AE4A', '#FF8A7E'], soleil: ['#003F8A', '#8A4B00', '#A80F0A'] };

// o : { ev (évaluation), points, R (rencontres), W, cruiseM, unite, limite, palette, C (12 teintes du ciel, css) }
export function coupeNav({ ev, R, W, cruiseM, unite = 'm', limite, palette = 'jour', C }) {
  const H = 122;
  const Y0 = 102; // le sol
  const maxM = Math.max(1000, cruiseM * 1.55);
  const Y = (m) => Y0 - (Math.min(m, maxM * 1.04) / maxM) * 98;
  const x0 = 26;
  const X = (km) => x0 + (km / Math.max(0.1, R.km)) * (W - 2 * x0);
  const T = TEINTE[palette] || TEINTE.jour;
  const nuit = palette === 'nuit';
  const P = [`<rect width="${W}" height="${H}" fill="${C[5]}"/>`, ...[[46, 6], [70, 7], [88, 9]].map(([y, k], i) => `<path d="${couche(y, i + 2, W, H, 3)}" fill="${C[k]}"/>`)];
  const S = [];
  const E = [];
  // Zones : hachures, plancher marqué
  const uni = new Map();
  for (const q of R.zones) { const k = q.z.id || q.z.n; if (!uni.has(k)) uni.set(k, q); }
  const posees = [];
  for (const q of R.zones) {
    const coul = T[q.teinte];
    const a = q.a <= 0.05 ? 0 : X(q.a);
    const b = q.b >= R.km - 0.05 ? W : X(q.b);
    const y1 = Y(q.haut);
    const y0 = q.bas <= 0 ? Y0 + 4 : Y(q.bas);
    if (b - a < 1.5 || y0 - y1 < 1) continue;
    P.push(`<rect x="${f1(a)}" y="${f1(y1)}" width="${f1(b - a)}" height="${f1(y0 - y1)}" fill="url(#zh${q.teinte})"/>`);
    if (q.bas > 0) P.push(`<path d="M${f1(a)} ${f1(y0)}H${f1(b)}" stroke="${coul}" stroke-width="1.7"/>`);
    if (a > 0) P.push(`<path d="M${f1(a)} ${f1(y1)}V${f1(y0)}" stroke="${coul}" stroke-width="1.4"/>`);
    if (b < W) P.push(`<path d="M${f1(b)} ${f1(y1)}V${f1(y0)}" stroke="${coul}" stroke-width="1.4"/>`);
    if (uni.get(q.z.id || q.z.n) !== q) continue;
    // Le nom, dans la partie libre de sa zone, sans toucher une autre étiquette
    const t = `${nomZone(q.z.n)}, ${q.bas <= 0 || isSurface(q.z.lo) ? 'dès le sol' : `dès ${hauteurZone(q.bas, unite)}`}`;
    const l = t.length * 5.9 + 14;
    const xs = Math.min(W - l - 8, Math.max(8, a > 0 ? a + 5 : 12));
    const ys = [Math.max(4, y1 + 5), 24, 44].find((y) => !posees.some(([c, d, e, g]) => xs < e && xs + l > c && y < g && y + 18 > d));
    if (posees.length < 3 && ys != null && ys + 14 < (q.bas <= 0 ? Y0 - 20 : y0 + 12)) { posees.push([xs, ys, xs + l, ys + 18]); E.push(`<span class="cz" style="left:${f1(xs)}px;top:${f1(ys)}px;max-width:${f1(W - xs - 8)}px;color:${T[q.teinte]}">${esc(t)}</span>`); }
  }
  // Aérodromes : le volume de leur circuit, ouvert en haut pour les largages de parachutistes
  for (const q of R.apts) {
    const a = X(q.a);
    const b = Math.max(a + 10, X(q.b));
    const y = q.ap.sk ? -10 : Y(APT.aboveM);
    P.push(`<path d="M${f1(a)} ${Y0 + 4}V${f1(y + 8)}a8 8 0 0 1 8 -8H${f1(b - 8)}a8 8 0 0 1 8 8V${Y0 + 4}Z" fill="#F2A20C" fill-opacity=".26" stroke="${T[1]}" stroke-width="1.6" stroke-dasharray="5 3"/>`);
    const nom = q.ap.icao || q.ap.n.split(/[\s-]/)[0].slice(0, 9);
    if (b - a > nom.length * 7) E.push(`<span class="ca" style="left:${f1((a + b) / 2)}px">${esc(nom)}</span>`);
  }
  P.push(haies(W, Y0 - 3, nuit ? '#1D3A40' : palette === 'soleil' ? '#9DB4AF' : '#4F8088'), `<path d="${couche(Y0 + 4, 9, W, H, 2)}" fill="${nuit ? '#12282E' : palette === 'soleil' ? '#4A6A66' : '#21505A'}"/>`);
  // Le vol : montée, croisière, descente ; un point à chaque changement de cap
  const yc = Y(cruiseM);
  const dm = Math.min(R.km * 0.18, 3);
  const vol = `M${f1(X(0))} ${Y0}C${f1(X(dm * 0.27))} ${f1(Y(cruiseM * 0.2))} ${f1(X(dm * 0.53))} ${f1(yc)} ${f1(X(dm))} ${f1(yc)}H${f1(X(R.km - dm))}C${f1(X(R.km - dm * 0.53))} ${f1(yc)} ${f1(X(R.km - dm * 0.27))} ${f1(Y(cruiseM * 0.14))} ${f1(X(R.km))} ${Y0}`;
  let km = 0;
  const bornes = [0];
  ev.legs.forEach((l) => { km += l.d; bornes.push(km); });
  const PT = bornes.slice(1, -1);
  P.push(PT.map((k) => `<path d="M${f1(X(k))} ${f1(yc)}V${Y0 + 3}" stroke="${nuit ? '#EDF2F8' : '#0C1D33'}" stroke-width="1.2" stroke-dasharray="2 3" opacity=".6"/>`).join(''));
  P.push(`<path d="${vol}" fill="none" stroke="${nuit ? '#0B1626' : '#fff'}" stroke-width="7" stroke-linecap="round"/><path d="${vol}" fill="none" stroke="#FF6B17" stroke-width="3.6" stroke-linecap="round"/>`);
  PT.forEach((k, i) => { P.push(`<circle cx="${f1(X(k))}" cy="${f1(yc)}" r="9" fill="#fff" stroke="#FF6B17" stroke-width="2.6"/>`); S.push(`<span class="cp" style="left:${f1(X(k))}px;top:${f1(yc)}px">${i + 2}</span>`); });
  // Le vent de chaque branche, par rapport à la route : vers la gauche, il est de face
  ev.legs.forEach((l, i) => {
    const w = l.wind;
    const [a, b] = [X(bornes[i]) + (i ? 9 : 14), X(bornes[i + 1]) - (i < ev.legs.length - 1 ? 9 : 14)];
    if (!w || b - a < 24) return;
    S.push(`<span class="cv" style="left:${f1((a + b) / 2)}px;top:${f1(yc - 17)}px">${flecheSvg(w.speed, 90 + w.dir - l.course, limite, { t: 23, e: 1.08, rond: true })}</span>`);
  });
  const hc = fmtHeight(cruiseM, unite);
  S.push(`<span class="ch" style="top:${f1(yc - 21)}px">${esc(hc)}</span>`);
  // Sous la coupe : temps et vitesse sol de chaque branche, quand elle est assez large pour les porter
  const br = ev.legs.map((l, i) => { const w = X(bornes[i + 1]) - X(bornes[i]); return { x: X(bornes[i]), w, i }; });
  const defs = `<defs>${[0, 1, 2].map((n) => `<pattern id="zh${n}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${T[n]}" fill-opacity=".07"/><path d="M0 0V7" stroke="${T[n]}" stroke-width="1.6" opacity=".42"/></pattern>`).join('')}</defs>`;
  return { html: `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Coupe de la route à ${hc} au-dessus du terrain${uni.size ? ` ; zones rencontrées : ${[...uni.values()].map((q) => nomZone(q.z.n)).join(', ')}` : ''}`)}">${defs}${P.join('')}</svg>${E.join('')}${S.join('')}`, branches: br };
}
