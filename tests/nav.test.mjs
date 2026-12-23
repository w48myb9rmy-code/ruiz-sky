// Tests de la préparation de navigation (lot 6)
import test from 'node:test';
import assert from 'node:assert/strict';
import { windTriangle, worstWind, bearing, distanceKm, evaluateRoute, airspaceAlong, briefingText, routeGpx, normalizeMachine, LEVEL, DEFAULT_MACHINE } from '../js/nav.js';

const KM = 180 / (Math.PI * 6371); // degrés de latitude par km (même Terre que le calcul)
const A = { lat: 45.745, lon: -1.125, name: 'Arvert' };
const north = (km) => ({ lat: A.lat + km * KM, lon: A.lon });
const near = (x, y, eps = 1e-6) => Math.abs(x - y) <= eps;

test('triangle des vitesses', () => {
  let r = windTriangle(0, 40, 0, 0);
  assert.ok(r.ok && near(r.gs, 40) && near(r.heading, 0));
  r = windTriangle(0, 40, 10, 0); // vent de face
  assert.ok(near(r.gs, 30) && near(r.wca, 0) && near(r.head, 10));
  r = windTriangle(0, 40, 10, 180); // vent arrière
  assert.ok(near(r.gs, 50));
  r = windTriangle(0, 40, 20, 90); // vent de droite : on corrige à droite
  assert.ok(near(r.wca, 30, 1e-9) && near(r.heading, 30, 1e-9) && near(r.gs, 40 * Math.cos(Math.PI / 6), 1e-9));
  r = windTriangle(0, 40, 20, 270); // vent de gauche
  assert.ok(near(r.heading, 330, 1e-9));
  r = windTriangle(90, 40, 20, 0); // route est, vent du nord : vient de la gauche
  assert.ok(near(r.heading, 60, 1e-9));
  assert.equal(windTriangle(0, 40, 50, 90).ok, false, 'travers plus fort que la vitesse air');
  assert.equal(windTriangle(0, 40, 45, 0).ok, false, 'vent de face plus fort que la vitesse air');
});

test('route, distance, pire vent', () => {
  const b = north(10);
  assert.ok(Math.abs(distanceKm(A, b) - 10) < 0.01);
  assert.ok(bearing(A, b) < 0.01 || bearing(A, b) > 359.99);
  assert.ok(Math.abs(bearing(b, A) - 180) < 0.01);
  const w = worstWind(0, 40, [{ speed: 10, dir: 180, src: 'a' }, { speed: 15, dir: 0, src: 'b' }, { speed: 30, dir: 90, src: 'c' }]);
  assert.equal(w.w.src, 'b', 'vent de face de 15 : vitesse sol 25 (contre 26,5 pour le travers de 30)');
  assert.equal(worstWind(0, 40, []), null);
});

const base = (o = {}) => ({
  machine: { ...DEFAULT_MACHINE },
  depMs: Date.parse('2026-11-28T13:00:00Z'),
  isoAt: (ms) => new Date(ms + 3600e3).toISOString().slice(0, 13) + ':00', // heure de Paris en hiver
  winds: () => [],
  ...o,
});

test('aller-retour sans vent : temps, carburant, réserve', () => {
  const ev = evaluateRoute([A, north(10), A], base({ winds: () => [{ speed: 0, dir: 0, src: 'calme' }] }));
  assert.equal(ev.legs.length, 2);
  assert.ok(Math.abs(ev.totals.dist - 20) < 0.02);
  assert.ok(Math.abs(ev.totals.min - 30) < 0.1);
  assert.ok(Math.abs(ev.totals.fuel - 2) < 0.01);
  assert.ok(Math.abs(ev.totals.fuelLeft - 10) < 0.01);
  assert.equal(ev.level, LEVEL.OK, JSON.stringify(ev.issues));
});

test('aller-retour avec vent du nord : face à l’aller, arrière au retour', () => {
  const ev = evaluateRoute([A, north(10), A], base({ winds: () => [{ speed: 20, dir: 0, src: 'AROME' }] }));
  assert.ok(Math.abs(ev.legs[0].gs - 20) < 1e-6);
  assert.ok(Math.abs(ev.legs[1].gs - 60) < 1e-6);
  assert.ok(Math.abs(ev.totals.min - 40) < 0.2);
  assert.equal(ev.level, LEVEL.OK);
});

test('demi-tour impossible : vent arrière à l’aller, retour contre le vent', () => {
  const ev = evaluateRoute([A, north(40)], base({ winds: () => [{ speed: 25, dir: 180, src: 'AROME' }] }));
  assert.equal(ev.level, LEVEL.NO);
  assert.ok(ev.issues.some((x) => /retour direct au départ ne garde plus la réserve/.test(x.text)), JSON.stringify(ev.issues));
});

test('vent trop fort pour avancer, vent en l’air au-delà de la limite', () => {
  const ev = evaluateRoute([A, north(5), A], base({ winds: () => [{ speed: 32, dir: 0, src: 'ICON-EU' }], aloftLimit: 25 }));
  assert.equal(ev.level, LEVEL.NO);
  assert.ok(ev.issues.some((x) => /vitesse sol 8 km\/h/.test(x.text)), JSON.stringify(ev.issues.map((x) => x.text)));
  assert.ok(ev.issues.some((x) => /ta limite en l'air 25/.test(x.text)));
  const just = evaluateRoute([A, north(5), A], base({ winds: () => [{ speed: 25.3, dir: 90, src: 'AROME' }], aloftLimit: 25 }));
  assert.ok(just.issues.some((x) => /vent 25,3 km\/h à 300 m/.test(x.text)), 'valeur juste au-dessus de la limite affichée avec une décimale');
});

test('carburant insuffisant, réserve entamée', () => {
  const far = evaluateRoute([A, north(60), A], base({ winds: () => [{ speed: 0, dir: 0, src: 'x' }], machine: { ...DEFAULT_MACHINE, tank: 10 } }));
  assert.ok(far.issues.some((x) => /Carburant insuffisant/.test(x.text)));
  const res = evaluateRoute([A, north(45), A], base({ winds: () => [{ speed: 0, dir: 0, src: 'x' }] })); // 90 km : 2 h 15, 9 L → 3 L restants, réserve 2 L
  assert.equal(res.issues.filter((x) => /Réserve|Carburant/.test(x.text)).length, 0);
  const res2 = evaluateRoute([A, north(48), A], base({ winds: () => [{ speed: 0, dir: 0, src: 'x' }] })); // 96 km : 9,6 L → 2,4 L
  assert.equal(res2.issues.filter((x) => /Réserve|Carburant/.test(x.text)).length, 0);
  const res3 = evaluateRoute([A, north(50), A], base({ winds: () => [{ speed: 0, dir: 0, src: 'x' }] })); // 100 km : 10 L → 2 L = réserve
  const res4 = evaluateRoute([A, north(52), A], base({ winds: () => [{ speed: 0, dir: 0, src: 'x' }] })); // 104 km : 10,4 L → 1,6 L
  assert.ok(res4.issues.some((x) => /Réserve entamée/.test(x.text)), JSON.stringify(res4.issues));
  assert.ok(res3.level >= LEVEL.OK);
});

test('coucher du soleil et nuit aéronautique', () => {
  const dep = Date.parse('2026-11-28T15:30:00Z');
  const sunset = Date.parse('2026-11-28T16:23:00Z');
  const opt = (o) => base({ depMs: dep, sunsetMs: sunset, nightMs: sunset + 30 * 60e3, winds: () => [{ speed: 0, dir: 0, src: 'x' }], ...o });
  const ok = evaluateRoute([A, north(10), A], opt({})); // arrivée 16:00
  assert.ok(!ok.issues.some((x) => /coucher|nuit/.test(x.text)));
  const late = evaluateRoute([A, north(20), A], opt({})); // arrivée 16:30 : après le coucher
  assert.ok(late.issues.some((x) => x.level === LEVEL.CARE && /coucher/.test(x.text)));
  const night = evaluateRoute([A, north(30), A], opt({})); // arrivée 17:00 : nuit
  assert.ok(night.issues.some((x) => x.level === LEVEL.NO && /jour aéronautique/.test(x.text)));
});

test('verdict météo du terrain pendant le vol', () => {
  const verdicts = { '2026-11-28T14:00': 0, '2026-11-28T15:00': 2 };
  const ev = evaluateRoute([A, north(25), A], base({ winds: () => [{ speed: 0, dir: 0, src: 'x' }], verdictAt: (iso) => verdicts[iso] ?? 0 })); // 14 h 00 → 15 h 15 (heure de Paris)
  assert.ok(ev.issues.some((x) => x.level === LEVEL.NO && /15 h/.test(x.text)), JSON.stringify(ev.issues));
});

// Zone carrée (km depuis A)
function square(n, cy, cx, h, lo, hi, t = 6, c = 6) {
  const cos = Math.cos((A.lat * Math.PI) / 180);
  const la = A.lat + cy * KM, lo0 = A.lon + (cx * KM) / cos, dy = h * KM, dx = (h * KM) / cos;
  return { id: n, n, t, c, lo, hi, g: [[lo0 - dx, la - dy, lo0 + dx, la - dy, lo0 + dx, la + dy, lo0 - dx, la + dy, lo0 - dx, la - dy]], b: [lo0 - dx, la - dy, lo0 + dx, la + dy] };
}

test('espaces aériens le long d’une branche', () => {
  const rmz = square('RMZ', 10, 0, 2, [0, 1, 0], [2000, 1, 1]); // traversée par la route vers le nord
  const high = square('CTR haute', 5, 0, 1, [1000, 1, 1], [3000, 1, 1], 4, 3); // plancher 1 000 ft, croisière ~ 1 000 ft
  const side = square('R côté', 5, 1.8, 1.5, [0, 1, 0], [3000, 1, 1], 1, 8); // bord à 300 m de la route
  const free = square('G', 5, 0, 3, [0, 1, 0], [2000, 1, 1], 7, 6);
  const prof = { radio: false };
  const x = airspaceAlong([rmz, high, side, free], A, north(15), { altFt: 984, groundFt: 0, profile: prof });
  const by = Object.fromEntries(x.map((o) => [o.z.n, o]));
  assert.equal(by.RMZ.kind, 'traverse');
  assert.equal(by['CTR haute'].kind, 'dessous');
  assert.equal(by['R côté'].kind, 'frole');
  assert.ok(Math.abs(by['R côté'].km - 0.3) < 0.02);
  assert.ok(!by.G, 'classe G : rien à signaler');
  const ev = evaluateRoute([A, north(15)], base({ winds: () => [{ speed: 0, dir: 0, src: 'x' }], zones: [rmz, high, side], profile: prof }));
  assert.equal(ev.level, LEVEL.NO);
  assert.ok(ev.issues.some((i) => /traverse RMZ — radio obligatoire/.test(i.text)));
  assert.ok(ev.issues.some((i) => /sous CTR haute/.test(i.text)));
  assert.ok(ev.issues.some((i) => /à 300 m de R côté/.test(i.text)));
  // avec radio : la RMZ ne bloque plus
  const ev2 = evaluateRoute([A, north(15)], base({ winds: () => [{ speed: 0, dir: 0, src: 'x' }], zones: [rmz], profile: { radio: true } }));
  assert.ok(!ev2.issues.some((i) => i.level === LEVEL.NO && /RMZ/.test(i.text)));
});

test('briefing, GPX, réglages de la machine', () => {
  const pts = [A, { ...north(10), name: 'Phare <B>' }, A];
  const ev = evaluateRoute(pts, base({ winds: () => [{ speed: 20, dir: 0, src: 'AROME' }] }));
  const txt = briefingText(pts, ev, { title: 'Essai', hhmm: (ms) => new Date(ms).toISOString().slice(11, 16) });
  assert.match(txt, /RUIZ SKY — Essai/);
  assert.match(txt, /1\. Arvert → Phare <B> : route 000°, cap 000°, 10,0 km, vent 20 km\/h du N \(AROME\), vitesse sol 20 km\/h, 30 min, 2,0 L/);
  assert.match(txt, /NOTAM/);
  // vent nul : « vent calme », pas « vent 0 km/h du N »
  const evCalme = evaluateRoute(pts, base({ winds: () => [{ speed: 0, dir: 0, src: 'AROME' }] }));
  const calme = briefingText(pts, evCalme, { title: 'Essai', hhmm: (ms) => new Date(ms).toISOString().slice(11, 16) });
  assert.match(calme, /10,0 km, vent calme \(AROME\), vitesse sol/);
  assert.doesNotMatch(calme, /du N/);
  const gpx = routeGpx(pts, 'Essai & co');
  assert.match(gpx, /<rtept lat="45\.83493/);
  assert.match(gpx, /Phare &lt;B&gt;/);
  assert.match(gpx, /Essai &amp; co/);
  assert.deepEqual(normalizeMachine({ tas: 'abc', burn: 3.5, tank: -2 }), { ...DEFAULT_MACHINE, burn: 3.5 });
});
