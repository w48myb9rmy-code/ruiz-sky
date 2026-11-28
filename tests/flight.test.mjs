// Tests du mode vol (lot 7)
import test from 'node:test';
import assert from 'node:assert/strict';
import { motion, smooth, smoothAngle, zonesAround, airspaceAlerts, returnHome, flightAlerts, fuelLeft, shouldRecord, trackSummary, trackGpx, ALERT, FLIGHT } from '../js/flight.js';

const KM = 180 / (Math.PI * 6371);
const H = { lat: 45.745, lon: -1.125 };
const cos = Math.cos((H.lat * Math.PI) / 180);
const at = (nKm, eKm = 0) => ({ lat: H.lat + nKm * KM, lon: H.lon + (eKm * KM) / cos });

function square(n, cy, cx, h, lo, hi, t = 6, c = 6) {
  const c0 = at(cy, cx);
  const dy = h * KM, dx = (h * KM) / cos;
  return { id: n, n, t, c, lo, hi, g: [[c0.lon - dx, c0.lat - dy, c0.lon + dx, c0.lat - dy, c0.lon + dx, c0.lat + dy, c0.lon - dx, c0.lat + dy, c0.lon - dx, c0.lat - dy]], b: [c0.lon - dx, c0.lat - dy, c0.lon + dx, c0.lat + dy] };
}

test('vitesse et route GPS, lissage', () => {
  const a = { ...H, t: 0 };
  const b = { ...at(0.1), t: 10000 };
  const m = motion(a, b);
  assert.ok(Math.abs(m.speed - 36) < 0.1);
  assert.ok(m.track < 0.5 || m.track > 359.5);
  assert.equal(motion(a, { ...b, t: 200 }), null, 'positions trop rapprochées dans le temps');
  assert.equal(smooth(null, 10), 10);
  assert.ok(Math.abs(smooth(10, 20, 0.5) - 15) < 1e-9);
  const s = smoothAngle(350, 10, 0.5);
  assert.ok(s < 0.001 || s > 359.999, `angle lissé ${s}`);
});

test('alertes d’espace aérien à la position', () => {
  const prof = { radio: false };
  const rmz = square('RMZ', 0, 0, 2, [0, 1, 0], [2000, 1, 1]);
  const ctr = square('CTR', 10, 0, 3, [1000, 1, 1], [3000, 1, 1], 4, 3);
  const side = square('R', 0, 2.5, 2, [0, 1, 0], [3000, 1, 1], 1, 8); // bord à 500 m de H
  // dans la RMZ
  let r = airspaceAlerts([rmz], H, 800, { profile: prof });
  assert.equal(r.level, ALERT.ALARM);
  assert.match(r.items[0].text, /Tu es dans RMZ/);
  // avec radio, la RMZ n'alerte plus
  assert.equal(airspaceAlerts([rmz], H, 800, { profile: { radio: true } }).level, ALERT.NONE);
  // sous le plancher d'une CTR (1 000 ft) : plafond, puis avertissement à moins de 200 ft
  const inCtr = at(10);
  r = airspaceAlerts([ctr], inCtr, 500, { profile: prof });
  assert.equal(r.level, ALERT.NONE);
  assert.equal(r.ceiling.ft, 1000);
  r = airspaceAlerts([ctr], inCtr, 850, { profile: prof });
  assert.equal(r.level, ALERT.WARN);
  assert.match(r.items[0].text, /plancher à 1000 ft/);
  r = airspaceAlerts([ctr], inCtr, 1200, { profile: prof });
  assert.equal(r.level, ALERT.ALARM);
  // zone voisine à 500 m : avertissement ; à 200 m : alarme
  r = airspaceAlerts([side], H, 800, { profile: prof });
  assert.equal(r.level, ALERT.WARN);
  assert.match(r.items[0].text, /R à 500 m, direction E/);
  r = airspaceAlerts([side], at(0, 0.3), 800, { profile: prof });
  assert.equal(r.level, ALERT.ALARM);
  // au-dessus du plafond d'une zone voisine : rien
  assert.equal(airspaceAlerts([side], H, 3500, { profile: prof }).level, ALERT.NONE);
  // zone dangereuse : avertissement seulement quand on y est, à son altitude
  const dz = square('D18', 0, 0, 2, [0, 1, 0], [95, 6, 2], 2, 8);
  r = airspaceAlerts([dz], H, 800, { profile: prof });
  assert.equal(r.level, ALERT.WARN);
  assert.match(r.items[0].text, /zone dangereuse D18/);
  assert.equal(airspaceAlerts([dz], at(3), 800, { profile: prof }).level, ALERT.NONE);
  // pré-filtre : zones à moins de 6 km (la CTR est à 7 km)
  assert.deepEqual(zonesAround([rmz, ctr, side, square('Loin', 40, 0, 2, [0, 1, 0], [2000, 1, 1])], H).map((z) => z.n), ['RMZ', 'R']);
  assert.deepEqual(zonesAround([ctr], at(4)).map((z) => z.n), ['CTR']);
});

test('retour au terrain et carburant', () => {
  const pos = at(10);
  let b = returnHome(pos, H, { tas: 40, burn: 4, winds: [{ speed: 20, dir: 180, src: 'x' }] }); // retour vers le sud, vent du sud
  assert.ok(Math.abs(b.gs - 20) < 1e-6 && Math.abs(b.min - 30) < 0.1 && Math.abs(b.fuel - 2) < 0.01);
  b = returnHome(pos, H, { tas: 40, burn: 4, winds: [{ speed: 45, dir: 180, src: 'x' }] });
  assert.equal(b.min, Infinity);
  assert.equal(returnHome(H, H).min, 0);
  assert.equal(fuelLeft({ tank: 12, burn: 4 }, 90), 6);
});

test('alertes de vol : carburant, fin du jour, GPS', () => {
  const now = Date.parse('2026-11-28T16:00:00Z');
  const back = { min: 30, fuel: 2 };
  assert.equal(flightAlerts({ fuel: 3.5, reserveL: 2, back, nowMs: now })[0].level, ALERT.ALARM);
  assert.equal(flightAlerts({ fuel: 4.5, reserveL: 2, back, nowMs: now })[0].level, ALERT.WARN);
  assert.equal(flightAlerts({ fuel: 8, reserveL: 2, back, nowMs: now }).length, 0);
  const late = flightAlerts({ fuel: 8, reserveL: 2, back, nowMs: now, nightMs: now + 40 * 60e3 });
  assert.equal(late[0].level, ALERT.WARN);
  assert.match(late[0].text, /dans 40 min/);
  assert.equal(flightAlerts({ fuel: 8, reserveL: 2, back, nowMs: now, nightMs: now + 20 * 60e3 })[0].level, ALERT.ALARM);
  assert.equal(flightAlerts({ gps: { stale: true } })[0].level, ALERT.ALARM);
  assert.equal(flightAlerts({ gps: { bad: true, acc: 80 } })[0].level, ALERT.WARN);
  assert.equal(flightAlerts({ fuel: 8, reserveL: 2, back: { min: Infinity, fuel: Infinity }, nowMs: now })[0].level, ALERT.ALARM);
});

test('trace : enregistrement, résumé, GPX', () => {
  const t0 = Date.parse('2026-11-28T14:00:00Z');
  assert.ok(shouldRecord(null, { ...H, t: t0 }));
  assert.ok(!shouldRecord({ ...H, t: t0 }, { ...at(0.002), t: t0 + 1000 }));
  assert.ok(shouldRecord({ ...H, t: t0 }, { ...at(0.02), t: t0 + 1000 }));
  assert.ok(shouldRecord({ ...H, t: t0 }, { ...at(0.002), t: t0 + 6000 }));
  const track = [0, 1, 2, 3].map((k) => ({ ...at(k * 0.5), alt: 10 + k * 50, t: t0 + k * 60000 }));
  const s = trackSummary(track);
  assert.ok(Math.abs(s.dist - 1.5) < 0.01);
  assert.equal(s.min, 3);
  assert.equal(s.maxAlt, 160);
  assert.ok(Math.abs(s.maxSpeed - 30) < 0.1);
  const gpx = trackGpx(track, 'Vol <1>');
  assert.match(gpx, /<trkpt lat="45\.745000" lon="-1\.125000"><ele>10\.0<\/ele><time>2026-11-28T14:00:00\.000Z<\/time><\/trkpt>/);
  assert.match(gpx, /Vol &lt;1&gt;/);
  assert.ok(FLIGHT.warnKm > FLIGHT.alarmKm);
});
