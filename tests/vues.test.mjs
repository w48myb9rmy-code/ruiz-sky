// Nouveau dessin (v1.8.0) : formes, ciel, ruban des heures, scènes, route vue de côté, carte en petit, fichiers gardés hors ligne
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { courbe, bande, couche, nuage, averse, manche, haies, ordonnee, champ, contour } from '../js/formes.js';
import { ciel, voiler, heureCiel, filDuCiel, encreSur, luminance, css, LEVER_TYPE, COUCHER_TYPE, flecheSvg, ventDe } from '../js/teintes.js';
import { reperes, barres, rubanHtml, NOMS } from '../js/ruban.js';
import { sceneSvg, decorSvg, lignes, HAUTEURS, NOMS_H } from '../js/scene.js';
import { sceneJour } from '../js/scenejour.js';
import { rencontres, coupeNav } from '../js/coupenav.js';
import { cadrage, ecran } from '../js/apercu.js';
import { lire, placeTuile, pointGlobe, nomLieu, noms } from '../js/tuiles.js';
import { nomZone, hauteurZone, airportName, analyse } from '../js/airspace.js';
import { coupeAir, cielFaits, fraicheur } from '../js/prevision.js';
import { phraseVerdict, phraseSuivante, phraseVent, jourCourt, meilleureHeure, vitesse } from '../js/phrases.js';
import { evaluateRoute, DEFAULT_MACHINE, distanceKm } from '../js/nav.js';
import { PRESETS } from '../js/verdict.js';
import { MODELS } from '../js/config.js';

const RACINE = new URL('../', import.meta.url);
const fichier = (f) => readFileSync(new URL(f, RACINE), 'utf8');
const sain = (h, quoi = '') => { assert.ok(!/NaN|undefined|Infinity|null(?![a-z])/.test(h), `${quoi} : ${(h.match(/.{30}(NaN|undefined|Infinity|null).{20}/) || [''])[0]}`); return h; };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const contraste = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const nu = (h) => h.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/[\s\u00a0\u202f]+/g, ' ').trim();

// ------------------------------------------------------------------ formes
test('courbe : passe par tous les points, sans jamais inventer une pointe au-dessus ou au-dessous', () => {
  const P = [[0, 50], [10, 12], [20, 12], [30, 80], [40, 79], [50, 5]];
  const d = courbe(P);
  const N = d.match(/-?[\d.]+/g).map(Number);
  // M x y, puis C : deux poignées et le point d'arrivée
  assert.deepEqual(N.slice(0, 2), P[0]);
  P.slice(1).forEach((p, i) => {
    const [, c1, , c2, x, y] = N.slice(2 + i * 6, 8 + i * 6);
    assert.deepEqual([x, y], p);
    const [bas, haut] = [Math.min(P[i][1], p[1]), Math.max(P[i][1], p[1])];
    assert.ok(c1 >= bas - 0.1 && c1 <= haut + 0.1 && c2 >= bas - 0.1 && c2 <= haut + 0.1, 'les poignées restent entre les deux points');
  });
  assert.equal(courbe([]), '');
  assert.equal(courbe([[1, 2]]), 'M1 2');
  assert.match(bande(P, P.map(([x, y]) => [x, y + 5])), /^M.*L.*Z$/);
  for (const s of [couche(100, 2, 390, 200), nuage(50, 60, 1.4), averse(40, 20, 10, 90, 3), haies(1400, 300, '#123456')]) sain(s);
});

test('manche à air : pend sans vent, à l’horizontale par vent fort, jamais dans l’autre sens', () => {
  // Le bout de la manche : le dernier point du dernier bandeau orange
  const bout = (v) => { const N = manche(v)[0].split('Z').filter(Boolean).pop().match(/-?[\d.]+/g).map(Number); return [(N[2] + N[4]) / 2, (N[3] + N[5]) / 2]; };
  const [x0, y0] = bout(0);
  const [x1, y1] = bout(30);
  assert.ok(y0 > 45 && x0 < 25, `sans vent, elle pend (${x0}, ${y0})`);
  assert.ok(y1 < 15 && x1 > 50, `à 30 km/h, elle est tendue (${x1}, ${y1})`);
  let avant = Infinity;
  for (let v = 0; v <= 30; v += 1) { const y = bout(v)[1]; assert.ok(y <= avant + 1e-6, `${v} km/h`); avant = y; }
});

test('hauteur → place dans le dessin : chaque ligne à sa place, sans croisement', () => {
  const zs = HAUTEURS.m;
  for (const [yb, yh] of [[400, 100], [300, 150], [220, 80]]) {
    const Y = lignes(yb, yh, 20);
    assert.equal(Y[0], yb);
    assert.ok(Math.abs(Y[6] - yh) < 1e-9);
    const f = ordonnee(zs, Y);
    zs.forEach((z, i) => assert.ok(Math.abs(f(z) - Y[i]) < 1e-9));
    for (let i = 1; i < 7; i++) assert.ok(Y[i - 1] - Y[i] >= Math.min(20, (yb - yh) / 6) - 0.01, `lignes ${i - 1} et ${i}`);
    for (let z = 20; z <= 1000; z += 10) assert.ok(f(z) < f(z - 10), 'plus haut dans l’air, plus haut dans le dessin');
  }
  assert.equal(NOMS_H.m.length, zs.length);
  assert.equal(NOMS_H.ft.length, HAUTEURS.ft.length);
});

test('zone de vent : absente sous la limite, présente au-dessus, là où il souffle', () => {
  const xs = [50, 100, 150, 200, 250, 300];
  const ys = [300, 250, 200, 150, 100];
  const boite = [0, 60, 350, 320];
  const calme = champ(() => 15, xs, ys, boite);
  assert.equal(contour(calme, 25), '');
  // Vent fort en haut à droite seulement
  const F = champ((i, r) => (i >= 3 && r >= 3 ? 40 : 10), xs, ys, boite);
  const d = contour(F, 25);
  assert.ok(d);
  const N = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.ok(Math.min(...N.map((p) => p[0])) > 140, 'rien à gauche, où il fait 10 km/h');
  assert.ok(Math.max(...N.map((p) => p[1])) < 205, 'rien en bas');
  // Une donnée absente ne fabrique pas de vent
  assert.equal(contour(champ(() => null, xs, ys, boite), 5), '');
});

// ------------------------------------------------------------------ ciel
test('ciel : les couleurs suivent le vrai lever et le vrai coucher, en décembre comme en juin', () => {
  const dec = { lever: 8 + 38 / 60, coucher: 17 + 18 / 60 };
  const juin = { lever: LEVER_TYPE, coucher: COUCHER_TYPE };
  // Une demi-heure avant le coucher : les mêmes teintes, quel que soit le mois
  const [a, b] = [ciel(dec.coucher - 0.5, dec), ciel(juin.coucher - 0.5, juin)];
  a.forEach((c, i) => assert.equal(css(c), css(b[i])));
  assert.equal(css(ciel(3, dec)[0]), css(ciel(1, juin)[0]), 'la nuit est la nuit');
  assert.ok(luminance(ciel(13, dec)[6]) > 0.5 && luminance(ciel(2, dec)[6]) < 0.12);
  // L'heure « type » avance toujours
  let avant = -Infinity;
  for (let h = 0; h <= 24; h += 0.25) { const t = heureCiel(h, dec.lever, dec.coucher); assert.ok(t > avant); avant = t; }
  // Sans heures de soleil : l'heure telle quelle, jamais une erreur
  assert.equal(heureCiel(12, null, undefined), 12);
  assert.equal(ciel(12, {}).length, 12);
  // Ciel couvert : éteint, sans devenir noir ; dégagé : inchangé
  const c = ciel(13, juin);
  assert.equal(voiler(c, 30), c);
  assert.ok(Math.abs(luminance(voiler(c, 100)[2]) - luminance(c[2])) < 0.1);
});

test('ciel : tout ce qui est écrit dessus se lit, à toute heure et dans tous les thèmes', () => {
  for (const jour of [{ lever: 8.6, coucher: 17.3 }, { lever: 6.2, coucher: 21.8 }]) {
    for (const theme of [undefined, 'sun']) {
      for (let h = 0; h < 24; h += 0.25) {
        for (const [i, c] of ciel(h, { ...jour, theme }).entries()) assert.ok(contraste(c, rgb(encreSur(c))) >= 4, `${h} h, couche ${i}`);
      }
    }
  }
  for (const [, c] of filDuCiel(3, 6, 22, { lever: 8.6, coucher: 17.3 })) assert.match(c, /^#[0-9A-F]{6}$/);
});

test('vent en toutes lettres et flèche : calme sous 1 km/h, direction inconnue sans invention', () => {
  assert.equal(ventDe(270, 12), 'vent d’ouest');
  assert.equal(ventDe(359, 12), 'vent de nord');
  assert.equal(ventDe(270, 0.4), 'vent calme');
  assert.equal(ventDe(null, 12), 'direction variable');
  assert.match(flecheSvg(0.5, 270, 25), /<circle/);
  assert.match(flecheSvg(20, null, 25), /<circle/);
  assert.match(sain(flecheSvg(20, 270, 25)), /var\(--f4\)/);
});

// ------------------------------------------------------------------ ruban des heures
test('ruban : une barre par heure, un repère lisible, l’heure et le verdict pour le lecteur d’écran', () => {
  const T = (n, h0 = 7) => Array.from({ length: n }, (_, i) => `2026-12-24T${String(h0 + i).padStart(2, '0')}:00`);
  assert.deepEqual(reperes(T(8)).map((r) => r.mi), Array(8).fill(false), 'huit heures : toutes écrites');
  assert.ok(reperes(T(11)).filter((r) => !r.mi).every((r) => r.h % 2 === 0));
  assert.ok(reperes(T(17)).filter((r) => !r.mi).every((r) => r.h % 3 === 0));
  const etats = T(4).map((t, i) => ({ t, level: [0, 1, 2, null][i], passe: i === 0 }));
  assert.equal(barres(etats), '<i class="n0 passe"></i><i class="n1"></i><i class="n2"></i><i class="nx"></i>');
  const h = sain(rubanHtml({ etats, sel: 1, nom: 'Heure <x>' }));
  assert.match(h, /max="3" step="1" value="1" aria-label="Heure &lt;x&gt;" aria-valuetext="8 h, limite"/);
  assert.equal((h.match(/<i /g) || []).length, 4);
  assert.match(rubanHtml({ etats, sel: 3 }), /aria-valuetext="10 h, verdict inconnu"/);
  assert.equal(NOMS.length, 4);
  sain(rubanHtml({ etats: [], sel: -1 }));
});

// ------------------------------------------------------------------ scènes
const NIV = (f = 1) => HAUTEURS.m.map((z, i) => ({ kmh: (8 + i * 4) * f, dir: 250, texte: String(Math.round((8 + i * 4) * f)), fort: (8 + i * 4) * f > 25 }));
const heure = (o = {}) => sceneSvg({ W: 393, H: 560, haut: 210, C: ciel(12, {}), niveaux: NIV(), limite: 25, sol: { kmh: 8, dir: 250 }, soleil: { t: 0.5, haut: 60 }, ...o });

test('ciel de l’heure : chaque hauteur porte son vent, dans toutes les situations', () => {
  const s = heure();
  sain(s.svg + s.niveaux + s.plafonds);
  assert.equal((s.niveaux.match(/class="nv/g) || []).length, 7);
  assert.equal((s.niveaux.match(/class="nv fort"/g) || []).length, 2, '28 et 32 km/h dépassent 25');
  assert.equal(nu(s.niveaux), 'sol 8 100 m 12 200 m 16 300 m 20 500 m 24 750 m 28 1 000 m 32');
  // Le vent vient de l'ouest : manche à air et filets vont vers la droite ; d'est, vers la gauche
  assert.equal(s.sens, 1);
  assert.match(s.svg, /class="filet est"/);
  const est = heure({ sol: { kmh: 8, dir: 90 }, niveaux: NIV().map((v) => ({ ...v, dir: 90 })) });
  assert.equal(est.sens, -1);
  assert.match(est.svg, /class="filet ouest"/);
  // Hauteurs sans donnée : un tiret, jamais un chiffre
  const trous = heure({ niveaux: NIV().map((v, i) => (i > 3 ? null : v)) });
  assert.equal((trous.niveaux.match(/<b>—<\/b>/g) || []).length, 3);
  sain(trous.svg + trous.niveaux);
  // Nuit, pluie, brume, nuages bas, phare, planchers, pieds, petit écran, plein soleil
  for (const o of [{ soleil: { t: -0.2, haut: 30 }, C: ciel(3, {}) }, { ciel: { bas: 90, base: 300, pluie: 1.4, couvert: 95 } }, { ciel: { brume: true } }, { ciel: { bas: 40, base: 2600, pluie: 0 } }, { phare: true },
    { unite: 'ft' }, { W: 320, H: 380, haut: 150 }, { W: 852, H: 300, haut: 60, larg: 200 }, { C: ciel(12, { theme: 'sun' }) }, { sol: { kmh: null, dir: null } }, { soleil: null }]) { const q = heure(o); sain(q.svg + q.niveaux, JSON.stringify(o).slice(0, 80)); }
  const plaf = heure({ plafonds: [{ m: 450, texte: 'TMA <X> dès 450 m sol', non: true }] });
  assert.match(plaf.plafonds, /class="plaf non"[^>]*>TMA &lt;X&gt; dès 450 m sol</);
  // Le plancher de 450 m est dessiné entre les lignes de 300 et de 500 m
  const y = Number(plaf.plafonds.match(/top:([\d.]+)px/)[1]) + 20;
  assert.ok(y < plaf.Y[3] && y > plaf.Y[4]);
  sain(decorSvg({ W: 390, H: 800, C: ciel(9, {}) }));
});

const JOURNEE = (n = 11) => Array.from({ length: n }, (_, i) => ({ h: 8 + i, passe: i < 2, bas: i === 6 ? 70 : 10, base: 400, pluie: i === 7 ? 0.8 : 0, vents: HAUTEURS.m.map((z, b) => ({ kmh: 6 + b * 2 + (i >= 6 ? b * 3 : 0), dir: 240 })) }));
const jour = (o = {}) => sceneJour({ J: JOURNEE(), sel: 3, W: 900, H: 520, haut: 150, x0: 40, x1: 860, limite: 25, textes: HAUTEURS.m.map((_, i) => ({ texte: String(i), fort: false })), lever: 8.6, coucher: 17.3, cle: JSON.stringify(o), ...o });

test('journée entière : une manche à air par heure, la zone au-delà de ta limite seulement si elle existe', () => {
  const s = jour();
  sain(s.svg + s.niveaux + s.etiquettes);
  assert.equal((s.svg.match(/fill="#7A2E08"/g) || []).length, 11);
  assert.equal((s.svg.match(/ opacity="\.5"/g) || []).length, 2, 'les heures passées sont pâles');
  assert.match(s.svg, /fill="#F4B76E"/);
  assert.doesNotMatch(jour({ limite: 60 }).svg, /fill="#F4B76E"/);
  assert.equal((s.niveaux.match(/class="nv/g) || []).length, 6, 'le vent au sol est écrit sous le ruban');
  // Les chiffres de l'heure et l'aile restent dans le dessin, où que soit l'heure
  for (const W of [560, 700, 900, 1300]) {
    for (let sel = 0; sel < 11; sel++) {
      const q = jour({ sel, W, x1: W - 40, plafonds: [{ m: 450, texte: 'TMA Royan dès 450 m sol', non: true }] });
      sain(q.svg + q.niveaux + q.etiquettes);
      assert.ok(q.gauche ? q.x - 136 >= 0 : q.x + 136 <= W, `chiffres, ${W} px, rang ${sel}`);
      assert.ok(q.aile.x >= -30 && q.aile.x + 128 <= W + 30, `aile, ${W} px, rang ${sel} : ${q.aile.x}`);
    }
  }
  for (const o of [{ lever: null, coucher: null }, { theme: 'sun' }, { unite: 'ft' }, { sol: 40, H: 300, haut: 60 }, { J: JOURNEE().map((q) => ({ ...q, vents: q.vents.map(() => null) })) }, { J: JOURNEE(1), sel: 0 }]) { const q = jour(o); sain(q.svg + q.niveaux + q.etiquettes, JSON.stringify(o).slice(0, 60)); }
});

// ------------------------------------------------------------------ route vue de côté
const KM = 180 / (Math.PI * 6371);
const A = { lat: 45.745, lon: -1.125 };
const nord = (km) => ({ lat: A.lat + km * KM, lon: A.lon });
const carre = (id, n, a, b, lo, hi, t = 4, c = 3) => ({ id, n, t, c, lo, hi, b: [A.lon - 0.1, A.lat + a * KM, A.lon + 0.1, A.lat + b * KM], g: [[A.lon - 0.1, A.lat + a * KM, A.lon + 0.1, A.lat + a * KM, A.lon + 0.1, A.lat + b * KM, A.lon - 0.1, A.lat + b * KM, A.lon - 0.1, A.lat + a * KM]] });

test('route vue de côté : zones et aérodromes au bon endroit, vent de chaque branche', () => {
  const zones = [carre('ctr', 'CTR ESSAI', 6, 10, [0, 1, 0], [1500, 1, 1]), carre('tma', 'TMA HAUTE', 0, 20, [6000, 1, 1], [9000, 1, 1]), carre('loin', 'R 99', 30, 40, [0, 1, 0], [3000, 1, 1], 1)];
  const airports = [{ n: 'ROYAN MEDIS', icao: 'LFCY', t: 2, p: [A.lon, nord(14).lat], rw: ['10'] }];
  const pts = [A, nord(18), A];
  const R = rencontres(pts, { zones, airports, profile: {}, maxM: 1000 });
  assert.ok(Math.abs(R.km - 36) < 0.05);
  const ctr = R.zones.filter((q) => q.z.id === 'ctr');
  assert.equal(ctr.length, 2, 'traversée à l’aller et au retour');
  assert.ok(Math.abs(ctr[0].a - 6) < 0.5 && Math.abs(ctr[0].b - 10) < 0.5, `${ctr[0].a} à ${ctr[0].b}`);
  assert.ok(Math.abs(ctr[1].a - 26) < 0.5);
  assert.ok(!R.zones.some((q) => q.z.id === 'tma'), 'plancher à 1 800 m : hors du dessin');
  assert.ok(!R.zones.some((q) => q.z.id === 'loin'));
  assert.ok(R.apts.length >= 1 && R.apts.every((q) => q.ap.icao === 'LFCY'));
  const ev = evaluateRoute(pts, { machine: { ...DEFAULT_MACHINE }, depMs: Date.parse('2026-11-28T13:00:00Z'), isoAt: () => '2026-11-28T14:00', winds: () => [{ speed: 15, dir: 0, src: 'AROME' }] });
  for (const palette of ['jour', 'nuit', 'soleil']) {
    const c = coupeNav({ ev, R, W: 353, cruiseM: 300, limite: 25, palette, C: ciel(14, {}).map(css) });
    sain(c.html, palette);
    assert.equal((c.html.match(/class="cv"/g) || []).length, 2);
    assert.match(nu(c.html), /CTR Essai, dès le sol/);
    assert.match(nu(c.html), /300 m/);
    assert.equal(c.branches.length, 2);
  }
  // Vent du nord, route au nord : il est de face, la flèche va vers la gauche ; au retour, vers la droite
  const h = coupeNav({ ev, R, W: 353, cruiseM: 300, limite: 25, C: ciel(14, {}).map(css) }).html;
  const pointes = [...h.matchAll(/class="cv"[^>]*>.*?<path d="M([^"]+)Z"/g)].map((m) => Number(m[1].split('L')[3].split(' ')[0]));
  assert.ok(pointes[0] < -5 && pointes[1] > 5, pointes.join());
  // Sans vent connu : pas de flèche inventée
  const sans = evaluateRoute(pts, { machine: { ...DEFAULT_MACHINE }, depMs: Date.parse('2026-11-28T13:00:00Z'), isoAt: () => '2026-11-28T14:00', winds: () => [] });
  assert.doesNotMatch(sain(coupeNav({ ev: sans, R, W: 353, cruiseM: 300, C: ciel(14, {}).map(css) }).html), /class="cv"/);
});

test('carte en petit : tout tient dans le cadre, sans zoomer à l’excès', () => {
  for (const P of [[A, nord(18)], [A, { lat: 45.6, lon: -0.9 }, { lat: 45.9, lon: -1.3 }], [A]]) {
    for (const [W, H] of [[393, 220], [900, 300], [300, 300]]) {
      const v = cadrage(P, W, H, { cotes: 40, haut: 30, bas: 50 });
      assert.ok(v.zm <= 11.5 + 1e-9);
      for (const p of P) { const [x, y] = ecran(v, p, W, H); assert.ok(x >= 39.9 && x <= W - 39.9 && y >= 29.9 && y <= H - 49.9, `${x}, ${y} dans ${W} × ${H}`); }
    }
  }
});

// ------------------------------------------------------------------ fond de carte
test('tuiles : lecture du format vectoriel, noms de lieux, aller-retour avec les coordonnées', () => {
  // Une tuile minuscule, écrite à la main : une couche, un point nommé, une ligne
  const vi = (n) => { const o = []; do { o.push((n % 128) + (n >= 128 ? 128 : 0)); n = Math.floor(n / 128); } while (n > 0); return o; };
  const zz = (n) => (n < 0 ? -2 * n - 1 : 2 * n);
  const bloc = (n, b) => [...vi(n * 8 + 2), ...vi(b.length), ...b];
  const nb = (n, v) => [...vi(n * 8), ...vi(v)];
  const txt = (t) => [...new TextEncoder().encode(t)];
  const point = [...nb(3, 1), ...bloc(2, [0, 0]), ...bloc(4, [...vi(9), ...vi(zz(100)), ...vi(zz(-20))])];
  const ligne = [...nb(3, 2), ...bloc(4, [...vi(9), ...vi(zz(5)), ...vi(zz(5)), ...vi(2 * 8 + 2), ...vi(zz(10)), ...vi(zz(0)), ...vi(zz(-3)), ...vi(zz(7))])];
  const couche1 = [...bloc(1, txt('essai')), ...bloc(2, point), ...bloc(2, ligne), ...bloc(3, txt('nom')), ...bloc(4, bloc(1, txt('LA PALMYRE'))), ...nb(5, 4096), ...nb(15, 2)];
  const T = lire(Uint8Array.from(bloc(3, couche1)).buffer);
  assert.deepEqual(Object.keys(T.couches), ['essai']);
  const [p, l] = T.couches.essai.objets;
  assert.deepEqual(p.a, { nom: 'LA PALMYRE' });
  const vu = [];
  T.trace(p.g, (x, y) => vu.push([x, y]), () => {}, () => {});
  T.trace(l.g, (x, y) => vu.push([x, y]), (x, y) => vu.push([x, y]), () => {});
  assert.deepEqual(vu, [[100, -20], [5, 5], [15, 5], [12, 12]]);
  assert.deepEqual(lire(new ArrayBuffer(0)).couches, {});
  assert.deepEqual(Object.keys(lire(Uint8Array.from(bloc(3, couche1)).buffer, () => false).couches), []);
  assert.ok(Array.isArray(noms(T)));
  for (const z of [0, 8, 14]) { const [x, y] = placeTuile(45.745, -1.125, z); const g = pointGlobe(x, y, z); const [la, lo] = Array.isArray(g) ? g : [g.lat, g.lng ?? g.lon]; assert.ok(Math.abs(la - 45.745) < 1e-9 && Math.abs(lo + 1.125) < 1e-9); }
  assert.equal(nomLieu('LA TREMBLADE'), 'La Tremblade');
});

// ------------------------------------------------------------------ noms et hauteurs
test('noms des zones et des aérodromes : écrits comme on les dit', () => {
  for (const [a, b] of [['TMA ROCHEFORT', 'TMA Rochefort'], ['SAINT PIERRE D OLERON', 'Saint Pierre d\'Oleron'], ['LES SABLES D OLONNE', 'Les Sables d\'Olonne'], ['CTR LA ROCHELLE', 'CTR La Rochelle'], ['NANTES APP', 'Nantes APP'], ['LE TOUQUET ELIZABETH II', 'Le Touquet Elizabeth II'], ['MARENNES', 'Marennes']]) assert.equal(nomZone(a), b);
  assert.equal(airportName({ n: 'ROYAN MEDIS', icao: 'LFCY' }), 'Royan Medis (LFCY)');
});

test('hauteur d’une zone : un plancher s’arrondit vers le bas, un plafond vers le haut, dans l’unité choisie', () => {
  const t = (...a) => hauteurZone(...a).replace(/\u00a0/g, ' ');
  assert.equal(t(457.2, 'm'), '450 m');
  assert.equal(t(457.2, 'm', true), '460 m');
  assert.equal(t(457.2, 'ft'), '1 500 ft');
  assert.equal(t(457.2, 'ft', true), '1 500 ft');
  assert.equal(t(300 * 3.28083989501312 * 0.3048, 'm'), '300 m', 'pas « 290 m » à cause d’une virgule de calcul');
  assert.equal(t(1005.9, 'm'), '1 000 m');
  assert.equal(t(1200, 'ft'), '3 900 ft');
  assert.equal(t(1200, 'ft', true), '3 950 ft');
});

test('coupe de l’espace aérien : dessinée dans l’unité choisie, vide quand le terrain est dans une zone interdite', () => {
  const zones = [carre('r', 'R ESSAI', -5, 5, [1500, 1, 1], [5000, 1, 1], 1), carre('ctr', 'CTR ESSAI', 6, 10, [0, 1, 0], [1500, 1, 1])];
  const an = analyse(zones, A, { groundFt: 0, profile: {} });
  const C = ciel(12, {});
  const m = sain(coupeAir({ an, W: 353, C, nom: 'Arvert' }));
  assert.match(nu(m), /R Essai, dès 450 m sol/);
  assert.match(nu(m), /toi, \d+ m/);
  const ft = nu(sain(coupeAir({ an, W: 353, C, nom: 'Arvert', unite: 'ft' })));
  assert.match(ft, /R Essai, dès 1 500 ft sol/);
  assert.match(ft, /toi, [\d ]+ ft/);
  assert.equal(coupeAir({ an: { ...an, blocked: [{}] }, W: 353, C, nom: 'x' }), '');
  assert.equal(coupeAir({ an: null, W: 353, C, nom: 'x' }), '');
});

// ------------------------------------------------------------------ phrases
test('phrases : le verdict dit d’abord ce qui interdit de voler, avec les valeurs du verdict', () => {
  const L = PRESETS.debutant;
  const r = (level, reasons, worst = {}, plus = {}) => ({ level, reasons, worst, ...plus });
  assert.equal(phraseVerdict(null).texte, '');
  assert.equal(phraseVerdict(r(0, []), L).texte, 'Tout est sous tes limites, au sol et en l\'air.');
  const vent = r(2, [{ level: 2, tag: 'gust', text: 'x' }, { level: 2, tag: 'wind', text: 'x' }], { g: { val: 32 }, w: { val: 18 } });
  assert.equal(phraseVerdict(vent, L).texte, 'Rafales 32, vent 18 : trop pour toi.');
  // Une valeur juste au-dessus de la limite s'écrit avec sa décimale : « 20,3 », pas « 20 »
  assert.equal(phraseVerdict(r(2, [{ level: 2, tag: 'gust', text: 'x' }], { g: { val: 20.3 } }), L).texte, 'Rafales 20,3 : trop pour toi.');
  const deux = phraseVerdict(r(2, [...vent.reasons, { level: 2, tag: 'fog', text: 'x' }, { level: 2, tag: 'cape', text: 'x' }], vent.worst), L);
  assert.match(deux.texte, /^Brouillard probable\. Rafales 32/, 'ce qui interdit passe avant le vent');
  assert.equal(deux.reste, 1, 'et le reste est annoncé');
  // Les raisons d'un autre niveau ne sont pas mêlées
  assert.equal(phraseVerdict(r(2, [{ level: 2, tag: 'night', text: 'x' }, { level: 1, tag: 'calm', text: 'x' }]), L).reste, 0);
  // Une raison inconnue garde le début de son texte
  assert.equal(phraseVerdict(r(1, [{ level: 1, tag: 'nouveau', text: 'Une raison neuve. · détail' }]), L).texte, 'Une raison neuve.');
  assert.equal(phraseSuivante({ level: 0 }, { level: 2, reasons: [{ level: 2, tag: 'gust' }] }, 11), 'À 11 h, hors limites : rafales.');
  assert.equal(phraseSuivante({ level: 2 }, { level: 2, reasons: [] }, 11), '');
  assert.equal(vitesse(25.04, 'kmh', 25), '25', 'écart sous 0,05 : pas de fausse précision');
  assert.equal(vitesse(null, 'kmh'), '?');
});

test('phrases : le jour en deux mots, la meilleure heure, l’accord des modèles', () => {
  const J = (bestLevel, ranges) => ({ evals: [1], slots: { bestLevel, ranges } });
  const T = (h) => `2026-12-24T${String(h).padStart(2, '0')}:00`;
  assert.equal(jourCourt(J(0, [{ start: T(8), end: T(10) }])).texte, '8–10 h');
  assert.equal(jourCourt(J(0, [{ start: T(8), end: T(8) }])).texte, 'vers 8 h');
  assert.equal(jourCourt(J(0, [{ start: T(8), end: T(8) }, { start: T(15), end: T(16) }])).texte, '2 créneaux');
  assert.equal(jourCourt(J(2, [])).texte, 'aucun');
  assert.equal(jourCourt({ evals: [1], slots: null }).texte, 'terminé');
  assert.equal(meilleureHeure(J(0, [{ start: T(8), end: T(11) }])), 9);
  assert.equal(meilleureHeure(J(2, [])), null);
  assert.equal(phraseVent(11, { n: 0 }, 'kmh'), 'Pas de donnée à 11 h.');
  assert.match(phraseVent(11, { n: 1, maxW: 12, minW: 12, maxG: 20 }, 'kmh'), /^À 11 h, 12 km\/h et 20 en rafales\. Un seul modèle/);
  assert.match(phraseVent(11, { n: 5, maxW: 14, minW: 12.5, maxG: 22 }, 'kmh'), /Les cinq modèles sont d'accord, à 2 km\/h près\.$/);
  assert.match(phraseVent(11, { n: 4, maxW: 24, minW: 12, maxG: 32 }, 'kmh'), /Les quatre modèles s'écartent de 12 km\/h\.$/);
});

test('fraîcheur : « hier » seulement pour la veille ; plus ancien, le jour et la date, comme dans le bandeau', () => {
  const d = { timezone: 'Europe/Paris', utcOffset: 3600, models: Object.fromEntries(MODELS.map((m) => [m.key, {}])) };
  const a = (telecharge, maintenant) => nu(fraicheur({ d, meta: null, fetchedAt: Date.parse(telecharge), now: Date.parse(maintenant) }).texte);
  assert.equal(a('2026-12-26T20:07:00Z', '2026-12-26T21:07:00Z'), 'Cinq modèles téléchargés à 21 h 07.');
  assert.equal(a('2026-12-25T21:58:00Z', '2026-12-26T21:07:00Z'), 'Cinq modèles téléchargés hier à 22 h 58.');
  assert.equal(a('2026-12-26T22:50:00Z', '2026-12-26T23:10:00Z'), 'Cinq modèles téléchargés hier à 23 h 50.', 'minuit passé, à l’heure du terrain');
  // vu sur le site publié le samedi 26 à 22 h 07 : une prévision du jeudi 24 à 22 h 58 (47 h) était dite « d’hier »
  assert.equal(a('2026-12-24T21:58:00Z', '2026-12-26T21:07:00Z'), 'Cinq modèles téléchargés le jeu. 24 à 22 h 58.');
  assert.equal(a('2026-12-14T07:00:00Z', '2026-12-26T21:07:00Z'), 'Cinq modèles téléchargés le lun. 14 à 8 h.');
  // changement d'heure de mars : un jour de 23 h reste un jour
  assert.equal(nu(fraicheur({ d: { ...d, utcOffset: 7200 }, meta: null, fetchedAt: Date.parse('2027-03-27T20:00:00Z'), now: Date.parse('2027-03-28T20:00:00Z') }).texte), 'Cinq modèles téléchargés hier à 21 h.');
});

// ------------------------------------------------------------------ fichiers
test('hors ligne : chaque module et chaque image de l’appli sont gardés, et existent', () => {
  const SHELL = [...fichier('sw.js').match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
  assert.equal(new Set(SHELL).size, SHELL.length, 'aucun doublon');
  for (const f of SHELL) assert.ok(existsSync(new URL(f, RACINE)), f);
  const modules = readdirSync(new URL('js/', RACINE)).filter((f) => f.endsWith('.js') && f !== 'selftest.js').map((f) => `js/${f}`);
  for (const f of [...modules, ...readdirSync(new URL('img/', RACINE)).map((f) => `img/${f}`)]) assert.ok(SHELL.includes(f), `${f} manque hors ligne`);
  // Tout ce qu'un module importe, tout ce que la page et le style appellent, existe et est gardé
  for (const f of modules) for (const m of fichier(f).matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) { const c = new URL(m[1], new URL(f, RACINE)).href.slice(RACINE.href.length); assert.ok(SHELL.includes(c) || c === 'js/selftest.js', `${f} importe ${c}`); }
  for (const f of ['index.html', 'css/app.css', ...modules]) for (const m of fichier(f).matchAll(/["'(](?:\.\.?\/)?(img\/[\w-]+\.(?:svg|webp))/g)) assert.ok(SHELL.includes(m[1]), `${f} montre ${m[1]}`);
  // Même version partout
  assert.equal(fichier('sw.js').match(/const VERSION = '([^']+)'/)[1], fichier('js/config.js').match(/APP_VERSION = '([^']+)'/)[1]);
});

test('apprendre : les quatre boutons ouvrent la même appli de vidéos, dans le navigateur', () => {
  const page = fichier('index.html'), liens = [...page.matchAll(/<a [^>]*href="(https:\/\/claude\.ai\/[^"]*)"[^>]*>/g)];
  assert.equal(liens.length, 4);
  assert.deepEqual([...new Set(liens.map((m) => m[1]))], ['https://claude.ai/artifact/5Vrvg4i8NiBEz1kSuywrFc']);
  for (const [l] of liens) { assert.match(l, /target="_blank"/); assert.match(l, /rel="noopener"/); }
  for (const id of ['secAppr', 'wgView', 'sheetSettings', 'sheetHelp']) { const d = page.indexOf(`id="${id}"`); assert.ok(d > 0 && page.slice(d, page.indexOf('</section>', page.indexOf('claude.ai/artifact/', d))).includes('claude.ai/artifact/'), id); }
});

test('carte : pastilles des balises et noms des aérodromes, au plus près et sans se couvrir', async () => {
  const { decalerPastilles, cotesAerodromes } = await import('../js/reperes.js');
  const touche = ([a, b, c, d], [e, f, g, i]) => a < g && c > e && b < i && d > f;
  const boite = (p, [dx, dy]) => [p.x + dx - p.w / 2, p.y + dy - 13, p.x + dx + p.w / 2, p.y + dy + 13];
  // Rien à côté : la pastille reste exactement sur le lieu de la mesure
  assert.deepEqual(decalerPastilles([{ x: 100, y: 100, w: 60 }], []), [[0, 0]]);
  // METAR sur son aérodrome : juste au-dessus, le rond reste visible
  const rond = [89, 89, 111, 111];
  const [d] = decalerPastilles([{ x: 100, y: 100, w: 60 }], [rond]);
  assert.deepEqual(d, [0, -24]);
  // Dix balises serrées autour d'une étiquette : aucune ne couvre l'étiquette ni une autre, tant qu'il y a de la place
  const P = Array.from({ length: 6 }, (_, i) => ({ x: 100 + 38 * i, y: 100 + (i % 3) * 21, w: 58 }));
  const pris = [[130, 96, 210, 128]];
  const D = decalerPastilles(P, pris);
  const B = P.map((p, i) => boite(p, D[i]));
  B.forEach((b, i) => { assert.ok(!touche(b, pris[0]), `pastille ${i} sur l'étiquette`); B.forEach((c, j) => { if (j > i) assert.ok(!touche(b, c), `pastilles ${i} et ${j}`); }); });
  D.forEach(([dx, dy]) => assert.ok(Math.hypot(dx, dy) <= 65));
  // Aucune place : elle reste sur le lieu de la mesure plutôt que d'aller loin ; sous l'étiquette du terrain, elle s'efface
  assert.deepEqual(decalerPastilles([{ x: 0, y: 0, w: 60 }], [[-500, -500, 500, 500]]), [[0, 0]]);
  assert.deepEqual(decalerPastilles([{ x: 0, y: 0, w: 60 }], [[-500, -500, 500, 500]], [[-20, -20, 20, 20]]), [null]);
  // Noms d'aérodromes : à droite ; à gauche, dessous ou dessus si un voisin ou le terrain gêne ; sinon effacé, jamais un parachutage
  assert.deepEqual(cotesAerodromes([{ x: 100, y: 100, w: 40 }]), ['d']);
  assert.deepEqual(cotesAerodromes([{ x: 100, y: 100, w: 40 }, { x: 140, y: 100, w: 30 }]), ['g', 'd']);
  const flancs = [{ x: 140, y: 100, w: 0 }, { x: 60, y: 100, w: 0 }];
  assert.deepEqual(cotesAerodromes([{ x: 100, y: 100, w: 40 }, ...flancs]), ['b', 'd', 'd']);
  assert.deepEqual(cotesAerodromes([{ x: 100, y: 100, w: 40 }, ...flancs], [[80, 105, 120, 140]]), ['h', 'd', 'd']);
  assert.deepEqual(cotesAerodromes([{ x: 100, y: 100, w: 40 }, ...flancs], [[80, 60, 120, 140]]), ['', 'd', 'd']);
  assert.deepEqual(cotesAerodromes([{ x: 100, y: 100, w: 40, para: true }, ...flancs], [[80, 60, 120, 140]]), ['d', 'd', 'd']);
});

test('mesures : les distances du radar s’écrivent là où aucune mesure n’est posée ; heures écrites « 8 h 43 »', async () => {
  const { radarPlaces, rayonLibre, radarPoint, radarRayon } = await import('../js/obsui.js');
  const { sunLine, buildColumns } = await import('../js/ui.js');
  const W = 393;
  const R = radarRayon(W);
  const H = R * 2 + 24;
  const loc = { lat: 45.628, lon: -1.0315 };
  const st = (name, d, lat, lon, wind, gust = null) => ({ name, d, lat, lon, wind, gust, dir: 150, ageMin: 5 });
  assert.equal(rayonLibre([], W, H, R), 90, 'vers l’est quand rien ne gêne');
  // Cognac, plein est : les distances passent ailleurs, sans toucher une étiquette
  const L = radarPlaces([st('Cognac/Parvaud', 57, 45.65, -0.31, 7), st('Windbird 1769', 45, 45.25, -0.85, 17, 21), st('MAC17', 14, 45.75, -1.13, 0, 0)], loc, W, H, R, 'kmh');
  const a = rayonLibre(L, W, H, R);
  assert.notEqual(a, 90);
  for (const km of [10, 25, 50]) {
    const [dx, dy] = radarPoint(km, a, R);
    for (const q of L) {
      const [g, d] = [q.x - q.lp / 2 - (q.gauche ? q.ln : 0), q.x + q.lp / 2 + (q.gauche ? 0 : q.ln)];
      assert.ok(W / 2 + dx + 11 < g || W / 2 + dx - 11 > d || Math.abs(H / 2 + dy - q.y) > 20, `${km} km sur ${q.nom}`);
    }
  }
  const x = nu(sunLine({ date: '2026-12-25', sun: { sunrise: '2026-12-25T08:43', sunset: '2026-12-25T17:25' }, win: { start: 493, end: 1075 } }));
  assert.match(x, /lever 8 h 43, coucher 17 h 25/);
  assert.match(x, /jour aéronautique de 8 h 13 à 17 h 55/);
  assert.equal(typeof buildColumns, 'function');
});

test('carte : noms des villes et des mers, à côté de leur point, jamais sur un chiffre de vent s’il y a de la place', async () => {
  const avant = globalThis.document;
  globalThis.document = { ...(avant || {}), createElement: () => ({ getContext: () => ({ font: '', measureText: (x) => ({ width: x.length * 7 }) }) }) };
  try {
    const { placerNoms } = await import('../js/reperes.js');
    const touche = ([a, b, c, d], [e, f, g, i]) => a < g && c > e && b < i && d > f;
    const boite = (q) => [q.gauche, q.haut, q.gauche + q.l, q.haut + q.h];
    const V = { W: 393, H: 600, z: 11 };
    // Une grille de flèches comme au zoom 11 : un pas de 73 px sur 52
    const doux = Array.from({ length: 60 }, (_, i) => { const x = 20 + 73 * (i % 6); const y = 30 + 52 * Math.floor(i / 6); return [x - 11, y - 9, x + 31, y + 9]; });
    const ville = (nom, x, y, rang = 4) => ({ nom, genre: 'ville', rang, angle: 0, x, y });
    for (const y of [160, 170, 180, 186, 200, 210]) {
      for (const x of [120, 150, 180]) {
        for (const q of placerNoms([ville('Breuillet', x, y)], { ...V, doux })) {
          assert.ok(q.net && !doux.some((b) => touche(boite(q), b)), `Breuillet en ${x}, ${y}`);
          const [a, b, c, d] = boite(q);
          const loin = Math.hypot(Math.max(a - x, 0, x - c), Math.max(b - y, 0, y - d));
          assert.ok(loin <= (q.pt ? 23 : 12), `nom à ${loin.toFixed(0)} px de son point (point ${q.pt ? 'visible' : 'caché'})`);
        }
      }
    }
    // La commune et son hameau au même point : la commune seule, même si elle n'a pas trouvé sa place
    assert.deepEqual(placerNoms([ville('Charosson', 200, 200, 6), ville('St-Augustin', 200, 200)], V).map((q) => q.nom), ['St-Augustin']);
    assert.deepEqual(placerNoms([ville('Petit', 200, 200, 6), ville('Un nom de commune bien trop long pour cet écran, vraiment', 200, 200)], V), []);
    // Trop de flèches dessous : une ville moyenne attend un autre zoom ; une grande s'écrit, et le dit pour que les flèches s'effacent
    const serre = Array.from({ length: 400 }, (_, i) => { const x = 10 + 20 * (i % 20); const y = 100 + 10 * Math.floor(i / 20); return [x, y, x + 18, y + 9]; });
    assert.deepEqual(placerNoms([ville('St-Georges-de-Didonne', 200, 200, 3)], { ...V, doux: serre }), []);
    const [lr] = placerNoms([ville('La Rochelle', 200, 200, 2)], { ...V, doux: serre });
    assert.equal(lr.net, false);
    // L'océan glisse entre deux rangées
    const [mer] = placerNoms([{ nom: 'Océan Atlantique', genre: 'eau', rang: 1, angle: 0, x: 190, y: 186 }], { ...V, doux });
    assert.ok(mer.net && !doux.some((b) => touche(boite(mer), b)));
    assert.ok(Math.hypot(mer.gauche + mer.l / 2 - 190, mer.haut + mer.h / 2 - 186) <= 68);
  } finally { globalThis.document = avant; }
});

test('modules : tout ce qui est importé existe, aussi dans l’autocontrôle que l’appli ne charge pas', () => {
  const sources = Object.fromEntries(readdirSync(new URL('js/', RACINE)).filter((f) => f.endsWith('.js')).map((f) => [f, fichier(`js/${f}`)]));
  const exporte = (s) => new Set([...s.matchAll(/^export (?:async )?(?:function\*? |const |let |class )([\w$]+)/gm)].map((m) => m[1]).concat([...s.matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(',').map((x) => x.split(' as ').pop().trim()))));
  for (const [f, s] of Object.entries(sources)) {
    for (const m of s.matchAll(/import \{([^}]*)\} from '\.\/([\w.-]+)'/g)) {
      const la = exporte(sources[m[2]] || '');
      for (const n of m[1].split(',').map((x) => x.split(' as ')[0].trim()).filter(Boolean)) assert.ok(la.has(n), `${f} importe ${n}, absent de ${m[2]}`);
    }
  }
});

test('icônes : chaque symbole appelé existe, chaque symbole dessiné sert', () => {
  const HTML = fichier('index.html');
  const la = new Set([...HTML.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  const code = readdirSync(new URL('js/', RACINE)).filter((f) => f.endsWith('.js')).map((f) => fichier(`js/${f}`)).join('\n');
  const vus = new Set([...HTML.matchAll(/href="#([\w-]+)"/g), ...code.matchAll(/icon\('([\w-]+)'/g), ...code.matchAll(/'((?:i|v)-[\w-]+)'/g), ...code.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1]));
  for (const s of [...vus].filter((x) => /^(i|v)-/.test(x))) assert.ok(la.has(s), `${s} n’est pas dessiné`);
  for (const s of la) assert.ok(vus.has(s) || code.includes(s), `${s} ne sert plus`);
});

test('iPhone un peu ancien : pas d’écriture que Safari 16.3 refuse', () => {
  for (const f of readdirSync(new URL('js/', RACINE)).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(fichier(`js/${f}`), /\(\?<[=!]/, `${f} : « regarder en arrière » dans une expression`);
});

test('distance : la même Terre dans la carte, la route et les tests', () => {
  assert.ok(Math.abs(distanceKm(A, nord(10)) - 10) < 0.01);
  assert.equal(typeof cielFaits, 'function');
});
