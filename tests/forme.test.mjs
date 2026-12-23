// Présentation (v1.7.0) : la mise en forme ne touche ni aux valeurs ni aux textes, et rien ne manque à l'écran
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fr, frHtml, icon } from '../js/util.js';
import { hourTrack, axisDial, buildSlots, daySummary } from '../js/ui.js';

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const CSS = lire('css/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const HTML = lire('index.html');
const JS = readdirSync(new URL('../js', import.meta.url)).map((f) => [f, lire(`js/${f}`)]);
const NB = '\u00a0';
const nu = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\u2011/g, '-').replace(/’/g, "'").replace(/(\d) (?=\d{3}(?!\d))/g, '$1');

test('typographie : espaces insécables, apostrophe, milliers ; aucun chiffre ni mot ne change', () => {
  assert.equal(fr('Rouge : vent, rafales'), `Rouge${NB}: vent, rafales`);
  assert.equal(fr("jusqu'à 1500 m sol"), `jusqu’à 1${NB}500${NB}m sol`);
  assert.equal(fr('FL 115 (≈ 11 450 ft)'), `FL${NB}115 (≈${NB}11${NB}450${NB}ft)`);
  assert.equal(fr('départ 13 h 00'), `départ 13${NB}h${NB}00`);
  assert.equal(fr('maille 2,5 km'), `maille${NB}2,5${NB}km`);
  assert.equal(fr('« Limite »'), `«${NB}Limite${NB}»`);
  assert.equal(fr('au-dessus, au-delà'), 'au\u2011dessus, au\u2011delà');
  assert.equal(fr('Réglages › Confidentialité et sécurité › Service de localisation'), `Réglages${NB}› Confidentialité et sécurité${NB}› Service de localisation`);
  for (const t of ['45.7440, -1.1267', '120.310 MHz', '1011 hPa', 'v1.7.0', '2026-12-23', '070°/250°', '-3,5 °C', '0,4 mm', 'CAPE 1200', '12:05', '']) assert.equal(nu(fr(t)), nu(t), t);
  assert.equal(fr('45.7440, -1.1267'), '45.7440, -1.1267');
  assert.equal(fr('CAPE 1200'), 'CAPE 1200', 'sans unité, rien ne bouge');
  assert.equal(fr(null), '');
  // Une phrase réelle garde exactement ses caractères utiles
  const p = "Écart rafales − vent moyen 14 km/h (ICON-EU) · ta limite 8 ; décollage face au vent : cap 070° (vent de face ≈ 8 km/h).";
  assert.equal(nu(fr(p)), nu(p));
  assert.equal(fr(fr(p)), fr(p), 'appliquée deux fois, même résultat');
});

test('typographie : dans un morceau de page, les balises et leurs attributs restent intacts', () => {
  const h = '<a href="https://x.fr/a : b?c=1 000 m" title="l\'aile : 5 m">l&#39;aile : 5 m</a><b data-x="p|arome|2026-06-13T08:00|1500">1500 m</b>';
  const r = frHtml(h);
  assert.deepEqual(r.match(/<[^>]*>/g), h.match(/<[^>]*>/g));
  assert.ok(r.includes(`>l’aile${NB}: 5${NB}m<`) && r.includes(`>1${NB}500${NB}m<`));
});

test('compatibilité : pas de « lookbehind » (bloque l’appli sur un iPhone resté sous iOS 16.3)', () => {
  for (const [f, src] of JS) assert.ok(!/\(\?<[=!]/.test(src), f);
});

test('glissière des heures : une couleur par niveau, coupures entre deux heures, repères espacés', () => {
  const times = Array.from({ length: 5 }, (_, i) => `2026-06-13T${String(8 + i).padStart(2, '0')}:00`);
  const niv = { '08': 0, '09': 1, 10: 2, 11: 2, 12: null };
  const { track, ticks } = hourTrack(times, (t) => niv[t.slice(11, 13)]);
  assert.deepEqual(track.match(/var\(--[a-z]+\)/g), ['var(--go)', 'var(--care)', 'var(--nogo)', 'var(--track)']);
  assert.equal((ticks.match(/<span/g) || []).length, 5);
  assert.ok(ticks.includes('>8h<') && ticks.includes('>12h<'));
  const jour = Array.from({ length: 17 }, (_, i) => `2026-06-13T${String(6 + i).padStart(2, '0')}:00`);
  assert.equal((hourTrack(jour, () => 2).ticks.match(/<span/g) || []).length, 6, 'une heure sur trois');
  assert.deepEqual(hourTrack([], () => 0), { track: '', ticks: '' });
  assert.ok(!/NaN|undefined/.test(hourTrack(times.slice(0, 1), () => 0).track + hourTrack(times.slice(0, 1), () => 0).ticks));
});

test('cadran d’axe : la piste dans sa direction, toutes directions, ou « ? » tant que l’axe manque', () => {
  assert.ok(axisDial({ axis: 70 }).includes('rotate(70 12 12)'));
  assert.ok(axisDial({ axis: null, anyDir: true }).includes('class="any"'));
  assert.ok(axisDial({ axis: 0 }).includes('rotate(0 12 12)'), 'axe nord-sud');
  assert.ok(axisDial({ axis: null }).includes('>?<') && axisDial(null).includes('>?<'));
});

test('créneaux : les heures de tous les jours sont alignées, les suites de même niveau se touchent', () => {
  const ev = (date, a, b, f) => Array.from({ length: b - a + 1 }, (_, i) => { const h = a + i; return { t: `${date}T${String(h).padStart(2, '0')}:00`, level: f(h), reasons: [] }; });
  const j1 = { date: '2026-06-13', evals: ev('2026-06-13', 6, 12, (h) => (h === 8 ? 0 : 2)), slots: { bestLevel: 2, ranges: [] } };
  const j2 = { date: '2026-06-14', evals: ev('2026-06-14', 7, 12, () => 1), slots: { bestLevel: 1, ranges: [{ start: '2026-06-14T07:00', end: '2026-06-14T12:00' }] } };
  const html = buildSlots([j1, j2], '2026-06-13', '2026-06-13T08:40', 0);
  const [, l1, l2] = html.split('<li').slice(1);
  const col = (l) => [...l.matchAll(/<i class="([^"]*)" style="grid-column:(\d+)" title="(\d+) h"/g)].map((m) => [m[1], Number(m[2]), Number(m[3])]);
  assert.deepEqual(col(l1).map((x) => x[1]), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(col(l2).map((x) => x[1]), [2, 3, 4, 5, 6, 7], '7 h est dans la même colonne les deux jours');
  const huit = col(l1).find((x) => x[2] === 8)[0].split(' ');
  assert.ok(huit.includes('v0') && huit.includes('now') && huit.includes('r0') && huit.includes('r1'), 'une heure seule est arrondie des deux côtés');
  assert.ok(col(l1).find((x) => x[2] === 6)[0].includes('past') && !col(l1).find((x) => x[2] === 9)[0].includes('past'));
  assert.equal(col(l2).filter((x) => x[0].includes('r0')).length, 1, 'une seule suite orange');
  assert.equal(daySummary({ evals: [], slots: null }).text, 'Pas de données');
});

test('icônes : chaque dessin demandé par la page ou le code existe', () => {
  const ids = new Set([...HTML.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  const vus = [...HTML.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  for (const [, src] of JS) vus.push(...[...src.matchAll(/icon\('([\w-]+)'/g)].map((m) => m[1]), ...[...src.matchAll(/'((?:i|v|l)-[a-z]+)'/g)].map((m) => m[1]).filter((x) => !['i-sock'].includes(x) || ids.has(x)));
  for (const id of vus) assert.ok(ids.has(id), `dessin « ${id} » absent`);
  assert.equal(icon('i-pin'), '<svg class="ic" aria-hidden="true"><use href="#i-pin"/></svg>');
});

test('explications « i » : chaque bouton ouvre un texte qui existe, replié au départ', () => {
  const refs = [...HTML.matchAll(/aria-controls="([^"]+)"/g)].map((m) => m[1]);
  for (const [, src] of JS) refs.push(...[...src.matchAll(/aria-controls="(\w+)"/g)].map((m) => m[1]));
  assert.ok(refs.length >= 6);
  const tout = HTML + JS.map((x) => x[1]).join('');
  for (const id of refs) assert.ok(new RegExp(`id="${id}"[^>]*hidden`).test(tout), id);
});

test('feuille de style : couleurs toutes définies, sombre identique en automatique et au choix, polices livrées', () => {
  assert.equal((CSS.match(/\{/g) || []).length, (CSS.match(/\}/g) || []).length);
  const def = new Set([...CSS.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  for (const [, src] of JS) for (const m of src.matchAll(/'(--[\w-]+)'/g)) def.add(m[1]);
  const manque = [...new Set([...CSS.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))].filter((v) => !def.has(v) && !/^--(p|n)$/.test(v));
  assert.deepEqual(manque, []);
  // Une variable qui se cite elle-même s'annule : interdit
  for (const m of CSS.matchAll(/(--[\w-]+)\s*:([^;}]*)/g)) assert.ok(!m[2].includes(`var(${m[1]})`) && !m[2].includes(`var(${m[1]},`), m[1]);
  const bloc = (debut) => { const i = CSS.indexOf(debut); return CSS.slice(CSS.indexOf('{', i) + 1, CSS.indexOf('}', i)).split(';').map((x) => x.trim()).filter(Boolean); };
  assert.deepEqual(bloc(':root:not([data-theme=light]):not([data-theme=sun])'), bloc(':root[data-theme=dark]'));
  const shell = lire('sw.js');
  for (const m of CSS.matchAll(/url\("\.\.\/(vendor\/[^"]+)"\)/g)) {
    assert.ok(existsSync(new URL(`../${m[1]}`, import.meta.url)), m[1]);
    assert.ok(shell.includes(`'./${m[1]}'`), `${m[1]} doit être gardée hors ligne`);
  }
  assert.ok(existsSync(new URL('../vendor/b612/LICENSE', import.meta.url)));
});

test('numéro de version : le même dans l’appli et dans sa copie hors ligne', () => {
  assert.equal(lire('js/config.js').match(/APP_VERSION = '([^']+)'/)[1], lire('sw.js').match(/VERSION = '([^']+)'/)[1]);
});
