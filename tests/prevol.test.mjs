// Onglet Prévol : la check-list avant vol, ses cases du jour et sa page
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PREVOL, PREVOL_TOTAL, prevolState, prevolProgress, prevolPoint, debut, aileHtml, renderPrevol } from '../js/prevol.js';
import { DESSUS, BORD } from '../js/caissons.js';

const VIEWS = ['forecast', 'windgram', 'map', 'nav', 'vol'];
const keys = () => PREVOL.flatMap((s) => s.items.map((it) => `${s.id}.${it.id}`));

test('Prévol : 11 parties dans l\'ordre, 63 points, identifiants uniques et textes complets', () => {
  assert.equal(PREVOL.length, 11);
  assert.deepEqual(PREVOL.map((s) => s.id), ['decide', 'air', 'pilote', 'plan', 'site', 'machine', 'aile', 'secours', 'chauffe', 'deco', 'final']);
  assert.equal(PREVOL_TOTAL, 63);
  assert.equal(new Set(keys()).size, PREVOL_TOTAL);
  assert.equal(new Set(PREVOL.map((s) => s.id)).size, PREVOL.length);
  for (const s of PREVOL) {
    assert.ok(s.title && s.intro, s.id);
    assert.ok(s.items.length >= 3, s.id);
    for (const it of s.items) {
      assert.match(it.id, /^[a-z-]+$/, `${s.id}.${it.id}`);
      assert.ok(it.t.length >= 3 && it.d.length >= 30, `${s.id}.${it.id} : titre et détail`);
      if (it.go) assert.ok(VIEWS.includes(it.go), `${s.id}.${it.id} : onglet ${it.go}`);
      for (const l of it.links || []) assert.ok(['meteo', 'sofia', 'sia', 'memo'].includes(l), l);
    }
  }
});

test('Prévol : les points qui comptent pour un débutant sans radio sont bien là', () => {
  const all = PREVOL.flatMap((s) => s.items.map((it) => `${it.t} ${it.d}`)).join('\n');
  for (const word of ['NOTAM', 'RTBA', 'RMZ', 'jour aéronautique', 'Vol de nuit'.toLowerCase(), 'brise', 'orage', 'réserve', 'hélice', 'coupe-circuit',
    'suspente', 'parachute de secours'.toLowerCase(), 'cuissardes', 'assurance', 'arrêté du préfet', 'déclaration préalable au maire', '150 m',
    'circuit de piste', 'saute en parachute', '0 800 24 54 66', 'Jamais plein gaz', 'pouce sur le coupe-circuit']) {
    assert.ok(all.toLowerCase().includes(word.toLowerCase()), word);
  }
  // L'aérodrome et le parachutage viennent avec l'espace aérien, et ouvrent la carte
  const apt = PREVOL.find((x) => x.id === 'air').items.find((it) => it.id === 'aerodromes');
  assert.equal(apt.go, 'map');
  // Le check final se termine par la règle du doute
  assert.equal(PREVOL.at(-1).items.at(-1).id, 'f-doute');
});

test('Prévol : cases gardées pour la journée, remises à zéro le lendemain, clés inconnues ignorées', () => {
  const today = '2026-11-29';
  assert.deepEqual(prevolState(null, today), { date: today, done: {} });
  assert.deepEqual(prevolState({ date: '2026-11-28', done: { 'decide.situation': true } }, today), { date: today, done: {} });
  assert.deepEqual(prevolState({ date: today, done: 'x' }, today), { date: today, done: {} });
  const st = prevolState({ date: today, done: { 'decide.situation': true, 'aile.freins': true, 'old.key': true, 'air.notam': false, 'air.rtba': 'oui' } }, today);
  assert.deepEqual(st, { date: today, done: { 'decide.situation': true, 'aile.freins': true } });
});

test('Prévol : progression par partie et au total', () => {
  const done = {};
  for (const it of PREVOL[0].items) done[`decide.${it.id}`] = true;
  done['final.f-moi'] = true;
  const pr = prevolProgress({ date: 'x', done });
  assert.equal(pr.done, PREVOL[0].items.length + 1);
  assert.equal(pr.total, PREVOL_TOTAL);
  assert.equal(pr.sections.length, PREVOL.length);
  assert.deepEqual(pr.sections[0], { id: 'decide', done: PREVOL[0].items.length, total: PREVOL[0].items.length });
  assert.deepEqual(pr.sections.at(-1), { id: 'final', done: 1, total: PREVOL.at(-1).items.length });
});

test('Prévol : la carte montre le premier point à vérifier, puis passe au suivant et à la partie suivante', () => {
  const st = { date: 'x', done: {} };
  assert.equal(prevolPoint(st).key, keys()[0]);
  assert.equal(prevolPoint(st).rang, 1);
  assert.equal(prevolPoint(st, 'aile').key, `aile.${PREVOL.find((s) => s.id === 'aile').items[0].id}`, 'la partie choisie passe d’abord');
  // De « C’est vérifié » en « C’est vérifié », les 63 points défilent dans l'ordre, chacun une fois
  const vus = [];
  for (let p = prevolPoint(st); p; p = prevolPoint(st)) { vus.push(p.key); st.done[p.key] = true; }
  assert.deepEqual(vus, keys());
  assert.equal(prevolPoint(st, 'aile'), null);
  // Une partie finie : on passe à la suivante ; après la dernière, on revient à ce qui reste
  const reste = { done: Object.fromEntries(keys().filter((k) => k !== 'air.notam').map((k) => [k, true])) };
  assert.equal(prevolPoint(reste, 'final').key, 'air.notam');
});

test('Prévol : le début d’une explication garde des phrases entières, rien n’est perdu', () => {
  for (const s of PREVOL) {
    for (const it of s.items) {
      const [a, b] = debut(it.d);
      assert.equal(b ? `${a} ${b}` : a, it.d, `${s.id}.${it.id}`);
      assert.match(a, /[.!?…»)]$/, `${s.id}.${it.id} : ${a}`);
    }
  }
  assert.deepEqual(debut('Une seule phrase.'), ['Une seule phrase.', '']);
});

test('Prévol : l’aile a un caisson par point, gonflés dans l’ordre', () => {
  assert.equal(DESSUS.length, PREVOL_TOTAL);
  assert.equal(BORD.length, PREVOL_TOTAL);
  for (const n of [0, 1, 11, 62, 63]) {
    const h = aileHtml(n, n < 63 ? 1 : 0, false);
    const plein = h.match(/<g class="plein"><path class="t" d="([^"]*)"/)[1];
    assert.equal(plein, n ? DESSUS.slice(0, n).join('') : 'M0 0', `${n} caissons`);
    assert.ok(h.includes(`${n} caissons sur 63`));
    assert.equal(h.includes('class="souffle"'), n < 63, 'le prochain respire, sauf à la fin');
    assert.ok(!/undefined|NaN/.test(h));
  }
});

test('Prévol : la page liste toutes les parties et toutes les cases, et tout ce que l’appli sait déjà', () => {
  const empty = renderPrevol({ date: 'x', done: {} }, {});
  assert.equal((empty.match(/<details class="pvsec/g) || []).length, 11);
  assert.equal((empty.match(/type="checkbox"/g) || []).length, PREVOL_TOTAL);
  assert.equal((empty.match(/ checked/g) || []).length, 0);
  assert.equal((empty.match(/<details[^>]* open>/g) || []).length, 0, 'rien n’est déplié tant qu’on ne le demande pas');
  assert.match(empty, /<details class="pvsec ici" data-sec="decide">/);
  assert.match(empty, /<h1 id="pvCount">0<\/h1>/);
  assert.match(empty, /point sur 63/);
  assert.match(empty, /data-pv="reset" disabled/);
  assert.match(empty, /data-pv="retour"[^>]* disabled/);
  assert.match(empty, new RegExp(`data-pv="fait" data-key="${keys()[0]}"`));
  assert.match(empty, /Choisis un terrain/);
  assert.match(empty, /Encore 63 points à vérifier/);
  // Chaque lien officiel s'ouvre à part et chaque bouton d'onglet existe
  for (const href of ['https://aviation.meteo.fr/', 'https://sofia-briefing.aviation-civile.gouv.fr/', 'https://www.sia.aviation-civile.gouv.fr/', 'https://ffplum.fr/images/pdf/MEMO_BD.pdf']) {
    assert.ok(empty.includes(`href="${href}" target="_blank" rel="noopener"`), href);
  }
  for (const v of VIEWS) assert.ok(empty.includes(`data-go="${v}"`), v);
  // Chaque explication est écrite en entier dans la liste
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;');
  for (const s of PREVOL) for (const it of s.items) assert.ok(empty.includes(`<p class="pvd">${esc(it.d)}</p>`), `${s.id}.${it.id}`);

  const done = {};
  for (const it of PREVOL[0].items) done[`decide.${it.id}`] = true;
  const html = renderPrevol({ date: 'x', done }, {
    place: 'Terrain <test>', verdict: { level: 1, name: 'Limite', when: 'Maintenant, 11 à 12 h', court: '11 à 12 h : limite' },
    slots: { cls: 'v0', text: 'Dans tes limites : 9 h–11 h' }, ja: '7 h 50 à 17 h 53', jaLeft: 'fin dans 6 h 50',
  }, { open: 'air' });
  assert.match(html, /class="pvsec full" data-sec="decide">/);
  assert.match(html, /class="pvsec ici" data-sec="air" open/);
  assert.match(html, /Terrain &lt;test&gt;/);
  assert.match(html, /class="pilule v1"[^>]*>.*?11 à 12 h : limite/);
  assert.match(html, /<dt>Maintenant, 11 à 12 h<\/dt><dd>Limite<\/dd>/);
  assert.match(html, /<dt>Créneaux<\/dt><dd>Dans tes limites : 9 h–11 h<\/dd>/);
  assert.match(html, /7 h 50 à 17 h 53<small>fin dans 6 h 50<\/small>/);
  assert.equal((html.match(/ checked/g) || []).length, PREVOL[0].items.length);
  assert.doesNotMatch(html, /data-pv="reset" disabled/);

  const all = {};
  for (const k of keys()) all[k] = true;
  const full = renderPrevol({ date: 'x', done: all }, {});
  assert.match(full, /<h1 id="pvCount">63<\/h1>/);
  assert.match(full, /Tout est vérifié\. Bon vol !/);
  assert.match(full, /on ne décolle pas<\/h2>/, 'la règle du doute reste affichée quand tout est coché');
  assert.match(full, /data-go="vol">.*?Passer en vol/);
  assert.doesNotMatch(full, /data-pv="fait"/);
});

test('Prévol : pas de bouton vers un onglet masqué dans les réglages', () => {
  const st = { date: 'x', done: {} };
  const gos = (html) => [...new Set([...html.matchAll(/data-go="([a-z]+)"/g)].map((m) => m[1]))].sort().join(',');
  assert.equal(gos(renderPrevol(st, {})), 'forecast,map,nav,vol,windgram');
  assert.equal(gos(renderPrevol(st, {}, { views: ['windgram', 'map', 'prevol'] })), 'forecast,map,windgram');
  assert.equal(gos(renderPrevol(st, {}, { views: [] })), 'forecast');
  // Le contenu ne change pas : toujours 63 cases, et la partie demandée s'ouvre
  const html = renderPrevol(st, {}, { views: [], open: 'aile' });
  assert.equal((html.match(/type="checkbox"/g) || []).length, PREVOL_TOTAL);
  assert.match(html, /data-sec="aile" open/);
  assert.doesNotMatch(html, /data-sec="decide" open/);
  // Tout est coché et Vol est masqué : pas de bouton pour y aller
  assert.doesNotMatch(renderPrevol({ date: 'x', done: Object.fromEntries(keys().map((k) => [k, true])) }, {}, { views: ['map'] }), /data-go="vol"/);
});

test('Prévol : onglet avant Vol dans la barre du bas, module mis en cache hors ligne', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const views = [...html.matchAll(/<button type="button" data-view="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(views, ['forecast', 'windgram', 'map', 'nav', 'prevol', 'vol']);
  assert.match(html, /<section id="prevolView" class="prevol" aria-label="Prévol" hidden><\/section>/);
  assert.match(html, /<symbol id="i-prevol"/);
  // Réglages : une case par onglet, Prévision toujours cochée
  const boxes = [...html.matchAll(/<input type="checkbox" data-tab="([a-z]+)"([^>]*)>/g)].map((m) => `${m[1]}${/disabled/.test(m[2]) ? '!' : ''}`);
  assert.deepEqual(boxes, ['forecast!', 'windgram', 'map', 'nav', 'prevol', 'vol']);
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /'\.\/js\/prevol\.js'/);
});
