// Présentation (v1.7.0) : la mise en forme ne touche ni aux valeurs ni aux textes, et rien ne manque à l'écran
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fr, frHtml, icon } from '../js/util.js';
import { axisDial } from '../js/ui.js';
import { reperes, barres, rubanHtml } from '../js/ruban.js';
import { joursHtml } from '../js/prevision.js';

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

test('ruban des heures : une barre par heure à la hauteur de son verdict, repères espacés, glissière utilisable au clavier', () => {
  const heures = (a, n) => Array.from({ length: n }, (_, i) => `2026-06-13T${String(a + i).padStart(2, '0')}:00`);
  const niv = [0, 1, 2, 2, null];
  const etats = heures(8, 5).map((t, i) => ({ t, level: niv[i], passe: i === 0 }));
  assert.deepEqual(barres(etats).match(/class="[^"]*"/g), ['class="n0 passe"', 'class="n1"', 'class="n2"', 'class="n2"', 'class="nx"']);
  const vus = (n) => reperes(heures(6, n)).filter((r) => !r.mi).map((r) => r.h);
  assert.deepEqual(vus(6), [6, 7, 8, 9, 10, 11]);
  assert.deepEqual(vus(10), [6, 8, 10, 12, 14], 'une heure sur deux');
  assert.deepEqual(vus(17), [6, 9, 12, 15, 18, 21], 'une heure sur trois');
  assert.equal(reperes(heures(6, 17)).length, 17, 'toutes les heures sont là pour un grand écran');
  const h = rubanHtml({ etats, sel: 1 });
  assert.match(h, /<input type="range" min="0" max="4" step="1" value="1" aria-label="Heure affichée" aria-valuetext="9 h, limite">/);
  assert.ok(!/NaN|undefined/.test(h + rubanHtml({ etats: [], sel: -1 }) + rubanHtml({ etats: etats.slice(0, 1), sel: 0 })));
});

test('cadran d’axe : la piste dans sa direction, toutes directions, ou « ? » tant que l’axe manque', () => {
  assert.ok(axisDial({ axis: 70 }).includes('rotate(70 12 12)'));
  assert.ok(axisDial({ axis: null, anyDir: true }).includes('class="any"'));
  assert.ok(axisDial({ axis: 0 }).includes('rotate(0 12 12)'), 'axe nord-sud');
  assert.ok(axisDial({ axis: null }).includes('>?<') && axisDial(null).includes('>?<'));
});

test('jours : chaque jour porte ses heures en petit, son créneau en toutes lettres, et celui qu’on lit est signalé', () => {
  const etats = [2, 1, 0, 0, 2].map((level, i) => ({ level, passe: i < 1 }));
  const h = joursHtml([{ nom: 'Auj.', etats, texte: '8–9 h', cls: 'v0' }, { nom: 'Dim. 14', etats: etats.map(() => ({ level: 2 })), texte: 'aucun', cls: '' }], 1);
  const L = h.split('<button').slice(1);
  assert.equal(L.length, 2);
  assert.ok(L[0].includes('data-day="0"') && L[0].includes('aria-pressed="false"') && L[1].includes('aria-pressed="true"'));
  assert.equal((L[0].match(/<i class="n\d( passe)?"/g) || []).length, 5);
  assert.ok(L[0].includes('8–9 h') && L[1].includes('aucun'));
});

test('icônes : chaque dessin demandé par la page ou le code existe', () => {
  const ids = new Set([...HTML.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  const vus = [...HTML.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  for (const [, src] of JS) vus.push(...[...src.matchAll(/icon\('([\w-]+)'/g)].map((m) => m[1]), ...[...src.matchAll(/'((?:i|v|l)-[a-z]+)'/g)].map((m) => m[1]).filter((x) => !['i-sock'].includes(x) || ids.has(x)));
  for (const id of vus) assert.ok(ids.has(id), `dessin « ${id} » absent`);
  assert.equal(icon('i-pin'), '<svg class="ic" aria-hidden="true"><use href="#i-pin"/></svg>');
});

test('fenêtres : ce qu’un bouton annonce existe, et les feuilles sont repliées au départ', () => {
  const refs = [...HTML.matchAll(/aria-controls="([^"]+)"/g)].map((m) => m[1]);
  for (const [, src] of JS) refs.push(...[...src.matchAll(/aria-controls="(\w+)"/g)].map((m) => m[1]));
  assert.ok(refs.length >= 2);
  for (const id of refs) assert.ok(new RegExp(`id="${id}"[^>]*hidden`).test(HTML), id);
  const feuilles = [...HTML.matchAll(/<section id="(sheet\w+)"([^>]*)>/g)];
  assert.ok(feuilles.length >= 5);
  for (const [, id, attrs] of feuilles) {
    assert.ok(/ hidden$/.test(attrs) && /role="dialog" aria-modal="true"/.test(attrs), id);
    const t = attrs.match(/aria-labelledby="(\w+)"/)[1];
    assert.ok(HTML.includes(`<h2 id="${t}"`), `titre de ${id}`);
  }
  // chaque volet a un titre à toucher
  assert.equal((HTML.match(/<details/g) || []).length, (HTML.match(/<summary/g) || []).length);
});

test('feuille de style : couleurs toutes définies, sombre identique en automatique et au choix, polices livrées', () => {
  assert.equal((CSS.match(/\{/g) || []).length, (CSS.match(/\}/g) || []).length);
  const def = new Set([...CSS.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  for (const [, src] of JS) for (const m of src.matchAll(/['"`;](--[\w-]+)(?:['"`]|:)/g)) def.add(m[1]);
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
