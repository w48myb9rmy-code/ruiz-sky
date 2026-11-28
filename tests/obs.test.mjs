// Tests des mesures réelles (lot 3)
import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, normalizeStations, nearbyStations, nearestHourUtc, compareStations, recalage, liveObservation } from '../js/obs.js';
import { MODELS, OBS } from '../js/config.js';

const NOW = Date.parse('2026-11-28T11:40:00Z');
const LOC = { lat: 45.745, lon: -1.125 };
const raw = {
  pioupiou: { data: [
    { id: 2071, name: 'MAC17', lat: 45.75, lon: -1.13, state: 'on', m: { t: '2026-11-28T11:33:22Z', avg: 10.5, max: 14.5, dir: 135 } },
    { id: 9, name: 'Éteinte', lat: 45.75, lon: -1.12, state: 'off', m: { t: '2026-11-28T11:33:22Z', avg: 30, max: 40, dir: 0 } },
    { id: 10, name: 'Vieille', lat: 45.76, lon: -1.12, state: 'on', m: { t: '2026-11-11T01:25:25Z', avg: 3, max: 4, dir: 0 } },
    { id: 11, name: 'Loin', lat: 47.5, lon: -1.1, state: 'on', m: { t: '2026-11-28T11:35:00Z', avg: 5, max: 7, dir: 90 } },
  ] },
  metar: { stations: [
    { id: 'LFBH', name: 'La Rochelle–Île de Ré, NA, FR', lat: 46.18, lon: -1.19, obs: [{ t: '2026-11-28T11:30:00.000Z', wdir: 140, wspd: 7, wgst: 18, vis: 9999 }] },
  ] },
};

test('distance (Haversine)', () => {
  assert.ok(Math.abs(distanceKm({ lat: 45, lon: -1 }, { lat: 46, lon: -1 }) - 111.2) < 0.2);
  assert.equal(distanceKm(LOC, LOC), 0);
});

test('stations : formats balise et METAR, unités en km/h', () => {
  const st = normalizeStations(raw);
  const mac = st.find((s) => s.id === 'pp2071');
  assert.equal(mac.wind, 10.5);
  assert.equal(mac.gust, 14.5);
  assert.equal(mac.dir, 135);
  assert.ok(!st.some((s) => s.id === 'pp9'), 'balise éteinte exclue');
  const lfbh = st.find((s) => s.id === 'LFBH');
  assert.ok(Math.abs(lfbh.wind - 7 * 1.852) < 1e-9);
  assert.ok(Math.abs(lfbh.gust - 18 * 1.852) < 1e-9);
  assert.equal(lfbh.name, 'La Rochelle–Île de Ré (LFBH)');
});

test('stations proches : rayon, fraîcheur, tri par distance', () => {
  const near = nearbyStations(normalizeStations(raw), LOC, { nowMs: NOW });
  assert.deepEqual(near.map((s) => s.id), ['pp2071', 'LFBH']);
  assert.ok(near[0].d < 1.5);
  assert.ok(Math.abs(near[0].ageMin - 6.6) < 0.1);
});

test('heure de comparaison : heure UTC la plus proche', () => {
  assert.equal(nearestHourUtc('2026-11-28T11:33:22Z'), '2026-11-28T12:00');
  assert.equal(nearestHourUtc('2026-11-28T11:29:00Z'), '2026-11-28T11:00');
});

const fcFor = (w, g) => Object.fromEntries(MODELS.map((m) => [m.key, [{ time: ['2026-11-28T11:00', '2026-11-28T12:00'], w: [w, w], g: [g, g] }]]));

test('comparaison et majoration : seulement si la mesure dépasse de plus de 15 %', () => {
  const near = nearbyStations(normalizeStations(raw), LOC, { nowMs: NOW }).slice(0, 1);
  // prévu 10 / 14 : mesure 10,5 / 14,5 → +5 % : pas de majoration
  let cmp = compareStations(near, fcFor(10, 14), ['pp2071']);
  assert.equal(cmp[0].nModels, 5);
  assert.equal(recalage(cmp), null);
  // prévu 8 / 11 : rafales mesurées 14,5 → +32 %
  cmp = compareStations(near, fcFor(8, 11), ['pp2071']);
  const r = recalage(cmp);
  assert.ok(Math.abs(r.factor - 14.5 / 11) < 1e-9);
  assert.match(r.text, /MAC17 \(1 km\) : rafales 15 km\/h contre 11 prévus\. Prévisions d'aujourd'hui majorées de 32 %/);
  // majoration plafonnée
  cmp = compareStations(near, fcFor(2, 3), ['pp2071']);
  assert.equal(recalage(cmp).factor, OBS.maxFactor);
});

test('station trop loin ou sans prévision : pas de majoration', () => {
  const near = nearbyStations(normalizeStations(raw), LOC, { nowMs: NOW });
  const lfbh = near.filter((s) => s.id === 'LFBH');
  assert.ok(lfbh[0].d > OBS.recalRadiusKm);
  assert.equal(recalage(compareStations(lfbh, fcFor(2, 3), ['LFBH'])), null);
  assert.equal(recalage(compareStations(near, null, null)), null);
});

test('mesure en direct : station à moins de 15 km et récente', () => {
  const near = nearbyStations(normalizeStations(raw), LOC, { nowMs: NOW });
  const live = liveObservation(compareStations(near, null, null));
  assert.equal(live.name, 'MAC17');
  const old = nearbyStations(normalizeStations(raw), LOC, { nowMs: NOW + 50 * 60000 });
  assert.equal(liveObservation(compareStations(old, null, null)), null);
});

test('fiabilité locale : historique et résumé', async () => {
  const { recordComparisons, reliabilitySummary, REL } = await import('../js/obs.js');
  const now = Date.parse('2026-11-28T12:00:00Z');
  const cmp = (id, d, rw, rg, hour = '2026-11-28T12:00') => ({ id, name: id, d, ageMin: 10, nModels: 5, ratioW: rw, ratioG: rg, hour });
  let h = recordComparisons([], [cmp('a', 5, 1.2, 1.1), cmp('b', 40, 1.5, 1.5), cmp('c', 8, null, null)], now);
  assert.equal(h.length, 1, 'station trop loin ou sans rapport : ignorée');
  assert.equal(h[0].r, 1.2);
  h = recordComparisons(h, [cmp('a', 5, 1.3, 1.1)], now + 60000);
  assert.equal(h.length, 1, 'même station, même heure : pas de doublon');
  for (let i = 1; i <= 6; i++) h = recordComparisons(h, [cmp('a', 5, i % 2 ? 0.9 : 1.25, null, `2026-11-28T${String(12 + i).padStart(2, '0')}:00`)], now + i * 3600e3);
  const sum = reliabilitySummary(h, now + 7 * 3600e3);
  assert.equal(sum.n, 7);
  assert.ok(sum.enough);
  assert.equal(sum.over, 4, '1,2 et trois fois 1,25 dépassent 1,15');
  assert.ok(Math.abs(sum.median - 1.2) < 1e-9);
  assert.equal(reliabilitySummary(h, now + (REL.days + 1) * 86400e3).n, 0, 'au-delà de 30 jours : oublié');
  assert.equal(reliabilitySummary([]).enough, false);
});
