// Relecture finale de sécurité (v1.6.0) : un test par défaut corrigé.
// Chaque test décrit la situation où l'appli montrait mieux que la réalité (ou se taisait).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wallTime, wallTimes, wallToMs, nextHourLabel, instantOf, zonedIso } from '../js/util.js';
import { parseAll, parseEnsembles } from '../js/meteo.js';
import { parseFieldBatch, hasWindAt, windAt } from '../js/grid.js';
import { aeroWindow, isAeroDay, sunInstants } from '../js/sun.js';
import { evaluateHour, defaultProfile, nowLevel, runIsLate, allRunsLate, LEVEL } from '../js/verdict.js';
import { toUV } from '../js/wind.js';
import { MODELS } from '../js/config.js';
import { liveObservation } from '../js/obs.js';
import { slotSummary } from '../js/ui.js';
import { access, ACCESS, limitAmslFt, topAmslFt, zoneBand, analyse, verdictReasons, airportsToWatch, airportsNear, APT, UNLIMITED_FT } from '../js/airspace.js';
import { evaluateRoute, airspaceAlong, airportsAlong, LEVEL as NAV, DEFAULT_MACHINE } from '../js/nav.js';
import { airspaceAlerts, airportAlerts, flightAlerts, returnHome, ALERT } from '../js/flight.js';

const TZ = 'Europe/Paris';

// ------------------------------------------------------------------ heures et changement d'heure
// Open-Meteo écrit toutes les heures d'une réponse avec le décalage du jour de la demande.
function rawHours(month, firstDay, days) {
  const out = [];
  for (let d = 0; d < days; d++) for (let h = 0; h < 24; h++) out.push(`2026-${month}-${String(firstDay + d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00`);
  return out;
}

function rawArome(month, firstDay, off, sunrise, sunset) {
  const time = rawHours(month, firstDay, 4);
  const days = [0, 1, 2, 3].map((d) => `2026-${month}-${String(firstDay + d).padStart(2, '0')}`);
  return {
    latitude: 45.74, longitude: -1.13, elevation: 5, timezone: TZ, utc_offset_seconds: off,
    // vent à 10 m = rang de l'heure reçue, pour suivre chaque valeur
    hourly: { time, wind_speed_10m: time.map((_, i) => i), wind_direction_10m: time.map(() => 270), wind_gusts_10m: time.map((_, i) => i + 2) },
    daily: { time: days, sunrise: days.map((d) => `${d}T${sunrise}`), sunset: days.map((d) => `${d}T${sunset}`) },
  };
}

test('heures : remises à l\'heure de la montre après un changement d\'heure, inchangées sinon', () => {
  // Demande du samedi 24 octobre 2026 (heure d'été, +2 h) ; retour à l'heure d'hiver le dimanche 25 à 3 h
  const raw = rawHours('10', 24, 4);
  const w = wallTimes(raw, 7200, TZ);
  assert.equal(w[raw.indexOf('2026-10-24T12:00')], '2026-10-24T12:00', 'avant le changement : rien ne bouge');
  assert.equal(w[raw.indexOf('2026-10-25T12:00')], '2026-10-25T11:00', 'dimanche midi « écrit » = 11 h à la montre');
  assert.deepEqual(w.slice(24, 29), ['2026-10-25T00:00', '2026-10-25T01:00', '2026-10-25T02:00', '2026-10-25T02:00', '2026-10-25T03:00']);
  assert.equal(wallTime('2026-10-25T18:50', 7200, TZ), '2026-10-25T17:50', 'coucher du soleil une heure plus tôt à la montre');
  // Passage à l'heure d'été le dimanche 29 mars 2026 : 2 h → 3 h
  const s = wallTimes(rawHours('03', 27, 4), 3600, TZ);
  assert.deepEqual(s.slice(48, 51), ['2026-03-29T00:00', '2026-03-29T01:00', '2026-03-29T03:00']);
  // Sans changement d'heure dans la période : la série est rendue telle quelle
  const plain = rawHours('12', 2, 4);
  assert.equal(wallTimes(plain, 3600, TZ), plain);
  assert.equal(wallTimes(plain, 3600, null), plain);
  // Aller-retour heure murale ↔ instant
  assert.equal(wallToMs('2026-10-25T17:50', TZ, 7200), Date.UTC(2026, 9, 25, 16, 50));
  assert.equal(wallToMs('2026-10-24T17:50', TZ, 7200), Date.UTC(2026, 9, 24, 15, 50));
  assert.equal(wallToMs('2026-07-01T12:00', TZ, 3600), Date.UTC(2026, 6, 1, 10, 0), 'décalage de départ faux : corrigé');
  assert.equal(instantOf('2026-10-25T12:00', 7200), Date.UTC(2026, 9, 25, 10, 0));
  assert.equal(nextHourLabel('2026-12-02T23:00', TZ, 3600), '2026-12-03T00:00');
  assert.equal(nextHourLabel('2026-03-29T01:00', TZ, 3600), '2026-03-29T03:00');
  assert.equal(nextHourLabel('2026-10-25T02:00', TZ, 7200), '2026-10-25T03:00');
  assert.equal(zonedIso(Date.UTC(2026, 11, 2, 11, 0), 'Nulle/Part', 3600), '2026-12-02T12:00', 'fuseau inconnu : décalage fixe');
});

test('prévision demandée avant le retour à l\'heure d\'hiver : heures et coucher du soleil du lendemain justes', () => {
  const j = rawArome('10', 24, 7200, '08:27', '18:52');
  const d = parseAll({ arome: { ok: true, jsons: [j] } });
  const md = d.models.arome;
  // Dimanche 11 h (montre) = l'heure reçue « 12:00 », 37e de la série
  assert.equal(md.w10[md.idx.get('2026-10-25T11:00')], 36);
  assert.equal(d.times.filter((t) => t === '2026-10-25T02:00').length, 1, 'l\'heure doublée n\'apparaît qu\'une fois');
  assert.equal(md.idx.get('2026-10-25T02:00'), 27, 'et c\'est la seconde (heure d\'hiver) qui est gardée');
  assert.deepEqual(d.dates.map((x) => x.date), ['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27']);
  assert.deepEqual(d.dates.map((x) => x.idx.length), [24, 24, 24, 23]);
  // Coucher du soleil : 18 h 52 le samedi, 17 h 52 à la montre le dimanche (même instant solaire)
  assert.equal(d.sun['2026-10-24'].sunset, '2026-10-24T18:52');
  assert.equal(d.sun['2026-10-25'].sunset, '2026-10-25T17:52');
  assert.equal(d.sun['2026-10-25'].sunrise, '2026-10-25T07:27');
  assert.equal(d.sun['2026-10-25'].sunsetMs, Date.UTC(2026, 9, 25, 16, 52));
  // Jour aéronautique du dimanche : jusqu'à 18 h 22, et non 19 h 22 comme l'appli l'annonçait
  const win = aeroWindow(d.sun['2026-10-25'].sunrise, d.sun['2026-10-25'].sunset);
  assert.ok(isAeroDay('2026-10-25T18:00', win));
  assert.ok(!isAeroDay('2026-10-25T19:00', win));
  assert.deepEqual(sunInstants(d.sun['2026-10-25'], TZ, 7200), { riseMs: Date.UTC(2026, 9, 25, 6, 27), setMs: Date.UTC(2026, 9, 25, 16, 52) });
  assert.deepEqual(sunInstants({ sunrise: '2026-10-25T07:27', sunset: '2026-10-25T17:52' }, TZ, 7200), { riseMs: Date.UTC(2026, 9, 25, 6, 27), setMs: Date.UTC(2026, 9, 25, 16, 52) }, 'anciennes données sans instants : recalculés');
  assert.equal(sunInstants(null, TZ, 0), null);
});

test('prévision demandée avant le passage à l\'heure d\'été : pas de cinquième jour, heures justes', () => {
  const d = parseAll({ arome: { ok: true, jsons: [rawArome('03', 27, 3600, '06:50', '19:20')] } });
  assert.deepEqual(d.dates.map((x) => x.date), ['2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30']);
  assert.equal(d.dates[2].idx.length, 23, 'dimanche : 23 heures');
  assert.ok(!d.times.includes('2026-03-29T02:00'));
  assert.equal(d.times[d.times.length - 1], '2026-03-30T23:00');
  assert.equal(d.models.arome.w10[d.models.arome.idx.get('2026-03-29T13:00')], 48 + 12, 'dimanche 13 h (montre) = heure reçue « 12:00 »');
  assert.equal(d.sun['2026-03-29'].sunset, '2026-03-29T20:20');
  // Un jour ordinaire : mêmes heures que celles reçues (même tableau)
  const j = rawArome('12', 2, 3600, '08:25', '17:20');
  assert.equal(parseAll({ arome: { ok: true, jsons: [j] } }).models.arome.times, j.hourly.time);
});

test('scénarios d\'ensemble et vents de la carte : mêmes heures murales que la prévision', () => {
  const time = rawHours('10', 24, 4);
  const hourly = { time, wind_speed_10m: time.map((_, i) => i), wind_gusts_10m: time.map((_, i) => i) };
  for (let m = 1; m <= 10; m++) { hourly[`wind_speed_10m_member${String(m).padStart(2, '0')}`] = hourly.wind_speed_10m; hourly[`wind_gusts_10m_member${String(m).padStart(2, '0')}`] = hourly.wind_gusts_10m; }
  // Données gardées par une ancienne version, sans leur fuseau : celui de la prévision sert
  const old = parseEnsembles({ iconeps: { ok: true, json: { latitude: 45.7, longitude: -1.1, hourly } } }, { timezone: TZ, utcOffset: 7200 });
  assert.equal(old.iconeps.idx.get('2026-10-25T11:00'), 36);
  const fresh = parseEnsembles({ iconeps: { ok: true, json: { latitude: 45.7, longitude: -1.1, timezone: TZ, utc_offset_seconds: 7200, hourly } } });
  assert.equal(fresh.iconeps.idx.get('2026-10-25T11:00'), 36);
  // Carte
  const pts = [{ key: 'arome:1830:-45', i: 1830, j: -45, lat: 45.75, lon: -1.125 }];
  const recs = parseFieldBatch('arome', [{ latitude: 45.75, longitude: -1.125, elevation: 5, timezone: TZ, utc_offset_seconds: 7200, hourly: { time, wind_speed_10m: time.map((_, i) => i), wind_direction_10m: time.map(() => 270) } }], pts);
  assert.equal(recs.length, 1);
  assert.ok(hasWindAt(recs[0], '2026-10-25T11:00'));
  assert.equal(windAt(recs[0], '2026-10-25T11:00', 10).speed, 36);
});

// ------------------------------------------------------------------ verdict
const T = '2026-11-28T12:00';
function md({ w = 8, dir = 270, g = 12 } = {}) {
  const lv = [{ h: 10, ...toUV(w, dir) }, { h: 100, ...toUV(w * 1.3, dir) }, { h: 300, ...toUV(w * 1.6, dir) }];
  return { idx: new Map([[T, 0]]), times: [T], w10: [w], d10: [dir], gust: [g], t2: [10], td2: [5], clow: [0], precip: [0], cape: [0], vis: [20000], levels: [lv], temps: [[]] };
}
const D = (...mds) => ({ models: Object.fromEntries(mds.map((m, i) => [MODELS[i].key, m])) });
const has = (r, re) => r.reasons.some((x) => re.test(x.text));

test('verdict : lever et coucher du soleil inconnus → jamais vert', () => {
  const ok = evaluateHour(D(md(), md()), T, defaultProfile(), { anyDir: true }, { win: aeroWindow('2026-11-28T08:20', '2026-11-28T17:23') });
  assert.equal(ok.level, LEVEL.GREEN);
  const r = evaluateHour(D(md(), md()), T, defaultProfile(), { anyDir: true }, { win: null, noSun: true });
  assert.equal(r.level, LEVEL.ORANGE);
  assert.ok(has(r, /lever et de coucher du soleil inconnues/));
});

test('verdict : axe non renseigné et rafales absentes → le vent moyen sert de repère pour le travers', () => {
  const r = evaluateHour(D(md({ w: 9, g: null }), md({ w: 9, g: null })), T, defaultProfile(), null, {});
  assert.ok(has(r, /Axe de décollage non renseigné : le vent de travers pourrait atteindre 9 km\/h/), JSON.stringify(r.reasons));
});

test('verdict : rafales ou vent en l\'air absents de tous les modèles → jamais vert', () => {
  const ok = evaluateHour(D(md(), md()), T, defaultProfile(), { anyDir: true }, {});
  assert.equal(ok.level, LEVEL.GREEN);
  const noGust = evaluateHour(D(md({ g: null }), md({ g: null })), T, defaultProfile(), { anyDir: true }, {});
  assert.equal(noGust.level, LEVEL.ORANGE);
  assert.ok(has(noGust, /Rafales non fournies par les modèles/));
  // Un seul modèle donne les rafales : le critère est jugé, pas d'alerte « absent »
  assert.ok(!has(evaluateHour(D(md({ g: null }), md()), T, defaultProfile(), { anyDir: true }, {}), /Rafales non fournies/));
  const flat = md();
  flat.levels = [[{ h: 10, ...toUV(8, 270) }]]; // seul le vent à 10 m est connu
  const noAloft = evaluateHour(D(flat, { ...flat }), T, defaultProfile(), { anyDir: true }, {});
  assert.equal(noAloft.level, LEVEL.ORANGE);
  assert.ok(has(noAloft, /Vent en l'air \(50 à 300 m\) non fourni/));
});

test('verdict : un niveau du modèle entre deux hauteurs fixes compte dans le vent en l\'air', () => {
  // 20 km/h du nord à 100 m, 30 km/h de l'est à 250 m, 12 km/h de l'est à 400 m : l'interpolation aux
  // hauteurs fixes (150, 200, 300 m) ne dépasse pas 24 km/h, alors que le modèle annonce 30 km/h à 250 m
  const m = md();
  m.levels = [[{ h: 10, ...toUV(8, 0) }, { h: 100, ...toUV(20, 0) }, { h: 250, ...toUV(30, 90) }, { h: 400, ...toUV(12, 90) }]];
  const r = evaluateHour(D(m, { ...m }), T, defaultProfile(), { anyDir: true }, {});
  assert.equal(Math.round(r.worst.aloft.val), 30);
  assert.equal(r.worst.aloft.v.aloftH, 250);
  assert.equal(r.level, LEVEL.RED, 'au-delà de la limite « vent en l\'air » du débutant (25 km/h)');
});

test('modèles tous en retard sur leur rythme de calcul → signalé (pas de vert)', () => {
  const now = Date.UTC(2026, 10, 28, 12, 0);
  const run = (hoursAgo, interval = 10800) => ({ init: now / 1000 - (hoursAgo + 2) * 3600, avail: now / 1000 - hoursAgo * 3600, interval });
  assert.equal(runIsLate(run(2), now), false);
  assert.equal(runIsLate(run(7), now), true, 'publié il y a 7 h pour un calcul toutes les 3 h');
  assert.equal(runIsLate(run(7, 21600), now), false, 'calcul toutes les 6 h : pas encore en retard');
  assert.equal(runIsLate(null, now), null);
  const d = D(md(), md(), md());
  const ids = MODELS.slice(0, 3).map((m) => m.sources[0].meta);
  assert.equal(allRunsLate(d, { [ids[0]]: run(30), [ids[1]]: run(26), [ids[2]]: run(40) }, now), true);
  assert.equal(allRunsLate(d, { [ids[0]]: run(30), [ids[1]]: run(2), [ids[2]]: run(40) }, now), false, 'un modèle à jour suffit');
  assert.equal(allRunsLate(d, { [ids[0]]: run(30), [ids[1]]: null, [ids[2]]: null }, now), false, 'un seul modèle d\'heure connue : on ne conclut pas');
  assert.equal(allRunsLate(d, null, now), false);
});

test('mesure en direct : la station la plus forte à moins de 15 km, pas seulement la plus proche', () => {
  const live = liveObservation([
    { name: 'Abritée', d: 2, ageMin: 5, wind: 6, gust: 8 },
    { name: 'Exposée', d: 9, ageMin: 10, wind: 14, gust: 22 },
    { name: 'Loin', d: 20, ageMin: 5, wind: 40, gust: 50 },
    { name: 'Vieille', d: 3, ageMin: 60, wind: 30, gust: 35 },
  ]);
  assert.equal(live.name, 'Exposée');
  assert.equal(live.count, 2);
  assert.equal(liveObservation([{ name: 'Loin', d: 20, ageMin: 5, wind: 40, gust: 50 }]), null);
});

test('verdict « maintenant » : le pire de l\'heure en cours et de la suivante, si elle est de jour', () => {
  const V = new Map([['12:00', { level: 0 }], ['13:00', { level: 2 }], ['14:00', { level: 1 }], ['18:00', { level: 2 }]]);
  const get = (h) => V.get(h);
  // 12 h 50 : vert à 12 h, rouge à 13 h → rouge, et les deux heures sont dites
  assert.deepEqual(nowLevel(get, '12:00', '13:00', true), { level: 2, hours: ['12:00', '13:00'] });
  assert.deepEqual(nowLevel(get, '13:00', '14:00', true), { level: 2, hours: ['13:00', '14:00'] });
  // L'heure suivante est de nuit : elle ne compte pas (la fin du jour est affichée à part)
  assert.deepEqual(nowLevel(get, '14:00', '18:00', false), { level: 1, hours: ['14:00'] });
  // Pas de prévision pour l'heure suivante : l'heure en cours seule ; aucune pour l'heure en cours : rien
  assert.deepEqual(nowLevel(get, '14:00', '15:00', true), { level: 1, hours: ['14:00'] });
  assert.equal(nowLevel(get, '09:00', '10:00', true), null);
});

test('créneaux : une heure seule est écrite « vers 14 h »', () => {
  const s = slotSummary({ bestLevel: 0, ranges: [{ start: '2026-11-28T14:00', end: '2026-11-28T14:00' }, { start: '2026-11-28T16:00', end: '2026-11-28T17:00' }] });
  assert.equal(s.text, 'Dans tes limites : vers 14 h, 16 h–17 h');
});

// ------------------------------------------------------------------ espaces aériens
const KM = 180 / (Math.PI * 6371);
const H = { lat: 45.745, lon: -1.125, name: 'Arvert' };
const cos = Math.cos((H.lat * Math.PI) / 180);
const at = (nKm, eKm = 0) => ({ lat: H.lat + nKm * KM, lon: H.lon + (eKm * KM) / cos });
function square(n, cy, cx, h, lo, hi, t = 1, c = 8) {
  const c0 = at(cy, cx);
  const dy = h * KM, dx = (h * KM) / cos;
  return { id: n, n, t, c, lo, hi, g: [[c0.lon - dx, c0.lat - dy, c0.lon + dx, c0.lat - dy, c0.lon + dx, c0.lat + dy, c0.lon - dx, c0.lat + dy, c0.lon - dx, c0.lat - dy]], b: [c0.lon - dx, c0.lat - dy, c0.lon + dx, c0.lat + dy] };
}

test('plafond d\'une zone en niveau de vol : jamais abaissé par une basse pression', () => {
  assert.equal(limitAmslFt([65, 6, 2], 0, 993), 6500 - 20.25 * 27, 'plancher : pression la plus basse (prudent)');
  assert.equal(topAmslFt([65, 6, 2], 0, 993), 6500, 'plafond : au moins la pression standard');
  assert.equal(topAmslFt([65, 6, 2], 0, 1030), 6500 + 16.75 * 27);
  assert.equal(topAmslFt([2000, 1, 1], 0, 993), 2000, 'altitude fixe : inchangée');
  // En vol à 1 700 ft par 993 hPa dans une zone sol → FL 20 : on est dedans (l'appli nous croyait au-dessus)
  const z = square('R BASSE', 0, 0, 2, [0, 1, 0], [20, 6, 2]);
  const r = airspaceAlerts([z], H, 1700, { profile: {}, qnh: 993 });
  assert.equal(r.level, ALERT.ALARM);
  assert.match(r.items[0].text, /Tu es dans R BASSE/);
});

test('zone aux limites illisibles : gardée, du sol à illimité', () => {
  assert.deepEqual(zoneBand({ lo: null, hi: null }, 50, 1013.25), { floor: 50, ceil: UNLIMITED_FT, surface: true });
  assert.deepEqual(zoneBand({ lo: [1000, 1, 1], hi: [2500, 1, 1] }, 50), { floor: 1000, ceil: 2500, surface: false });
  const p = { ...square('P SANS LIMITES', 0, 0, 2, null, null, 3), };
  const an = analyse([p], H, { groundFt: 15, profile: {} });
  assert.equal(an.blocked.length, 1, 'terrain dans la zone : bloqué');
  assert.equal(verdictReasons(an)[0].level, 2);
  assert.equal(airspaceAlerts([p], H, 900, { profile: {} }).level, ALERT.ALARM);
  assert.equal(airspaceAlong([p], at(-5), at(5), { altFt: 984, profile: {} })[0].kind, 'traverse');
});

test('zone de contrôle d\'aérodrome sans classe dans les données : interdite sans radio', () => {
  assert.equal(access({ t: 4, c: 8 }, {}).level, ACCESS.NO);
  assert.equal(access({ t: 4 }, { radio: true }).level, ACCESS.CARE);
  assert.equal(access({ t: 36, c: null }, {}).level, ACCESS.NO);
  assert.equal(access({ t: 4, c: 3 }, {}).level, ACCESS.NO);
  assert.equal(access({ t: 7, c: 8 }, {}).level, ACCESS.CARE, 'TMA sans classe : prudence, comme avant');
  // Itinéraire d'entraînement militaire (type 16) : gardé et considéré actif, comme une zone R
  assert.equal(access({ t: 16, c: 8 }, { radio: true, transponder: true }).level, ACCESS.NO);
});

const APTS = [
  { id: 'base', n: 'MA BASE ULM', t: 6, p: [at(0.5).lon, at(0.5).lat] },
  { id: 'heli', n: 'HOPITAL', t: 7, p: [at(1).lon, at(1).lat] },
  { id: 'clos', n: 'FERME', t: 8, p: [at(2).lon, at(2).lat] },
  { id: 'ad', n: 'MARENNES', icao: 'LFJI', t: 2, p: [at(10).lon, at(10).lat] },
  { id: 'para', n: 'ROYAN MEDIS', icao: 'LFCY', t: 9, sk: true, p: [at(0, 15).lon, at(0, 15).lat] },
];

test('aérodromes à surveiller : ni hélistation, ni terrain fermé, ni le terrain de départ', () => {
  const w = airportsToWatch(APTS, H);
  assert.deepEqual(w.map((a) => a.id), ['ad', 'para']);
  assert.deepEqual(airportsToWatch(APTS, null).map((a) => a.id), ['base', 'ad', 'para']);
  assert.deepEqual(airportsToWatch(null, H), []);
  // À 2 km de l'aérodrome, à 300 m sol : trop près ; à 3 km : non ; parachutage : jusqu'à 4 km
  const p2 = at(8);
  assert.equal(airportsNear(w, p2.lat, p2.lon, 300)[0].ap.id, 'ad');
  assert.ok(Math.abs(airportsNear(w, p2.lat, p2.lon, 300)[0].km - 2) < 0.02);
  assert.ok(Math.abs(airportsNear(w, p2.lat, p2.lon, 300)[0].dir) < 1, 'aérodrome au nord');
  assert.equal(airportsNear(w, at(7).lat, at(7).lon, 300).length, 0);
  assert.equal(airportsNear(w, at(0, 11.5).lat, at(0, 11.5).lon, 300)[0].ap.id, 'para');
  assert.equal(airportsNear(w, at(0, 10.5).lat, at(0, 10.5).lon, 300).length, 0);
  // Au-dessus de 600 m sol : on passe au-dessus des circuits, pas des parachutistes
  assert.equal(airportsNear(w, p2.lat, p2.lon, APT.aboveM).length, 0);
  assert.equal(airportsNear(w, at(0, 13).lat, at(0, 13).lon, 1200)[0].ap.id, 'para');
});

// ------------------------------------------------------------------ navigation
const base = (o = {}) => ({
  machine: { ...DEFAULT_MACHINE },
  depMs: Date.parse('2026-11-28T13:00:00Z'),
  isoAt: (ms) => `${new Date(ms + 3600e3).toISOString().slice(0, 13)}:00`, // heure de Paris en hiver
  winds: () => [],
  ...o,
});
const issue = (ev, re) => ev.issues.find((x) => re.test(x.text));

test('navigation : la limite « vent en l\'air » se juge sur le vent le plus fort annoncé, même de dos', () => {
  // Cap au nord : un modèle annonce 32 km/h de sud (vent de dos), l'autre 8 km/h de nord (vent de face).
  // Le pire pour la vitesse sol est le vent de face ; le plus fort, celui de dos, dépasse la limite de 25.
  const winds = () => [{ speed: 32, dir: 180, src: 'AROME' }, { speed: 8, dir: 0, src: 'ARPEGE' }];
  const ev = evaluateRoute([H, at(5)], base({ winds, aloftLimit: 25 }));
  assert.ok(Math.abs(ev.legs[0].gs - 32) < 1e-6, 'vitesse sol au pire vent : 40 − 8');
  const x = issue(ev, /vent 32 km\/h à 300 m \(AROME\) · ta limite en l'air 25/);
  assert.ok(x && x.level === NAV.NO, JSON.stringify(ev.issues));
  // Proche de la limite : orange
  const ev2 = evaluateRoute([H, at(5)], base({ winds: () => [{ speed: 21, dir: 180, src: 'AROME' }, { speed: 8, dir: 0, src: 'ARPEGE' }], aloftLimit: 25 }));
  assert.equal(issue(ev2, /vent 21 km\/h à 300 m \(AROME\), proche de ta limite/).level, NAV.CARE);
});

test('navigation : passer juste au-dessus d\'une zone interdite, ou la frôler à cette altitude, est signalé', () => {
  const low = square('R BASSE', 0, 0, 2, [0, 1, 0], [700, 1, 1]);
  // Croisière à 984 ft : 284 ft au-dessus du plafond de la zone
  let r = airspaceAlong([low], at(-5), at(5), { altFt: 984, profile: {} });
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, 'dessus');
  assert.ok(Math.abs(r[0].gapFt - 284) < 1e-6);
  assert.equal(airspaceAlong([low], at(-5), at(5), { altFt: 1100, profile: {} }).length, 0, 'marge suffisante');
  // Route qui longe la zone à 300 m, 200 ft au-dessus de son plafond
  r = airspaceAlong([low], at(-5, 2.3), at(5, 2.3), { altFt: 900, profile: {} });
  assert.equal(r[0].kind, 'frole');
  const ev = evaluateRoute([H, at(-5), at(5)], base({ zones: [square('R BASSE', 0, 6, 2, [0, 1, 0], [700, 1, 1])], groundFt: 0 }));
  assert.equal(ev.level <= NAV.CARE, true);
  const ev2 = evaluateRoute([at(-5), at(5)], base({ zones: [low], groundFt: 0 }));
  assert.equal(issue(ev2, /passe à moins de 290 ft au-dessus de R Basse \(interdit pour toi en dessous\)/).level, NAV.CARE);
});

test('navigation : aérodromes et parachutage sur la route', () => {
  const w = airportsToWatch(APTS, H);
  // Branche vers le nord qui passe à 1 km à l'ouest de l'aérodrome
  let near = airportsAlong(w, at(5, -1), at(15, -1), 300);
  assert.equal(near.length, 1);
  assert.ok(Math.abs(near[0].km - 1) < 0.05);
  assert.equal(airportsAlong(w, at(5, -4), at(15, -4), 300).length, 0);
  assert.equal(airportsAlong(w, at(5, -1), at(15, -1), 800).length, 0, 'au-dessus des circuits');
  const ev = evaluateRoute([H, at(9, -1)], base({ airports: APTS }));
  const x = issue(ev, /passe à 1,[0-4] km de l'aérodrome Marennes \(LFJI\) : sans radio, reste à l'écart de son circuit de piste/);
  assert.ok(x && x.level === NAV.CARE, JSON.stringify(ev.issues));
  assert.ok(!issue(ev, /MA BASE ULM/i), 'le terrain de départ ne s\'alerte pas lui-même');
  // Parachutage : signalé à 3 km, même en croisière haute
  const ev2 = evaluateRoute([at(3, 5), at(3, 20)], base({ airports: APTS, machine: { ...DEFAULT_MACHINE, cruiseM: 1000 } }));
  assert.match(issue(ev2, /Royan Medis/).text, /passe à 3,0 km de Royan Medis \(LFCY\), terrain avec parachutage : passe au large/);
  assert.ok(!issue(evaluateRoute([H, at(5)], base({ airports: APTS })), /aérodrome|parachutage/), 'route loin de tout aérodrome');
});

test('navigation : l\'heure pleine qui suit l\'arrivée compte ; verdict absent ou zones non chargées → à revoir', () => {
  // Départ 14 h (heure de Paris), 5 km : arrivée 14 h 07. L'heure de 15 h encadre la fin du vol.
  const verdictAt = (iso) => ({ '2026-11-28T14:00': 0, '2026-11-28T15:00': 2 }[iso] ?? null);
  const ev = evaluateRoute([H, at(5)], base({ verdictAt }));
  assert.equal(issue(ev, /Verdict météo du terrain hors de tes limites pendant le vol \(15 h\)/).level, NAV.NO);
  // … sauf si 15 h tombe dans la nuit aéronautique (jugée à part, à la minute)
  const night = evaluateRoute([H, at(5)], base({ verdictAt, nightMs: Date.parse('2026-11-28T13:40:00Z') }));
  assert.ok(!issue(night, /Verdict météo/), JSON.stringify(night.issues));
  // Pas de verdict (prévision trop ancienne ou trop lointaine) : la route n'est plus « sans alerte »
  const unk = evaluateRoute([H, at(5)], base({ verdictAt: (iso) => (iso === '2026-11-28T14:00' ? 3 : null) }));
  assert.equal(issue(unk, /Pas de verdict météo du terrain pour une partie du vol \(vers 14 h\)/).level, NAV.CARE);
  const nz = evaluateRoute([H, at(5)], base({ zonesMissing: true }));
  assert.equal(issue(nz, /Zones aériennes non chargées/).level, NAV.CARE);
  const na = evaluateRoute([H, at(5)], base({ airportsMissing: true }));
  assert.equal(issue(na, /Aérodromes non chargés : circuits de piste et terrains de parachutage non vérifiés/).level, NAV.CARE);
  assert.ok(!issue(evaluateRoute([H, at(5)], base()), /erdict météo|Zones aériennes|Aérodromes non chargés/), 'rien de tout cela quand tout est connu');
});

// ------------------------------------------------------------------ vol
test('vol : juste au-dessus d\'une zone interdite, ou à côté à cette altitude → avertissement', () => {
  const rmz = square('RMZ', 0, 0, 2, [0, 1, 0], [2000, 1, 1], 6, 6);
  let r = airspaceAlerts([rmz], H, 2100, { profile: {} });
  assert.equal(r.level, ALERT.WARN);
  assert.match(r.items[0].text, /RMZ juste en dessous : son plafond est à 2000 ft, tu es à 2100 ft\. Ne descends pas\./);
  assert.equal(airspaceAlerts([rmz], H, 2300, { profile: {} }).level, ALERT.NONE);
  // Bord de la zone à 500 m, 100 ft au-dessus de son plafond
  const side = square('R', 0, 2.5, 2, [0, 1, 0], [3000, 1, 1]);
  r = airspaceAlerts([side], H, 3100, { profile: {} });
  assert.equal(r.level, ALERT.WARN);
  assert.match(r.items[0].text, /R à 500 m, direction E/);
  assert.equal(airspaceAlerts([side], H, 3300, { profile: {} }).level, ALERT.NONE);
});

test('vol : aérodrome et parachutage proches', () => {
  const w = airportsToWatch(APTS, H);
  const a = airportAlerts(w, at(8.5), 200);
  assert.equal(a.length, 1);
  assert.equal(a[0].level, ALERT.WARN);
  assert.match(a[0].text, /Aérodrome Marennes \(LFJI\) à 1,5 km, direction N : reste à l'écart de son circuit de piste\./);
  assert.match(airportAlerts(w, at(0, 12), 1500)[0].text, /Parachutage à Royan Medis \(LFCY\), à 3,0 km, direction E : éloigne-toi\./);
  assert.equal(airportAlerts(w, H, 200).length, 0);
  assert.equal(airportAlerts([], H, 200).length, 0);
});

test('vol : fin du jour signalée même sans terrain de retour ; heure inconnue signalée', () => {
  const now = Date.parse('2026-11-28T16:00:00Z');
  let a = flightAlerts({ fuel: null, reserveL: 2, back: null, nowMs: now, nightMs: now + 10 * 60e3, gps: null });
  assert.equal(a[0].level, ALERT.WARN);
  assert.match(a[0].text, /Fin du jour aéronautique dans 10 min\./);
  a = flightAlerts({ fuel: null, reserveL: 2, back: { min: Infinity, fuel: Infinity }, nowMs: now, nightMs: now - 60e3, gps: null });
  assert.ok(a.some((x) => x.level === ALERT.ALARM && /Fin du jour aéronautique : rentre/.test(x.text)));
  a = flightAlerts({ fuel: null, reserveL: 2, back: { min: 12, fuel: 0.8 }, nowMs: now, nightMs: now + 25 * 60e3, gps: null });
  assert.match(a[0].text, /Fin du jour aéronautique dans 25 min \(retour 12 min\)\./);
  a = flightAlerts({ fuel: null, reserveL: 2, back: null, nowMs: now, nightMs: null, gps: null, nightUnknown: true });
  assert.match(a[0].text, /Heure de fin du jour inconnue/);
  assert.equal(flightAlerts({ fuel: null, reserveL: 2, back: null, nowMs: now, nightMs: null, gps: null }).length, 0, 'au sol : pas d\'alerte');
  // Retour calculé sans vent connu : c'est dit
  assert.equal(returnHome(at(5), H, { tas: 40, burn: 4, winds: [] }).noWind, true);
  assert.equal(returnHome(at(5), H, { tas: 40, burn: 4, winds: [{ speed: 10, dir: 180, src: 'x' }] }).noWind, false);
});

// ------------------------------------------------------------------ mise à jour de l'appli
test('service worker : la page et son code viennent de la même version gardée', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /req\.mode === 'navigate'/);
  assert.match(sw, /c\.match\('\.\/index\.html'\)/, 'page servie depuis la copie de cette version');
  assert.doesNotMatch(sw, /(^|[^.\w])caches\.match\(/m, 'jamais de recherche dans les copies d\'autres versions');
  assert.doesNotMatch(sw, /fetch\(req\)\.catch\(\(\) => caches/, 'plus de page prise d\'abord sur le réseau');
  // Une mise à jour attend qu'on la demande : pas de fichiers changés sous une page ouverte
  assert.match(sw, /self\.registration\.active \? caches\.keys\(\) : null/);
  assert.match(sw, /event\.data === 'skipWaiting'/);
  assert.equal((sw.match(/self\.skipWaiting\(\)/g) || []).length, 2, 'première installation (ou appli ≤ 1.5), et à la demande');
  // Tous les fichiers de l'appli sont dans la liste gardée hors ligne
  const shell = [...sw.matchAll(/'\.\/(js\/[a-z]+\.js)'/g)].map((m) => m[1]);
  for (const f of ['js/app.js', 'js/util.js', 'js/sun.js', 'js/airspace.js', 'js/flight.js', 'js/flightui.js', 'js/nav.js', 'js/navmap.js', 'js/map.js', 'js/grid.js', 'js/prevol.js', 'js/quota.js']) assert.ok(shell.includes(f), f);
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /S\.updated = true/);
  assert.match(app, /w\.postMessage\('skipWaiting'\)/);
  assert.match(app, /if \(mapApi && mapApi\.flying\) \{ toast\('Termine d\\'abord le vol/, 'jamais de rechargement pendant un vol');
  assert.match(app, /!mapApi && !mapPromise && S\.updated/, 'pas de carte chargée avec un mélange de versions');
});
