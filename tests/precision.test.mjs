// RUIZ SKY — v1.6.1 : verdict plus précis et plus lisible.
//  - base des nuages : profil d'humidité du modèle quand il est là, sinon estimation depuis le sol ;
//  - pas de « base des nuages » sans nuages bas dans le modèle ;
//  - écart rafales − vent moyen : rouge seulement si les rafales comptent ;
//  - chaque raison porte sa famille, et chaque jour sans créneau vert dit pourquoi.
// Les profils « du 4 décembre 2026 » sont ceux reçus ce jour-là pour Arvert (pression 1034 hPa).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudBase, cloudBaseAt, dewPoint, toUV, CLOUD_RH } from '../js/wind.js';
import { evaluateHour, defaultProfile, dayWhy, REASON_LABELS, LOW_CLOUD_MIN, LEVEL } from '../js/verdict.js';
import { parseAll, buildUrl, buildEnsembleUrl, buildHumidityUrl, attachHumidity, humiditySource, HUM_MIN_P } from '../js/meteo.js';
import { buildExtrasUrl } from '../js/windgram.js';
import { stationForecastUrl } from '../js/obs.js';
import { buildSlots, slotWhy } from '../js/ui.js';
import { renderPrevol, prevolState } from '../js/prevol.js';
import { MODELS, ENSEMBLES } from '../js/config.js';

const near = (a, b, tol) => Math.abs(a - b) <= tol;
// Niveau à h mètres, humidité rh %, température t
const lv = (h, rh, t = 9) => ({ h, rh, t });
// Humidité d'un air qui se condenserait « lift » mètres plus haut (125 m par °C d'écart)
const rhBelow = (lift, t = 9) => {
  const td = t - lift / 125;
  const es = (x) => 6.112 * Math.exp((17.62 * x) / (243.12 + x));
  return (100 * es(td)) / es(t);
};

// ---------------------------------------------------------------- base des nuages
test('base des nuages : sans profil, ou air saturé au sol, l\'estimation depuis le sol est gardée', () => {
  assert.deepEqual(cloudBase(2.4, null), { base: 300, method: 'sol' });
  assert.deepEqual(cloudBase(2.4, []), { base: 300, method: 'sol' });
  assert.equal(cloudBase(null, [lv(110, 80)]), null);
  // Brouillard : écart nul au sol, air chaud et sec juste au-dessus (inversion) → la base reste au sol
  const fog = cloudBase(0.1, [lv(260, 71, 10.1), lv(687, 65, 9.9), lv(908, 65, 9.2)]);
  assert.equal(fog.method, 'sol');
  assert.ok(near(fog.base, 12.5, 0.01));
  assert.equal(cloudBase(1, [lv(110, 60), lv(540, 99)]).base, 125, 'à 1 °C d\'écart : encore le régime du brouillard');
});

test('base des nuages : aucune couche saturée dans le profil → on ne sait pas où est le nuage, prudence', () => {
  // AROME, 4 décembre 2026 à 15 h : sol humide (écart 1,5 °C), 68 % à 260 m, rien de saturé jusqu'à 1 600 m
  const r = cloudBase(1.5, [lv(260, 68, 9.2), lv(687, 60, 10.4), lv(908, 65, 9.1), lv(1134, 64, 7.9), lv(1602, 59, 5.4)]);
  assert.deepEqual(r, { base: 187.5, method: 'sol' });
});

test('base des nuages : couche humide collée au sol sous des nuages plus hauts → base de la couche repérée', () => {
  // Sol : écart 2,3 °C (base « depuis le sol » 290 m). 125 m : 78 %. 555 m : 86 %. 775 m : 97 % (nuage).
  const levels = [lv(125, 78), lv(555, 86), lv(775, 97), lv(1000, 99)];
  const r = cloudBase(2.3, levels);
  assert.equal(r.method, 'profil');
  assert.ok(r.base >= 700 && r.base <= 775, `base ${r.base}`);
  // L'ordre des niveaux et les valeurs illisibles ne changent rien
  assert.deepEqual(cloudBase(2.3, [lv(1000, 99), { h: 300, rh: null, t: 9 }, lv(775, 97), lv(125, 78), null, lv(555, 86)]), r);
  // Même situation par haute pression (niveaux 250, 680, 900 m)
  const hp = cloudBase(2.3, [lv(250, 76), lv(680, 85), lv(900, 98)]);
  assert.equal(hp.method, 'profil');
  assert.ok(hp.base >= 680 && hp.base <= 900, `base ${hp.base}`);
});

test('base des nuages : air brassé jusqu\'au nuage → le profil confirme l\'estimation depuis le sol', () => {
  // Stratus de 300 à 500 m : sol à 2,4 °C d'écart, 110 m à 1,5 °C sous la base, 540 m au-dessus du nuage (sec)
  const r = cloudBase(2.4, [lv(110, rhBelow(190)), lv(540, 50), lv(760, 97)]);
  assert.ok(near(r.base, 300, 5), `base ${r.base}`);
  // Stratocumulus à 600 m : sol 4,7 °C (590 m), 110 m cohérent, 540 m presque saturé
  const sc = cloudBase(4.7, [lv(110, rhBelow(480)), lv(540, 96), lv(760, 100)]);
  assert.ok(sc.base >= 540 && sc.base <= 590, `base ${sc.base}`);
});

test('base des nuages : un niveau humide sous la couche garde sa propre base (nuage mince caché)', () => {
  // Sol humide mais 110 m plus sec (couche du sol écartée) ; 330 m à 93 % : un nuage vers 460 m reste possible
  // avant le niveau suivant (700 m, sec) ; plus haut, une couche saturée à 920 m.
  const r = cloudBase(2.0, [lv(110, 74), lv(330, 93), lv(700, 60), lv(920, 98)]);
  assert.equal(r.method, 'profil');
  assert.ok(r.base > 330 && r.base < 500, `base ${r.base}`);
});

test('base des nuages : le premier niveau, trop haut pour sonder la couche du sol, ne l\'écarte pas', () => {
  // Stratus de 150 à 250 m sous l'inversion, premier niveau à 260 m (au-dessus du nuage, sec), couche plus haute à 900 m
  const r = cloudBase(1.2, [lv(260, 60, 10), lv(680, 70), lv(900, 97)]);
  assert.deepEqual(r, { base: 150, method: 'sol' });
  // Premier niveau saturé : le nuage est là, la base ne dépasse ni ce niveau ni l'estimation depuis le sol
  assert.equal(cloudBase(1.4, [lv(260, 95, 6.7), lv(687, 62, 10.2)]).base, 175);
  assert.equal(cloudBase(3, [lv(260, 99), lv(687, 62)]).base, 260);
});

test('base des nuages : couche sèche dessous, saturée dessus → base entre les deux niveaux, du côté du haut', () => {
  // 250 m à 70 % (trop sec pour se condenser à 680 m par simple brassage), 680 m saturé
  const r = cloudBase(2.2, [lv(250, 70), lv(680, 100)]);
  assert.equal(r.method, 'profil');
  assert.ok(r.base > 500 && r.base < 680, `base ${r.base}`);
  assert.ok(CLOUD_RH >= 90 && CLOUD_RH <= 97);
});

test('point de rosée : mêmes valeurs qu\'avant le déplacement de la fonction', () => {
  assert.ok(near(dewPoint(20, 50), 9.3, 0.2));
  assert.ok(near(dewPoint(10, 100), 10, 0.01));
  assert.ok(dewPoint(10, 0) < -30);
});

// ---------------------------------------------------------------- verdict
const T = '2026-12-04T15:00';
function md({ w = 8, dir = 60, g = 12, t2 = 9, td2 = 5, clow = 0, hum = null, vis = 20000 } = {}) {
  const levels = [{ h: 10, ...toUV(w, dir) }, { h: 100, ...toUV(w * 1.3, dir) }, { h: 300, ...toUV(w * 1.6, dir) }];
  const m = { idx: new Map([[T, 0]]), times: [T], w10: [w], d10: [dir], gust: [g], t2: [t2], td2: [td2], clow: [clow], precip: [0], cape: [0], vis: [vis], levels: [levels], temps: [[]] };
  if (hum) m.hum = [hum];
  return m;
}
const D = (...mds) => ({ models: Object.fromEntries(mds.map((m, i) => [MODELS[i + 1].key, m])) });
const ev = (...mds) => evaluateHour(D(...mds), T, defaultProfile(), { anyDir: true }, {});
const has = (r, re) => r.reasons.some((x) => re.test(x.text));
const reason = (r, re) => r.reasons.find((x) => re.test(x.text));

test('verdict : pas de « base des nuages » quand le modèle n\'annonce pas de nuages bas', () => {
  // Bel après-midi d'hiver : écart 3 °C au sol (375 m « depuis le sol »), ciel clair
  const clear = ev(md({ t2: 9, td2: 6, clow: 0 }), md({ t2: 9, td2: 6, clow: 10 }));
  assert.equal(clear.level, LEVEL.GREEN, JSON.stringify(clear.reasons));
  assert.ok(!has(clear, /Base des nuages/));
  // Quelques nuages bas (un quart du ciel ou plus) : mise en garde ; ciel couvert : hors limites
  assert.equal(LOW_CLOUD_MIN, 25);
  const some = ev(md({ t2: 9, td2: 6, clow: 30 }), md({ t2: 9, td2: 6, clow: 0 }));
  assert.equal(reason(some, /Base des nuages estimée vers 400 m/).level, LEVEL.ORANGE);
  const ovc = ev(md({ t2: 9, td2: 6, clow: 80 }), md({ t2: 9, td2: 6, clow: 0 }));
  assert.equal(reason(ovc, /Base des nuages estimée vers 400 m \(.*ciel bas couvert\) · ton minimum 500 m/).level, LEVEL.RED);
  // Nébulosité inconnue : comme avant, mise en garde
  const unk = ev(md({ t2: 9, td2: 6, clow: null }), md({ t2: 9, td2: 6, clow: null }));
  assert.equal(reason(unk, /Base des nuages/).level, LEVEL.ORANGE);
  // L'air très humide et le brouillard restent signalés sans nuage annoncé
  assert.equal(reason(ev(md({ t2: 6, td2: 4.5, clow: 0 }), md({ t2: 6, td2: 4.5, clow: 0 })), /Air très humide/).level, LEVEL.ORANGE);
  assert.equal(reason(ev(md({ t2: 6, td2: 5.6, clow: 0 }), md({ t2: 6, td2: 5.6, clow: 0 })), /Brouillard probable/).level, LEVEL.RED);
});

test('verdict : ciel couvert à plafond élevé — rouge sans le profil d\'humidité, plus avec', () => {
  const hum = [lv(125, 78), lv(555, 86), lv(775, 97), lv(1000, 99)];
  const blind = ev(md({ t2: 8, td2: 5.7, clow: 100 }), md({ t2: 8, td2: 5.7, clow: 100 }));
  assert.equal(reason(blind, /Base des nuages estimée vers 300 m/).level, LEVEL.RED, 'sans profil : estimation depuis le sol');
  const seen = ev(md({ t2: 8, td2: 5.7, clow: 100, hum }), md({ t2: 8, td2: 5.7, clow: 100, hum }));
  assert.ok(!has(seen, /Base des nuages/), 'base vers 775 m : au-dessus de une fois et demie le minimum');
  assert.equal(seen.level, LEVEL.GREEN, JSON.stringify(seen.reasons));
  // Un seul modèle a son profil : l'autre, estimé depuis le sol, garde le rouge (au pire des modèles)
  const mixed = ev(md({ t2: 8, td2: 5.7, clow: 100, hum }), md({ t2: 8, td2: 5.7, clow: 100 }));
  assert.equal(mixed.level, LEVEL.RED);
  // Couche repérée entre 500 et 750 m : mise en garde
  const mid = [lv(125, 78), lv(555, 97), lv(775, 100)];
  const r = ev(md({ t2: 8, td2: 5.7, clow: 100, hum: mid }), md({ t2: 8, td2: 5.7, clow: 100, hum: mid }));
  assert.equal(reason(r, /Base des nuages estimée vers 550 m/).level, LEVEL.ORANGE);
  // Le profil peut aussi abaisser la base : premier niveau saturé à 110 m
  const low = [lv(110, 99), lv(540, 60)];
  const rl = ev(md({ t2: 9, td2: 5, clow: 100, hum: low }), md({ t2: 9, td2: 5, clow: 100, hum: low }));
  assert.equal(reason(rl, /Base des nuages estimée vers 100 m/).level, LEVEL.RED);
  assert.deepEqual(cloudBaseAt(md({ t2: 8, td2: 5.7, hum }), 0), cloudBase(8 - 5.7, hum));
});

test('verdict : écart rafales − vent moyen — rouge seulement si les rafales comptent', () => {
  // ECMWF, 4 décembre 2026 à 15 h : 5,8 km/h de vent, 14,8 de rafales (écart 9 pour une limite de 8)
  const weak = ev(md({ w: 5.8, g: 14.8 }), md({ w: 9.8, g: 14 }));
  const rw = reason(weak, /Écart rafales − vent moyen 9 km\/h/);
  assert.equal(rw.level, LEVEL.ORANGE);
  assert.match(rw.text, /ta limite 8, mais rafales faibles \(15 km\/h\)/);
  assert.equal(weak.level, LEVEL.ORANGE);
  // Rafales à 80 % de la limite ou plus (16 km/h pour un débutant) : rouge, comme avant
  const strong = ev(md({ w: 7, g: 16 }), md({ w: 9, g: 14 }));
  const rs = reason(strong, /Écart rafales − vent moyen 9 km\/h/);
  assert.equal(rs.level, LEVEL.RED);
  assert.match(rs.text, /· ta limite 8$/);
  // Le rouge d'un modèle l'emporte sur l'écart plus grand mais à rafales faibles d'un autre
  const both = ev(md({ w: 3, g: 14 }), md({ w: 7.5, g: 16.5 }));
  assert.equal(reason(both, /Écart rafales/).level, LEVEL.RED);
  assert.match(reason(both, /Écart rafales/).text, /9 km\/h/);
  // Proche de la limite : mise en garde ; loin : rien
  assert.equal(reason(ev(md({ w: 8, g: 15 }), md({ w: 8, g: 12 })), /Écart rafales − vent moyen 7 km\/h .* proche de ta limite 8/).level, LEVEL.ORANGE);
  assert.ok(!has(ev(md({ w: 8, g: 13 }), md({ w: 8, g: 12 })), /Écart rafales/));
  // Jamais vert quand la limite d'écart est dépassée
  assert.notEqual(ev(md({ w: 2, g: 12 }), md({ w: 2, g: 12 })).level, LEVEL.GREEN);
});

// ---------------------------------------------------------------- pourquoi
test('chaque raison du verdict porte une famille connue', () => {
  const cases = [
    ev(md({ w: 18, g: 30, t2: 6, td2: 5.8, clow: 100, vis: 800 }), md({ w: 3, g: 4 })),
    ev(md({ w: 2, g: 3 }), md({ w: 2, g: 3 })),
    evaluateHour(D(md(), md()), T, defaultProfile(), null, { stale: true, noSun: true, air: [{ level: 2, text: 'Espace aérien : …' }, { level: 1, tag: 'zones', text: 'Zones…' }] }),
    evaluateHour(D(md()), T, defaultProfile(), { anyDir: true }, { live: { name: 'X', d: 3, ageMin: 5, wind: 18, gust: 30 } }),
    evaluateHour({ models: {} }, T, defaultProfile(), null, {}),
    ev(md({ w: 6, g: 8, t2: 6, td2: 5.8, clow: 100 }), md({ w: 6, g: 8 })),
  ];
  let n = 0;
  for (const r of cases) for (const x of r.reasons) { n++; assert.ok(REASON_LABELS[x.tag], `famille inconnue « ${x.tag} » pour « ${x.text} »`); assert.notEqual(x.tag, 'autre', x.text); }
  assert.ok(n >= 15, `${n} raisons contrôlées`);
  const tags = (r) => r.reasons.map((x) => x.tag);
  assert.ok(['wind', 'gust', 'spread', 'aloft', 'humid', 'vis', 'base', 'models'].every((t) => tags(cases[0]).includes(t)), tags(cases[0]).join());
  assert.ok(tags(cases[5]).includes('fog') && tags(cases[5]).includes('base'), tags(cases[5]).join());
  assert.ok(tags(cases[1]).includes('calm'));
  assert.ok(['stale', 'nosun', 'air', 'zones', 'axis'].every((t) => tags(cases[2]).includes(t)), tags(cases[2]).join());
  assert.ok(tags(cases[3]).includes('live') && tags(cases[3]).includes('single'));
  assert.deepEqual(tags(cases[4]), ['nodata']);
});

test('pourquoi un jour est rouge : les familles qui touchent le plus d\'heures, par couleur', () => {
  const h = (level, ...tags) => ({ level, reasons: tags.map((t) => { const [tag, l] = t.split(':'); return { tag, level: l ? +l : level }; }) });
  const day = [
    h(2, 'fog', 'base', 'vis', 'gust:1', 'axis:1'),
    h(2, 'fog', 'base', 'vis'),
    h(2, 'fog', 'base', 'spread'),
    h(2, 'base', 'spread', 'axis:1'),
    h(1, 'axis', 'humid', 'gust'),
    h(1, 'axis', 'humid'),
  ];
  const w = dayWhy(day);
  assert.deepEqual(w.red, ['nuages bas', 'brouillard', 'visibilité'], 'les raisons orange d\'une heure rouge ne comptent pas');
  assert.deepEqual(w.orange, ['air très humide', 'rafales', 'axe de décollage à renseigner'], 'l\'axe, présent partout, passe en dernier');
  assert.deepEqual(w.unknown, []);
  assert.deepEqual(dayWhy(day, 1).red, ['nuages bas']);
  assert.deepEqual(dayWhy([h(3, 'stale'), h(3, 'stale')]), { red: [], orange: [], unknown: ['prévision trop ancienne'] });
  assert.deepEqual(dayWhy([]), { red: [], orange: [], unknown: [] });
  assert.deepEqual(dayWhy([h(0)]), { red: [], orange: [], unknown: [] });
  // À égalité d'heures : l'ordre de REASON_LABELS (le plus grave d'abord)
  assert.deepEqual(dayWhy([h(2, 'gust', 'fog', 'wind')]).red, ['brouillard', 'vent', 'rafales']);
  assert.deepEqual(dayWhy([h(2, 'inconnue')]).red, ['autre raison']);
});

test('créneaux : la raison est écrite sous chaque jour sans créneau vert, pas sous les autres', () => {
  const e = (t, level, ...tags) => ({ t, level, reasons: tags.map((tag) => ({ tag, level })) });
  const red = { date: '2026-12-04', evals: [e('2026-12-04T09:00', 2, 'fog', 'base'), e('2026-12-04T10:00', 2, 'fog'), e('2026-12-04T11:00', 1, 'humid')], slots: { bestLevel: 1, ranges: [{ start: '2026-12-04T11:00', end: '2026-12-04T11:00' }] } };
  const green = { date: '2026-12-05', evals: [e('2026-12-05T10:00', 0), e('2026-12-05T11:00', 2, 'gust')], slots: { bestLevel: 0, ranges: [{ start: '2026-12-05T10:00', end: '2026-12-05T10:00' }] } };
  const none = { date: '2026-12-06', evals: [], slots: null };
  assert.deepEqual(slotWhy(red, '2026-12-04', '2026-12-04T08:10'), [{ cls: 'v2', label: 'Rouge', text: 'brouillard, nuages bas' }, { cls: 'v1', label: 'Orange', text: 'air très humide' }]);
  // Aujourd'hui : seules les heures qui restent comptent
  assert.deepEqual(slotWhy(red, '2026-12-04', '2026-12-04T10:40'), [{ cls: 'v2', label: 'Rouge', text: 'brouillard' }, { cls: 'v1', label: 'Orange', text: 'air très humide' }]);
  assert.deepEqual(slotWhy(red, '2026-12-04', '2026-12-04T11:05'), [{ cls: 'v1', label: 'Orange', text: 'air très humide' }]);
  assert.deepEqual(slotWhy(red, '2026-12-03', '2026-12-03T11:05').length, 2, 'un autre jour : toutes ses heures');
  assert.deepEqual(slotWhy(green, '2026-12-04', '2026-12-04T08:10'), []);
  assert.deepEqual(slotWhy(none, '2026-12-04', '2026-12-04T08:10'), []);
  const html = buildSlots([red, green, none], '2026-12-04', '2026-12-04T08:10', 0);
  assert.match(html, /<span class="stxt"><span class="ss v1">Au mieux limite : vers 11 h<\/span><span class="sw"><b class="v2">Rouge<\/b> : brouillard, nuages bas<\/span><span class="sw"><b class="v1">Orange<\/b> : air très humide<\/span><\/span>/);
  assert.match(html, /<span class="stxt"><span class="ss v0">Dans tes limites : vers 10 h<\/span><\/span>/);
  assert.match(html, /<span class="ss v3">Pas de données<\/span><\/span>/);
  assert.equal((html.match(/class="sw"/g) || []).length, 2);
});

test('Prévol : la raison du verdict de l\'heure est écrite quand elle est donnée', () => {
  const st = prevolState(null, '2026-12-04');
  const html = renderPrevol(st, { place: 'Arvert', verdict: { level: 2, sym: '✕', name: 'Hors limites', when: 'Maintenant (10 h–11 h)', why: 'brouillard, nuages bas' } });
  assert.match(html, /<li><span>Pourquoi<\/span><b>brouillard, nuages bas<\/b><\/li>/);
  assert.ok(!/Pourquoi/.test(renderPrevol(st, { place: 'Arvert', verdict: { level: 0, sym: '✓', name: 'Dans tes limites', when: 'Maintenant (10 h)' } })));
});

// ---------------------------------------------------------------- téléchargement de l'humidité
const loc = { lat: 45.742, lon: -1.127 };
const hours = (n = 30) => Array.from({ length: n }, (_, i) => `2026-12-0${4 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);

test('humidité en altitude : une demande légère par modèle qui a des niveaux de pression', () => {
  const byKey = Object.fromEntries(MODELS.map((m) => [m.key, m]));
  assert.equal(buildHumidityUrl(loc, byKey.aromehd), null, 'AROME HD ne diffuse pas l\'altitude');
  for (const key of ['arome', 'arpege', 'iconeu', 'ecmwf']) {
    const u = new URL(buildHumidityUrl(loc, byKey[key]));
    assert.equal(u.origin + u.pathname, 'https://api.open-meteo.com/v1/forecast');
    const vars = u.searchParams.get('hourly').split(',');
    const src = humiditySource(byKey[key]);
    assert.equal(u.searchParams.get('models'), src.api);
    assert.deepEqual(vars, src.pressure.filter((p) => p >= HUM_MIN_P).map((p) => `relative_humidity_${p}hPa`));
    assert.ok(vars.length >= 3 && vars.length <= 10, `${key} : ${vars.length} variables (une seule demande comptée)`);
    assert.equal(u.searchParams.get('timezone'), 'auto');
    assert.equal(u.searchParams.get('latitude'), '45.7420');
  }
  assert.equal(new URL(buildHumidityUrl(loc, byKey.ecmwf)).searchParams.get('models'), 'ecmwf_ifs025');
});

// Réponse du modèle : 2 m, vent à 10 m, et niveaux de pression (hauteur, température)
function rawModel(time, { elevation = 20, gh = { 1000: 280, 950: 707, 925: 928, 900: 1154, 850: 1622 } } = {}) {
  const n = time.length;
  const fill = (v) => new Array(n).fill(v);
  const hourly = { time, wind_speed_10m: fill(8), wind_direction_10m: fill(60), wind_gusts_10m: fill(12), temperature_2m: fill(8), dew_point_2m: fill(5.7), cloud_cover_low: fill(100), precipitation: fill(0), cape: fill(0) };
  for (const [p, g] of Object.entries(gh)) { hourly[`geopotential_height_${p}hPa`] = fill(g); hourly[`temperature_${p}hPa`] = fill(9); hourly[`wind_speed_${p}hPa`] = fill(15); hourly[`wind_direction_${p}hPa`] = fill(70); }
  return { latitude: 45.74, longitude: -1.13, elevation, timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly, daily: { time: ['2026-12-04'], sunrise: ['2026-12-04T08:28'], sunset: ['2026-12-04T17:20'] } };
}

test('humidité en altitude : rangée par heure et par niveau, AROME HD reprend le profil d\'AROME', () => {
  const time = hours(30);
  const d = parseAll({ aromehd: { ok: true, jsons: [rawModel(time, { gh: {} })] }, arome: { ok: true, jsons: [rawModel(time)] }, arpege: { ok: true, jsons: [rawModel(time)] } });
  assert.deepEqual(d.models.arome.plev[0].map((x) => [x.p, x.h]), [['1000', 260], ['950', 687], ['925', 908], ['900', 1134], ['850', 1602]].map(([p, h]) => [+p, h]));
  assert.deepEqual(d.models.aromehd.plev[0], []);
  // Humidité d'AROME décalée d'une heure dans sa réponse (elle commence une heure plus tard)
  const ht = time.slice(1);
  const rh = (p) => ht.map((_, i) => ({ 1000: 78, 950: 86, 925: 97, 900: 99, 850: 60 }[p] + (i === 0 ? 1 : 0)));
  const hum = { arome: { timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly: { time: ht, relative_humidity_1000hPa: rh(1000), relative_humidity_950hPa: rh(950), relative_humidity_925hPa: rh(925), relative_humidity_900hPa: rh(900), relative_humidity_850hPa: [null, ...rh(850).slice(1)] } } };
  attachHumidity(d, hum);
  const a = d.models.arome;
  assert.equal(a.hum[0], null, 'heure absente de la réponse d\'humidité');
  assert.deepEqual(a.hum[1], [{ p: 1000, h: 260, t: 9, rh: 79 }, { p: 950, h: 687, t: 9, rh: 87 }, { p: 925, h: 908, t: 9, rh: 98 }, { p: 900, h: 1134, t: 9, rh: 100 }], 'valeur illisible à 850 hPa : niveau laissé de côté');
  assert.equal(a.hum[2].length, 5);
  assert.equal(d.models.arpege.hum, undefined, 'pas de données pour ARPEGE : estimation depuis le sol');
  assert.equal(d.models.aromehd.humFrom, 'arome');
  assert.equal(d.models.aromehd.hum[2], a.hum[2]);
  // La base des nuages suit : profil pour AROME et AROME HD, sol pour ARPEGE
  assert.equal(cloudBaseAt(a, 2).method, 'profil');
  assert.ok(cloudBaseAt(a, 2).base > 600);
  assert.deepEqual(cloudBaseAt(d.models.aromehd, 2), cloudBaseAt(a, 2));
  assert.deepEqual(cloudBaseAt(d.models.arpege, 2), { base: 125 * (8 - 5.7), method: 'sol' });
  assert.deepEqual(cloudBaseAt(a, 0), { base: 125 * (8 - 5.7), method: 'sol' });
  // Nouvelle prévision sans humidité : les anciens profils sont retirés
  attachHumidity(d, null);
  assert.equal(a.hum, undefined);
  assert.equal(d.models.aromehd.hum, undefined);
  assert.equal(attachHumidity(null, hum), null);
});

test('humidité en altitude : mêmes heures murales que la prévision après un changement d\'heure', () => {
  // Demandée le 24 octobre 2026 (heure d'été) : le dimanche 25, « 13:00 » reçu = midi à la montre
  const time = Array.from({ length: 48 }, (_, i) => `2026-10-${24 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);
  const raw = rawModel(time);
  raw.utc_offset_seconds = 7200;
  raw.daily = { time: ['2026-10-24', '2026-10-25'], sunrise: ['2026-10-24T08:25', '2026-10-25T08:27'], sunset: ['2026-10-24T18:52', '2026-10-25T18:50'] };
  const d = parseAll({ arome: { ok: true, jsons: [raw] } });
  const hum = { arome: { timezone: 'Europe/Paris', utc_offset_seconds: 7200, hourly: { time, relative_humidity_1000hPa: time.map((_, i) => i) } } };
  attachHumidity(d, hum);
  const a = d.models.arome;
  assert.equal(a.hum[a.idx.get('2026-10-25T12:00')][0].rh, 24 + 13);
  assert.equal(a.hum[a.idx.get('2026-10-24T12:00')][0].rh, 12);
});

// ---------------------------------------------------------------- un jour réel
// Arvert, vendredi 4 décembre 2026, de 8 h à 17 h : valeurs reçues ce matin-là par l'appli pour les
// cinq modèles (vent, rafales, température, point de rosée, nuages bas, visibilité) et humidité en
// altitude (hauteurs des niveaux par 1034 hPa). Anticyclone, air saturé près du sol sous une forte
// inversion ; AROME garde brouillard et stratus jusqu'à 14 h, les trois autres dégagent dès 10–11 h.
// Les vents au-dessus de 10 m n'ont pas été relevés : valeurs faibles, sans effet sur le verdict.
const DAY = {
  aromehd: { w: [8.7, 10.9, 8.4, 6.9, 5.8, 9.2, 9.4, 9.8, 8.9, 10], g: [10.8, 15.5, 15.8, 13.3, 12.2, 15.5, 16.2, 16.6, 16.2, 15.5], t: [3.3, 3.4, 3.8, 4.5, 5.3, 6.1, 7.1, 8.3, 8.8, 8.3], td: [3.3, 3.4, 3.7, 4.3, 5.1, 5.6, 6.2, 6.8, 7.1, 6.9], cl: [99, 100, 100, 100, 100, 100, 77, 21, 13, 14] },
  arome: { w: [8.4, 11.5, 8.9, 7.2, 6.5, 9.4, 9.6, 10.2, 9.4, 10.6], g: [9.4, 16.2, 16.2, 13.3, 12.2, 15.5, 15.8, 16.6, 16.2, 15.8], t: [3.5, 3.5, 3.8, 4.5, 5.2, 6, 7, 8.2, 8.7, 8.2], td: [3.5, 3.5, 3.7, 4.3, 5, 5.6, 6.1, 6.7, 7, 6.8], cl: [99, 100, 100, 100, 100, 100, 91, 22, 15, 19],
    hum: { 260: [[68, 70, 71, 69, 65, 68, 59, 68, 86, 95], [10.7, 10.6, 10.1, 9.4, 9.7, 9.2, 10.2, 9.2, 7.3, 6.7]], 687: [[61, 66, 65, 66, 67, 63, 60, 60, 62, 62], [10.1, 10.3, 9.9, 9.8, 9.7, 10.1, 10.4, 10.4, 10, 10.2]], 908: [[63, 62, 65, 67, 68, 67, 64, 65, 65, 63], [9.2, 9.4, 9.2, 8.8, 8.5, 8.9, 9.2, 9.1, 8.9, 9.2]] } },
  arpege: { w: [5.3, 6.1, 6.5, 7.6, 6.2, 4.3, 4.6, 5.2, 5.4, 6.4], g: [7.6, 9.4, 10.8, 13.7, 12.2, 11.5, 10.8, 11.5, 11.5, 10.8], t: [4.2, 4.2, 5.1, 6.5, 7.8, 8.9, 9.8, 10.1, 10, 9.4], td: [4.1, 3.9, 4.8, 5.3, 6.1, 7, 7.9, 8.1, 8, 7.7], cl: [23, 10, 10, 0, 0, 0, 9, 8, 0, 0],
    hum: { 258: [[53, 58, 62, 65, 66, 65, 72, 80, 64, 71], [10.5, 10.3, 10.1, 9.9, 9.9, 9.3, 8.2, 7.9, 8.7, 8.2]], 685: [[80, 77, 71, 66, 64, 64, 63, 63, 64, 66], [9.4, 9.7, 9.9, 10.1, 10.2, 10.2, 10.3, 10.2, 10, 9.9]] } },
  iconeu: { w: [3.6, 3.5, 4.5, 5.9, 6.3, 6.5, 6.8, 6.9, 7.1, 5.5], g: [6.1, 6.1, 7.6, 10.4, 11.5, 11.5, 12.6, 12.2, 12.2, 11.9], t: [5, 5, 5.8, 7.1, 8.3, 9.3, 10.1, 10.5, 10.4, 9.7], td: [4.3, 4.2, 4.8, 5.4, 6.1, 6.8, 6.9, 7.4, 7.5, 7.5], cl: [14, 17, 0, 0, 0, 0, 0, 0, 0, 0], vis: [16860, 17440, 18000, 21180, 24360, 27540, 27980, 28440, 28880, 24700],
    hum: { 260: [[64, 64, 65, 64, 65, 67, 70, 73, 78, 83], [9.8, 9.6, 9.3, 9.4, 9.2, 9.1, 8.8, 8.5, 8.3, 8.2]], 471: [[58, 59, 60, 60, 62, 64, 66, 68, 70, 73], [9.5, 9.4, 9.3, 9.4, 9.3, 9.3, 9.1, 8.9, 8.8, 8.8]] } },
  ecmwf: { w: [7.1, 7.6, 7.5, 5.7, 4.9, 5.2, 5, 5.8, 6.9, 7.1], g: [15.1, 13.3, 15.8, 16.2, 14.8, 14.4, 14.8, 14.8, 15.1, 14.8], t: [4.1, 4.6, 5.5, 7, 8.6, 9.5, 10.2, 10.5, 10.3, 9.4], td: [3.6, 4.1, 4.9, 5.9, 6.6, 7, 7.2, 7.3, 7.4, 7.5], cl: [78, 86, 27, 3, 0, 0, 0, 0, 0, 0], vis: [260, 300, 960, 5820, 22500, 36020, 36020, 36020, 36020, 32300],
    hum: { 253: [[60, 61, 62, 63, 64, 66, 71, 77, 82, 83], [9.8, 9.6, 9.4, 9.3, 9.2, 9, 8.7, 8.3, 8.1, 8.2]], 901: [[51, 51, 52, 55, 58, 61, 64, 67, 69, 69], [9.7, 10, 10.1, 10, 9.8, 9.6, 9.4, 9.2, 9.1, 9.1]] } },
};
const DAY_TIMES = Array.from({ length: 10 }, (_, i) => `2026-12-04T${String(8 + i).padStart(2, '0')}:00`);
function realDay({ humidity = true } = {}) {
  const models = {};
  for (const [key, v] of Object.entries(DAY)) {
    const m = { idx: new Map(DAY_TIMES.map((t, i) => [t, i])), times: DAY_TIMES, w10: v.w, d10: v.w.map(() => 60), gust: v.g, t2: v.t, td2: v.td, clow: v.cl, precip: v.w.map(() => 0), cape: v.w.map(() => 0), vis: v.vis || v.w.map(() => null),
      levels: v.w.map((w) => [{ h: 10, ...toUV(w, 60) }, { h: 100, ...toUV(w * 1.3, 65) }, { h: 300, ...toUV(w * 1.6, 70) }]), temps: v.w.map(() => []) };
    if (humidity && v.hum) m.hum = DAY_TIMES.map((_, i) => Object.entries(v.hum).map(([h, [rh, t]]) => ({ h: +h, rh: rh[i], t: t[i] })));
    models[key] = m;
  }
  if (humidity) models.aromehd.hum = models.arome.hum;
  return { models };
}

test('journée réelle du 4 décembre 2026 à Arvert : rouge de brouillard jusqu\'à 14 h, orange ensuite', () => {
  const d = realDay();
  const P = defaultProfile();
  const at = (h) => evaluateHour(d, `2026-12-04T${String(h).padStart(2, '0')}:00`, P, { anyDir: true }, {});
  const levels = DAY_TIMES.map((t) => evaluateHour(d, t, P, { anyDir: true }, {}).level);
  assert.deepEqual(levels, [2, 2, 2, 2, 2, 2, 2, 1, 1, 1], 'rouge de 8 h à 14 h, orange de 15 h à 17 h');
  const red = (h) => at(h).reasons.filter((x) => x.level === 2).map((x) => x.tag);
  const orange = (h) => at(h).reasons.filter((x) => x.level === 1).map((x) => x.tag);
  assert.deepEqual(red(8), ['fog', 'vis', 'base']);
  // 9 h : AROME HD est saturé mais donne 11 km/h de vent ; ARPEGE, ICON-EU et ECMWF sont saturés sans vent.
  // Avant la v1.6.1 seul le modèle le plus saturé était regardé, et le brouillard n'était pas signalé.
  assert.deepEqual(red(9), ['fog', 'vis', 'base']);
  assert.match(reason(at(9), /Brouillard probable/).text, /\(ARPEGE\)/);
  // 10 h : écart ECMWF de 8,3 km/h avec 15,8 de rafales → mise en garde, plus un rouge
  assert.deepEqual(red(10), ['fog', 'vis', 'base']);
  assert.match(reason(at(10), /Écart rafales/).text, /8,3 km\/h \(ECMWF\) · ta limite 8, mais rafales faibles \(16 km\/h\)/);
  // 11 h : même écart avec 16,2 de rafales (81 % de la limite) → rouge
  assert.deepEqual(red(11), ['spread', 'fog', 'base']);
  assert.deepEqual(red(14), ['fog', 'base']);
  // 15 h et 16 h : le seul rouge de la v1.6.0 était l'écart ECMWF (9 puis 8,2 km/h) avec 15 km/h de rafales
  for (const h of [15, 16]) {
    assert.deepEqual(red(h), []);
    assert.deepEqual(orange(h).sort(), ['gust', 'humid', 'spread']);
    assert.ok(!has(at(h), /Base des nuages/), 'un cinquième du ciel en nuages bas : pas de plafond à juger');
  }
  assert.deepEqual(orange(17).sort(), ['humid', 'spread']);
  // Le résumé du jour, vu à 10 h
  const evals = DAY_TIMES.slice(2).map((t) => { const r = evaluateHour(d, t, P, { anyDir: true }, {}); return { t, level: r.level, reasons: r.reasons }; });
  assert.deepEqual(dayWhy(evals), { red: ['brouillard', 'nuages bas', 'visibilité'], orange: ['vent irrégulier', 'air très humide', 'rafales'], unknown: [] });
  // Ce jour-là, l'humidité en altitude ne change rien : le brouillard est au sol, aucune couche plus haut
  assert.deepEqual(DAY_TIMES.map((t) => evaluateHour(realDay({ humidity: false }), t, P, { anyDir: true }, {}).level), levels);
  for (const key of ['arome', 'arpege', 'iconeu', 'ecmwf']) for (let i = 0; i < 10; i++) {
    const cb = cloudBaseAt(d.models[key], i);
    assert.ok(cb.base <= 125 * (DAY[key].t[i] - DAY[key].td[i]) + 1e-9, `${key} ${8 + i} h : base relevée à tort`);
  }
});

test('terrain : prévision, humidité, windgram, scénarios et stations demandent la même maille (celle que choisit le serveur)', () => {
  // La prévision du terrain garde le choix du serveur : une maille de terre à la bonne altitude
  // (température, humidité et brouillard d'un terrain, pas ceux de la mer voisine). L'humidité en
  // altitude et le windgram doivent venir de la même maille : aucun ne règle cell_selection.
  // Seule la carte demande la maille exacte de chaque flèche (tests/grid.test.mjs).
  const loc = { lat: 45.742, lon: -1.127 };
  const urls = [];
  for (const m of MODELS) {
    m.sources.forEach((src, n) => urls.push(buildUrl(loc, src, n === 0)));
    if (humiditySource(m)) urls.push(buildHumidityUrl(loc, m));
    const x = buildExtrasUrl(loc, m.key, 'full');
    if (x) urls.push(x);
    urls.push(stationForecastUrl(m, [{ lat: 45.63, lon: -0.97 }]));
  }
  for (const e of ENSEMBLES) urls.push(buildEnsembleUrl(loc, e));
  assert.ok(urls.length >= 15);
  for (const u of urls) {
    const sp = new URL(u).searchParams;
    assert.equal(sp.get('cell_selection'), null, u);
    assert.ok(sp.get('latitude') && sp.get('longitude'));
  }
  const same = (a, b) => new URL(a).searchParams.get('latitude') === new URL(b).searchParams.get('latitude') && new URL(a).searchParams.get('longitude') === new URL(b).searchParams.get('longitude');
  const arome = MODELS.find((m) => m.key === 'arome');
  assert.ok(same(buildUrl(loc, arome.sources[0], true), buildHumidityUrl(loc, arome)));
  assert.ok(same(buildUrl(loc, arome.sources[0], true), buildExtrasUrl(loc, 'arome', 'full')));
});
