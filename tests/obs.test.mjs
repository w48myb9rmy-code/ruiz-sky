// Tests des mesures réelles (lot 3)
import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, normalizeStations, nearbyStations, nearestHourUtc, compareStations, recalage, liveObservation, metarWind, metarFromIem, mergeMetar, metarLatest, tidyName, fetchObsRaw, pauseLiveMetar, liveMetarPaused } from '../js/obs.js';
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
  const ids = (rows) => metarFromIem({ data: rows }).stations.map((s) => s.id);
  assert.deepEqual(ids([row({})]), ['LFBH']);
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
