// Modèle qui n'arrive pas (serveur débordé, réseau faible) : sa dernière version reçue reste dans le verdict, avec son
// heure, 6 h au plus. Le verdict suit le modèle le plus sévère : il ne doit pas se détendre parce qu'un serveur s'est tu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODELS, ENSEMBLES, STALE_HOURS } from '../js/config.js';
import { keepModels, dropOldKept, isIncomplete, hasForecast, parseAll, parseEnsembles, attachHumidity, keptHumidity, friendlyError, NO_DATA_HERE } from '../js/meteo.js';
import { evaluateHour, defaultProfile, LEVEL } from '../js/verdict.js';
import { keepStationFc, compareStations, recalage } from '../js/obs.js';
import { fraicheur, phraseGardes } from '../js/prevision.js';
import { buildRuns } from '../js/ui.js';
import { whenLabel, enListe } from '../js/util.js';
import { fetchJson, RETRY_DELAYS, DOWN_RETRIES } from '../js/net.js';
import { fetchExtras } from '../js/windgram.js';

const H = 3600e3;
const J = '2026-12-26';
const ms = (iso) => Date.parse(`${iso}:00+01:00`);
const heures = (jour, n = 96) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${jour}T00:00:00Z`) + i * H).toISOString().slice(0, 16));
// Réponse d'un modèle : vent constant (km/h), 4 jours à partir de « jour », comme Open-Meteo
function reponse(m, vent, jour = J, n = 96) {
  const time = heures(jour, n);
  const plein = (v) => time.map(() => v);
  return {
    ok: true,
    jsons: m.sources.map((s, i) => {
      const hourly = { time };
      if (!i) Object.assign(hourly, { wind_gusts_10m: plein(vent * 1.3), temperature_2m: plein(12), dew_point_2m: plein(4), cloud_cover_low: plein(0), cloud_cover_mid: plein(0), cloud_cover_high: plein(0), precipitation: plein(0), cape: plein(0), visibility: plein(24000), pressure_msl: plein(1020) });
      for (const h of s.windHeights) { hourly[`wind_speed_${h}m`] = plein(vent + h / 100); hourly[`wind_direction_${h}m`] = plein(270); }
      for (const p of s.pressure) { hourly[`wind_speed_${p}hPa`] = plein(vent + 2); hourly[`wind_direction_${p}hPa`] = plein(270); hourly[`geopotential_height_${p}hPa`] = plein((1013 - p) * 8.5); hourly[`temperature_${p}hPa`] = plein(12 - (1013 - p) * 0.05); }
      const jours = [0, 1, 2, 3].map((k) => new Date(Date.parse(`${jour}T00:00:00Z`) + k * 24 * H).toISOString().slice(0, 10));
      return { latitude: 45.7, longitude: -1.1, elevation: 10, timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly, daily: i ? null : { sunrise: jours.map((x) => `${x}T08:43`), sunset: jours.map((x) => `${x}T17:26`) } };
    }),
  };
}
const VENT = { aromehd: 6, arome: 6, arpege: 7, iconeu: 6, ecmwf: 19 }; // ECMWF, le plus sévère
const tous = (vents = VENT, jour = J) => Object.fromEntries(MODELS.map((m) => [m.key, reponse(m, vents[m.key], jour)]));
const panne = (raw, ...cles) => ({ ...raw, ...Object.fromEntries(cles.map((k) => [k, { ok: false, error: 'serveur Open-Meteo saturé, réessaie dans une minute', limit: null }])) });
const calcul = (iso) => Object.fromEntries(MODELS.flatMap((m) => m.sources.map((s) => [s.meta, { init: ms(iso) / 1000, avail: ms(iso) / 1000 + 3 * 3600, interval: 6 * 3600 }])));
const ens = (v) => Object.fromEntries(ENSEMBLES.map((e) => [e.key, { ok: true, json: { latitude: 45.7, longitude: -1.1, timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly: { time: heures(J), ...Object.fromEntries(Array.from({ length: e.members }, (_, i) => [`wind_speed_10m${i ? `_member${String(i).padStart(2, '0')}` : ''}`, heures(J).map(() => v)])) } } }]));
const verdict = (d, e = null, t = `${J}T14:00`) => evaluateHour(d, t, { ...defaultProfile(), launch: 'chariot' }, { anyDir: true }, { ens: e });

const MIDI = ms(`${J}T12:10`);
const avant = { raw: tous(), meta: calcul(`${J}T01:00`), rawEns: ens(5), fetchedAt: MIDI };

test('modèle non reçu : sa dernière version reste, avec son heure et son calcul ; les autres sont ceux qui viennent d’arriver', () => {
  const neufs = tous({ ...VENT, arome: 9 });
  const k = keepModels(avant, { raw: panne(neufs, 'ecmwf'), meta: calcul(`${J}T07:00`), rawEns: ens(5) }, MIDI + 40 * 60e3);
  assert.equal(k.raw.arome, neufs.arome);
  assert.equal(k.raw.ecmwf.ok, true);
  assert.equal(k.raw.ecmwf.jsons, avant.raw.ecmwf.jsons, 'mêmes données, sans recopie');
  assert.equal(k.raw.ecmwf.at, MIDI);
  assert.equal(k.raw.ecmwf.last, false, 'un calcul plus récent existe');
  assert.equal(k.meta.ecmwf_ifs.init, ms(`${J}T01:00`) / 1000, 'heure de calcul de la version gardée');
  assert.equal(k.meta.ecmwf_ifs025.init, ms(`${J}T01:00`) / 1000);
  assert.equal(k.meta.meteofrance_arome_france0025.init, ms(`${J}T07:00`) / 1000);
  const d = parseAll(k.raw);
  assert.deepEqual(d.errors, {});
  assert.deepEqual(d.kept, { ecmwf: { at: MIDI, last: false } });
  assert.ok(isIncomplete(k.raw, k.rawEns), 'reste à redemander');
});

test('le verdict ne se détend pas parce qu’un modèle, ou ses scénarios, ne sont pas arrivés', () => {
  const complet = verdict(parseAll(avant.raw));
  assert.equal(complet.level, LEVEL.RED);
  const sans = parseAll(panne(tous(), 'ecmwf'));
  assert.notEqual(verdict(sans).level, LEVEL.RED, 'sans ECMWF, l’heure ne serait plus rouge');
  const k = keepModels(avant, { raw: panne(tous(), 'ecmwf'), meta: null, rawEns: null }, MIDI + H);
  const r = verdict(parseAll(k.raw));
  assert.equal(r.level, complet.level);
  assert.equal(r.n, 5);
  assert.deepEqual(r.reasons.map((x) => x.text), complet.reasons.map((x) => x.text));
  // Scénarios d'ensemble
  const doux = { ...VENT, ecmwf: 6 };
  const prev = { ...avant, raw: tous(doux), rawEns: ens(40) };
  const e = keepModels(prev, { raw: tous(doux), meta: null, rawEns: { iconeps: { ok: false, error: 'délai dépassé' }, ecmwfens: { ok: false, error: 'délai dépassé' } } }, MIDI + H);
  const S = parseEnsembles(e.rawEns);
  assert.equal(verdict(parseAll(e.raw), S).level, LEVEL.RED);
  assert.equal(verdict(parseAll(e.raw), S).proba.at, MIDI, 'l’heure de réception suit les scénarios');
  assert.ok(isIncomplete(e.raw, e.rawEns));
});

test('six heures au plus : au-delà, le modèle manque, à la demande suivante comme à l’affichage', () => {
  const suite = { raw: panne(tous(), 'ecmwf'), meta: null, rawEns: { iconeps: { ok: false, error: 'x' } } };
  const juste = keepModels(avant, suite, MIDI + STALE_HOURS * H);
  assert.equal(juste.raw.ecmwf.ok, true);
  assert.equal(juste.rawEns.iconeps.ok, true);
  const tard = keepModels(avant, suite, MIDI + STALE_HOURS * H + 60e3);
  assert.equal(tard.raw.ecmwf.ok, false);
  assert.equal(tard.rawEns.iconeps.ok, false);
  assert.equal(dropOldKept(juste.raw, MIDI + 5 * H), juste.raw, 'rien à retirer : le même objet');
  const retire = dropOldKept(juste.raw, MIDI + STALE_HOURS * H + 60e3);
  assert.equal(retire.ecmwf.ok, false);
  assert.match(retire.ecmwf.error, /saturé/, 'la raison de l’échec reste dite');
  assert.equal(retire.arome, juste.raw.arome);
  assert.deepEqual(Object.keys(parseAll(retire).errors), ['ecmwf']);
  assert.equal(dropOldKept(null), null);
});

test('gardé plusieurs fois de suite : l’heure reste celle de la réception, pas celle du dernier essai', () => {
  let etat = avant;
  for (const min of [30, 60, 90]) {
    const now = MIDI + min * 60e3;
    etat = { ...keepModels(etat, { raw: panne(tous(), 'ecmwf', 'arpege'), meta: calcul(`${J}T01:00`), rawEns: ens(5) }, now), fetchedAt: now };
    assert.equal(etat.raw.ecmwf.at, MIDI);
    assert.equal(etat.raw.arpege.at, MIDI);
    assert.equal(etat.raw.ecmwf.last, true, 'le serveur n’a pas de calcul plus récent');
  }
  const arrive = keepModels(etat, { raw: tous(), meta: calcul(`${J}T07:00`), rawEns: ens(5) }, MIDI + 2 * H);
  assert.deepEqual(parseAll(arrive.raw).kept, {}, 'arrivé : plus rien de gardé');
  assert.equal(arrive.meta.ecmwf_ifs.init, ms(`${J}T07:00`) / 1000);
  assert.ok(!isIncomplete(arrive.raw, arrive.rawEns));
});

test('réponse vide : traitée comme une panne ; hors du domaine du modèle : rien à garder ni à redemander', () => {
  const vide = reponse(MODELS[4], 10);
  for (const k of Object.keys(vide.jsons[0].hourly)) if (k !== 'time') vide.jsons[0].hourly[k] = vide.jsons[0].hourly[k].map(() => null);
  assert.ok(!hasForecast(vide));
  assert.equal(keepModels(avant, { raw: { ...tous(), ecmwf: vide }, meta: null, rawEns: ens(5) }, MIDI + H).raw.ecmwf.at, MIDI);
  const ailleurs = { ...tous(), aromehd: { ok: false, error: NO_DATA_HERE, limit: null } };
  assert.ok(!isIncomplete(ailleurs, ens(5)));
  assert.equal(keepModels(null, { raw: ailleurs, meta: null, rawEns: null }).raw.aromehd.ok, false, 'première demande : rien à garder');
  assert.equal(keepModels({ raw: ailleurs, meta: null, rawEns: null, fetchedAt: MIDI }, { raw: ailleurs, meta: null, rawEns: null }, MIDI + H).raw.aromehd.ok, false);
});

test('version reçue avant minuit : la veille ne revient pas dans les jours affichés, ses heures encore à venir restent', () => {
  const soir = ms(`${J}T23:40`);
  const prev = { raw: tous(), meta: null, rawEns: null, fetchedAt: soir };
  const k = keepModels(prev, { raw: panne(tous(VENT, '2026-12-27'), 'ecmwf'), meta: null, rawEns: null }, soir + 40 * 60e3);
  const d = parseAll(k.raw);
  assert.deepEqual(d.dates.map((x) => x.date), ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']);
  assert.equal(d.times[0], '2026-12-27T00:00');
  assert.equal(verdict(d, null, '2026-12-27T14:00').n, 5);
  assert.equal(verdict(d, null, '2026-12-30T14:00').n, 4, 'le quatrième jour, ECMWF gardé ne va pas jusque-là');
  assert.ok(d.sun['2026-12-30']);
});

test('humidité : un modèle gardé reprend la sienne ; AROME HD ne reprend pas celle d’un AROME dépassé', () => {
  const hum = (rh) => ({ timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly: { time: heures(J), relative_humidity_1000hPa: heures(J).map(() => rh), relative_humidity_950hPa: heures(J).map(() => rh) } });
  const k = keepModels(avant, { raw: panne(tous(), 'arome'), meta: calcul(`${J}T07:00`), rawEns: null }, MIDI + H);
  const d = parseAll(k.raw);
  assert.deepEqual(keptHumidity(d.kept, { arome: 'a', ecmwf: 'b' }), { arome: 'a' });
  assert.equal(keptHumidity(d.kept, null), null);
  assert.equal(keptHumidity({}, { arome: 'a' }), null);
  attachHumidity(d, { arome: hum(80) });
  assert.ok(d.models.arome.hum);
  assert.equal(d.models.aromehd.hum, undefined, 'estimation depuis le sol, le choix prudent');
  const meme = parseAll(keepModels(avant, { raw: panne(tous(), 'arome'), meta: calcul(`${J}T01:00`), rawEns: null }, MIDI + H).raw);
  attachHumidity(meme, { arome: hum(80) });
  assert.ok(meme.models.aromehd.hum, 'même calcul : son profil sert');
  const deux = parseAll(keepModels(avant, { raw: panne(tous(), 'arome', 'aromehd'), meta: null, rawEns: null }, MIDI + H).raw);
  attachHumidity(deux, { arome: hum(80) });
  assert.ok(deux.models.aromehd.hum, 'gardés tous les deux : ils vont ensemble');
});

test('stations : la majoration d’après les balises ne disparaît pas avec une demande qui échoue', () => {
  const t = '2026-12-26T12:00';
  const f = (w) => ({ time: ['2026-12-26T11:00', t], w: [w, w], g: [w * 1.3, w * 1.3] });
  const st = [{ id: 'b', name: 'B', d: 5, ageMin: 6, t: `${t}:00Z`, wind: 24, gust: 30 }, { id: 'a', name: 'A', d: 9, ageMin: 6, t: `${t}:00Z`, wind: 10, gust: 14 }];
  const kept = { ids: ['a', 'b'], fc: { arome: [f(9), f(15)], ecmwf: [f(8), f(14)] } };
  const rien = { ids: ['b', 'a'], fc: Object.fromEntries(MODELS.map((m) => [m.key, null])) };
  const R = (x) => recalage(compareStations(st, x.fc, x.ids));
  assert.equal(R(rien), null);
  const k = keepStationFc(kept, rien);
  assert.equal(k.fc.arome[0].w[0], 15, 'chaque station garde la sienne, même dans un autre ordre');
  assert.equal(R(k).factor, 1.6);
  assert.equal(R(k).station.id, 'b');
  assert.equal(keepStationFc(kept, { ids: ['b', 'a'], fc: { arome: [f(20), f(10)] } }).fc.arome[0].w[0], 20, 'ce qui arrive remplace');
  assert.deepEqual(keepStationFc(null, rien), rien);
  assert.equal(keepStationFc(kept, { ids: ['c'], fc: {} }).fc.arome, undefined, 'autre station : rien à reprendre');
});

const phr = (kept, now = MIDI + 5 * H, o = {}) => phraseGardes({ kept, timezone: 'Europe/Paris', utcOffset: 3600 }, { now, ...o });

test('en toutes lettres : quel modèle, reçu quand', () => {
  const a = MIDI, b = MIDI + 2 * H + 5 * 60e3;
  assert.equal(phr({}), '');
  assert.equal(phr({ ecmwf: { at: a, last: false } }), 'ECMWF n\'est pas arrivé : l\'appli garde sa version reçue à 12 h 10.');
  assert.equal(phr({ ecmwf: { at: a, last: true } }), 'ECMWF n\'est pas arrivé, mais sa version reçue à 12 h 10 est toujours la plus récente.');
  assert.equal(phr({ arpege: { at: a, last: false }, ecmwf: { at: a, last: false } }), 'ARPEGE et ECMWF ne sont pas arrivés : l\'appli garde leurs versions reçues à 12 h 10.');
  assert.equal(phr({ arome: { at: a, last: true }, arpege: { at: a, last: true }, ecmwf: { at: b, last: true } }), 'AROME, ARPEGE et ECMWF ne sont pas arrivés, mais leurs versions reçues (AROME à 12 h 10, ARPEGE à 12 h 10, ECMWF à 14 h 15) sont toujours les plus récentes.');
  assert.equal(phr({ arpege: { at: a, last: true }, ecmwf: { at: b, last: false } }), 'ECMWF n\'est pas arrivé : l\'appli garde sa version reçue à 14 h 15. ARPEGE n\'est pas arrivé, mais sa version reçue à 12 h 10 est toujours la plus récente.');
  assert.equal(phr({ ecmwf: { at: ms(`${J}T22:00`), last: false } }, ms('2026-12-27T01:00')), 'ECMWF n\'est pas arrivé : l\'appli garde sa version reçue hier à 22 h.');
  // Bandeau du haut : seulement un modèle dépassé, et reçu il y a plus de 45 min
  assert.equal(phr({ ecmwf: { at: a, last: false } }, a + 40 * 60e3, { perimes: true }), '');
  assert.equal(phr({ ecmwf: { at: a, last: true } }, a + 3 * H, { perimes: true }), '');
  assert.match(phr({ ecmwf: { at: a, last: false } }, a + 46 * 60e3, { perimes: true }), /garde sa version reçue à 12 h 10/);
  assert.equal(enListe([]), '');
  assert.equal(whenLabel(ms('2026-12-24T22:58'), ms(`${J}T22:07`), 'Europe/Paris', 3600), 'le jeu. 24 à 22 h 58');
});

test('fraîcheur : les modèles reçus sont comptés sans celui qui est gardé, dont l’heure est donnée', () => {
  const now = MIDI + 40 * 60e3;
  const k = keepModels(avant, { raw: panne(tous(), 'ecmwf'), meta: calcul(`${J}T07:00`), rawEns: ens(5) }, now);
  const d = parseAll(k.raw);
  const f = fraicheur({ d, meta: k.meta, fetchedAt: now, now });
  assert.equal(f.titre, 'Fraîcheur des données');
  assert.equal(f.texte, 'Quatre modèles téléchargés à 12 h 50, calculés à 7 h. ECMWF n\'est pas arrivé : l\'appli garde sa version reçue à 12 h 10.');
  const memeCalcul = keepModels(avant, { raw: panne(tous(), 'ecmwf'), meta: calcul(`${J}T01:00`), rawEns: ens(5) }, now);
  const g = fraicheur({ d: parseAll(memeCalcul.raw), meta: calcul(`${J}T07:00`), fetchedAt: now, now });
  assert.equal(g.titre, 'Tout est à jour');
  assert.match(g.texte, /mais sa version reçue à 12 h 10 est toujours la plus récente\.$/);
  const runs = buildRuns(d, k.meta, now, now);
  assert.match(runs, /<b>ECMWF<\/b><span>calcul du sam\. 26 à 1 h 00, publié à 4 h 00, reçu à 12 h 10<\/span><em class="st warn">gardé<\/em>/);
  assert.equal((runs.match(/, reçu /g) || []).length, 1);
  assert.match(buildRuns(parseAll(memeCalcul.raw), calcul(`${J}T07:00`), now, now), /<b>ECMWF<\/b><span>[^<]*reçu à 12 h 10<\/span><em class="st ok">à jour<\/em>/);
  const sain = fraicheur({ d: parseAll(tous()), meta: calcul(`${J}T07:00`), fetchedAt: now, now });
  assert.deepEqual(sain, { titre: 'Tout est à jour', texte: 'Cinq modèles téléchargés à 12 h 50, calculés à 7 h.' });
});

const json = (obj, status = 200, entetes = {}) => ({ status, ok: status < 400, headers: { get: (k) => entetes[k] ?? null }, json: async () => obj });
const OM = 'https://api.open-meteo.com/v1/forecast?x=';

test('serveur débordé (503) : nouvel essai, puis réussite ; attente demandée trop longue : pas d’écran figé', async () => {
  let n = 0;
  globalThis.fetch = async () => (++n === 1 ? json({ error: true, reason: 'The service is overloaded' }, 503) : json({ hourly: { time: [] } }));
  const t0 = Date.now();
  assert.ok((await fetchJson(OM + 'a')).hourly);
  assert.equal(n, 2);
  assert.ok(Date.now() - t0 >= RETRY_DELAYS[0] - 50);
  // Débordé pour de bon : deux nouveaux essais, pas plus ; aucun pour ce dont l'affichage peut se passer
  n = 0;
  globalThis.fetch = async () => { n++; return json({ error: true, reason: 'The service is overloaded' }, 503); };
  const t1 = Date.now();
  await assert.rejects(fetchJson(OM + 'c'), /overloaded/);
  assert.equal(n, 1 + DOWN_RETRIES);
  assert.ok(Date.now() - t1 < 7500, 'l’écran n’attend pas plus de 7 s');
  n = 0;
  await assert.rejects(fetchJson(OM + 'd', { insist: 0 }), /overloaded/);
  assert.equal(n, 1);
  n = 0;
  globalThis.fetch = async () => { n++; return json(null, 503, { 'retry-after': '3600' }); };
  const e = await fetchJson(OM + 'b').catch((x) => x);
  assert.equal(n, 1);
  assert.equal(friendlyError(e), 'serveur saturé ou en panne, réessaie dans une minute');
  assert.equal(friendlyError(new Error('The service is overloaded')), 'serveur Open-Meteo saturé, réessaie dans une minute', 'pas d’anglais à l’écran');
});

test('Windgram : serveur débordé, pas de demande allégée qui ferait croire que le modèle ne donne pas ces niveaux', async () => {
  let n = 0;
  globalThis.fetch = async () => { n++; return json({ error: true, reason: 'The service is overloaded' }, 503, { 'retry-after': '60' }); };
  const r = await fetchExtras({ lat: 45.7, lon: -1.1 }, 'arome');
  assert.equal(r.ok, false);
  assert.equal(n, 1);
  assert.match(r.error, /saturé/);
});

test('appli : la conservation est branchée (actualisation, affichage, nouvel essai), et le modèle choisi n’est pas oublié', () => {
  const src = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const corps = src.slice(src.indexOf('async function refresh('), src.indexOf('// Bandeau quand le serveur météo gratuit refuse'));
  assert.match(corps, /keepModels\(\{ raw: S\.raw, meta: S\.meta, rawEns: S\.rawEns, fetchedAt: S\.fetchedAt \}/);
  assert.match(corps, /keepStationFc\(/);
  assert.match(src, /function renderAll\(\) \{\s*dropKept\(\);/);
  assert.equal((src.match(/partialDue\(/g) || []).length, 2, 'horloge et retour sur l’appli');
  // Retour après plusieurs heures : l'heure et le verdict d'abord, sans attendre la réponse du serveur
  assert.match(src, /if \(S\.data\) renderAll\(\);\s*if \(ageMin > REFRESH_MIN \|\| partialDue\(1\)\) refresh\(\);/);
  assert.equal((src.match(/store\.save\('settings', S\.settings\)/g) || []).length, 1, 'une seule écriture directe, au démarrage');
});
