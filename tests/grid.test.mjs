// Tests des vents de la carte : maille, zoom, chargement par lots, quotas, garde hors ligne
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pxPerDeg, strideFor, chooseLattice, latticePoints, expandBounds, spacingKm, spacingText, fieldVars, fieldWeight, buildFieldUrl,
  parseFieldBatch, levelsAt, windAt, surfaceAt, hasWindAt, recordTimes, nearestRecord, limitLevel, createBudget,
  serializeRecords, restoreRecords,
} from '../js/grid.js';
import { parseModel } from '../js/meteo.js';
import { MAP } from '../js/config.js';
import { PRESETS } from '../js/verdict.js';

const LAT = 45.63;
const T = ['2026-11-28T13:00', '2026-11-28T14:00', '2026-11-28T15:00'];
const A = MAP.lattices.arome;
const HD = MAP.lattices.aromehd;

// Réponse simulée pour un point : vent d'ouest qui forcit avec la hauteur, sol à 20 m
function fakePoint(p, { key = 'arome', w10 = 10, nullLast = false, elevation = 20 } = {}) {
  const L = MAP.lattices[key];
  const H = { time: T };
  const col = (v) => T.map((_, k) => (nullLast && k === T.length - 1 ? null : v));
  for (const h of L.windHeights) { H[`wind_speed_${h}m`] = col(w10 + h / 20); H[`wind_direction_${h}m`] = col(270); }
  const gp = { 1000: 120, 950: 560, 925: 790, 900: 1020, 850: 1480 };
  for (const pr of L.pressure) {
    H[`wind_speed_${pr}hPa`] = col(w10 + gp[pr] / 25);
    H[`wind_direction_${pr}hPa`] = col(280);
    H[`geopotential_height_${pr}hPa`] = col(gp[pr]);
  }
  H.wind_gusts_10m = col(w10 - 2); // rafale annoncée sous le vent moyen (cas réel rencontré)
  H.precipitation = col(0.4);
  H.cloud_cover_low = col(80);
  return { latitude: p.lat + 0.001, longitude: p.lon - 0.002, elevation, timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly: H };
}
const view = { south: 45.55, north: 45.70, west: -1.15, east: -0.95 };

test('zoom : la même densité à l’écran, jusqu’à la maille du modèle', () => {
  assert.ok(Math.abs(pxPerDeg(12, LAT).lon * A.cell - 72.8) < 0.1);
  assert.deepEqual(chooseLattice(12, LAT, 10), { key: 'arome', si: 1, sj: 1 });
  assert.deepEqual(chooseLattice(11, LAT, 10), { key: 'arome', si: 1, sj: 2 }, 'plus serré en hauteur qu’en largeur');
  assert.deepEqual(chooseLattice(10, LAT, 300), { key: 'arome', si: 2, sj: 4 });
  assert.deepEqual(chooseLattice(8, LAT, 300), { key: 'arome', si: 8, sj: 16 });
  assert.equal(chooseLattice(7, LAT, 300), null, 'France entière : pas de vents');
  // Zoom serré : AROME HD au sol et à 100 m, AROME au-dessus
  assert.deepEqual(chooseLattice(13, LAT, 10), { key: 'aromehd', si: 1, sj: 1 });
  assert.deepEqual(chooseLattice(13, LAT, 100), { key: 'aromehd', si: 1, sj: 1 });
  assert.deepEqual(chooseLattice(13, LAT, 300), { key: 'arome', si: 1, sj: 1 });
  assert.deepEqual(chooseLattice(12, LAT, 10), { key: 'arome', si: 1, sj: 1 }, 'HD n’apporterait rien à ce zoom');
  assert.deepEqual(chooseLattice(14, LAT, 10, { hdOk: false }), { key: 'arome', si: 1, sj: 1 }, 'heure au-delà d’AROME HD');
  // Écarts à l'écran jamais sous les minimums (largeur : flèche et chiffres ; hauteur : flèche)
  for (let z = 8; z <= 17; z++) {
    for (const h of [10, 300]) {
      const c = chooseLattice(z, LAT, h);
      const px = pxPerDeg(z, LAT);
      const cell = MAP.lattices[c.key].cell;
      assert.ok(px.lon * cell * c.sj >= MAP.field.minPx - 1e-9, `zoom ${z}, ${h} m, largeur`);
      assert.ok(px.lat * cell * c.si >= MAP.field.minPxY - 1e-9, `zoom ${z}, ${h} m, hauteur`);
    }
  }
  const sp = spacingKm('arome', 1, 1, LAT);
  assert.ok(Math.abs(sp.ns - 2.78) < 0.01 && Math.abs(sp.ew - 1.95) < 0.01);
  assert.equal(spacingText('arome', 1, 2, LAT), '2,8 à 3,9 km');
  assert.equal(spacingText('aromehd', 1, 1, LAT), '0,8 à 1,1 km');
  assert.equal(spacingText('arome', 4, 8, LAT), '11 à 16 km');
  assert.equal(strideFor(A.cell, 9, LAT), 8);
});

test('maille : points exacts du modèle, imbriqués d’un zoom à l’autre, du centre vers les bords', () => {
  const fine = latticePoints('arome', 1, 1, view);
  const coarse = latticePoints('arome', 2, 2, view);
  assert.equal(fine.si, 1);
  for (const p of fine.points) {
    assert.ok(Math.abs(p.lat / A.cell - Math.round(p.lat / A.cell)) < 1e-6, 'latitude sur la maille');
    assert.ok(Math.abs(p.lon / A.cell - Math.round(p.lon / A.cell)) < 1e-6, 'longitude sur la maille');
    assert.ok(p.lat >= view.south && p.lat <= view.north && p.lon >= view.west && p.lon <= view.east);
  }
  const keys = new Set(fine.points.map((p) => p.key));
  assert.ok(coarse.points.every((p) => keys.has(p.key)), 'un point du zoom large sert aussi au zoom serré');
  assert.equal(keys.size, fine.points.length, 'pas de doublon');
  const c = { lat: (view.south + view.north) / 2, lon: (view.west + view.east) / 2 };
  const d = (p) => Math.hypot(p.lat - c.lat, (p.lon - c.lon) * Math.cos((LAT * Math.PI) / 180));
  assert.ok(d(fine.points[0]) <= d(fine.points[fine.points.length - 1]));
  // Grand écran : trop de points → plus espacés
  const big = latticePoints('aromehd', 1, 1, { south: 45, north: 46, west: -2, east: 0 }, 400);
  assert.ok(big.points.length <= 400 && big.si > 1 && big.sj > 1);
  // Marge autour de l'écran
  const e = expandBounds(view, 0.15);
  assert.ok(Math.abs(e.north - 45.7225) < 1e-9 && Math.abs(e.west + 1.18) < 1e-9);
});

test('demande : un lot de points, les variables utiles, le coût compté', () => {
  const pts = latticePoints('arome', 2, 2, view).points.slice(0, 12);
  const u = new URL(buildFieldUrl('arome', pts));
  assert.equal(u.searchParams.get('latitude').split(',').length, 12);
  assert.equal(u.searchParams.get('models'), A.api);
  assert.equal(u.searchParams.get('forecast_hours'), String(MAP.field.hours));
  assert.equal(u.searchParams.get('wind_speed_unit'), 'kmh');
  assert.deepEqual(u.searchParams.get('hourly').split(','), fieldVars('arome'));
  assert.equal(fieldVars('arome').length, 22);
  assert.ok(Math.abs(fieldWeight('arome', 10) - 22) < 1e-9, '2,2 appels par point');
  assert.equal(new URL(buildFieldUrl('aromehd', pts)).searchParams.get('models'), HD.api);
  assert.equal(fieldVars('aromehd').length, 9);
  assert.ok(Math.abs(fieldWeight('aromehd', 10) - 10) < 1e-9, 'HD : moins de 10 variables, un appel par point');
  assert.ok(fieldWeight('arome', MAP.field.maxBatch) <= MAP.field.perMin, 'un lot tient dans le budget d’une minute');
  assert.ok(u.toString().length < 6000);
});

test('mise en forme : vent exact au sol, interpolé au-dessus, rien au-delà du modèle', () => {
  const pts = latticePoints('arome', 1, 1, view).points.slice(0, 4);
  const recs = parseFieldBatch('arome', pts.map((p) => fakePoint(p)), pts, 123);
  assert.equal(recs.length, 4);
  const p = recs[0];
  assert.equal(p.elev, 20);
  assert.equal(p.at, 123);
  assert.equal(p.times, recs[1].times, 'heures partagées par le lot');
  const sol = windAt(p, T[1], 10);
  assert.ok(Math.abs(sol.speed - 10.5) < 1e-5 && Math.abs(sol.dir - 270) < 1e-4 && sol.exact);
  assert.ok(Math.abs(windAt(p, T[1], 200).speed - 20) < 1e-5);
  // 1000 hPa : 120 − 20 = 100 m sol, trop près des niveaux directs (≤ 225 m) → ignoré
  // 950 hPa : 540 m sol ; 300 m est interpolé entre 200 m et 540 m
  const w300 = windAt(p, T[1], 300);
  assert.ok(w300 && !w300.exact && w300.speed > 20 && w300.speed < 10 + 560 / 25);
  assert.ok(w300.dir > 270 && w300.dir < 280);
  assert.ok(windAt(p, T[1], 1000));
  assert.equal(windAt(p, T[1], 2000), null);
  assert.equal(windAt(p, '2026-11-29T14:00', 10), null);
  // Rafales prudentes, pluie, nuages
  const s = surfaceAt(p, T[0]);
  assert.ok(Math.abs(s.wind - 10.5) < 1e-5 && Math.abs(s.gust - 10.5) < 1e-5, 'rafale (8,5) jamais sous le vent moyen');
  assert.equal(s.precip, null, 'la pluie n’est pas demandée pour la carte (radar)');
  // AROME HD : rien au-dessus de 100 m
  const hd = parseFieldBatch('aromehd', pts.map((x) => fakePoint(x, { key: 'aromehd' })), pts)[0];
  assert.ok(windAt(hd, T[0], 100) && windAt(hd, T[0], 20).exact);
  assert.equal(windAt(hd, T[0], 150), null);
});

test('mêmes niveaux que les tableaux (parseModel) pour un point d’AROME', () => {
  const p = latticePoints('arome', 1, 1, view).points[0];
  const json = fakePoint(p);
  const rec = parseFieldBatch('arome', [json], [p])[0];
  const md = parseModel({ key: 'x', sources: [{ api: A.api, windHeights: A.windHeights, tempHeights: [], pressure: A.pressure }] }, [json]);
  T.forEach((t, k) => {
    const a = levelsAt(rec, k);
    const b = md.levels[k];
    assert.equal(a.length, b.length);
    a.forEach((x, n) => assert.ok(Math.abs(x.h - b[n].h) < 1e-3 && Math.abs(x.u - b[n].u) < 1e-4 && Math.abs(x.v - b[n].v) < 1e-4));
  });
});

test('heures sans données, points vides, erreurs', () => {
  const pts = latticePoints('arome', 1, 1, view).points.slice(0, 3);
  const recs = parseFieldBatch('arome', [fakePoint(pts[0], { nullLast: true }), {}, fakePoint(pts[2], { nullLast: true })], pts);
  assert.equal(recs.length, 2, 'un point vide est sauté');
  assert.deepEqual(recordTimes(recs), T.slice(0, 2));
  assert.ok(hasWindAt(recs[0], T[0]) && !hasWindAt(recs[0], T[2]));
  assert.throws(() => parseFieldBatch('arome', [], pts), /incomplète/);
});

test('point le plus proche, et seulement parmi ceux demandés', () => {
  const pts = latticePoints('arome', 1, 1, view).points.slice(0, 9);
  const recs = parseFieldBatch('arome', pts.map((p) => fakePoint(p)), pts);
  const target = recs[5];
  const n = nearestRecord(recs, target.lat + 0.003, target.lon - 0.002);
  assert.equal(n.rec.key, target.key);
  assert.ok(n.km > 0 && n.km < 1);
  const other = nearestRecord(recs, target.lat, target.lon, (r) => r.key !== target.key);
  assert.notEqual(other.rec.key, target.key);
  assert.equal(nearestRecord([], 45, -1), null);
});

test('limites du pilote : sol (vent et rafales) et en l’air', () => {
  const L = PRESETS.debutant; // vent 15, rafales 20, en l'air 25
  assert.equal(limitLevel(L, 10, 10, 14), 0);
  assert.equal(limitLevel(L, 10, 12, 14), 1);
  assert.equal(limitLevel(L, 10, 10, 16), 1);
  assert.equal(limitLevel(L, 10, 15.5, 16), 2);
  assert.equal(limitLevel(L, 10, 10, 21), 2);
  assert.equal(limitLevel(L, 10, 16, 12), 2, 'rafale sous le vent moyen : le vent moyen compte');
  assert.equal(limitLevel(L, 300, 19, null), 0);
  assert.equal(limitLevel(L, 300, 20, null), 1);
  assert.equal(limitLevel(L, 300, 26, null), 2);
  assert.equal(limitLevel(L, 300, null, null), null);
});

test('quotas : la carte attend plutôt que de saturer Open-Meteo', () => {
  const b = createBudget(360, 3000);
  const t0 = 1_000_000;
  assert.equal(b.wait(224, t0), 0);
  b.spend(224, t0);
  assert.equal(b.wait(100, t0 + 1000), 0);
  b.spend(100, t0 + 1000);
  // 324 déjà dépensés dans la minute : 224 de plus dépasserait 360 → attendre la fin de la minute du 1er lot
  assert.equal(b.wait(224, t0 + 2000), 58000);
  assert.equal(b.wait(224, t0 + 60000), 0);
  assert.deepEqual(b.used(t0 + 2000), { minute: 324, hour: 324 });
  // Heure : 3000 au plus
  const h = createBudget(1e9, 3000);
  for (let k = 0; k < 14; k++) h.spend(200, t0 + k * 61000);
  assert.ok(h.wait(224, t0 + 14 * 61000) > 0);
  assert.equal(h.wait(224, t0 + 3600e3 + 10), 0);
  // Journal repris après un redémarrage de l'appli
  const again = createBudget(360, 3000, b.log());
  assert.equal(again.wait(224, t0 + 2000), 58000);
  assert.equal(createBudget(360, 3000, 'abîmé').wait(10, t0), 0);
});

test('garde hors ligne : aller-retour sans perte utile', () => {
  const pts = latticePoints('arome', 1, 1, view).points.slice(0, 3);
  const recs = parseFieldBatch('arome', pts.map((p) => fakePoint(p)), pts, 42);
  const back = restoreRecords(JSON.parse(JSON.stringify(serializeRecords(recs))));
  assert.equal(back.length, 3);
  assert.equal(back[0].times, back[2].times, 'heures toujours partagées');
  assert.equal(back[1].key, recs[1].key);
  assert.equal(back[1].at, 42);
  assert.ok(!('ti' in back[1]));
  for (const h of [10, 300, 1000]) {
    const a = windAt(recs[1], T[1], h);
    const c = windAt(back[1], T[1], h);
    assert.ok(Math.abs(a.speed - c.speed) < 0.1 && Math.abs(a.dir - c.dir) < 0.5, `${h} m`);
  }
  assert.deepEqual(restoreRecords(null), []);
  assert.deepEqual(restoreRecords({ v: 1 }), []);
});
