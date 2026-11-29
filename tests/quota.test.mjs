// Quota du serveur météo gratuit : tout est compté, la prévision passe d'abord, la carte attend son tour,
// et une limite atteinte (minute, heure, jour) est lue telle que le serveur la donne
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  omWeight, recordUse, usage, mapWait, limitScope, noteLimit, clearLimit, limitState, _resetQuota,
  MAP_CAPS, TOTAL_CAPS, OM_LIMITS, BLOCK_MS,
} from '../js/quota.js';
import { buildUrl, buildEnsembleUrl, LIMIT_TEXT, friendlyError } from '../js/meteo.js';
import { buildFieldUrl, latticePoints, fieldWeight } from '../js/grid.js';
import { MODELS, ENSEMBLES } from '../js/config.js';
import { fetchJson, RETRY_DELAYS, _queueState } from '../js/net.js';

const LOC = { lat: 45.6281, lon: -1.0315 };
const OM = 'https://api.open-meteo.com/v1/forecast?latitude=45.6&longitude=-1.0&hourly=wind_speed_10m&forecast_days=4&x=';
const json = (obj, status = 200) => ({ status, ok: status < 400, headers: { get: () => null }, json: async () => obj });

test('poids des demandes : comme Open-Meteo, en fraction au-delà de 10 variables, chaque lieu compté', () => {
  const arome = MODELS.find((m) => m.key === 'arome');
  const u = new URL(buildUrl(LOC, arome.sources[0], true));
  const nv = ['hourly', 'daily'].flatMap((k) => (u.searchParams.get(k) || '').split(',')).filter(Boolean).length;
  assert.equal(omWeight(u.toString()), Math.max(1, Math.round(nv * 10) / 100));
  // Carte : 80 points AROME de 22 variables → 176 appels (comme fieldWeight)
  const pts = latticePoints('arome', 1, 1, { south: 45.5, north: 45.8, west: -1.3, east: -0.9 }, 80).points.slice(0, 80);
  assert.ok(Math.abs(omWeight(buildFieldUrl('arome', pts)) - fieldWeight('arome', pts.length)) < 0.01);
  // Ensemble : chaque membre compté (par prudence)
  const e = ENSEMBLES[0];
  assert.equal(omWeight(buildEnsembleUrl(LOC, e)), (2 * e.members) / 10);
  // Petite demande : 1 ; fichier statique (heure de calcul) : 0 ; adresse illisible : 1
  assert.equal(omWeight('https://api.open-meteo.com/v1/forecast?latitude=1&longitude=1&hourly=a,b'), 1);
  assert.equal(omWeight('https://api.open-meteo.com/data/meteofrance_arome_france0025/static/meta.json'), 0);
  assert.equal(omWeight('pas une adresse'), 1);
  // Au-delà de 2 semaines : compté en plus
  assert.equal(omWeight('https://api.open-meteo.com/v1/forecast?latitude=1&longitude=1&hourly=a&forecast_days=28'), 2);
});

test('plafonds : sous les limites du serveur, la carte en dessous du total', () => {
  for (const k of ['minute', 'hour', 'day']) {
    assert.ok(MAP_CAPS[k] < TOTAL_CAPS[k] && TOTAL_CAPS[k] < OM_LIMITS[k], k);
    // Place gardée pour une actualisation complète de la prévision (≈ 100 appels) même si la carte a tout pris
    assert.ok(OM_LIMITS[k] - TOTAL_CAPS[k] >= 80, k);
  }
});

test('la carte attend son tour : minute, heure, jour, et total de l’appli', () => {
  const t0 = 10_000_000_000;
  _resetQuota();
  assert.equal(mapWait(176, t0), 0);
  recordUse(176, 'map', t0);
  recordUse(176, 'map', t0 + 1000);
  // 352 dans la minute : 176 de plus dépasserait 400 → attendre que le 1er lot sorte de la minute
  assert.equal(mapWait(176, t0 + 2000), 58000);
  assert.equal(mapWait(40, t0 + 2000), 0);
  assert.deepEqual(usage(t0 + 2000).map, { minute: 352, hour: 352, day: 352 });
  // La prévision a beaucoup demandé : la carte attend même si sa propre part le permettrait
  _resetQuota();
  recordUse(500, 'core', t0);
  assert.ok(mapWait(50, t0 + 1000) > 0);
  assert.equal(mapWait(50, t0 + 61000), 0);
  // Journée : 4 500 au plus pour la carte
  _resetQuota();
  for (let k = 0; k < 30; k++) recordUse(150, 'map', t0 + k * 3600e3 / 2);
  const later = t0 + 15 * 3600e3;
  assert.ok(usage(later).map.day >= 4500 - 1e-9);
  assert.ok(mapWait(100, later) > 3600e3, 'attendre que les plus anciens sortent des 24 h');
});

test('compte compact : regroupé par minute, rien au-delà de 24 h', () => {
  const t0 = 20_000_000_000;
  _resetQuota();
  for (let k = 0; k < 600; k++) recordUse(1, 'core', t0 + k * 1000); // 10 minutes, une demande par seconde
  const u = usage(t0 + 600e3);
  assert.equal(u.hour, 600);
  assert.equal(u.minute, 59); // les demandes des 60 dernières secondes (celle d'il y a 60 s pile n'y est plus)
  assert.equal(usage(t0 + 24 * 3600e3 + 700e3).day, 0);
});

test('raison du refus : minute, heure ou jour', () => {
  assert.equal(limitScope('Minutely API request limit exceeded. Please try again in one minute.'), 'minute');
  assert.equal(limitScope('Hourly API request limit exceeded. Please try again in the next hour.'), 'hour');
  assert.equal(limitScope('Daily API request limit exceeded. Please try again tomorrow.'), 'day');
  assert.equal(limitScope('Too many concurrent requests'), null);
  // Messages pour le pilote
  assert.match(friendlyError(Object.assign(new Error('x'), { limit: 'day' })), /limite du jour/);
  assert.equal(friendlyError(Object.assign(new Error('x'), { limit: 'minute' })), LIMIT_TEXT.minute);
});

test('limite du jour : plus de demande à la carte ni de nouvel essai, jusqu’au délai noté', async () => {
  _resetQuota();
  let calls = 0;
  globalThis.fetch = async () => { calls++; return json({ error: true, reason: 'Daily API request limit exceeded. Please try again tomorrow.' }, 429); };
  await assert.rejects(fetchJson(OM + 'jour'), (e) => e.limit === 'day');
  assert.equal(calls, 1, 'pas d’acharnement');
  const b = limitState();
  assert.equal(b.scope, 'day');
  assert.ok(b.until - Date.now() > BLOCK_MS.day - 5000);
  // Pendant ce délai : aucune demande envoyée
  await assert.rejects(fetchJson(OM + 'encore'), (e) => e.limit === 'day');
  assert.equal(calls, 1);
  assert.ok(mapWait(10) > 60e3);
  // La recherche de lieux n'est pas concernée
  globalThis.fetch = async () => json({ results: [] });
  await fetchJson('https://geocoding-api.open-meteo.com/v1/search?name=Royan');
  // Une demande réussie (après le délai) lève la limite
  clearLimit();
  assert.equal(limitState(), null);
  assert.deepEqual(_queueState(), { active: 0, waiting: 0 });
});

test('limite de la minute : la prévision patiente puis réessaie une fois ; la carte, non', async () => {
  _resetQuota();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return json({ error: true, reason: 'Minutely API request limit exceeded. Please try again in one minute.' }, 429);
    return json({ hourly: { time: [] } });
  };
  // On raccourcit la minute pour le test : la limite notée expire tout de suite
  const p = fetchJson(OM + 'minute');
  await new Promise((r) => setTimeout(r, 30));
  const b = limitState();
  assert.equal(b && b.scope, 'minute');
  noteLimit('minute', 'test', Date.now() - BLOCK_MS.minute + 50); // fin de la minute dans 50 ms
  const j = await p;
  assert.ok(j.hourly);
  assert.equal(calls, 2);
  assert.equal(limitState(), null, 'réussite : limite levée');
  // La carte n'attend pas la minute : elle repassera plus tard
  calls = 0;
  globalThis.fetch = async () => { calls++; return json({ error: true, reason: 'Minutely API request limit exceeded.' }, 429); };
  await assert.rejects(fetchJson(OM + 'carte', { kind: 'map' }), (e) => e.limit === 'minute');
  assert.equal(calls, 1);
  _resetQuota();
});

test('serveur seulement occupé (demandes simultanées) : nouvel essai court, comme avant', async () => {
  _resetQuota();
  let calls = 0;
  globalThis.fetch = async () => { calls++; return calls === 1 ? json({ error: true, reason: 'Too many concurrent requests' }, 429) : json({ ok: 1 }); };
  const t0 = Date.now();
  await fetchJson(OM + 'occupé');
  assert.equal(calls, 2);
  assert.ok(Date.now() - t0 >= RETRY_DELAYS[0] - 50);
  assert.equal(limitState(), null);
});
