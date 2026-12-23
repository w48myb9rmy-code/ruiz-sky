// Tests des espaces aériens (lot 5)
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCESS, access, limitAmslFt, limitText, isSurface, inZone, edgeDistance, bboxDistance, analyse, verdictReasons, heightText, dataAgeDays } from '../js/airspace.js';

const KM = 1 / 111.32; // degrés de latitude par km
const T = { lat: 45.745, lon: -1.125 };
const cosT = Math.cos((T.lat * Math.PI) / 180);

// Carré centré (dLat, dLon en km depuis le terrain), demi-côté h km
function square(cy, cx, h) {
  const la = T.lat + cy * KM;
  const lo = T.lon + (cx * KM) / cosT;
  const dy = h * KM;
  const dx = (h * KM) / cosT;
  const ring = [lo - dx, la - dy, lo + dx, la - dy, lo + dx, la + dy, lo - dx, la + dy, lo - dx, la - dy];
  return { g: [ring], b: [lo - dx, la - dy, lo + dx, la + dy] };
}
const zone = (o) => ({ id: o.n, ...square(o.cy || 0, o.cx || 0, o.h || 5), ...o });

test('limites verticales : sol, mer, niveau de vol, mètres', () => {
  assert.equal(limitAmslFt([2000, 1, 1], 100), 2000);
  assert.equal(limitAmslFt([1500, 1, 0], 100), 1600);
  assert.ok(Math.abs(limitAmslFt([300, 0, 0], 0) - 984.25) < 0.01);
  assert.equal(limitAmslFt([65, 6, 2], 0, 1013.25), 6500);
  assert.equal(limitAmslFt([65, 6, 2], 0, 1003.25), 6230, 'basse pression : le niveau de vol est plus bas');
  assert.equal(limitAmslFt(null), null);
  assert.ok(isSurface([0, 1, 0]));
  assert.ok(!isSurface([0, 1, 1]));
});

test('limites verticales : textes', () => {
  assert.equal(limitText([0, 1, 0]), 'sol');
  assert.equal(limitText([2000, 1, 1]), '2 000 ft (610 m)');
  assert.equal(limitText([1500, 1, 0]), '1 500 ft sol (460 m)');
  assert.equal(limitText([300, 0, 0]), '300 m sol (1 000 ft)');
  assert.equal(limitText([65, 6, 2]), 'FL 065 (≈ 6 500 ft)', 'niveau de vol à trois chiffres, comme sur les cartes');
  assert.equal(limitText([65, 6, 2], { qnh: 1003.25 }), 'FL 065 (≈ 6 250 ft)');
  assert.equal(limitText([115, 6, 2]), 'FL 115 (≈ 11 500 ft)');
  assert.equal(limitText([999, 6, 2]), 'illimité');
});

test('accès sans radio ni transpondeur', () => {
  const P = { radio: false, transponder: false };
  const lv = (z) => access(z, P).level;
  assert.equal(lv({ t: 3, c: 8 }), ACCESS.NO, 'zone interdite');
  assert.equal(lv({ t: 1, c: 8 }), ACCESS.NO, 'zone réglementée');
  assert.equal(lv({ t: 6, c: 6 }), ACCESS.NO, 'RMZ');
  assert.equal(lv({ t: 5, c: 4 }), ACCESS.NO, 'TMZ');
  assert.equal(lv({ t: 4, c: 3 }), ACCESS.NO, 'CTR classe D');
  assert.equal(lv({ t: 7, c: 3 }), ACCESS.NO, 'TMA classe D');
  assert.equal(lv({ t: 7, c: 2 }), ACCESS.NO, 'TMA classe C');
  assert.equal(lv({ t: 7, c: 4 }), ACCESS.CARE, 'TMA classe E : accessible en VFR');
  assert.equal(lv({ t: 26, c: 6 }), ACCESS.FREE, 'classe G');
  assert.equal(lv({ t: 2, c: 8 }), ACCESS.CARE, 'zone dangereuse');
  assert.equal(lv({ t: 21, c: 8 }), ACCESS.CARE, 'vol à voile');
  assert.equal(lv({ t: 28, c: 8 }), ACCESS.NO, 'parachutage');
  assert.equal(lv({ t: 29, c: 8 }), ACCESS.NO, 'parc ou réserve');
  assert.equal(lv({ t: 99, c: 8 }), ACCESS.CARE, 'type inconnu : prudence');
});

test('accès avec radio et transpondeur', () => {
  const P = { radio: true, transponder: true };
  const lv = (z) => access(z, P).level;
  assert.equal(lv({ t: 6, c: 6 }), ACCESS.CARE);
  assert.equal(lv({ t: 5, c: 4 }), ACCESS.CARE);
  assert.equal(lv({ t: 4, c: 3 }), ACCESS.CARE);
  assert.equal(lv({ t: 7, c: 0 }), ACCESS.NO, 'classe A : jamais en VFR');
  assert.equal(lv({ t: 3, c: 8 }), ACCESS.NO, 'zone interdite, même avec radio');
  assert.equal(lv({ t: 1, c: 8 }), ACCESS.NO, 'zone réglementée active : interdite');
});

test('géométrie : dedans, dehors, trou, distance au bord', () => {
  const z = zone({ n: 'A', h: 5 });
  assert.ok(inZone(z, T.lat, T.lon));
  assert.ok(!inZone(z, T.lat + 6 * KM, T.lon));
  // trou de 2 km au centre
  const hole = square(0, 0, 2).g[0];
  const zh = { ...z, g: [z.g[0], hole] };
  assert.ok(!inZone(zh, T.lat, T.lon));
  assert.ok(inZone(zh, T.lat + 3.5 * KM, T.lon));
  // zone 15 km au nord (bord sud à 10 km)
  const n = zone({ n: 'N', cy: 15, h: 5 });
  const e = edgeDistance(n, T.lat, T.lon);
  assert.ok(Math.abs(e.km - 10) < 0.05, `distance ${e.km}`);
  assert.ok(e.dir < 1 || e.dir > 359, `cap ${e.dir}`);
  const w = zone({ n: 'W', cx: -15, h: 5 });
  const ew = edgeDistance(w, T.lat, T.lon);
  assert.ok(Math.abs(ew.km - 10) < 0.05 && Math.abs(ew.dir - 270) < 1);
  assert.ok(Math.abs(bboxDistance(n, T.lat, T.lon) - 10) < 0.05);
  assert.equal(bboxDistance(z, T.lat, T.lon), 0);
});

// Situation type d'Arvert : classe G au sol, TMA classe E à 2 000 ft, TMA classe D au FL 65,
// RMZ à 9 km au nord, zone réglementée au sud, zone haute sans intérêt.
const ZONES = [
  zone({ n: 'TMA E', t: 7, c: 4, lo: [2000, 1, 1], hi: [115, 6, 2], h: 40 }),
  zone({ n: 'TMA D', t: 7, c: 3, lo: [65, 6, 2], hi: [115, 6, 2], h: 40 }),
  zone({ n: 'RMZ', t: 6, c: 6, lo: [0, 1, 0], hi: [2000, 1, 1], cy: 14, h: 5 }),
  zone({ n: 'R61', t: 1, c: 8, lo: [0, 1, 0], hi: [3000, 1, 1], cy: -20, h: 6 }),
  zone({ n: 'Haute', t: 1, c: 8, lo: [65, 6, 2], hi: [115, 6, 2], cy: -10, h: 3 }),
  zone({ n: 'Loin', t: 3, c: 8, lo: [0, 1, 0], hi: [3300, 1, 1], cy: 80, h: 3 }),
];

test('analyse du terrain : plafond, prudence, zones proches', () => {
  const an = analyse(ZONES, T, { groundFt: 30, profile: { radio: false }, qnh: 1003.25, radiusKm: 15 });
  assert.equal(an.blocked.length, 0);
  assert.equal(an.ceiling.z.n, 'TMA D');
  assert.equal(an.ceiling.floor, 6230);
  assert.equal(an.care.z.n, 'TMA E');
  assert.equal(an.care.floor, 2000);
  const names = an.near.map((x) => x.z.n);
  assert.deepEqual(names, ['RMZ', 'R61'], 'zones basses proches, interdites d’abord');
  const rmz = an.near[0];
  assert.ok(Math.abs(rmz.km - 9) < 0.05);
  assert.equal(rmz.card, 'N');
  assert.equal(rmz.acc.level, ACCESS.NO);
  assert.ok(!names.includes('Haute'), 'plancher au FL 65 : hors de portée');
  assert.ok(!names.includes('Loin'));
  // une zone de classe G proche n'est pas listée (rien à éviter)
  const withG = analyse([...ZONES, zone({ n: 'G proche', t: 7, c: 6, lo: [0, 1, 0], hi: [2000, 1, 1], cy: 0, cx: 12, h: 3 })], T, { groundFt: 30, profile: { radio: false }, qnh: 1003.25 });
  assert.ok(!withG.near.some((x) => x.z.n === 'G proche'));
  assert.deepEqual(verdictReasons(an), [], 'plafond à plus de 1 000 ft : pas d’effet sur le verdict');
});

test('analyse : terrain dans une zone interdite au sol → verdict rouge', () => {
  const an = analyse(ZONES, { lat: T.lat + 14 * KM, lon: T.lon }, { groundFt: 30, profile: { radio: false } });
  assert.equal(an.blocked.length, 1);
  assert.equal(an.blocked[0].z.n, 'RMZ');
  const r = verdictReasons(an);
  assert.equal(r.length, 1);
  assert.equal(r[0].level, 2);
  assert.match(r[0].text, /RMZ/);
  // avec radio : la RMZ devient « prudence », plus de blocage
  const an2 = analyse(ZONES, { lat: T.lat + 14 * KM, lon: T.lon }, { groundFt: 30, profile: { radio: true } });
  assert.equal(an2.blocked.length, 0);
});

test('analyse : plafond bas → orange puis rouge', () => {
  const low = (ft) => [zone({ n: `Plafond ${ft}`, t: 4, c: 3, lo: [ft, 1, 1], hi: [3000, 1, 1], h: 10 })];
  const r800 = verdictReasons(analyse(low(830), T, { groundFt: 30 }));
  assert.equal(r800[0].level, 1);
  assert.match(r800[0].text, /800 ft/);
  const r300 = verdictReasons(analyse(low(330), T, { groundFt: 30 }));
  assert.equal(r300[0].level, 2);
  assert.deepEqual(verdictReasons(analyse(low(1500), T, { groundFt: 30 })), []);
  assert.deepEqual(verdictReasons(null), []);
});

test('textes et âge des données', () => {
  assert.equal(heightText(2000), '2 000 ft (610 m)');
  const now = Date.parse('2026-11-28T12:00:00Z');
  assert.ok(Math.abs(dataAgeDays({ sourceDate: 'Sat, 28 Nov 2026 01:52:47 GMT' }, now) - 0.42) < 0.01);
  assert.equal(dataAgeDays({}, now), null);
});
