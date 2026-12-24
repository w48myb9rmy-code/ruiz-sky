// Tests automatiques des calculs (node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { toUV, fromUV, interpolateProfile, windClass, spreadClass, findInversion, condensationHeight } from '../js/wind.js';
import { speedFromKmh, fmtSpeed, cardinal, fmtHeight, windFrom, windDeg } from '../js/units.js';
import { aeroWindow, isAeroDay, minToHHMM, minutesOf } from '../js/sun.js';
import { parseModel, parseAll, sourceVars, buildUrl, parseCoords, looksOffline, friendlyError } from '../js/meteo.js';
import { MODELS, HEIGHT_ROWS } from '../js/config.js';
import { buildColumns, buildSurfaceTable, buildProfileTable, buildSkyTable, statsAt, skyKind, SKY } from '../js/ui.js';
import { esc, dayLabel, ageText } from '../js/util.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('direction et vitesse : aller-retour u/v exact pour toutes les directions', () => {
  for (let dir = 0; dir < 360; dir += 7.5) {
    for (const s of [0.5, 5, 18, 47.3]) {
      const { u, v } = toUV(s, dir);
      const r = fromUV(u, v);
      assert.ok(near(r.speed, s, 1e-9), `vitesse ${s} à ${dir}°`);
      assert.ok(angDiff(r.dir, dir) < 1e-6, `direction ${dir}° → ${r.dir}`);
    }
  }
});

test('convention météo : vent du nord = air qui va vers le sud', () => {
  const n = toUV(10, 0);
  assert.ok(near(n.u, 0) && near(n.v, -10));
  const w = toUV(10, 270); // vent d'ouest : l'air va vers l'est
  assert.ok(near(w.u, 10) && near(w.v, 0, 1e-9));
});

test('interpolation : valeur exacte aux niveaux, vectorielle entre deux, pas d\'extrapolation', () => {
  const lv = [
    { h: 10, ...toUV(10, 350) },
    { h: 100, ...toUV(10, 10) },
    { h: 600, ...toUV(30, 270) },
  ];
  const e = interpolateProfile(lv, 100);
  assert.ok(e.exact && near(e.speed, 10, 1e-9) && angDiff(e.dir, 10) < 1e-9);
  // 350° et 10° : le milieu doit être 0° (nord), surtout pas 180°
  const mid = interpolateProfile(lv, 55);
  assert.equal(mid.exact, false);
  assert.ok(angDiff(mid.dir, 0) < 1e-9, `direction ${mid.dir}`);
  assert.ok(mid.speed < 10 && mid.speed > 9.8);
  assert.equal(interpolateProfile(lv, 5), null);
  assert.equal(interpolateProfile(lv, 601), null);
  assert.equal(interpolateProfile([], 10), null);
});

test('classes de couleur et écarts', () => {
  assert.equal(windClass(0), 0);
  assert.equal(windClass(4.9), 0);
  assert.equal(windClass(5), 1);
  assert.equal(windClass(24.9), 4);
  assert.equal(windClass(25), 5);
  assert.equal(windClass(50), 8);
  assert.equal(windClass(null), 'na');
  assert.equal(spreadClass(9.9), 'sp0');
  assert.equal(spreadClass(10), 'sp1');
  assert.equal(spreadClass(15), 'sp2');
});

test('unités', () => {
  assert.ok(near(speedFromKmh(18.52, 'kt'), 10, 1e-9));
  assert.ok(near(speedFromKmh(36, 'ms'), 10, 1e-9));
  assert.equal(fmtSpeed(18.4, 'kmh'), '18');
  assert.equal(fmtSpeed(18.52, 'kt'), '10');
  assert.equal(fmtSpeed(18, 'ms'), '5,0');
  assert.equal(fmtSpeed(null, 'kmh'), '—');
  assert.equal(cardinal(0), 'N');
  assert.equal(cardinal(359), 'N');
  assert.equal(cardinal(315), 'NO');
  assert.equal(cardinal(247.5), 'OSO');
  assert.equal(cardinal(90), 'E');
  assert.equal(fmtHeight(322, 'm'), '300 m');
  assert.equal(fmtHeight(305, 'ft'), '1000 ft');
});

test('jour aéronautique : lever − 30 min, coucher + 30 min', () => {
  const w = aeroWindow('2026-11-28T08:20', '2026-11-28T17:23', 30);
  assert.equal(minToHHMM(w.start), '07:50');
  assert.equal(minToHHMM(w.end), '17:53');
  assert.equal(isAeroDay('2026-11-28T07:00', w), false);
  assert.equal(isAeroDay('2026-11-28T08:00', w), true);
  assert.equal(isAeroDay('2026-11-28T17:00', w), true);
  assert.equal(isAeroDay('2026-11-28T18:00', w), false);
  assert.equal(minutesOf('2026-11-28T17:53'), 17 * 60 + 53);
});

test('inversion et base des nuages', () => {
  assert.equal(findInversion([{ h: 2, t: 10 }, { h: 100, t: 9 }, { h: 500, t: 6 }]), null);
  const inv = findInversion([{ h: 2, t: 4 }, { h: 20, t: 4.8 }, { h: 100, t: 6 }, { h: 200, t: 5.5 }]);
  assert.deepEqual([inv.base, inv.top], [2, 100]);
  assert.ok(near(inv.delta, 2, 1e-9));
  assert.equal(condensationHeight(12, 8), 500);
  assert.equal(condensationHeight(8, 9), 0);
  assert.equal(condensationHeight(null, 9), null);
});

// ---------- Données simulées au format exact d'Open-Meteo ----------
const TIMES = ['2026-11-28T07:00', '2026-11-28T08:00', '2026-11-28T09:00', '2026-11-28T10:00', '2026-11-29T10:00'];
function fake(src, primary, { elev = 4, shiftTimes = false, holes = [] } = {}) {
  const n = TIMES.length;
  const hourly = { time: shiftTimes ? [...TIMES].reverse() : [...TIMES] };
  for (const v of sourceVars(src, primary)) {
    hourly[v] = Array.from({ length: n }, (_, i) => {
      const t = hourly.time[i];
      const hour = Number(t.slice(11, 13));
      if (holes.includes(t)) return null;
      let m;
      if ((m = v.match(/^wind_speed_(\d+)m$/))) return 10 + Number(m[1]) / 20 + hour;
      if ((m = v.match(/^wind_direction_(\d+)m$/))) return (250 + Number(m[1]) / 10) % 360;
      if ((m = v.match(/^geopotential_height_(\d+)hPa$/))) return { 1000: 190, 975: 400, 950: 600, 925: 830, 900: 1060, 850: 1500, 800: 1950, 700: 3000 }[m[1]];
      if ((m = v.match(/^wind_speed_(\d+)hPa$/))) return 20 + (1000 - Number(m[1])) / 10;
      if ((m = v.match(/^wind_direction_(\d+)hPa$/))) return 280;
      if ((m = v.match(/^temperature_(\d+)hPa$/))) return 8 - (1000 - Number(m[1])) / 20;
      if ((m = v.match(/^temperature_(\d+)m$/))) return 7 + Number(m[1]) / 100;
      return { wind_gusts_10m: 30 + hour, temperature_2m: 7, dew_point_2m: 5, cloud_cover_low: 80, cloud_cover_mid: 10, cloud_cover_high: 0, precipitation: 0.2, cape: 0 }[v];
    });
  }
  return {
    latitude: 45.62, longitude: -1.03, elevation: elev, timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly,
    daily: primary ? { time: ['2026-11-28', '2026-11-29'], sunrise: ['2026-11-28T08:20', '2026-11-29T08:21'], sunset: ['2026-11-28T17:23', '2026-11-29T17:22'] } : undefined,
  };
}
const M = (k) => MODELS.find((m) => m.key === k);

test('AROME : niveaux sol 10–200 m puis niveaux de pression au-dessus, convertis en hauteur sol', () => {
  const m = M('arome');
  const md = parseModel(m, [fake(m.sources[0], true)]);
  const hs = md.levels[3].map((l) => Math.round(l.h));
  // 1000 hPa (186 m sol) est ignoré car sous le dernier niveau "sol" (200 m) + 25 m
  assert.deepEqual(hs, [10, 20, 50, 100, 150, 200, 596, 826, 1056, 1496, 1946, 2996]);
  const r10 = interpolateProfile(md.levels[3], 10);
  assert.ok(near(r10.speed, 10 + 0.5 + 10, 1e-9));
  const r = interpolateProfile(md.levels[3], 596);
  assert.ok(r.exact && near(r.speed, 25, 1e-9) && angDiff(r.dir, 280) < 1e-9);
  assert.equal(interpolateProfile(md.levels[3], 300).exact, false);
});

test('AROME HD : rien au-dessus de 100 m (pas d\'invention)', () => {
  const m = M('aromehd');
  const md = parseModel(m, [fake(m.sources[0], true)]);
  assert.ok(interpolateProfile(md.levels[0], 100));
  assert.equal(interpolateProfile(md.levels[0], 150), null);
});

test('ECMWF : fusion des deux sources, même si les heures arrivent dans un autre ordre', () => {
  const m = M('ecmwf');
  const md = parseModel(m, [fake(m.sources[0], true), fake(m.sources[1], false, { shiftTimes: true })]);
  const hs = md.levels[0].map((l) => Math.round(l.h));
  assert.deepEqual(hs, [10, 100, 186, 826, 1496, 2996]);
  assert.ok(near(md.levels[0][2].u, toUV(20, 280).u, 1e-9));
});

test('terrain en altitude : les niveaux de pression sous le sol sont ignorés', () => {
  const m = M('arome');
  const md = parseModel(m, [fake(m.sources[0], true, { elev: 900 })]);
  for (const l of md.levels[0]) assert.ok(l.h > 0, `niveau à ${l.h} m`);
  const hs = md.levels[0].map((l) => Math.round(l.h));
  assert.deepEqual(hs, [10, 20, 50, 100, 150, 200, 600, 1050, 2100]);
});

test('heures sans données : le modèle affiche « — »', () => {
  const m = M('arome');
  const md = parseModel(m, [fake(m.sources[0], true, { holes: ['2026-11-29T10:00'] })]);
  assert.equal(md.levels[4].length, 0);
  assert.equal(md.w10[4], null);
});

test('assemblage complet, colonnes, tableaux', () => {
  const raw = {};
  for (const m of MODELS) raw[m.key] = { ok: true, jsons: m.sources.map((s, si) => fake(s, si === 0)) };
  raw.iconeu = { ok: false, error: 'pas de réponse' };
  const d = parseAll(raw);
  assert.equal(d.times.length, 5);
  assert.deepEqual(d.dates.map((x) => x.date), ['2026-11-28', '2026-11-29']);
  assert.equal(d.errors.iconeu, 'pas de réponse');
  assert.equal(d.sun['2026-11-28'].sunrise, '2026-11-28T08:20');

  const st = { speed: 'kmh', height: 'm', hours: 'aero', model: 'arome' };
  const cols = buildColumns(d, d.dates[0], st, '2026-11-28T09:12');
  assert.deepEqual(cols.list.map((c) => c.label), ['7h', '8h', '9h', '10h']);
  assert.deepEqual(cols.list.map((c) => c.night), [true, false, false, false]);
  assert.deepEqual(cols.list.map((c) => c.now), [false, false, true, false]);

  const s = statsAt(d, '2026-11-28T10:00');
  assert.equal(s.n, 4); // ICON-EU en panne
  const surf = buildSurfaceTable(d, cols, st);
  // AROME à 10 h : vent 10 m = 10 + 0,5 + 10 = 20,5 → « 21 » (arrondi), rafales 40
  assert.match(surf, /data-x="s\|arome\|2026-11-28T10:00"><svg class="fl"[^>]*><path d="M[^"]+Z"[^>]*\/><\/svg><b>21<\/b><i>40<\/i>/);
  assert.match(surf, /ICON-EU<small>7 km<\/small><\/th>(<td class="na[^"]*">—<\/td>){4}/);

  const prof = buildProfileTable(d, cols, st, 'arome');
  const rows = HEIGHT_ROWS.m.length + 2;
  assert.equal((prof.match(/<tr>|<tr class="sep">/g) || []).length, rows + 1);
  assert.match(prof, /data-x="p\|arome\|2026-11-28T10:00\|1500">/);

  const sky = buildSkyTable(d, cols, st, 'arome');
  // Première ligne : un pictogramme du ciel par heure
  assert.match(sky, /<tbody><tr><th class="rh" scope="row">Ciel<small>/);
  assert.equal((sky.match(/<svg class="skyi"/g) || []).length, (sky.match(/class="skyc/g) || []).length);
  assert.ok((sky.match(/<use href="#sky-[a-z0-9-]+"\/>/g) || []).length >= 1);
  assert.match(sky, />2,0</); // écart T − Td = 7 − 5
  assert.match(sky, />250</); // base estimée 125 × 2 = 250 m

  const ft = buildProfileTable(d, cols, { ...st, height: 'ft' }, 'arome');
  assert.match(ft, /5000 ft/);
});

test('URL de l\'API : bon modèle, heures locales, km/h', () => {
  const u = new URL(buildUrl({ lat: 45.62811, lon: -1.03153 }, M('arome').sources[0], true));
  assert.equal(u.searchParams.get('models'), 'meteofrance_arome_france');
  assert.equal(u.searchParams.get('timezone'), 'auto');
  assert.equal(u.searchParams.get('wind_speed_unit'), 'kmh');
  assert.equal(u.searchParams.get('latitude'), '45.6281');
  assert.ok(u.searchParams.get('hourly').includes('geopotential_height_950hPa'));
  assert.equal(u.searchParams.get('daily'), 'sunrise,sunset');
});

test('coordonnées tapées à la main', () => {
  assert.deepEqual(parseCoords('45.62, -1.03'), { lat: 45.62, lon: -1.03 });
  assert.deepEqual(parseCoords('45,62 -1,03'), { lat: 45.62, lon: -1.03 });
  assert.deepEqual(parseCoords('45.62;-1.03'), { lat: 45.62, lon: -1.03 });
  assert.deepEqual(parseCoords('45.62,-1.03'), { lat: 45.62, lon: -1.03 });
  assert.deepEqual(parseCoords('45,62, -1,03'), { lat: 45.62, lon: -1.03 }, 'virgules décimales et virgule de séparation');
  assert.deepEqual(parseCoords('45,62,-1,03'), { lat: 45.62, lon: -1.03 });
  assert.deepEqual(parseCoords(' 45.62°, -1.03° '), { lat: 45.62, lon: -1.03 });
  assert.deepEqual(parseCoords('45 -1'), { lat: 45, lon: -1 });
  assert.equal(parseCoords('Royan'), null);
  assert.equal(parseCoords('95, 10'), null);
  assert.equal(parseCoords('45.62,'), null, 'saisie en cours : pas de longitude 0 inventée');
  assert.equal(parseCoords('45.62, '), null);
  assert.equal(parseCoords('Saint-Jean, 17'), null);
  assert.equal(parseCoords('Paris 15'), null);
  assert.equal(parseCoords('1e1, 2'), null);
});

test('prévision non reçue : connexion du téléphone ou serveur météo, selon que les mesures sont arrivées', () => {
  const echec = friendlyError(new TypeError('Failed to fetch'));
  assert.equal(echec, 'pas de réponse');
  assert.equal(friendlyError(new TypeError('Load failed')), 'pas de réponse', 'message de Safari');
  assert.equal(looksOffline(echec, false, false), true, 'téléphone hors ligne');
  assert.equal(looksOffline(echec, true, false), true);
  assert.equal(looksOffline(echec, false, true), true, 'rien ne répond nulle part : c\'est la connexion, même « en ligne »');
  assert.equal(looksOffline('délai dépassé', false, true), true, 'réseau trop faible');
  assert.equal(looksOffline(echec, true, true), false, 'les mesures sont arrivées : c\'est le serveur météo');
  assert.equal(looksOffline('délai dépassé', true, true), false);
  assert.equal(looksOffline('erreur 503', false, true), false, 'le serveur a répondu : ce n\'est pas le réseau');
  assert.equal(looksOffline('pas de données pour ce lieu', false, true), false);
});

test('vent écrit en mots : calme, direction variable, nord à 360°', () => {
  assert.equal(windFrom(20, 12), 'du NNE');
  assert.equal(windFrom(20, 12, { deg: true }), 'du NNE (020°)');
  assert.equal(windFrom(0, 0), 'calme', 'METAR 00000KT : pas de « du N » pour un vent nul');
  assert.equal(windFrom(0, 0.4, { deg: true }), 'calme');
  assert.equal(windFrom(null, 8), 'direction variable');
  assert.equal(windFrom(null, 0), 'calme');
  assert.equal(windFrom(0, 9, { deg: true }), 'du N (360°)', 'le nord s\'écrit 360, 000 veut dire calme');
  assert.equal(windFrom(360, 9, { deg: true }), 'du N (360°)');
  assert.equal(windFrom(359.7, 9, { deg: true }), 'du N (360°)');
  assert.equal(windDeg(5), '005');
  assert.equal(windDeg(-10), '350');
  assert.equal(windDeg(725), '005');
});

test('âge d\'une mesure : une seule écriture', () => {
  assert.equal(ageText(0), 'à l’instant');
  assert.equal(ageText(1), 'il y a 1 min');
  assert.equal(ageText(12.4), 'il y a 12 min');
  assert.equal(ageText(59.6), 'il y a 1 h 00');
  assert.equal(ageText(72), 'il y a 1 h 12');
  assert.equal(ageText(5 * 60 + 59), 'il y a 5 h 59');
  assert.equal(ageText(6 * 60 + 10), 'il y a 6 h');
  assert.equal(ageText(47 * 60), 'il y a 47 h');
  assert.equal(ageText(50 * 60), 'il y a 2 j');
  assert.equal(ageText(-3), 'à l’instant', 'horloge du téléphone en retard : pas d\'âge négatif');
});

test('sécurité de l\'affichage et libellés', () => {
  assert.equal(esc('<img src=x onerror=1>'), '&lt;img src=x onerror=1&gt;');
  assert.equal(dayLabel('2026-11-28', '2026-11-28'), "Aujourd'hui");
  assert.equal(dayLabel('2026-11-29', '2026-11-28'), 'Demain');
  assert.equal(dayLabel('2026-11-30', '2026-11-28'), 'lun. 30');
});

test('le plus fort : une rafale sous le vent moyen compte comme le vent moyen', () => {
  const m = MODELS.find((x) => x.key === 'arome');
  const json = fake(m.sources[0], true);
  json.hourly.wind_gusts_10m = json.hourly.wind_gusts_10m.map(() => 5); // rafales absurdes
  const d = parseAll({ arome: { ok: true, jsons: [json] } });
  const s = statsAt(d, '2026-11-28T10:00');
  assert.ok(near(s.maxG, s.maxW, 1e-9), `rafale ${s.maxG} / moyen ${s.maxW}`);
});

test('pictogramme du ciel : pluie, orage possible, brouillard, puis nuages (cirrus comptés pour moitié)', () => {
  const base = { clow: 0, cmid: 0, chigh: 0, precip: 0, cape: 0, vis: 20000 };
  assert.equal(skyKind(base), SKY.clear);
  assert.equal(skyKind({ ...base, night: true }), SKY.clearN);
  assert.equal(skyKind({ ...base, clow: 30 }), SKY.few);
  assert.equal(skyKind({ ...base, cmid: 60, night: true }), SKY.cloudyN);
  assert.equal(skyKind({ ...base, clow: 90 }), SKY.overcast);
  // Voile de cirrus à 100 % : le soleil passe, « nuageux » au plus
  assert.equal(skyKind({ ...base, chigh: 100 }), SKY.cloudy);
  assert.equal(skyKind({ ...base, chigh: 30 }), SKY.clear);
  // Précipitations d'abord, puis brouillard
  assert.equal(skyKind({ ...base, precip: 0.05, clow: 100 }), SKY.overcast);
  assert.equal(skyKind({ ...base, precip: 0.2 }), SKY.rain);
  assert.equal(skyKind({ ...base, precip: 1.4 }), SKY.rain2);
  assert.equal(skyKind({ ...base, precip: 0.6, cape: 900 }), SKY.storm);
  assert.equal(skyKind({ ...base, precip: 0.3, cape: 900 }), SKY.rain, 'orage : il faut aussi de la pluie');
  assert.equal(skyKind({ ...base, vis: 600, clow: 100 }), SKY.fog);
  // Données manquantes : pas de pictogramme inventé
  assert.equal(skyKind({ clow: null, cmid: null, chigh: null, precip: null, cape: null, vis: null }), null);
  assert.equal(skyKind({ clow: null, cmid: 10, chigh: null }), SKY.clear);
});
