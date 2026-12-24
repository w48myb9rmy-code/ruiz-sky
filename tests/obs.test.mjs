// Tests des mesures réelles (lot 3)
import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, normalizeStations, nearbyStations, nearestHourUtc, compareStations, recalage, liveObservation, metarWind, metarFromIem, mergeMetar, metarLatest, tidyName, fetchObsRaw, pauseLiveMetar, liveMetarPaused, keepObs } from '../js/obs.js';
import { obsSummary, buildObsList } from '../js/obsui.js';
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

test('mesures gardées d\'une actualisation à la suivante : une source muette n\'efface rien', () => {
  const T = (hhmm) => `2026-11-28T${hhmm}:00.000Z`;
  const now = Date.parse(T('11:40'));
  const balise = (hhmm, avg, id = 2071) => ({ id, name: id === 2071 ? 'MAC17' : `B${id}`, lat: 45.75, lon: -1.13, state: 'on', m: { t: T(hhmm), avg, max: avg + 4, dir: 135 } });
  const balises = (...list) => ({ attribution: 'x', data: list });
  const metar = (source, ...st) => ({ generated: T('11:39'), source, stations: st.map(([id, hhmm, wspd]) => ({ id, name: id, lat: 46, lon: -1, obs: [{ t: T(hhmm), wdir: 200, wspd }] })) });
  const avant = {
    pioupiou: balises(balise('11:20', 34), balise('08:00', 50, 7), balise('12:30', 60, 8)),
    metar: metar('mesonet.agron.iastate.edu', ['LFBH', '11:30', 7], ['LFDN', '11:00', 5], ['LFXV', '08:00', 30], ['LFXF', '13:00', 40]),
    errors: [],
  };
  const ids = (o) => o.metar.stations.map((x) => x.id).sort();

  // tout répond : les balises reçues remplacent les anciennes, chaque aérodrome garde son relevé le plus récent
  let o = keepObs(avant, { pioupiou: balises(balise('11:36', 12)), metar: metar('aviationweather.gov', ['LFBH', '08:00', 3], ['LFBG', '11:30', 9]), errors: [] }, now);
  assert.deepEqual(o.pioupiou.data.map((x) => x.m.avg), [12]);
  const by = Object.fromEntries(o.metar.stations.map((x) => [x.id, x.obs[0]]));
  assert.equal(by.LFBH.t, T('11:30'), 'le fichier de secours (08:00) n\'efface pas le relevé lu en direct plus tôt (11:30)');
  assert.equal(by.LFBH.wspd, 7);
  assert.equal(by.LFBG.t, T('11:30'), 'aérodrome nouveau ajouté');
  assert.equal(by.LFDN.t, T('11:00'), 'aérodrome absent de la nouvelle réponse gardé');
  assert.deepEqual(ids(o), ['LFBG', 'LFBH', 'LFDN'], 'un ancien relevé de plus de 90 min, ou daté du futur, n\'est pas reporté');
  assert.deepEqual(o.errors, []);

  // les balises ne répondent pas : la mesure forte d'il y a 20 min reste (elle juge encore l'heure en cours)
  o = keepObs(avant, { pioupiou: null, metar: metar('mesonet.agron.iastate.edu', ['LFBH', '11:30', 7]), errors: ['balises indisponibles'] }, now);
  assert.deepEqual(o.pioupiou.data.map((x) => x.m.avg), [34], 'seules les mesures encore affichables restent');
  assert.equal(o.pioupiou.attribution, 'x');
  assert.deepEqual(o.errors, ['balises non actualisées']);
  const near = nearbyStations(normalizeStations(o), LOC, { nowMs: now });
  assert.equal(liveObservation(compareStations(near, null, null)).wind, 34);

  // plus rien ne répond : ce qui peut encore s'afficher reste, et la note le dit
  for (const rien of [null, undefined, { pioupiou: null, metar: null, errors: ['x'] }]) {
    o = keepObs(avant, rien, now);
    assert.deepEqual(o.pioupiou.data.map((x) => x.m.avg), [34]);
    assert.deepEqual(ids(o), ['LFBH', 'LFDN']);
    assert.deepEqual(o.errors, ['balises non actualisées', 'METAR non actualisés']);
  }
  // une réponse vide est une panne, pas l'annonce qu'il n'y a plus de mesures : rien n'est effacé
  o = keepObs(avant, { pioupiou: balises(), metar: { generated: T('11:39'), stations: [] }, errors: [] }, now);
  assert.deepEqual(o.pioupiou.data.map((x) => x.m.avg), [34]);
  assert.deepEqual(ids(o), ['LFBH', 'LFDN']);
  assert.deepEqual(o.errors, ['balises non actualisées', 'METAR non actualisés']);
  // 3 h plus tard, ce qu'on avait est trop vieux pour être affiché : « indisponibles », comme sans rien
  assert.deepEqual(keepObs(avant, null, now + 3 * 3600e3), { pioupiou: null, metar: null, errors: ['balises indisponibles', 'METAR indisponibles'] });
  assert.deepEqual(keepObs(null, null, now), { pioupiou: null, metar: null, errors: ['balises indisponibles', 'METAR indisponibles'] });
  assert.deepEqual(keepObs(undefined, { pioupiou: null, metar: null }, now).errors, ['balises indisponibles', 'METAR indisponibles']);
  assert.deepEqual(keepObs({ pioupiou: { data: null }, metar: { stations: 'x' } }, null, now).errors, ['balises indisponibles', 'METAR indisponibles'], 'données gardées illisibles : ignorées');

  // rien avant (ou rien d'affichable) : ce qui arrive, tel quel — y compris un fichier de secours ancien, dont la note donnera l'âge
  const neuf = { pioupiou: balises(balise('11:36', 12)), metar: metar('aviationweather.gov', ['LFBH', '06:30', 7]), errors: [] };
  for (const vieux of [null, { pioupiou: balises(balise('08:00', 50)), metar: metar('x', ['LFBH', '08:00', 3]), errors: [] }]) {
    o = keepObs(vieux, neuf, now);
    assert.equal(o.pioupiou, neuf.pioupiou);
    assert.equal(o.metar, neuf.metar);
    assert.deepEqual(o.errors, []);
  }

  // des dizaines d'actualisations : rien ne grossit (ni les relevés gardés par aérodrome, ni le nom des sources)
  o = avant;
  for (let i = 0; i < 40; i++) o = keepObs(o, { pioupiou: balises(balise('11:36', 12)), metar: metar(i % 2 ? 'aviationweather.gov' : 'mesonet.agron.iastate.edu', ['LFBH', '08:00', 3]), errors: [] }, now);
  assert.equal(o.metar.source.split(' + ').length, 2);
  assert.ok(o.metar.stations.every((x) => x.obs.length <= 2), 'au plus le relevé gardé et celui qui vient d\'arriver');
  assert.deepEqual(ids(o), ['LFBH', 'LFDN']);
  assert.equal(o.metar.stations.find((x) => x.id === 'LFBH').obs[0].t, T('11:30'));
});

test('résumé des mesures : dit s\'il manque la mesure, la station proche ou la prévision à comparer', () => {
  const near = nearbyStations(normalizeStations(raw), LOC, { nowMs: NOW });
  const resume = (cmp) => obsSummary(recalage(cmp), liveObservation(cmp), cmp, 'kmh');
  assert.deepEqual(resume([]), { cls: '', text: 'Pas de mesure disponible pour l’instant.' });
  // seule station : un aérodrome à 48 km
  const loin = near.filter((s) => s.id === 'LFBH');
  assert.equal(resume(compareStations(loin, fcFor(40, 60), ['LFBH'])).text, 'Pas de station assez proche (25 km) pour corriger la prévision.');
  // la même, quand elle mesure plus que prévu : c'est dit, sans corriger la prévision
  assert.equal(resume(compareStations(loin, fcFor(10, 14), ['LFBH'])).text, 'Pas de station assez proche (25 km) pour corriger la prévision. Plus loin, La Rochelle–Île de Ré (LFBH) mesure plus que prévu : rafales 33 au lieu de 14.');
  // balise à 1 km, mais aucune prévision à la même heure (prévision gardée trop ancienne, ou non reçue)
  for (const cmp of [compareStations(near, null, null), compareStations(near, Object.fromEntries(MODELS.map((m) => [m.key, [{ time: ['2026-11-28T07:00'], w: [9], g: [12] }]])), ['pp2071'])]) {
    assert.equal(cmp[0].nModels, 0);
    const r = resume(cmp);
    assert.equal(r.cls, '');
    assert.equal(r.text, 'Mesures proches reçues, sans prévision de la même heure à leur comparer. Près du terrain : MAC17, 11 km/h, rafales 15.');
    assert.match(buildObsList(cmp, 'kmh'), /MAC17<\/b>.*pas de prévision à comparer/);
  }
  // prévision à la même heure : la phrase habituelle
  const ok = resume(compareStations(near, fcFor(10, 14), ['pp2071']));
  assert.equal(ok.cls, 'ok');
  assert.equal(ok.text, 'Les plus proches confirment la prévision. Près du terrain : MAC17, 11 km/h, rafales 15.');
  // mesure plus forte que prévu : l'alerte de majoration passe avant tout
  const fort = resume(compareStations(near, fcFor(8, 11), ['pp2071']));
  assert.equal(fort.cls, 'warn');
  assert.match(fort.text, /^Vent mesuré plus fort que prévu à MAC17/);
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

// ------------------------------------------------------------------ METAR lus en direct (v1.7.1)
// Lignes réelles du service (23 décembre 2026, 16 h UTC), réduites aux champs utiles
const IEM = { data: [
  { station: 'LFBG', name: 'Cognac', utc_valid: '2026-12-23T16:00:00Z', tmpf: 51.8, dwpf: 50.0, vsby: 2.547622, sknt: 6.0, drct: 210.0, gust: null, raw: 'LFBG 231600Z AUTO 21006KT 4100 -DZ BR OVC012 11/10 Q1031', lon: -0.3166666667, lat: 45.6666666667 },
  { station: 'LFBH', name: 'La Rochelle', utc_valid: '2026-12-23T16:00:00Z', tmpf: 53.6, dwpf: 53.6, vsby: 6.2137117, sknt: 7.0, drct: 250.0, gust: null, raw: 'LFBH 231600Z AUTO 25007KT 9999 OVC004 12/12 Q1029', lon: -1.19306, lat: 46.17806 },
  { station: 'LFKC', name: 'Calvi', utc_valid: '2026-12-23T16:00:00Z', tmpf: 53.6, dwpf: 46.4, vsby: 6.2137117, sknt: 1.0, drct: null, gust: null, raw: 'LFKC 231600Z AUTO VRB01KT CAVOK 12/08 Q1020 NOSIG', lon: 8.79111, lat: 42.52278 },
  { station: 'LFBY', name: 'DAX SEYRESSE', utc_valid: '2026-12-23T16:00:00Z', tmpf: 51.8, dwpf: 46.4, vsby: 6.2137117, sknt: 3.0, drct: 170.0, gust: null, raw: 'LFBY 231600Z AUTO 17003KT 150V210 9999 // ////// 11/08 Q1032', lon: -1.07, lat: 43.68972 },
] };
const row = (over) => ({ ...IEM.data[1], ...over });

test('METAR en direct : groupe du vent', () => {
  assert.deepEqual(metarWind('LFXX 231600Z 21015G27KT 9999'), { dir: 210, spd: 15, gust: 27 });
  assert.deepEqual(metarWind('LFXX 231600Z VRB02KT CAVOK'), { dir: null, spd: 2, gust: null });
  assert.deepEqual(metarWind('LFXX 231600Z 00000KT CAVOK'), { dir: 0, spd: 0, gust: null });
  assert.deepEqual(metarWind('LFXX 231600Z 36008KT CAVOK'), { dir: 0, spd: 8, gust: null });
  assert.deepEqual(metarWind('LFXX 231600Z 240105G130KT 2000'), { dir: 240, spd: 105, gust: 130 });
  assert.ok(Math.abs(metarWind('UUEE 231600Z 18005MPS 9999').spd - 9.72) < 0.01, 'm/s convertis en nœuds');
  assert.equal(metarWind('LFXX 231600Z /////KT 9999'), null, 'vent absent');
  assert.equal(metarWind('LFXX 231600Z AUTO 9999 Q1020'), null);
  assert.equal(metarWind(null), null);
});

test('METAR en direct : même forme que le fichier de secours, unités converties', () => {
  const m = metarFromIem(IEM, Date.parse('2026-12-23T16:06:00Z'));
  assert.equal(m.generated, '2026-12-23T16:06:00.000Z');
  assert.deepEqual(m.stations.map((s) => s.id), ['LFBG', 'LFBH', 'LFKC', 'LFBY']);
  const cognac = m.stations[0];
  assert.deepEqual(cognac.obs[0], { t: '2026-12-23T16:00:00.000Z', wdir: 210, wspd: 6, wgst: null, vis: 4100, temp: 11, dewp: 10, raw: IEM.data[0].raw });
  assert.equal(m.stations[1].obs[0].vis, 9999, '10 km ou plus : 9999, comme dans un METAR');
  assert.equal(m.stations[2].obs[0].wdir, null, 'vent variable : pas de direction');
  assert.equal(m.stations[3].name, 'Dax Seyresse', 'nom en capitales remis en forme');
  assert.deepEqual(['Mont-de-marsan', 'La Roche-sur-yon', 'Biarritz-bayonne', 'St.-dizier', 'LE MANS', "L'ISLE D'ABEAU", 'LA ROCHELLE–ÎLE DE RÉ'].map(tidyName),
    ['Mont-de-Marsan', 'La Roche-sur-Yon', 'Biarritz-Bayonne', 'St.-Dizier', 'Le Mans', "L'Isle d'Abeau", 'La Rochelle–Île de Ré']);
  // et l'appli le lit comme le fichier : vent en km/h
  const st = normalizeStations({ metar: m });
  assert.ok(Math.abs(st.find((s) => s.id === 'LFBH').wind - 7 * 1.852) < 1e-9);
  assert.equal(st.find((s) => s.id === 'LFBH').name, 'La Rochelle (LFBH)');
});

test('METAR en direct : un relevé incohérent est écarté, jamais affiché faux', () => {
  const ids = (rows, now = '2026-12-23T16:06:00Z') => metarFromIem({ data: rows }, Date.parse(now)).stations.map((s) => s.id);
  assert.deepEqual(ids([row({})]), ['LFBH']);
  assert.deepEqual(ids([row({})], '2026-12-23T15:40:00Z'), [], 'relevé daté de 20 min dans le futur : erreur de la source');
  assert.deepEqual(ids([row({})], '2026-12-23T15:52:00Z'), ['LFBH'], 'horloge du téléphone en retard de quelques minutes : toléré');
  assert.deepEqual(ids([row({ sknt: 17 })]), [], 'vent décodé différent du texte');
  assert.deepEqual(ids([row({ drct: 150 })]), [], 'direction décodée différente du texte');
  assert.deepEqual(ids([row({ gust: 25 })]), [], 'rafale décodée absente du texte');
  assert.deepEqual(ids([row({ utc_valid: '2026-12-23T15:30:00Z' })]), [], 'heure différente du texte');
  assert.deepEqual(ids([row({ station: 'LFBG' })]), [], 'indicatif différent du texte');
  assert.deepEqual(ids([row({ raw: null })]), [], 'sans texte, pas de contrôle possible');
  assert.deepEqual(ids([row({ sknt: null, raw: 'LFBH 231600Z AUTO /////KT 9999 12/12 Q1029' })]), [], 'vent absent');
  assert.deepEqual(ids([row({ lat: null })]), []);
  assert.deepEqual(ids([null, row({ raw: 'LFBH 231600Z AUTO 25007G18KT 9999 12/12 Q1029', gust: 18 })]), ['LFBH'], 'rafale cohérente gardée');
  assert.deepEqual(ids([row({ raw: 'METAR LFBH 231600Z 36007KT CAVOK 12/12 Q1029', drct: 360 })]), ['LFBH'], '360° et 000° : même nord');
  assert.throws(() => metarFromIem({ erreur: true }), /inattendue/);
  assert.throws(() => metarFromIem(null), /inattendue/);
});

test('METAR : par aérodrome, le relevé le plus récent des deux sources', () => {
  const fichier = { generated: '2026-12-23T12:59:00.000Z', source: 'aviationweather.gov', stations: [
    { id: 'LFBH', name: 'La Rochelle/Laleu Arpt, NA, FR', lat: 46.18, lon: -1.19, elev: 22, obs: [{ t: '2026-12-23T12:30:00.000Z', wdir: 200, wspd: 12, wgst: 22 }, { t: '2026-12-23T12:00:00.000Z', wdir: 200, wspd: 10, wgst: null }] },
    { id: 'LEBB', name: 'Bilbao Arpt, PV, ES', lat: 43.3, lon: -2.91, obs: [{ t: '2026-12-23T12:30:00.000Z', wdir: 90, wspd: 4, wgst: null }] },
    { id: 'LFBG', name: 'Cognac/Chateaubernard, NA, FR', lat: 45.66, lon: -0.32, obs: [{ t: '2026-12-23T16:30:00.000Z', wdir: 220, wspd: 8, wgst: null }] },
    { id: 'VIDE', name: 'Sans relevé', lat: 45, lon: 0, obs: [] },
  ] };
  const direct = metarFromIem(IEM, Date.parse('2026-12-23T16:06:00Z'));
  const m = mergeMetar(fichier, direct);
  const by = Object.fromEntries(m.stations.map((s) => [s.id, s]));
  assert.equal(by.LFBH.obs[0].t, '2026-12-23T16:00:00.000Z', 'le direct est plus récent');
  assert.equal(by.LFBH.obs[0].wspd, 7);
  assert.equal(by.LFBH.obs.length, 3, 'les relevés précédents restent derrière');
  assert.equal(by.LFBH.name, 'La Rochelle/Laleu Arpt, NA, FR', 'nom de la première source gardé');
  assert.equal(by.LFBG.obs[0].t, '2026-12-23T16:30:00.000Z', 'le fichier est plus récent : il reste');
  assert.ok(by.LEBB, 'aérodrome étranger du fichier gardé');
  assert.ok(by.LFKC, 'aérodrome connu du seul direct ajouté');
  assert.ok(!by.VIDE, 'aérodrome sans relevé écarté');
  assert.equal(m.generated, '2026-12-23T16:06:00.000Z');
  assert.equal(m.latest, '2026-12-23T16:30:00.000Z');
  assert.equal(metarLatest(m), Date.parse('2026-12-23T16:30:00Z'));
  // une seule source, ou aucune
  assert.equal(mergeMetar(fichier, null).stations.length, 3);
  assert.equal(mergeMetar(null, direct).stations.length, 4);
  assert.equal(mergeMetar(null, null), null);
  assert.equal(mergeMetar({ erreur: 1 }, undefined), null);
  assert.equal(metarLatest(null), null);
  assert.equal(metarLatest({ stations: [] }), null);
});

test('METAR en direct : une panne qui fait attendre ne le fait qu\'une fois, le fichier de secours sert', async () => {
  const vraiFetch = globalThis.fetch;
  const lent = OBS.metarLiveSlowMs;
  const rep = (o) => ({ ok: true, status: 200, json: async () => o });
  const appels = [];
  let direct = 'panne';
  globalThis.fetch = async (url) => {
    appels.push(url);
    if (url === OBS.pioupiouUrl) return rep({ data: [] });
    if (url === OBS.metarUrl) return rep({ generated: '2026-12-23T10:00:00.000Z', stations: [{ id: 'LFBH', name: 'La Rochelle', lat: 46.18, lon: -1.19, obs: [{ t: '2026-12-23T10:00:00.000Z', wdir: 200, wspd: 5 }] }] });
    if (url === OBS.metarLiveUrl) { if (direct === 'panne') throw new TypeError('Failed to fetch'); return rep(direct === 'autre forme' ? { detail: 'changed' } : IEM); }
    throw new Error(`demande inattendue : ${url}`);
  };
  try {
    pauseLiveMetar(0);
    assert.equal(OBS.metarLiveUrl.split('?')[1], 'network=FR__ASOS', 'aucun autre paramètre : le service refuserait la demande');
    assert.ok(OBS.metarLiveTimeoutMs <= 8000, 'attente courte : la prévision ne doit pas attendre les METAR');
    // refus immédiat (téléphone sans réseau) : rien n'a attendu, pas de pause, on retentera
    const a = await fetchObsRaw();
    assert.equal(a.metar.stations[0].obs[0].t, '2026-12-23T10:00:00.000Z', 'direct en panne : le fichier de secours');
    assert.deepEqual(a.errors, []);
    assert.ok(!liveMetarPaused(), 'un échec immédiat ne met pas en pause');
    appels.length = 0;
    await fetchObsRaw();
    assert.ok(appels.includes(OBS.metarLiveUrl), 'et la source est redemandée à l\'actualisation suivante');
    // échec après une attente (service muet) : mise en pause, la source n'est plus redemandée
    OBS.metarLiveSlowMs = 0;
    await fetchObsRaw();
    assert.ok(liveMetarPaused(), 'après un échec qui a fait attendre, la lecture en direct est mise en pause');
    assert.ok(!liveMetarPaused(Date.now() + OBS.metarLivePauseMs + 1000), 'pour quelques minutes seulement');
    appels.length = 0;
    const b = await fetchObsRaw();
    assert.ok(!appels.includes(OBS.metarLiveUrl), 'pendant la pause, la source en panne n\'est pas redemandée');
    assert.equal(b.metar.stations[0].obs[0].t, '2026-12-23T10:00:00.000Z');
    // la pause finie, la source revenue : le relevé le plus récent des deux est gardé
    pauseLiveMetar(0); direct = 'ok'; appels.length = 0;
    const c = await fetchObsRaw();
    assert.ok(appels.includes(OBS.metarLiveUrl));
    assert.equal(c.metar.stations.find((s) => s.id === 'LFBH').obs[0].t, '2026-12-23T16:00:00.000Z');
    assert.ok(!liveMetarPaused());
    // une réponse d'une autre forme ne casse pas les mesures
    direct = 'autre forme';
    const d = await fetchObsRaw();
    assert.equal(d.metar.stations[0].obs[0].t, '2026-12-23T10:00:00.000Z');
  } finally {
    globalThis.fetch = vraiFetch;
    OBS.metarLiveSlowMs = lent;
    pauseLiveMetar(0);
  }
});
