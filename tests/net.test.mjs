// File d'attente Open-Meteo : jamais plus de OM_MAX demandes à la fois, nouvel essai si saturé
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchJson, OM_MAX, RETRY_DELAYS, isOpenMeteo, _queueState } from '../js/net.js';

const OM = 'https://api.open-meteo.com/v1/forecast?x=';
const json = (obj, status = 200) => ({ status, ok: status < 400, headers: { get: () => null }, json: async () => obj });

test('reconnaît les adresses Open-Meteo', () => {
  assert.ok(isOpenMeteo('https://api.open-meteo.com/v1/forecast?a=1'));
  assert.ok(isOpenMeteo('https://ensemble-api.open-meteo.com/v1/ensemble'));
  assert.ok(isOpenMeteo('https://geocoding-api.open-meteo.com/v1/search'));
  assert.ok(!isOpenMeteo('https://raw.githubusercontent.com/x/open-meteo.com/y'));
  assert.ok(!isOpenMeteo('https://api.pioupiou.fr/v1/live/all'));
});

test(`au plus ${OM_MAX} demandes simultanées, les plus urgentes d'abord`, async () => {
  let live = 0, peak = 0;
  const order = [];
  globalThis.fetch = async (url) => {
    live++; peak = Math.max(peak, live);
    order.push(url.split('=')[1]);
    await new Promise((r) => setTimeout(r, 15));
    live--;
    return json({ ok: true });
  };
  const jobs = [];
  for (let i = 0; i < 10; i++) jobs.push(fetchJson(OM + `low${i}`, { prio: 5 }));
  jobs.push(fetchJson(OM + 'urgent', { prio: 0 }));
  await Promise.all(jobs);
  assert.ok(peak <= OM_MAX, `pic ${peak}`);
  assert.ok(order.indexOf('urgent') <= OM_MAX, `urgent en position ${order.indexOf('urgent')}`);
  assert.deepEqual(_queueState(), { active: 0, waiting: 0 });
});

test('serveur saturé : nouvel essai puis réussite', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return json({ error: true, reason: 'Too many concurrent requests' }, 429);
    return json({ hourly: { time: [] } });
  };
  const t0 = Date.now();
  const j = await fetchJson(OM + 'retry');
  assert.equal(calls, 2);
  assert.ok(j.hourly);
  assert.ok(Date.now() - t0 >= RETRY_DELAYS[0] - 50, 'attend avant de réessayer');
  assert.deepEqual(_queueState(), { active: 0, waiting: 0 });
});

test('autre erreur du serveur : pas de nouvel essai', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return json({ error: true, reason: 'Cannot initialize WeatherVariable' }, 400); };
  await assert.rejects(fetchJson(OM + 'bad'), /Cannot initialize/);
  assert.equal(calls, 1);
  assert.deepEqual(_queueState(), { active: 0, waiting: 0 });
});
