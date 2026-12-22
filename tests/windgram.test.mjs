// Windgram et sondage : physique de l'air, données complémentaires, dessin
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  wgClass, dewPoint, moistLapse, pressureAt, stability, extrasVars, buildExtrasUrl, parseExtras, profileAt,
  rowsFor, axisTicks, renderWindgram, renderSounding, soundingRange, skewX, wgScale, freezingLevel, WG_MODELS, WG_EXTRA,
  wgColor, WG_CHART_H, WG_MIN_GAP,
} from '../js/windgram.js';
import { DRY_LAPSE, thermalAt } from '../js/thermal.js';
import { parseAll, sourceVars } from '../js/meteo.js';
import { MODELS } from '../js/config.js';
import { buildColumns } from '../js/ui.js';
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

test('couleurs du vent : vert sous 20 km/h, puis jaune, orange, rouge, violet au-delà de 60', () => {
  assert.equal(wgClass(0), 0);
  assert.equal(wgClass(9.9), 0);
  assert.equal(wgClass(10), 1);
  assert.equal(wgClass(19.9), 1);
  assert.equal(wgClass(20), 2);
  assert.equal(wgClass(39.9), 3);
  assert.equal(wgClass(40), 4);
  assert.equal(wgClass(59.9), 5);
  assert.equal(wgClass(60), 6);
  assert.equal(wgClass(null), null);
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

test('lignes de flèches comme sur Meteo-Parapente : au sol, puis à leur vraie altitude, plus serrées en bas', () => {
  const c = rowsFor(4, 2000);
  assert.deepEqual(c.rows[0], { ground: true, h: 10, alt: 14, at: 4 + 6 / c.ppm });
  // Jusqu'à 2 000 m : 20 lignes comme sur Meteo-Parapente, dont 7 entre le sol et 500 m
  assert.equal(c.rows.length, 20);
  assert.equal(c.rows.filter((r) => !r.ground && r.h < 500).length, 7);
  assert.deepEqual(c.rows.slice(1, 4).map((r) => Math.round(r.h)), [80, 132, 189]);
  for (let i = 1; i < c.rows.length; i++) {
    assert.ok((c.rows[i].at - c.rows[i - 1].at) * c.ppm >= WG_MIN_GAP - 1e-6, `écart à l'écran, ligne ${i}`);
    if (i > 2) assert.ok(c.rows[i].h - c.rows[i - 1].h > c.rows[i - 1].h - c.rows[i - 2].h, 'écart croissant en montant');
  }
  assert.ok(c.rows[c.rows.length - 1].alt < 2000);
  // Jusqu'à 4 000 m : lignes basses éclaircies pour rester lisibles, plus de lignes en tout
  const a = rowsFor(4, 4000);
  for (let i = 1; i < a.rows.length; i++) assert.ok((a.rows[i].at - a.rows[i - 1].at) * a.ppm >= WG_MIN_GAP - 1e-6);
  assert.ok(a.rows[1].h > c.rows[1].h && a.rows.length > c.rows.length);
  // Terrain en altitude : les lignes partent de son sol
  const b = rowsFor(1200, 4000);
  assert.ok(b.rows[1].alt > 1200 + 80 && b.rows.every((r) => r.alt >= 1210));
  assert.deepEqual(axisTicks(4000, 'm').map((t) => t.label), ['1000', '2000', '3000', '4000']);
  assert.deepEqual(axisTicks(2000, 'm').map((t) => t.label), ['500', '1000', '1500', '2000']);
  assert.deepEqual(axisTicks(4000, 'ft').map((t) => t.label), ['2000', '4000', '6000', '8000', '10000', '12000']);
});

test('couleurs du vent relevées sur Meteo-Parapente : vert, jaune, orange, rouge, violet', () => {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r14, g14] = rgb(wgColor(14));
  assert.ok(g14 > r14 * 1.5, 'vert vers 14 km/h');
  const [r25, g25, b25] = rgb(wgColor(25));
  assert.ok(r25 > 220 && g25 > 220 && b25 < 90, 'jaune vers 25 km/h');
  const [r36, g36] = rgb(wgColor(36));
  assert.ok(r36 > 230 && g36 > 120 && g36 < 170, 'orange vers 36 km/h');
  const [r45, g45] = rgb(wgColor(45));
  assert.ok(r45 > 200 && g45 < 90, 'rouge vers 45 km/h');
  const [r80, , b80] = rgb(wgColor(80));
  assert.ok(b80 > r80, 'violet au-delà de 70 km/h');
  assert.equal(wgColor(null), null);
});

test('windgram : une colonne par heure, flèches, thermiques, nuages, pluie, heure choisie en gras', () => {
  const { md, ext, cols } = setup();
  const sel = cols.list[5].t;
  const r = renderWindgram({ md, ext, cols, st: ST, top: 4000, sel, width: 390, label: 'AROME' });
  const svg = r.svg;
  assert.ok(r.hasData);
  assert.ok(!/NaN|undefined|Infinity/.test(svg), 'aucune valeur invalide');
  assert.equal((svg.match(/class="wghit"/g) || []).length, cols.list.length);
  const arrows = (svg.match(/class="wga g\d( lt)?"/g) || []).length;
  assert.equal(arrows, cols.list.length * rowsFor(md.elevation, 4000).rows.length, `flèches : ${arrows}`);
  // Première flèche : vent de 8,5 km/h, donc fine et turquoise (sans couleur de force)
  const first = r.body.match(/<path class="wga[^>]*>/)[0];
  assert.ok(first.includes(' lt"') && !first.includes('fill='), first);
  // Flèches pleines colorées au-dessus de 11 km/h
  assert.ok(/<path class="wga g\d" fill="#[0-9a-f]{6}"/.test(svg));
  // La vitesse est écrite à côté de chaque flèche ; la première est le vent à 10 m de 7 h (8,5 km/h)
  assert.equal((svg.match(/class="wgsp"/g) || []).length, arrows);
  assert.equal(r.body.match(/class="wgsp"[^>]*>([^<]*)</)[1], '9');
  assert.ok(r.axis.includes('>sol<') && !/class="(wga |wgsp|wghit)/.test(r.axis), 'l’axe ne contient que les graduations');
  assert.ok((svg.match(/class="wgth th\d"/g) || []).length >= 4, 'thermiques en milieu de journée');
  assert.ok(svg.includes('<linearGradient id="wgTh2"') && svg.includes('fill="url(#wgTh'), 'jaune des thermiques en dégradé');
  // Comme sur Meteo-Parapente : un trait fin entre deux heures, heures « 7h », pas de quadrillage
  assert.equal((svg.match(/class="wgvl"/g) || []).length, cols.list.length - 1);
  assert.ok(svg.includes('>7h<') && !svg.includes('wggrid') && !svg.includes('wgframe'));
  assert.ok((svg.match(/class="wgcl"/g) || []).length > cols.list.length * 2, 'nuages : bandeau et altitude');
  assert.ok(svg.includes('>0,6<'), 'pluie de 15 h');
  assert.equal((svg.match(/class="wghr on"/g) || []).length, 1);
  assert.ok(svg.includes(`data-t="${sel}"`));
  assert.ok(svg.includes('>sol<') && svg.includes('>4\u202f000 m<'));
  // Avec le complément, plus rien n'est hachuré sous 4 000 m
  assert.ok(!svg.includes('class="wgna"'));
  // Sans complément : hachures au-dessus du dernier niveau (700 hPa ≈ 3 000 m)
  const bare = renderWindgram({ md, ext: null, cols, st: ST, top: 4000, sel, width: 390 }).svg;
  assert.ok(bare.includes('class="wgna"'));
  assert.ok((bare.match(/class="wga g\d( lt)?"/g) || []).length < arrows);
  // Échelle 2 000 m et pieds
  const ft = renderWindgram({ md, ext, cols, st: { speed: 'kt', height: 'ft' }, top: 2000, sel, width: 360 }).svg;
  assert.ok(ft.includes('>6\u202f000 ft<') && !/NaN/.test(ft));
});

test('jour aéronautique : nuit grisée, un trait à chaque bord, heures du jour sur une pastille', () => {
  const { md, ext, cols } = setup();
  // Jour aéronautique 07:50 → 17:53 : 7 h et 18 h sont de nuit
  const win = { start: 7 * 60 + 50, end: 17 * 60 + 53 };
  const list = cols.list.map((c) => { const m = Number(c.t.slice(11, 13)) * 60; return { ...c, night: m < win.start || m > win.end }; });
  const r = renderWindgram({ md, ext, cols: { ...cols, win, list }, st: ST, top: 4000, sel: null, width: 390 });
  const svg = r.svg;
  const nights = list.filter((c) => c.night).length;
  assert.equal(nights, 2);
  assert.equal((svg.match(/class="wgnight"/g) || []).length, nights);
  assert.equal((svg.match(/class="wgja"/g) || []).length, 2, 'un trait à chaque bord');
  assert.equal((svg.match(/class="wgday"/g) || []).length, 1, 'une pastille');
  assert.equal((svg.match(/class="wghr day"/g) || []).length, list.length - nights);
  assert.equal((svg.match(/class="wghr nt"/g) || []).length, nights);
  // Les traits tombent entre deux heures : avant 8 h et après 17 h
  const xs = [...svg.matchAll(/class="wgja" x1="([\d.]+)"/g)].map((m) => +m[1]);
  assert.ok(near(xs[0], r.cw, 0.2) && near(xs[1], 11 * r.cw, 0.2), `traits : ${xs}`);
  // La pastille couvre exactement les heures du jour aéronautique
  const pill = svg.match(/class="wgday" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/);
  assert.ok(pill && near(+pill[1], r.cw + 1.5, 0.2) && near(+pill[1] + +pill[2], 11 * r.cw - 1.5, 0.3), `pastille : ${pill && pill.slice(1)}`);
  // Sans lever ni coucher connus : rien de tout ça
  const bare = renderWindgram({ md, ext, cols, st: ST, top: 4000, sel: null, width: 390 }).svg;
  assert.ok(!bare.includes('wgja') && !bare.includes('wgday') && !bare.includes('wghr day') && !bare.includes('wgnight'));
  // Jour aéronautique sur toutes les heures affichées : la pastille, sans trait
  const allDay = { ...cols, win: { start: 0, end: 1439 }, list: cols.list.map((c) => ({ ...c, night: false })) };
  const a = renderWindgram({ md, ext, cols: allDay, st: ST, top: 4000, sel: null, width: 390 }).svg;
  assert.ok(a.includes('class="wgday"') && !a.includes('class="wgja"'));
});

test('windgram : jour sans données du modèle → signalé, sans planter', () => {
  const { md, cols } = setup();
  const other = { ...cols, list: cols.list.map((c) => ({ ...c, t: c.t.replace('2026-11-28', '2026-12-05') })) };
  const r = renderWindgram({ md, ext: null, cols: other, st: ST, top: 4000, sel: null, width: 390 });
  assert.equal(r.hasData, false);
  assert.ok(!/NaN/.test(r.svg));
});

test('sondage : température colorée par stabilité, rosée en bleu, plafond, vent à droite', () => {
  const { md, ext, cols } = setup();
  const k = 5;
  const ks = cols.list.map((c) => md.idx.get(c.t));
  const xr = soundingRange(md, ext, ks, 4000);
  assert.ok(xr[1] - xr[0] >= 30);
  const r = renderSounding({ md, ext, k, st: ST, top: 4000, width: 390, xr });
  assert.ok(r.ok);
  assert.ok(!/NaN|undefined|Infinity/.test(r.svg));
  assert.ok(/class="sdt (abs|cond|stable)"/.test(r.svg));
  assert.ok(r.svg.includes('class="sdd"'), 'courbe du point de rosée');
  assert.ok(r.svg.includes('class="sdceil"') && /plafond ≈ \d+ m sol/.test(r.svg));
  assert.ok((r.svg.match(/class="sdws"/g) || []).length >= 15, 'vent par altitude');
  assert.ok(r.svg.includes('>0 °C<') && r.svg.includes('>10 °C<'));
  const th = thermalAt(md, k);
  assert.ok(th.cls >= 1, 'thermiques à midi');
  // Sans complément : seulement le point de rosée au sol
  const bare = renderSounding({ md, ext: null, k, st: ST, top: 4000, width: 390, xr });
  assert.ok(bare.svg.includes('class="sddot"') && !bare.svg.includes('class="sdd"'));
  // La nuit (7 h) : pas de plafond affiché
  const night = renderSounding({ md, ext, k: 0, st: ST, top: 4000, width: 390, xr });
  assert.ok(!night.svg.includes('class="sdceil"'));
  assert.equal(renderSounding({ md, ext, k: null, st: ST }).ok, false);
});

test('sondage : l’axe des températures couvre la journée et ne s’écrase pas', () => {
  const { md, ext, cols } = setup();
  const ks = cols.list.map((c) => md.idx.get(c.t));
  const [lo, hi] = soundingRange(md, ext, ks, 4000);
  for (const k of ks) {
    for (const x of profileAt(md, ext, k).temp) {
      const alt = md.elevation + x.h;
      if (alt <= 4000) assert.ok(skewX(x.t, alt) >= lo && skewX(x.t, alt) <= hi);
    }
  }
  assert.equal(soundingRange(md, ext, [null], 4000), null);
});

test('légende du vent : 7 couleurs dans l’unité choisie', () => {
  const km = wgScale('kmh');
  assert.equal((km.match(/class="chip wgk"/g) || []).length, 7);
  assert.ok(km.includes('0–10') && km.includes('≥ 60'));
  assert.ok(wgScale('kt').includes('≥ 32'));
});

test('ECMWF et ICON-EU : le windgram se construit aussi', () => {
  for (const key of ['ecmwf', 'iconeu', 'arpege']) {
    const { md, ext, cols } = setup(key);
    const r = renderWindgram({ md, ext, cols, st: ST, top: 4000, sel: cols.list[4].t, width: 390 });
    assert.ok(r.hasData && !/NaN/.test(r.svg), key);
    const s = renderSounding({ md, ext, k: 4, st: ST, top: 4000, width: 390 });
    assert.ok(s.ok && !/NaN/.test(s.svg), key);
  }
});

test('altitude du 0 °C : interpolée entre deux niveaux, au sol s’il gèle, absente sinon', () => {
  assert.equal(freezingLevel([{ h: 2, t: 6 }, { h: 1000, t: 1 }, { h: 2000, t: -4 }]), 1200);
  assert.equal(freezingLevel([{ h: 2, t: -1 }, { h: 500, t: -3 }]), 2);
  assert.equal(freezingLevel([{ h: 2, t: 15 }, { h: 3000, t: 2 }]), null);
  assert.equal(freezingLevel([]), null);
});

test('windgram plus grand : colonnes d’au moins 34 px, le graphique défile quand les heures ne tiennent pas', () => {
  const { md, ext, cols } = setup();
  const r = renderWindgram({ md, ext, cols, st: ST, top: 4000, sel: null, width: 390 });
  // Place pour les colonnes (axe des altitudes à gauche) : un nombre entier d'heures d'au moins 34 px
  const avail = 390 - r.axisWidth - 2;
  const fit = Math.floor(avail / 34);
  assert.ok(near(r.cw, avail / fit, 1e-9) && r.cw >= 34, `colonne ${r.cw}`);
  assert.ok(r.bodyWidth > 390 - r.axisWidth, 'plus large que l’écran : défilement');
  // Défilement maximal = un nombre entier de colonnes (à l'arrondi du pixel près)
  const maxScroll = r.bodyWidth - (390 - r.axisWidth);
  assert.ok(Math.abs(maxScroll / r.cw - (cols.list.length - fit)) < 0.05, `défilement ${maxScroll}`);
  assert.equal(r.chartH, WG_CHART_H);
  const few = { ...cols, list: cols.list.slice(3, 9) };
  const f = renderWindgram({ md, ext, cols: few, st: ST, top: 4000, sel: null, width: 390 });
  assert.ok(f.cw > 34);
  assert.equal(f.bodyWidth, 390 - f.axisWidth, 'peu d’heures : toute la largeur, sans défilement');
  // Vitesses dans l'unité choisie
  const kt = renderWindgram({ md, ext, cols, st: { speed: 'kt', height: 'm' }, top: 4000, sel: null, width: 390 });
  assert.equal(kt.body.match(/class="wgsp"[^>]*>([^<]*)</)[1], '5'); // 8,5 km/h ≈ 4,6 nœuds
});
