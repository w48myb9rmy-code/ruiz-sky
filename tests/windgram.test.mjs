// Windgram et sondage : physique de l'air, données complémentaires, dessin
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dewPoint, moistLapse, pressureAt, stability, extrasVars, buildExtrasUrl, parseExtras, profileAt, freezingLevel, WG_MODELS, WG_EXTRA,
} from '../js/windgram.js';
import { PORTEES, porteeDe, nomHauteur, journee, pasColonnes, sceneWg, heureSous, hauteurSous, airSvg } from '../js/wgscene.js';
import { ton, famille, seuils, TONS, dard, encreSur } from '../js/teintes.js';
import { DRY_LAPSE, thermalAt } from '../js/thermal.js';
import { parseAll, sourceVars } from '../js/meteo.js';
import { MODELS } from '../js/config.js';
import { buildColumns, buildScale } from '../js/ui.js';
import { interpolateProfile } from '../js/wind.js';

const near = (a, b, eps) => Math.abs(a - b) <= eps;
const M = (k) => MODELS.find((m) => m.key === k);

// ---------- journée simulée au format d'Open-Meteo (Royan, 4 m) ----------
const DAY = Array.from({ length: 12 }, (_, i) => `2026-11-28T${String(7 + i).padStart(2, '0')}:00`);
const GPH = { 1000: 2, 975: 400, 950: 600, 925: 830, 900: 1060, 850: 1500, 800: 1950, 750: 2480, 700: 3000, 650: 3560, 600: 4200 };
function value(v, t) {
  const hour = Number(t.slice(11, 13));
  const sun = hour >= 9 && hour <= 16 ? 500 * Math.sin(((hour - 8) / 9) * Math.PI) : 0;
  let m;
  if ((m = v.match(/^wind_speed_(\d+)m$/))) return 8 + +m[1] / 20;
  if ((m = v.match(/^wind_direction_(\d+)m$/))) return 300;
  if ((m = v.match(/^geopotential_height_(\d+)hPa$/))) return GPH[m[1]];
  if ((m = v.match(/^wind_speed_(\d+)hPa$/))) return 15 + (1000 - +m[1]) / 8;
  if ((m = v.match(/^wind_direction_(\d+)hPa$/))) return 290;
  if ((m = v.match(/^temperature_(\d+)hPa$/))) return 14 - 0.0075 * GPH[m[1]];
  if ((m = v.match(/^temperature_(\d+)m$/))) return 15 - 0.009 * +m[1];
  if ((m = v.match(/^relative_humidity_(\d+)hPa$/))) return +m[1] === 850 ? 96 : 60;
  if ((m = v.match(/^cloud_cover_(\d+)hPa$/))) return +m[1] === 850 ? 70 : 0;
  const s = { wind_gusts_10m: 20, temperature_2m: 15, dew_point_2m: 8, cloud_cover_low: 30, cloud_cover_mid: 10, cloud_cover_high: 60, precipitation: hour === 15 ? 0.6 : 0, cape: 0, visibility: 20000, pressure_msl: 1018, shortwave_radiation: Math.round(sun) };
  return v in s ? s[v] : null;
}
function json(vars, elev = 4) {
  const hourly = { time: [...DAY] };
  for (const v of vars) hourly[v] = DAY.map((t) => value(v, t));
  return { latitude: 45.63, longitude: -1.03, elevation: elev, timezone: 'Europe/Paris', utc_offset_seconds: 3600, hourly };
}
function setup(modelKey = 'arome', elev = 4) {
  const m = M(modelKey);
  const jsons = m.sources.map((s, si) => json(sourceVars(s, si === 0), elev));
  const raw = Object.fromEntries(MODELS.map((x) => [x.key, x.key === modelKey ? { ok: true, jsons } : { ok: false, error: 'test' }]));
  const d = parseAll(raw);
  const md = d.models[modelKey];
  const src = m.sources.find((s) => s.pressure.length);
  const ext = parseExtras(md, json(extrasVars(src, WG_EXTRA[modelKey]), elev));
  const cols = buildColumns(d, d.dates[0], { hours: 'all' }, null);
  return { d, md, ext, cols };
}
const ST = { speed: 'kmh', height: 'm' };

test('couleurs du vent : calées sur la limite du pilote, dans toute l’appli', () => {
  // Limite 25 km/h en l'air : turquoise, vert, jaune tout près, orange dès la limite, rouge, violet
  assert.deepEqual([0, 7.9, 8, 11, 16, 19.9, 20, 25, 25.1, 30, 35, 45, 80].map((v) => ton(v, 25)), [0, 0, 1, 2, 3, 3, 4, 4, 5, 6, 7, 8, 8]);
  assert.deepEqual([5, 15, 22, 26, 36, 50].map((v) => famille(ton(v, 25))), [0, 1, 2, 3, 4, 5]);
  // Une limite plus haute décale tout : 25 km/h n'est plus « au-delà »
  assert.equal(famille(ton(25, 35)), 1);
  // Comme le verdict : à égalité on est encore « près de ta limite », au-dessus « au-delà »
  assert.deepEqual([28, 35, 35.1].map((v) => famille(ton(v, 35))), [2, 2, 3]);
  assert.equal(seuils(50)[4], 50);
  assert.equal(ton(null, 25), null);
  assert.equal(ton(26, undefined), 5, 'sans limite connue : celle d’un débutant');
  // Du vert (dans la limite) au rouge (fort), la dominante change vraiment
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r3, g3] = rgb(TONS[3][0]);
  const [r7, g7] = rgb(TONS[7][0]);
  assert.ok(g3 > r3 * 1.5 && r7 > g7 * 1.5);
  // L'encre posée sur une teinte reste lisible
  for (const [fond] of TONS) assert.ok(['#FFFFFF', '#0C1D33'].includes(encreSur(rgb(fond))));
});

test('flèche : elle va là où va l’air, et grandit avec la force', () => {
  // La pointe est le 4e point du tracé
  const pointe = (d) => d.slice(1, -1).split('L').map((p) => p.split(' ').map(Number))[3];
  const [xe, ye] = pointe(dard(0, 0, 20, 270)); // vent d'ouest : vers l'est
  assert.ok(xe > 5 && Math.abs(ye) < 0.2);
  const [xs, ys] = pointe(dard(0, 0, 20, 0)); // vent de nord : vers le sud (vers le bas)
  assert.ok(ys > 5 && Math.abs(xs) < 0.2);
  assert.ok(pointe(dard(0, 0, 30, 270))[0] > pointe(dard(0, 0, 10, 270))[0]);
});

test('point de rosée, pression standard et adiabatique humide : valeurs de référence', () => {
  assert.ok(near(dewPoint(20, 50), 9.3, 0.2), `Td ${dewPoint(20, 50)}`);
  assert.ok(near(dewPoint(10, 100), 10, 0.01));
  assert.ok(dewPoint(10, 0) < -30); // humidité nulle : bornée à 1 %, pas d'infini
  assert.ok(near(pressureAt(0), 1013.25, 0.01));
  assert.ok(near(pressureAt(1500), 845.6, 1));
  const warm = moistLapse(15, 1000);
  assert.ok(warm > 0.0043 && warm < 0.0051, `15 °C, 1000 hPa : ${warm}`);
  const cold = moistLapse(-10, 700);
  assert.ok(cold > 0.0065 && cold < 0.0078 && cold < DRY_LAPSE, `-10 °C, 700 hPa : ${cold}`);
});

test('stabilité des couches : absolue, conditionnelle, stable, inversion', () => {
  const s = stability([{ h: 2, t: 20 }, { h: 100, t: 18.8 }, { h: 1000, t: 12.5 }, { h: 1500, t: 12.5 }, { h: 2000, t: 14 }], 4);
  assert.deepEqual(s.map((x) => x.kind), ['abs', 'cond', 'stable', 'stable']);
  assert.ok(near(s[1].lapse, 0.007, 1e-6));
  assert.deepEqual(stability([{ h: 2, t: 10 }], 0), []);
});

test('téléchargement complémentaire : bons niveaux et bonne source pour chaque modèle', () => {
  const loc = { lat: 45.6281, lon: -1.0315 };
  const u = new URL(buildExtrasUrl(loc, 'arome'));
  const vars = u.searchParams.get('hourly').split(',');
  assert.equal(u.searchParams.get('models'), 'meteofrance_arome_france');
  for (const v of ['relative_humidity_850hPa', 'cloud_cover_850hPa', 'geopotential_height_600hPa', 'temperature_650hPa', 'wind_speed_600hPa', 'wind_direction_750hPa']) assert.ok(vars.includes(v), v);
  assert.ok(!vars.includes('wind_speed_850hPa'), 'le vent des niveaux déjà téléchargés n’est pas redemandé');
  const lite = new URL(buildExtrasUrl(loc, 'arome', 'lite')).searchParams.get('hourly').split(',');
  assert.ok(lite.includes('relative_humidity_700hPa') && lite.includes('cloud_cover_700hPa') && !lite.some((v) => v.includes('600hPa')));
  const min = new URL(buildExtrasUrl(loc, 'arome', 'min')).searchParams.get('hourly').split(',');
  assert.ok(min.includes('relative_humidity_700hPa') && !min.some((v) => v.startsWith('cloud_cover')) && !min.some((v) => v.includes('600hPa')));
  const ec = new URL(buildExtrasUrl(loc, 'ecmwf'));
  assert.equal(ec.searchParams.get('models'), 'ecmwf_ifs025');
  assert.ok(ec.searchParams.get('hourly').includes('wind_speed_600hPa'));
  assert.equal(new URL(buildExtrasUrl(loc, 'iconeu')).searchParams.get('models'), 'icon_eu');
  assert.equal(buildExtrasUrl(loc, 'aromehd'), null);
  assert.deepEqual(WG_MODELS, ['arome', 'arpege', 'iconeu', 'ecmwf']);
  // Même point de grille que la prévision principale
  assert.equal(u.searchParams.get('latitude'), '45.6281');
});

test('fusion : niveaux ajoutés jusqu’à 4 200 m, rosée et nuages en altitude, rien sous le sol', () => {
  const { md, ext } = setup();
  const k = 5; // 12 h
  const base = profileAt(md, null, k);
  const full = profileAt(md, ext, k);
  const topBase = base.wind[base.wind.length - 1].h;
  const topFull = full.wind[full.wind.length - 1].h;
  assert.ok(near(topBase, 2996, 0.01), `sans complément : ${topBase}`);
  assert.ok(near(topFull, 4196, 0.01), `avec complément : ${topFull}`);
  assert.ok(full.wind.some((l) => l.p === 750) && full.wind.some((l) => l.p === 650));
  for (let i = 1; i < full.wind.length; i++) assert.ok(full.wind[i].h > full.wind[i - 1].h, 'niveaux triés');
  assert.ok(full.wind.every((l) => l.h > 0) && full.hum.every((l) => l.h > 0) && full.cloud.every((l) => l.h > 0));
  assert.ok(!ext[k].some((l) => l.p === 1000), '1000 hPa est sous le sol (géopotentiel 2 m, terrain 4 m)');
  // Les valeurs de la prévision principale ne sont pas modifiées
  const r = interpolateProfile(full.wind, 1056);
  assert.ok(r.exact && near(r.speed, 15 + 100 / 8, 1e-9));
  assert.equal(base.hum.length, 1); // sans complément : seulement le point de rosée à 2 m
  const dp850 = full.hum.find((x) => x.p === 850);
  assert.ok(dp850 && dp850.t - dp850.td < 1, 'air presque saturé à 850 hPa');
  assert.equal(full.cloud.find((x) => x.p === 850).cc, 70);
  assert.ok(full.temp.some((x) => x.p === 600) && full.temp.filter((x) => x.p === 850).length === 1);
});

test('dix hauteurs, du sol à 1 500 ou 4 000 m, dans l’unité choisie', () => {
  for (const u of ['m', 'ft']) {
    for (const p of [1500, 4000]) {
      const L = PORTEES[u][p];
      assert.equal(L.length, 10);
      assert.equal(L[0], 0);
      for (let i = 1; i < 10; i++) assert.ok(L[i] > L[i - 1], `${u} ${p}`);
    }
  }
  assert.deepEqual(PORTEES.m[1500].slice(0, 4), [0, 100, 200, 300]);
  assert.equal(PORTEES.m[1500][9], 1500);
  assert.equal(PORTEES.m[4000][9], 4000);
  assert.deepEqual([undefined, 0, 1500, 2000, 4000].map(porteeDe), [1500, 1500, 1500, 4000, 4000]);
  const lu = (z, u, avec) => nomHauteur(z, u, avec).replace(/\u00a0/g, ' ');
  assert.equal(lu(0, 'm'), 'sol');
  assert.equal(lu(1500, 'm', true), '1 500 m');
  assert.equal(lu(PORTEES.ft[1500][3], 'ft', true), '1 000 ft');
  assert.equal(lu(4000 * 1, 'm'), '4 000');
});

// Une journée dessinée comme dans l'appli
const JOUR = ({ md, ext, times = DAY, portee = 1500, niveaux = null, passe = null }) => {
  const zs = PORTEES.m[portee];
  return { zs, J: journee({ md, ext, times, zs, niveau: (t) => (niveaux ? niveaux[times.indexOf(t)] : 2), passe: (t) => (passe ? passe(t) : false) }) };
};
const dessin = (q, o = {}) => {
  const W = o.W || 390;
  const H = o.H || 582;
  const L = W >= 700;
  const yh = 200;
  const YS = [H - 35, ...Array.from({ length: 9 }, (_, r) => H - 66 - ((H - 66 - yh) / 8) * r)];
  return sceneWg({ ...q, sel: 3, rang: 3, limite: 25, unit: 'kmh', unite: 'm', theme: 'jour', lever: 8.3, coucher: 17.4, memo: new Map(), W, H, YS, bord: H - 6, x0: L ? 74 : 20, x1: W - (L ? 26 : 20), axe: L ? 62 : 31, nues: 160, titres: 150, ...o });
};
const propre = (sc) => { for (const k of ['svg', 'chiffres', 'regle', 'axe', 'etiquettes']) assert.ok(!/NaN|undefined|Infinity/.test(sc[k]), k); };
const nombres = (h) => [...h.matchAll(/<span style="[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]);

test('windgram : les données de chaque heure viennent du modèle, sans rien inventer', () => {
  const { md, ext } = setup();
  const { zs, J } = JOUR({ md, ext });
  assert.equal(J.length, DAY.length);
  J.forEach((q, i) => {
    const k = md.idx.get(DAY[i]);
    assert.equal(q.vents[0].v, md.w10[k], 'au sol : le vent à 10 m');
    const pr = profileAt(md, ext, k);
    for (let b = 1; b < zs.length; b++) assert.ok(near(q.vents[b].v, interpolateProfile(pr.wind, zs[b]).speed, 1e-9), `${DAY[i]} ${zs[b]} m`);
    assert.equal(q.pluie, value('precipitation', DAY[i]));
    assert.equal(!!q.th, !!(thermalAt(md, k) && thermalAt(md, k).cls));
  });
  assert.ok(J.some((q) => q.th) && !J[0].th, 'thermiques en journée, pas au petit matin');
  assert.ok(J[5].nues.some((c) => c > 40), 'nuages en altitude quand l’humidité est téléchargée');
  assert.equal(JOUR({ md, ext: null }).J[5].nues, null);
  // Une heure que le modèle ne couvre pas reste vide
  const hors = journee({ md, ext, times: ['2026-12-05T10:00'], zs });
  assert.deepEqual(hors[0].vents, zs.map(() => null));
});

test('windgram : la force est écrite à côté de chaque flèche ; l’heure choisie a ses pastilles', () => {
  const { md, ext } = setup();
  const q = JOUR({ md, ext });
  const sc = dessin(q);
  propre(sc);
  assert.equal(sc.vide, false);
  // Téléphone droit : une heure sur deux, à partir de celle qu'on lit
  assert.equal(sc.pas, 2);
  assert.equal((sc.regle.match(/class="rgl/g) || []).length, 10);
  assert.equal((sc.regle.match(/class="rgl lu"/g) || []).length, 1, 'une seule hauteur lue');
  const fl = (sc.svg.match(/stroke-linejoin="round"(?: opacity="\.38")?>((?:<path[^>]*>)+)/g) || []).join('');
  const colonnes = q.J.map((_, i) => i).filter((i) => (i - 3) % 2 === 0 && i !== 3 && sc.XS[i] - 11 >= 33);
  assert.equal(nombres(sc.chiffres).length, colonnes.length * 10);
  assert.equal((fl.match(/M/g) || []).length, colonnes.length * 10, 'autant de flèches que de chiffres');
  assert.equal(nombres(sc.chiffres)[0], String(Math.round(q.J[colonnes[0]].vents[0].v)));
  // Grand écran : toutes les heures, celle qu'on lit est encadrée
  const g = dessin(q, { W: 1000 });
  propre(g);
  assert.ok(g.large && g.pas === 1 && !g.regle);
  assert.equal(nombres(g.chiffres).length, DAY.length * 10);
  // L'axe nomme les dix hauteurs, celle qu'on lit est marquée
  assert.equal((g.axe.match(/class="hz/g) || []).length, 10);
  assert.ok(/class="hz lu"[^>]*>300</.test(g.axe));
  // Vitesses dans l'unité choisie : 8,5 km/h ≈ 5 nœuds
  assert.equal(nombres(dessin(q, { W: 1000, unit: 'kt' }).chiffres)[0], String(Math.round(q.J[0].vents[0].v / 1.852)));
});

test('windgram : zone au-dessus de la limite, créneaux, planchers, pluie et thermiques à leur place', () => {
  const { md, ext } = setup();
  const niveaux = [2, 2, 0, 0, 1, 2, 2, 2, 0, 2, 2, 2];
  const q = JOUR({ md, ext, portee: 4000, niveaux });
  const sc = dessin(q, { plafonds: [{ m: 600, texte: 'TMA Essai dès 600 m sol', court: 'TMA dès 600 m', non: true }] });
  propre(sc);
  // Au-dessus de 25 km/h (vers 1 800 m dans cette journée simulée) : la zone est dessinée et porte la limite
  assert.match(sc.svg, /fill="#FFE3C2"/);
  assert.match(sc.etiquettes, /ta limite, 25/);
  // Avec une limite que le vent n'atteint pas, plus de zone
  const calme = dessin(q, { limite: 90 });
  assert.ok(!calme.svg.includes('#FFE3C2') && !/ta limite/.test(calme.etiquettes));
  // Deux créneaux verts : 9 h–10 h et 15 h
  assert.equal((sc.svg.match(/fill="#12995A"/g) || []).length, 2);
  assert.match(sc.etiquettes, /class="et plafw non"[^>]*>TMA dès 600 m</);
  assert.match(sc.etiquettes, /thermiques \d,\d m\/s/);
  // La pluie de 15 h s'écrit dans l'herbe
  assert.match(dessin(q, { W: 1000 }).chiffres, /class="mm"[^>]*>0,6</);
  // Sans complément, le dernier niveau connu est à 2 996 m : 3 000 et 4 000 m restent hachurés, jamais de valeur inventée
  const bare = dessin(JOUR({ md, ext: null, portee: 4000 }), { W: 1000 });
  assert.ok(bare.svg.includes('fill="url(#wha)"') && !sc.svg.includes('fill="url(#wha)"'));
  assert.equal(nombres(bare.chiffres).length, DAY.length * 8);
  assert.equal(nombres(dessin(q, { W: 1000 }).chiffres).filter((x) => /^\d+$/.test(x)).length, DAY.length * 10);
});

test('windgram : les étiquettes ne couvrent ni les chiffres, ni l’heure choisie, ni une autre étiquette', () => {
  const { md, ext } = setup();
  const plafonds = [{ m: 600, texte: 'TMA Essai dès 600 m sol', court: 'TMA dès 600 m' }, { m: 1100, texte: 'R Essai dès 1 100 m sol', court: 'R49 dès 1 100 m', non: true }];
  for (const portee of [1500, 4000]) {
    const q = JOUR({ md, ext, portee, niveaux: DAY.map(() => 0) });
    for (const [W, H] of [[360, 480], [393, 582], [430, 660], [1000, 620]]) {
      for (let sel = 0; sel < DAY.length; sel++) {
        const sc = dessin(q, { W, H, sel, limite: 18, plafonds });
        propre(sc);
        const E = [...sc.etiquettes.matchAll(/class="et (\w+)([^"]*)" style="(left|right):([\d.-]+)px;top:([\d.-]+)px">([^<]*)</g)].map((m) => {
          const fin = / fin/.test(m[2]);
          const l = m[6].length * (fin ? 5.3 : 6.1) + 12;
          const x = m[3] === 'right' ? W - +m[4] - l : m[1] === 'plafw' ? +m[4] : +m[4] - l / 2;
          return { x0: x, x1: x + l, y0: +m[5], y1: +m[5] + (fin ? 13 : 17), t: m[6] };
        });
        for (const a of E) {
          assert.ok(a.x0 > -1 && a.x1 < W + 1, `${a.t} sort du dessin (${W} px)`);
          for (const y of sc.YS) assert.ok(a.y1 < y - 3.5 || a.y0 > y + 3.5, `${a.t} couvre une ligne de chiffres (${W} × ${H}, ${portee} m)`);
          for (const b of E) if (a !== b) assert.ok(a.x1 <= b.x0 + 1 || b.x1 <= a.x0 + 1 || a.y1 <= b.y0 + 1 || b.y1 <= a.y0 + 1, `${a.t} / ${b.t} (${W} × ${H}, ${portee} m, ${sel})`);
        }
      }
    }
  }
});

test('windgram : jour sans données du modèle → signalé, sans planter', () => {
  const { md } = setup();
  const sc = dessin(JOUR({ md, ext: null, times: DAY.map((t) => t.replace('2026-11-28', '2026-12-05')) }));
  propre(sc);
  assert.equal(sc.vide, true);
  assert.equal(sc.regle, '', 'pas de pastilles vides sous le message');
  assert.deepEqual(nombres(sc.chiffres), []);
});

test('windgram : heure et hauteur sous le doigt ; colonnes jamais trop serrées', () => {
  const { md, ext } = setup();
  const sc = dessin(JOUR({ md, ext }));
  sc.XS.forEach((x, i) => assert.equal(heureSous(x + 2, sc), i));
  sc.YS.forEach((y, b) => assert.equal(hauteurSous(y - 2, sc), b));
  assert.equal(heureSous(-50, sc), 0);
  assert.equal(heureSous(5000, sc), DAY.length - 1);
  for (const e of [12, 15, 19, 21, 25, 33, 40, 70]) assert.ok(e * pasColonnes(e) >= 33 || pasColonnes(e) === 4, `écart ${e}`);
  assert.equal(pasColonnes(70), 1);
});

test('air étage par étage : température, rosée, thermiques, inversion, vent à droite', () => {
  const { md, ext, cols } = setup();
  const profils = cols.list.map((c) => { const k = md.idx.get(c.t); return k == null ? null : profileAt(md, ext, k); });
  const i = 5;
  const th = thermalAt(md, md.idx.get(cols.list[i].t));
  assert.ok(th.cls >= 1, 'thermiques à midi');
  const vents = [100, 500, 1000, 1500].map((z) => { const r = interpolateProfile(profils[i].wind, z); return { z, v: r.speed, d: r.dir }; });
  const h = airSvg({ profils, i, W: 390, top: 4000, unite: 'm', therm: th, vents, limite: 25, unit: 'kmh' });
  assert.ok(!/NaN|undefined|Infinity/.test(h));
  assert.match(h, /température<\/span>/);
  assert.match(h, /point de rosée<\/span>/);
  assert.match(h, /thermiques<\/span>/);
  assert.equal((h.match(/class="av"/g) || []).length, 4);
  assert.ok(h.includes('>0°<') && h.includes('>10°<'), 'l’axe couvre la journée');
  // Sans complément : la rosée n'est connue qu'au sol, aucune courbe inventée
  const nu = cols.list.map((c) => profileAt(md, null, md.idx.get(c.t)));
  assert.doesNotMatch(airSvg({ profils: nu, i, W: 390, top: 4000, unite: 'm', limite: 25, unit: 'kmh' }), /point de rosée<\/span>/);
  assert.match(airSvg({ profils, i, W: 390, top: 1500, unite: 'm', inversion: { base: 300, top: 600 }, limite: 25, unit: 'kmh' }), /inversion<\/span>/);
  assert.equal(airSvg({ profils: [null], i: 0, W: 390, top: 1500, unite: 'm', limite: 25, unit: 'kmh' }), null);
});

test('légende du vent : les familles de couleurs, dans l’unité choisie, d’après la limite', () => {
  const nu = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  const km = nu(buildScale('kmh', 25));
  assert.ok(/moins de 11/.test(km) && /20 à 25/.test(km) && /45 et plus/.test(km), km);
  assert.ok(/28 à 35/.test(nu(buildScale('kmh', 35))), 'limite 35 : tout se décale');
  assert.ok(/24 et plus/.test(nu(buildScale('kt', 25))));
});

test('ECMWF et ICON-EU : le windgram se construit aussi', () => {
  for (const key of ['ecmwf', 'iconeu', 'arpege']) {
    const { md, ext, cols } = setup(key);
    const sc = dessin(JOUR({ md, ext, portee: 4000 }));
    propre(sc);
    assert.ok(!sc.vide && nombres(sc.chiffres).length >= 20, key);
    const profils = cols.list.map((c) => profileAt(md, ext, md.idx.get(c.t)));
    assert.ok(!/NaN/.test(airSvg({ profils, i: 4, W: 390, top: 4000, unite: 'm', limite: 25, unit: 'kmh' })), key);
  }
});

test('altitude du 0 °C : interpolée entre deux niveaux, au sol s’il gèle, absente sinon', () => {
  assert.equal(freezingLevel([{ h: 2, t: 6 }, { h: 1000, t: 1 }, { h: 2000, t: -4 }]), 1200);
  assert.equal(freezingLevel([{ h: 2, t: -1 }, { h: 500, t: -3 }]), 2);
  assert.equal(freezingLevel([{ h: 2, t: 15 }, { h: 3000, t: 2 }]), null);
  assert.equal(freezingLevel([]), null);
});

