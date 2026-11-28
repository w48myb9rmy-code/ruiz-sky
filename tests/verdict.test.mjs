// Tests du verdict Go / No-Go
import test from 'node:test';
import assert from 'node:assert/strict';
import { toUV } from '../js/wind.js';
import { MODELS } from '../js/config.js';
import { evaluateHour, normalizeProfile, defaultProfile, takeoffHeading, daySlots, ensembleProba, LEVEL, PRESETS, modelValues } from '../js/verdict.js';
import { parseEnsembles } from '../js/meteo.js';
import { aeroWindow } from '../js/sun.js';

const T = '2026-11-28T12:00';
const WIN = aeroWindow('2026-11-28T08:20', '2026-11-28T17:23');
function md({ w = 8, dir = 270, g = 12, t2 = 10, td = 5, clow = 0, precip = 0, cape = 0, vis = 20000, levels } = {}) {
  const lv = levels || [{ h: 10, ...toUV(w, dir) }, { h: 100, ...toUV(w * 1.3, dir) }, { h: 300, ...toUV(w * 1.6, dir) }];
  return { idx: new Map([[T, 0]]), times: [T], w10: [w], d10: [dir], gust: [g], t2: [t2], td2: [td], clow: [clow], precip: [precip], cape: [cape], vis: [vis], levels: [lv], temps: [[]] };
}
const D = (...mds) => ({ models: Object.fromEntries(mds.map((m, i) => [MODELS[i].key, m])) });
const BEG = defaultProfile();
const ANY = { anyDir: true };
const ev = (d, opts = {}, prof = BEG, terr = ANY) => evaluateHour(d, T, prof, terr, { win: WIN, ...opts });
const has = (r, re) => r.reasons.some((x) => re.test(x.text));

test('conditions calmes, deux modèles d\'accord, terrain toutes directions → vert', () => {
  const r = ev(D(md(), md()));
  assert.equal(r.level, LEVEL.GREEN, JSON.stringify(r.reasons));
  assert.equal(r.n, 2);
});

test('rafales au-dessus de la limite débutant (20) → rouge ; à 80 % → orange', () => {
  assert.equal(ev(D(md(), md({ w: 11, g: 21 }))).level, LEVEL.RED);
  // vent 8, rafales 17 : écart 9 > limite d'écart 8 → rouge
  assert.equal(ev(D(md(), md({ g: 17 }))).level, LEVEL.RED);
  // vent 11, rafales 17 : écart 6 (sous 80 % de 8) → seule la rafale déclenche l'orange
  const o = ev(D(md(), md({ w: 11, g: 17 })));
  assert.equal(o.level, LEVEL.ORANGE);
  assert.ok(has(o, /Rafales 17 km\/h \(AROME\).*proche de ta limite 20/));
});

test('le pire modèle décide, même s\'il est seul à être fort', () => {
  const r = ev(D(md(), md(), md(), md(), md({ w: 16, g: 22 })));
  assert.equal(r.level, LEVEL.RED);
  assert.ok(has(r, /ECMWF/));
});

test('un seul modèle → jamais vert', () => {
  assert.equal(ev(D(md())).level, LEVEL.ORANGE);
});

test('nuit aéronautique → rouge', () => {
  const night = evaluateHour(D(md(), md()), T, BEG, ANY, { win: aeroWindow('2026-11-28T13:00', '2026-11-28T17:00') });
  assert.equal(night.level, LEVEL.RED);
  assert.ok(has(night, /Nuit aéronautique/));
});

test('vent de travers selon l\'axe de la piste', () => {
  const north = D(md({ dir: 0, g: 10 }), md({ dir: 0, g: 10 }));
  assert.equal(ev(north, {}, BEG, { axis: 90 }).level, LEVEL.RED); // piste E-O, vent du nord : 100 % de travers
  const east = D(md({ dir: 90, g: 10 }), md({ dir: 90, g: 10 }));
  assert.equal(ev(east, {}, BEG, { axis: 90 }).level, LEVEL.GREEN); // vent dans l'axe
  const r = ev(east, {}, BEG, { axis: 90 });
  assert.equal(r.heading.deg, 90);
  assert.ok(r.heading.head > 7.9);
});

test('axe non renseigné : orange si les rafales dépassent la limite de travers', () => {
  const r = ev(D(md(), md()), {}, BEG, null);
  assert.equal(r.level, LEVEL.ORANGE);
  assert.ok(has(r, /Axe de décollage non renseigné/));
  const calm = ev(D(md({ w: 3, g: 4 }), md({ w: 3, g: 4 })), {}, { ...BEG, launch: 'chariot' }, null);
  assert.equal(calm.level, LEVEL.GREEN);
});

test('pluie, bruine, brouillard, visibilité', () => {
  assert.equal(ev(D(md({ precip: 0.2 }), md())).level, LEVEL.RED);
  assert.equal(ev(D(md({ precip: 0.05 }), md())).level, LEVEL.ORANGE);
  const fog = ev(D(md({ t2: 6, td: 5.6, w: 4, g: 6 }), md()));
  assert.equal(fog.level, LEVEL.RED);
  assert.ok(has(fog, /Brouillard probable/));
  assert.equal(ev(D(md({ t2: 6, td: 4.5 }), md())).level, LEVEL.ORANGE);
  assert.equal(ev(D(md({ vis: 3000 }), md())).level, LEVEL.RED);
  assert.equal(ev(D(md({ vis: 7000 }), md())).level, LEVEL.ORANGE);
});

test('base des nuages : basse et ciel couvert → rouge ; basse mais ciel dégagé → orange', () => {
  assert.equal(ev(D(md({ t2: 8, td: 6, clow: 80 }), md())).level, LEVEL.RED); // 250 m
  assert.equal(ev(D(md({ t2: 8, td: 6, clow: 10 }), md())).level, LEVEL.ORANGE);
});

test('instabilité (CAPE)', () => {
  assert.equal(ev(D(md({ cape: 350 }), md())).level, LEVEL.RED);
  assert.equal(ev(D(md({ cape: 150 }), md())).level, LEVEL.ORANGE);
});

test('vent en l\'air et cisaillement près du sol', () => {
  const aloft = D(md({ levels: [{ h: 10, ...toUV(8, 270) }, { h: 300, ...toUV(30, 270) }] }), md());
  const ra = ev(aloft);
  assert.equal(ra.level, LEVEL.RED);
  assert.ok(has(ra, /Vent en l'air 30 km\/h à 300 m/));
  const shear = D(md({ levels: [{ h: 10, ...toUV(5, 270) }, { h: 150, ...toUV(22, 270) }] }), md());
  const rs = ev(shear);
  assert.ok(has(rs, /forcit de 17 km\/h entre 10 et 150 m/));
  assert.equal(rs.level, LEVEL.RED);
});

test('désaccord entre modèles → orange', () => {
  const r = ev(D(md({ g: 5, w: 3 }), md({ g: 15, w: 8 })), {}, { ...BEG, launch: 'chariot' });
  assert.ok(has(r, /pas d'accord/));
  assert.equal(r.level, LEVEL.ORANGE);
});

test('rafale annoncée sous le vent moyen : comptée comme le vent moyen', () => {
  const v = modelValues(md({ w: 18, g: 10 }), 0, ANY);
  assert.equal(v.g, 18);
  assert.equal(ev(D(md({ w: 18, g: 10 }), md())).level, LEVEL.RED); // 18 > limite de vent 15
});

test('décollage à pied sans vent → orange ; en chariot → pas de remarque', () => {
  const calm = D(md({ w: 2, g: 3 }), md({ w: 2, g: 3 }));
  assert.equal(ev(calm).level, LEVEL.ORANGE);
  assert.equal(ev(calm, {}, { ...BEG, launch: 'chariot' }).level, LEVEL.GREEN);
});

test('données périmées → verdict « ? »', () => {
  assert.equal(ev(D(md(), md()), { stale: true }).level, LEVEL.UNKNOWN);
});

test('probabilités des ensembles', () => {
  const H = { time: [T], wind_speed_10m: [5], wind_gusts_10m: [8] };
  for (let i = 1; i < 20; i++) {
    const m = String(i).padStart(2, '0');
    H[`wind_speed_10m_member${m}`] = [i < 12 ? 6 : 10];
    H[`wind_gusts_10m_member${m}`] = [i < 12 ? 9 : 25];
  }
  const ens = parseEnsembles({ iconeps: { ok: true, json: { latitude: 45.6, longitude: -1, hourly: H } } });
  assert.equal(ens.iconeps.members.length, 20);
  const p = ensembleProba(ens, T, BEG.limits);
  assert.equal(p.n, 20);
  assert.ok(Math.abs(p.p - 8 / 20) < 1e-9);
  const r = ev(D(md(), md()), { ens });
  assert.equal(r.level, LEVEL.ORANGE);
  assert.ok(has(r, /40 % des scénarios ICON-EU/));
  // trop peu de scénarios : ignoré
  const few = parseEnsembles({ iconeps: { ok: true, json: { hourly: { time: [T], wind_speed_10m: [30], wind_gusts_10m: [40] } } } });
  assert.equal(ensembleProba(few, T, BEG.limits), null);
});

test('profil : valeurs invalides remplacées, niveau confirmé', () => {
  const p = normalizeProfile({ level: 'confirme', launch: 'chariot', limits: { gust: -3, wind: 'x', cross: 7 } });
  assert.equal(p.limits.gust, PRESETS.confirme.gust);
  assert.equal(p.limits.wind, PRESETS.confirme.wind);
  assert.equal(p.limits.cross, 7);
  assert.equal(p.launch, 'chariot');
  assert.deepEqual(normalizeProfile(null), defaultProfile());
});

test('sens de décollage : face au vent', () => {
  assert.equal(takeoffHeading(40, 230), 220);
  assert.equal(takeoffHeading(40, 30), 40);
  assert.equal(takeoffHeading(170, 350), 350);
});

test('créneaux : plages consécutives du meilleur niveau', () => {
  const ev2 = [
    { t: '2026-11-28T08:00', level: 1 }, { t: '2026-11-28T09:00', level: 0 }, { t: '2026-11-28T10:00', level: 0 },
    { t: '2026-11-28T11:00', level: 2 }, { t: '2026-11-28T12:00', level: 0 }, { t: '2026-11-28T13:00', level: 3 },
  ];
  const s = daySlots(ev2);
  assert.equal(s.bestLevel, 0);
  assert.equal(s.greens, 3);
  assert.deepEqual(s.ranges.map((r) => [r.start.slice(11), r.end.slice(11)]), [['09:00', '10:00'], ['12:00', '12:00']]);
  const none = daySlots([{ t: '2026-11-28T08:00', level: 2 }, { t: '2026-11-28T09:00', level: 3 }]);
  assert.equal(none.bestLevel, 2);
});

test('valeur juste au-dessus de la limite : affichée avec une décimale', () => {
  const r = ev(D(md({ w: 13, g: 20.3 }), md({ w: 13, g: 19 })));
  assert.equal(r.level, LEVEL.RED);
  assert.ok(has(r, /Rafales 20,3 km\/h \(AROME HD\) · ta limite 20/), JSON.stringify(r.reasons));
});

test('mesures : la majoration du jour rend le verdict plus prudent, jamais moins', () => {
  const base = ev(D(md({ w: 9, g: 13 }), md({ w: 9, g: 13 })));
  assert.equal(base.level, LEVEL.GREEN);
  const up = ev(D(md({ w: 9, g: 13 }), md({ w: 9, g: 13 })), { adjust: { factor: 1.3, text: 'Vent mesuré plus fort que prévu' } });
  assert.equal(up.level, LEVEL.ORANGE); // rafales 13 × 1,3 = 16,9 : au-dessus de 80 % de 20
  assert.ok(has(up, /Vent mesuré plus fort que prévu/));
  assert.ok(has(up, /Rafales 17 km\/h/));
  const strong = ev(D(md({ w: 9, g: 13 }), md({ w: 9, g: 13 })), { adjust: { factor: 1.6, text: 'Vent mesuré plus fort que prévu' } });
  assert.equal(strong.level, LEVEL.RED); // rafales 20,8 > 20
  const down = ev(D(md({ w: 9, g: 13 }), md({ w: 9, g: 13 })), { adjust: { factor: 0.5, text: 'x' } });
  assert.equal(down.level, LEVEL.GREEN); // un facteur < 1 est ignoré
});

test('mesure en direct d\'une balise proche', () => {
  const r = ev(D(md(), md()), { live: { name: 'MAC17', d: 1, ageMin: 6, wind: 10, gust: 23 } });
  assert.equal(r.level, LEVEL.RED);
  assert.ok(has(r, /Mesuré à MAC17 \(1 km\) il y a 6 min : rafales 23 km\/h · ta limite 20/));
  const calm = ev(D(md(), md()), { live: { name: 'MAC17', d: 1, ageMin: 6, wind: 6, gust: 9 } });
  assert.equal(calm.level, LEVEL.GREEN);
});

// Thermiques estimés : profil « couche mélangée » jusqu'à zi puis inversion, soleil swr
function thermMd(swr, zi, t2 = 22) {
  const m = md({ t2, td: t2 - 12 });
  const L = [{ h: 2, t: t2 }];
  for (const h of [100, 300, 500, 750, 1000, 1500, 2000, 3000]) {
    L.push({ h, t: h <= zi ? t2 - 0.0098 * (h - 2) : t2 - 0.0098 * (zi - 2) + 3 - 0.0065 * (h - zi) });
  }
  m.temps = [L];
  m.swr = [swr];
  return m;
}

test('thermiques forts estimés (été, plein soleil) → rouge pour un débutant', () => {
  const r = ev(D(thermMd(850, 1500), thermMd(800, 1500)));
  assert.equal(r.level, LEVEL.RED, JSON.stringify(r.reasons));
  assert.ok(has(r, /Thermiques forts estimés \(≈ \d,\d m\/s jusqu'à \d+ m sol, AROME HD\) : air turbulent/));
});

test('thermiques modérés → orange ; pour un pilote expérimenté → plus rien', () => {
  const d = D(thermMd(420, 800, 15), thermMd(400, 800, 15));
  const r = ev(d);
  assert.equal(r.level, LEVEL.ORANGE, JSON.stringify(r.reasons));
  assert.ok(has(r, /Thermiques modérés estimés/));
  const exp = normalizeProfile({ level: 'expert' });
  assert.ok(!has(ev(d, {}, exp), /Thermiques/));
});

test('sans soleil (nuit, ciel couvert) : pas de thermiques', () => {
  const r = ev(D(thermMd(0, 1500), thermMd(10, 1500)));
  assert.ok(!has(r, /Thermiques/));
});

test('les anciens profils enregistrés reçoivent les seuils de thermiques', () => {
  const p = normalizeProfile({ level: 'debutant', limits: { wind: 14 } });
  assert.equal(p.limits.thermWarn, PRESETS.debutant.thermWarn);
  assert.equal(p.limits.thermMax, PRESETS.debutant.thermMax);
  assert.equal(p.limits.wind, 14);
});
