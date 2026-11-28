// Tests de la grille de vent de la carte (lot 4)
import test from 'node:test';
import assert from 'node:assert/strict';
import { gridPoints, gridVars, buildGridUrl, slimGrid, parseGrid, windAt, surfaceAt, limitLevel, decimation, nearestPoint } from '../js/grid.js';
import { distanceKm } from '../js/obs.js';
import { MAP } from '../js/config.js';
import { PRESETS } from '../js/verdict.js';

const C = { lat: 45.6281, lon: -1.0315 };
const T = ['2026-11-28T13:00', '2026-11-28T14:00', '2026-11-28T15:00'];

// Réponse simulée pour un point : vent d'ouest qui forcit avec la hauteur, sol à 20 m
function fakePoint(p, { w10 = 10, nullLast = false, elevation = 20 } = {}) {
  const H = { time: T };
  const col = (v) => T.map((_, k) => (nullLast && k === T.length - 1 ? null : v));
  for (const h of MAP.windHeights) { H[`wind_speed_${h}m`] = col(w10 + h / 20); H[`wind_direction_${h}m`] = col(270); }
  // niveaux de pression : géopotentiel (m au-dessus de la mer)
  const gp = { 1000: 120, 950: 560, 925: 790, 900: 1020, 850: 1480 };
  for (const pr of MAP.pressure) {
    H[`wind_speed_${pr}hPa`] = col(w10 + gp[pr] / 25);
    H[`wind_direction_${pr}hPa`] = col(280);
    H[`geopotential_height_${pr}hPa`] = col(gp[pr]);
  }
  H.wind_gusts_10m = col(w10 - 2); // rafale annoncée sous le vent moyen (cas réel rencontré)
  H.precipitation = col(0.4);
  H.cloud_cover_low = col(80);
  return { latitude: p.lat + 0.001, longitude: p.lon - 0.002, elevation, timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly: H, generationtime_ms: 0.2 };
}

test('grille : 9 × 9 points espacés de 4 km, centre au milieu', () => {
  const pts = gridPoints(C);
  assert.equal(pts.length, MAP.n * MAP.n);
  const mid = pts[(pts.length - 1) / 2];
  assert.ok(Math.abs(mid.lat - C.lat) < 1e-4 && Math.abs(mid.lon - C.lon) < 1e-4);
  const east = pts.find((p) => p.r === mid.r && p.c === mid.c + 1);
  const north = pts.find((p) => p.r === mid.r - 1 && p.c === mid.c);
  assert.ok(Math.abs(distanceKm(mid, east) - MAP.stepKm) < 0.05, 'pas est-ouest');
  assert.ok(Math.abs(distanceKm(mid, north) - MAP.stepKm) < 0.05, 'pas nord-sud');
  assert.ok(north.lat > mid.lat && east.lon > mid.lon);
});

test('requête : une seule URL pour tous les points, uniquement les variables utiles', () => {
  const pts = gridPoints(C);
  const u = new URL(buildGridUrl(pts));
  assert.equal(u.searchParams.get('latitude').split(',').length, 81);
  assert.equal(u.searchParams.get('longitude').split(',').length, 81);
  assert.equal(u.searchParams.get('models'), MAP.api);
  assert.equal(u.searchParams.get('wind_speed_unit'), 'kmh');
  const vars = u.searchParams.get('hourly').split(',');
  assert.deepEqual(vars, gridVars());
  assert.equal(vars.length, MAP.windHeights.length * 2 + MAP.pressure.length * 3 + MAP.extra.length);
  assert.ok(u.toString().length < 4000, 'URL raisonnable');
});

test('mise en forme : vent exact au sol, interpolé au-dessus, rien au-delà du modèle', () => {
  const pts = gridPoints(C, 3, 4);
  const raw = slimGrid(pts.map((p) => fakePoint(p)));
  assert.ok(!('generationtime_ms' in raw[0]));
  const g = parseGrid(raw, pts, C);
  assert.equal(g.points.length, 9);
  assert.deepEqual(g.times, T);
  assert.equal(g.timezone, 'Europe/Paris');
  const p = g.points[4];
  assert.equal(p.elev, 20);
  const sol = windAt(p, T[1], 10);
  assert.ok(Math.abs(sol.speed - 10.5) < 1e-9 && Math.abs(sol.dir - 270) < 1e-9 && sol.exact);
  // 150 m et 200 m : niveaux directs
  assert.ok(Math.abs(windAt(p, T[1], 200).speed - 20) < 1e-9);
  // 1000 hPa : 120 − 20 = 100 m sol, trop près des niveaux directs (≤ 225 m) → ignoré
  // 950 hPa : 540 m sol ; 300 m est interpolé entre 200 m et 540 m
  const w300 = windAt(p, T[1], 300);
  assert.ok(w300 && !w300.exact);
  assert.ok(w300.speed > 20 && w300.speed < 10 + 560 / 25);
  assert.ok(w300.dir > 270 && w300.dir < 280);
  // 850 hPa : 1460 m sol = plafond ; au-dessus : rien
  assert.ok(windAt(p, T[1], 1000));
  assert.equal(windAt(p, T[1], 2000), null);
  assert.equal(windAt(p, '2026-11-29T14:00', 10), null);
});

test('mise en forme : rafales prudentes, pluie, heures sans données retirées', () => {
  const pts = gridPoints(C, 3, 4);
  const g = parseGrid(pts.map((p) => fakePoint(p, { nullLast: true })), pts, C);
  assert.deepEqual(g.times, T.slice(0, 2));
  const s = surfaceAt(g.points[0], T[0]);
  assert.equal(s.wind, 10.5);
  assert.equal(s.gust, 10.5, 'rafale (8,5) jamais sous le vent moyen');
  assert.equal(s.precip, 0.4);
  assert.equal(s.clow, 80);
});

test('mise en forme : erreurs', () => {
  const pts = gridPoints(C, 3, 4);
  assert.throws(() => parseGrid([], pts, C), /incomplète/);
  assert.throws(() => parseGrid(pts.map(() => ({})), pts, C), /aucune donnée/);
  // un point vide n'empêche pas les autres
  const raw = pts.map((p, i) => (i === 0 ? {} : fakePoint(p)));
  const g = parseGrid(raw, pts, C);
  assert.equal(g.points[0].md, null);
  assert.equal(windAt(g.points[0], T[0], 10), null);
  assert.ok(windAt(g.points[1], T[0], 10));
});

test('limites du pilote : sol (vent et rafales) et en l’air', () => {
  const L = PRESETS.debutant; // vent 15, rafales 20, en l'air 25
  assert.equal(limitLevel(L, 10, 10, 14), 0);
  assert.equal(limitLevel(L, 10, 12, 14), 1);   // 12 ≥ 80 % de 15
  assert.equal(limitLevel(L, 10, 10, 16), 1);   // 16 ≥ 80 % de 20
  assert.equal(limitLevel(L, 10, 15.5, 16), 2);
  assert.equal(limitLevel(L, 10, 10, 21), 2);
  assert.equal(limitLevel(L, 10, 16, 12), 2, 'rafale sous le vent moyen : le vent moyen compte');
  assert.equal(limitLevel(L, 300, 19, null), 0);
  assert.equal(limitLevel(L, 300, 20, null), 1);
  assert.equal(limitLevel(L, 300, 26, null), 2);
  assert.equal(limitLevel(L, 300, null, null), null);
});

test('affichage : un point sur deux quand ils sont trop serrés', () => {
  assert.equal(decimation(75), 1);
  assert.equal(decimation(37), 2);
  assert.equal(decimation(18), 4);
  assert.equal(decimation(2), 8);
  assert.equal(decimation(NaN), 1);
});

test('point de grille le plus proche', () => {
  const pts = gridPoints(C, 3, 4);
  const g = parseGrid(pts.map((p) => fakePoint(p)), pts, C);
  const n = nearestPoint(g, C.lat + 0.03, C.lon + 0.04);
  assert.equal(n.point.r, 0);
  assert.equal(n.point.c, 2);
  assert.ok(n.km > 0 && n.km < 2);
});
