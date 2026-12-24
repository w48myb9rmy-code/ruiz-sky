// Autocontrôle en direct : compare ce que l'appli affiche aux données brutes de l'API.
import { MODELS, HEIGHT_ROWS, MAP, AIR } from './config.js';
import { fetchRaw, fetchMeta, fetchEnsembles, fetchHumidity, attachHumidity, humiditySource, parseAll, parseEnsembles, HUM_MIN_P, getJson } from './meteo.js';
import { evaluateHour, defaultProfile, LEVEL } from './verdict.js';
import { aeroWindow, isAeroDay } from './sun.js';
import { interpolateProfile, fromUV, cloudBaseAt, condensationHeight } from './wind.js';
import { buildColumns, buildSurfaceTable, buildProfileTable } from './ui.js';
import { fmtSpeed } from './units.js';
import { isNum, esc, wallTimes } from './util.js';

// Heures reçues de l'API remises à l'heure murale réelle, comme le fait l'appli (changement d'heure)
const wall = (j) => wallTimes(j.hourly.time, j.utc_offset_seconds || 0, j.timezone || null);
import { latticePoints, buildFieldUrl, parseFieldBatch, levelsAt, windAt, surfaceAt, recordTimes, lattice } from './grid.js';
import { analyse, limitAmslFt, limitText, heightText, dataAgeDays, ACCESS_NAME } from './airspace.js';
import { WG_MODELS, fetchExtras, parseExtras, profileAt } from './windgram.js';
import { PORTEES, journee, sceneWg, airSvg } from './wgscene.js';

const POINTS = [
  { name: 'La Rochelle (côte)', lat: 46.1603, lon: -1.1511 },
  { name: 'Paris', lat: 48.8566, lon: 2.3522 },
  { name: 'Chamonix (montagne)', lat: 45.9237, lon: 6.8694 },
];

const out = document.getElementById('out');
const log = (html) => { out.insertAdjacentHTML('beforeend', html); };
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

async function checkPoint(p) {
  const res = { pass: 0, fail: 0, notes: [] };
  const ok = (cond, msg) => { if (cond) res.pass++; else { res.fail++; if (res.notes.length < 25) res.notes.push(msg); } };
  const raw = await fetchRaw(p);
  const d = parseAll(raw);
  ok(d.times.length >= 72, `axe des heures trop court (${d.times.length})`);
  const summary = [];
  for (const m of MODELS) {
    const r = raw[m.key];
    if (!r.ok) { summary.push(`${m.label} : <b>indisponible</b> (${esc(r.error)})`); continue; }
    const md = d.models[m.key];
    let natives = 0;
    let hoursWithData = 0;
    m.sources.forEach((src, si) => {
      const H = r.jsons[si].hourly;
      wall(r.jsons[si]).forEach((t, k) => {
        const i = md.idx.get(t);
        if (i == null) { ok(false, `${m.label} ${t} absent de l'axe`); return; }
        if (si === 0 && i !== k) return; // heure doublée du passage à l'heure d'hiver : seule la seconde est gardée
        // Vents près du sol : la valeur affichée doit être exactement la valeur brute
        for (const z of src.windHeights) {
          const s = H[`wind_speed_${z}m`][k];
          const dir = H[`wind_direction_${z}m`][k];
          if (!isNum(s) || !isNum(dir)) continue;
          natives++;
          const pr = interpolateProfile(md.levels[i], z);
          ok(pr && Math.abs(pr.speed - s) < 1e-6 && (s < 0.5 || angDiff(pr.dir, dir) < 1e-6), `${m.label} ${t} ${z} m : brut ${s}/${dir}, profil ${pr && pr.speed.toFixed(2)}/${pr && pr.dir.toFixed(1)}`);
        }
        // Niveaux de pression retenus : hauteur sol = géopotentiel − altitude du terrain
        for (const pl of src.pressure) {
          const g = H[`geopotential_height_${pl}hPa`][k];
          const s = H[`wind_speed_${pl}hPa`][k];
          const dir = H[`wind_direction_${pl}hPa`][k];
          if (!isNum(g) || !isNum(s) || !isNum(dir)) continue;
          const agl = g - md.elevation;
          const lvl = md.levels[i].find((L) => L.p === pl);
          if (!lvl) continue; // niveau trop bas : ignoré volontairement
          natives++;
          ok(Math.abs(lvl.h - agl) < 1e-6, `${m.label} ${t} ${pl} hPa : hauteur ${lvl.h} ≠ ${agl}`);
          const back = fromUV(lvl.u, lvl.v);
          ok(Math.abs(back.speed - s) < 1e-6 && (s < 0.5 || angDiff(back.dir, dir) < 1e-6), `${m.label} ${t} ${pl} hPa : vent altéré`);
        }
      });
    });
    // Niveaux strictement croissants et au-dessus du sol
    md.levels.forEach((lv, i) => {
      if (lv.length) hoursWithData++;
      for (let j = 1; j < lv.length; j++) ok(lv[j].h > lv[j - 1].h, `${m.label} ${md.times[i]} niveaux non triés`);
      if (lv.length) ok(lv[0].h > 0, `${m.label} ${md.times[i]} niveau sous le sol`);
    });
    // Rafales ≥ vent moyen (contrôle de cohérence)
    let gustLow = 0;
    md.w10.forEach((w, i) => { const g = md.gust[i]; if (isNum(w) && isNum(g) && g + 0.5 < w) gustLow++; });
    if (gustLow) res.notes.push(`${m.label} : ${gustLow} heure(s) où les rafales sont inférieures au vent moyen (donnée du modèle)`);
    const top = Math.max(0, ...md.levels.map((lv) => (lv.length ? lv[lv.length - 1].h : 0)));
    summary.push(`${m.label} : ${hoursWithData} h de données, ${natives} valeurs vérifiées, plafond du profil ≈ ${Math.round(top)} m sol`);
  }

  // Ce qui est affiché dans les tableaux = valeurs brutes arrondies
  const st = { speed: 'kmh', height: 'm', hours: 'all', model: 'arome' };
  for (const date of d.dates.slice(0, 2)) {
    const cols = buildColumns(d, date, st, '');
    const doc = new DOMParser().parseFromString(`<table>${buildSurfaceTable(d, cols, st)}</table>`, 'text/html');
    for (const m of MODELS) {
      const md = d.models[m.key];
      if (!md) continue;
      for (const c of cols.list) {
        const k = md.idx.get(c.t);
        const td = doc.querySelector(`td[data-x="s|${m.key}|${c.t}"]`);
        const w = k != null ? md.w10[k] : null;
        if (!isNum(w) || !isNum(md.d10[k])) { ok(!td, `${m.label} ${c.t} case affichée sans donnée`); continue; }
        ok(td && td.querySelector('b').textContent === fmtSpeed(w, 'kmh'), `${m.label} ${c.t} : affiché ${td && td.querySelector('b').textContent}, brut ${w}`);
        const g = md.gust[k];
        if (isNum(g)) ok(td.querySelector('i').textContent === fmtSpeed(g, 'kmh'), `${m.label} ${c.t} rafales affichées ≠ brut`);
      }
    }
    const pdoc = new DOMParser().parseFromString(`<table>${buildProfileTable(d, cols, st, 'arome')}</table>`, 'text/html');
    const md = d.models.arome;
    if (md) {
      for (const c of cols.list) {
        const k = md.idx.get(c.t);
        for (const row of HEIGHT_ROWS.m) {
          const td = pdoc.querySelector(`td[data-x="p|arome|${c.t}|${row.m}"]`);
          const r = k != null ? interpolateProfile(md.levels[k], row.m) : null;
          if (!r) { ok(!td, `AROME ${c.t} ${row.m} m affiché sans donnée`); continue; }
          ok(td && td.querySelector('b').textContent === fmtSpeed(r.speed, 'kmh'), `AROME ${c.t} ${row.m} m : affichage incohérent`);
        }
      }
    }
  }
  // Verdict : recalcul indépendant à partir des réponses brutes (sans le code de l'appli)
  const rawEns = await fetchEnsembles(p);
  const ens = parseEnsembles(rawEns);
  const prof = defaultProfile();
  const L = prof.limits;
  const counts = [0, 0, 0, 0];
  for (const date of d.dates.slice(0, 2)) {
    const sun = d.sun[date.date];
    const win = sun ? aeroWindow(sun.sunrise, sun.sunset, 30) : null;
    for (const i of date.idx) {
      const t = d.times[i];
      const r = evaluateHour(d, t, prof, { anyDir: true }, { win, stale: false, ens });
      counts[r.level]++;
      let maxW = null; let maxG = null; let rain = 0; let n = 0;
      for (const m of MODELS) {
        const rr = raw[m.key];
        if (!rr.ok) continue;
        const H = rr.jsons[0].hourly;
        const k = wall(rr.jsons[0]).lastIndexOf(t);
        if (k < 0) continue;
        const w = H.wind_speed_10m[k];
        const g = H.wind_gusts_10m[k];
        if (!isNum(w) || !isNum(H.wind_direction_10m[k])) continue;
        n++;
        maxW = maxW == null ? w : Math.max(maxW, w);
        const ge = isNum(g) ? Math.max(g, w) : null;
        if (isNum(ge)) maxG = maxG == null ? ge : Math.max(maxG, ge);
        if (isNum(H.precipitation[k])) rain = Math.max(rain, H.precipitation[k]);
      }
      if (!n) { ok(r.level === LEVEL.UNKNOWN, `${t} : aucun modèle mais verdict ${r.level}`); continue; }
      ok(r.n === n, `${t} : ${r.n} modèles comptés, ${n} attendus`);
      if (isNum(maxG)) ok(Math.abs(r.worst.g.val - maxG) < 1e-9, `${t} : pire rafale ${r.worst.g.val} ≠ ${maxG}`);
      ok(Math.abs(r.worst.w.val - maxW) < 1e-9, `${t} : pire vent ${r.worst.w.val} ≠ ${maxW}`);
      if (maxW > L.wind || (isNum(maxG) && maxG > L.gust) || rain >= 0.1) ok(r.level === LEVEL.RED, `${t} : limite dépassée mais verdict ${r.level}`);
      if (win && !isAeroDay(t, win)) ok(r.level === LEVEL.RED, `${t} : nuit aéronautique mais verdict ${r.level}`);
      if (r.level === LEVEL.GREEN) {
        ok(n >= 2 && maxW < 0.8 * L.wind && isNum(maxG) && maxG < 0.8 * L.gust && rain === 0, `${t} : VERT alors que vent ${maxW}, rafales ${maxG}, pluie ${rain}, ${n} modèles`);
      }
      // Probabilité : comptage indépendant des scénarios
      let pBest = null;
      for (const key of Object.keys(rawEns || {})) {
        const re = rawEns[key];
        if (!re || !re.ok) continue;
        const H = re.json.hourly;
        const k = wall(re.json).lastIndexOf(t);
        if (k < 0) continue;
        let tot = 0; let over = 0;
        for (const name of Object.keys(H)) {
          const mm = name.match(/^wind_speed_10m(_member\d+)?$/);
          if (!mm) continue;
          const w = H[name][k];
          const g0 = (H[`wind_gusts_10m${mm[1] || ''}`] || [])[k];
          if (!isNum(w)) continue;
          tot++;
          const g = isNum(g0) ? Math.max(g0, w) : w;
          if (w > L.wind || g > L.gust) over++;
        }
        if (tot >= 10) pBest = pBest == null ? over / tot : Math.max(pBest, over / tot);
      }
      if (pBest != null) ok(r.proba && Math.abs(r.proba.p - pBest) < 1e-9, `${t} : probabilité ${r.proba && r.proba.p} ≠ ${pBest}`);
    }
  }
  const ensTxt = Object.entries(rawEns || {}).map(([k, v]) => `${k} ${v.ok ? 'OK' : 'indisponible'}`).join(', ');
  summary.push(`Verdict débutant sur 2 jours : ${counts[0]} h vertes, ${counts[1]} h orange, ${counts[2]} h rouges, ${counts[3]} h inconnues · ensembles : ${ensTxt}`);
  return { res, summary, d };
}

// Carte : les points demandés tombent bien sur la maille du modèle (pas de doublon), et chaque flèche
// reprend la valeur brute (à la précision de stockage près, 0,001 km/h)
async function checkGrid(center) {
  const res = { pass: 0, fail: 0, notes: [] };
  const ok = (cond, msg) => { if (cond) res.pass++; else { res.fail++; if (res.notes.length < 25) res.notes.push(msg); } };
  const lines = [];
  const sets = [
    { key: 'arome', stride: 2, half: 0.12 },
    { key: 'aromehd', stride: 1, half: 0.03 },
  ];
  for (const set of sets) {
    const L = lattice(set.key);
    const b = { south: center.lat - set.half, north: center.lat + set.half, west: center.lon - set.half, east: center.lon + set.half };
    const points = latticePoints(set.key, set.stride, set.stride, b).points.slice(0, 49);
    const json = await getJson(buildFieldUrl(set.key, points), { timeout: MAP.timeoutMs });
    const arr = Array.isArray(json) ? json : [json];
    const recs = parseFieldBatch(set.key, arr, points);
    ok(recs.length === points.length, `${L.label} : ${recs.length} points lisibles sur ${points.length}`);
    let maxOff = 0;
    const cells = new Set();
    recs.forEach((r, n) => {
      const j = arr[n];
      maxOff = Math.max(maxOff, Math.abs(j.latitude - r.lat), Math.abs(j.longitude - r.lon));
      cells.add(`${j.latitude}|${j.longitude}`);
      const H = j.hourly;
      wall(j).forEach((t, k) => {
        for (const z of L.windHeights) {
          const sp = H[`wind_speed_${z}m`][k];
          const dir = H[`wind_direction_${z}m`][k];
          if (!isNum(sp) || !isNum(dir)) continue;
          const w = windAt(r, t, z);
          ok(w && Math.abs(w.speed - sp) < 1e-3 && (sp < 0.5 || angDiff(w.dir, dir) < 1e-2), `${L.label} point ${n} ${t} ${z} m : brut ${sp}/${dir}, carte ${w && w.speed.toFixed(2)}/${w && w.dir.toFixed(1)}`);
        }
        for (const pl of L.pressure) {
          const gp = H[`geopotential_height_${pl}hPa`][k];
          const lvl = levelsAt(r, k).find((x) => x.p === pl);
          if (!lvl || !isNum(gp)) continue;
          ok(Math.abs(lvl.h - (gp - r.elev)) < 0.1, `${L.label} point ${n} ${t} ${pl} hPa : hauteur ${lvl.h} au lieu de ${gp - r.elev}`);
        }
        const w10 = H.wind_speed_10m[k];
        const gu = H.wind_gusts_10m[k];
        if (isNum(w10) && isNum(gu)) ok(Math.abs(surfaceAt(r, t).gust - Math.max(gu, w10)) < 1e-3, `${L.label} point ${n} ${t} : rafale`);
        if (isNum(w10)) ok(windAt(r, t, 6000) === null, `${L.label} point ${n} ${t} : valeur inventée à 6000 m`);
        if (isNum(w10) && set.key === 'aromehd') ok(windAt(r, t, 150) === null, `${L.label} point ${n} ${t} : valeur au-dessus de 100 m`);
      });
    });
    ok(maxOff <= L.cell / 2 + 1e-6, `${L.label} : un point tombe à ${maxOff.toFixed(4)}° de sa maille`);
    ok(cells.size === recs.length, `${L.label} : ${recs.length - cells.size} point(s) en double sur la même maille`);
    const times = recordTimes(recs);
    lines.push(`${L.label} : ${recs.length} points, écart à la maille ${(maxOff * 111.32).toFixed(2)} km au plus, ${cells.size} mailles différentes, vent calculé sur ${times.length} h (jusqu'à ${times.length ? times[times.length - 1].replace('T', ' ') : '—'})`);
  }
  return { res, lines };
}

// Windgram : complément téléchargé pour chaque modèle (quels niveaux existent vraiment sur l'API),
// valeurs plausibles, prévision principale inchangée, dessins sans valeur invalide
async function checkWindgram(p, d) {
  const res = { pass: 0, fail: 0, notes: [] };
  const ok = (cond, msg) => { if (cond) res.pass++; else { res.fail++; if (res.notes.length < 25) res.notes.push(msg); } };
  const lines = [];
  const st = { speed: 'kmh', height: 'm', hours: 'all' };
  for (const key of WG_MODELS) {
    const label = MODELS.find((m) => m.key === key).label;
    const md = d.models[key];
    if (!md) { lines.push(`${label} : prévision indisponible, complément non testé`); continue; }
    const r = await fetchExtras(p, key);
    if (!r.ok) { ok(false, `${label} : complément indisponible (${r.error})`); lines.push(`${label} : <b>complément indisponible</b> (${esc(r.error)})`); continue; }
    const ext = parseExtras(md, r.json);
    const rh = new Set();
    const cc = new Set();
    const added = new Set();
    let topH = 0;
    let hours = 0;
    md.times.forEach((t, k) => {
      const xl = ext[k];
      if (!xl || !xl.length) return;
      hours++;
      for (const L of xl) {
        if (L.rh != null) { rh.add(L.p); ok(L.rh >= 0 && L.rh <= 100.5, `${label} ${t} ${L.p} hPa : humidité ${L.rh}`); }
        if (L.cc != null) { cc.add(L.p); ok(L.cc >= 0 && L.cc <= 100.5, `${label} ${t} ${L.p} hPa : nuages ${L.cc}`); }
        if (L.u != null) added.add(L.p);
        if (L.td != null && L.t != null) ok(L.td <= L.t + 0.05, `${label} ${t} ${L.p} hPa : rosée au-dessus de la température`);
      }
      const pr = profileAt(md, ext, k);
      for (const L of md.levels[k]) ok(pr.wind.some((x) => x.h === L.h && x.u === L.u && x.v === L.v), `${label} ${t} : niveau ${Math.round(L.h)} m de la prévision modifié`);
      for (let i = 1; i < pr.wind.length; i++) ok(pr.wind[i].h > pr.wind[i - 1].h, `${label} ${t} : niveaux non triés`);
      if (pr.wind.length) topH = Math.max(topH, pr.wind[pr.wind.length - 1].h);
    });
    ok(hours > 24, `${label} : complément sur ${hours} h seulement`);
    const cols = buildColumns(d, d.dates[0], st, '');
    const ts = cols.list.map((c) => c.t);
    const sel = Math.min(12, ts.length - 1);
    const W = 393;
    const H = 580;
    const sain = (h) => !/NaN|undefined|Infinity/.test(h);
    let fleches = 0;
    for (const portee of [1500, 4000]) {
      const zs = PORTEES.m[portee];
      const J = journee({ md, ext, times: ts, zs });
      // Chaque flèche du Windgram : le vent du modèle à cette hauteur (10 m au sol, interpolé entre deux niveaux au-dessus),
      // et rien là où le modèle n'a pas de donnée
      J.forEach((q, i) => {
        const k = md.idx.get(ts[i]);
        const pr = k == null ? null : profileAt(md, ext, k).wind;
        zs.forEach((z, b) => {
          const r = k == null ? null : b === 0 ? (isNum(md.w10[k]) && isNum(md.d10[k]) ? { speed: md.w10[k], dir: md.d10[k] } : null) : interpolateProfile(pr, z);
          const f = q.vents[b];
          if (!r) { ok(!f, `${label} ${ts[i]} ${z} m : flèche sans donnée`); return; }
          fleches++;
          ok(f && Math.abs(f.v - r.speed) < 1e-9 && (r.speed < 0.5 || angDiff(f.d, r.dir) < 1e-6), `${label} ${ts[i]} ${z} m : flèche ${f && f.v} ≠ ${r.speed}`);
        });
      });
      const sc = sceneWg({ J, zs, W, H, YS: [H - 35, ...Array.from({ length: 9 }, (_, n) => H - 66 - ((H - 266) / 8) * n)], bord: H - 6, x0: 20, x1: W - 20, axe: 31, nues: 160, titres: 150, sel, rang: 3, limite: 25, unit: 'kmh', unite: 'm', memo: new Map() });
      ok(sain(sc.svg + sc.chiffres + sc.regle + sc.axe + sc.etiquettes), `${label} : windgram ${portee} m avec une valeur invalide`);
    }
    const air = airSvg({ profils: ts.map((t) => { const k = md.idx.get(t); return k == null ? null : profileAt(md, ext, k); }), i: sel, W, top: 4000, unite: 'm', limite: 25, unit: 'kmh' });
    ok(air == null || sain(air), `${label} : air étage par étage avec une valeur invalide`);
    const lp = (set) => [...set].sort((a, b) => b - a).join(', ') || 'aucun';
    const how = r.mode === 'full' ? 'complet' : r.mode === 'lite' ? 'sans les niveaux ajoutés' : 'sans les nuages';
    lines.push(`${label} : complément ${how} sur ${hours} h · humidité ${lp(rh)} hPa · nuages ${lp(cc)} hPa · vent ajouté ${lp(added)} hPa · vent jusqu'à ${Math.round(topH)} m sol · ${fleches} flèches vérifiées`);
  }
  return { res, lines };
}

// Base des nuages : humidité en altitude téléchargée pour chaque modèle (niveaux réellement fournis),
// valeurs plausibles, et estimation jamais absente ni invalide
async function checkCloudBase(p, d) {
  const res = { pass: 0, fail: 0, notes: [] };
  const ok = (cond, msg) => { if (cond) res.pass++; else { res.fail++; if (res.notes.length < 25) res.notes.push(msg); } };
  const lines = [];
  const raw = await fetchHumidity(p);
  ok(!!raw, 'humidité en altitude indisponible pour tous les modèles');
  attachHumidity(d, raw);
  for (const m of MODELS) {
    const md = d.models[m.key];
    if (!md) { lines.push(`${m.label} : prévision indisponible`); continue; }
    const src = humiditySource(m);
    const want = src ? src.pressure.filter((x) => x >= HUM_MIN_P) : [];
    if (!md.hum) {
      ok(!want.length && !md.humFrom, `${m.label} : humidité en altitude non reçue`);
      lines.push(`${m.label} : pas d'humidité en altitude, base estimée depuis le sol`);
      continue;
    }
    const got = new Set();
    let hours = 0;
    let byProfile = 0;
    let lifted = 0;
    let maxGain = 0;
    md.times.forEach((t, k) => {
      const lv = md.hum[k];
      if (lv && lv.length) {
        hours++;
        for (let i = 0; i < lv.length; i++) {
          got.add(lv[i].p);
          ok(lv[i].rh >= 0 && lv[i].rh <= 100.5, `${m.label} ${t} ${lv[i].p} hPa : humidité ${lv[i].rh}`);
          ok(lv[i].h > 0 && (i === 0 || lv[i].h > lv[i - 1].h), `${m.label} ${t} : niveaux d'humidité non triés`);
        }
      }
      const cb = cloudBaseAt(md, k);
      const ground = condensationHeight(md.t2[k], md.td2[k]);
      if (ground == null) return;
      ok(cb && Number.isFinite(cb.base) && cb.base >= 0, `${m.label} ${t} : base des nuages invalide`);
      if (!cb) return;
      if (cb.method === 'profil') byProfile++;
      if (cb.base > ground + 1) { lifted++; maxGain = Math.max(maxGain, cb.base - ground); ok(md.t2[k] - md.td2[k] > 1, `${m.label} ${t} : base relevée alors que l'air est saturé au sol`); }
    });
    ok(hours > 24, `${m.label} : humidité en altitude sur ${hours} h seulement`);
    if (!md.humFrom) for (const x of want) ok(got.has(x) || x === 1000, `${m.label} : humidité absente à ${x} hPa`);
    lines.push(`${m.label} : humidité ${md.humFrom ? `reprise de ${MODELS.find((x) => x.key === md.humFrom).label}` : `à ${[...got].sort((a, b) => b - a).join(', ')} hPa`} sur ${hours} h · base lue sur le profil ${byProfile} h, relevée par rapport au sol ${lifted} h${lifted ? ` (jusqu'à +${Math.round(maxGain)} m)` : ''}`);
  }
  attachHumidity(d, null);
  return { res, lines };
}

// Espaces aériens : fichier du jour cohérent, et lecture de deux terrains connus
async function checkAirspace() {
  const res = { pass: 0, fail: 0, notes: [] };
  const ok = (cond, msg) => { if (cond) res.pass++; else { res.fail++; if (res.notes.length < 25) res.notes.push(msg); } };
  const data = await getJson(`${AIR.zonesUrl}?t=${Date.now()}`, { timeout: 30000 });
  const age = dataAgeDays(data);
  ok(Array.isArray(data.zones) && data.zones.length > 800, `seulement ${data.zones && data.zones.length} zones`);
  ok(age != null && age < 3, `données vieilles de ${age && age.toFixed(1)} jours`);
  for (const z of data.zones) {
    ok(typeof z.n === 'string' && z.n.length > 0, `zone sans nom (${z.id})`);
    ok(Number.isFinite(limitAmslFt(z.lo, 0)) && Number.isFinite(limitAmslFt(z.hi, 0)), `${z.n} : limites illisibles`);
    ok(limitAmslFt(z.lo, 0) <= limitAmslFt(z.hi, 0), `${z.n} : plancher au-dessus du plafond`);
    for (const g of z.g) {
      ok(g.length >= 6 && g.length % 2 === 0, `${z.n} : contour trop court`);
      for (let i = 0; i < g.length; i += 2) {
        if (!(g[i] >= z.b[0] - 1e-9 && g[i] <= z.b[2] + 1e-9 && g[i + 1] >= z.b[1] - 1e-9 && g[i + 1] <= z.b[3] + 1e-9)) { ok(false, `${z.n} : point hors du rectangle englobant`); break; }
      }
    }
  }
  const prof = { radio: false, transponder: false };
  const lr = analyse(data.zones, { lat: 46.1603, lon: -1.1511 }, { groundFt: 70, profile: prof });
  ok(lr.blocked.some((x) => /CTR/.test(x.z.n)), 'La Rochelle devrait être dans une CTR (interdite sans radio)');
  const ar = analyse(data.zones, { lat: 45.7436, lon: -1.1258 }, { groundFt: 30, profile: prof });
  ok(!ar.blocked.length, `Arvert ne devrait pas être dans une zone interdite au sol : ${ar.blocked.map((x) => x.z.n)}`);
  const lines = [
    `Arvert : ${ar.here.map((x) => `${x.z.n} (${limitText(x.z.lo)} → ${limitText(x.z.hi)}, ${ACCESS_NAME[x.acc.level]})`).join(' ; ') || 'aucune zone au-dessus'}`,
    `Arvert, plafond pour un pilote sans radio : ${ar.ceiling ? `${heightText(ar.ceiling.floor)} (${ar.ceiling.z.n})` : 'aucun sous le FL 115'}`,
    `Arvert, zones basses à moins de 15 km : ${ar.near.map((x) => `${x.z.n} à ${x.km.toFixed(1)} km ${x.card} (${ACCESS_NAME[x.acc.level]})`).join(' ; ') || 'aucune'}`,
  ];
  return { res, data, lines };
}

async function main() {
  log(`<p>Démarré à ${new Date().toLocaleTimeString('fr-FR')}</p>`);
  let total = 0;
  let fails = 0;
  let first = null;
  for (const p of POINTS) {
    try {
      const { res, summary, d } = await checkPoint(p);
      if (!first) first = { p, d };
      total += res.pass + res.fail;
      fails += res.fail;
      log(`<section><h2>${esc(p.name)} — ${res.fail ? `<span class="bad">${res.fail} ÉCHEC(S)</span>` : '<span class="ok">OK</span>'} (${res.pass} contrôles réussis)</h2>
        <p>Altitude du terrain : ${d.elevation} m · fuseau ${esc(d.timezone)}</p>
        <ul>${summary.map((s) => `<li>${s}</li>`).join('')}</ul>
        ${res.notes.length ? `<ul class="notes">${res.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</section>`);
    } catch (e) {
      fails++;
      log(`<section><h2>${esc(p.name)} — <span class="bad">ERREUR</span></h2><pre>${esc(e.stack || e)}</pre></section>`);
    }
  }
  if (first) {
    try {
      const { res, lines } = await checkWindgram(first.p, first.d);
      total += res.pass + res.fail;
      fails += res.fail;
      log(`<section><h2>Windgram : complément en altitude, ${esc(first.p.name)} — ${res.fail ? `<span class="bad">${res.fail} ÉCHEC(S)</span>` : '<span class="ok">OK</span>'} (${res.pass} contrôles réussis)</h2>
        <ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>
        ${res.notes.length ? `<ul class="notes">${res.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</section>`);
    } catch (e) {
      fails++;
      log(`<section><h2>Windgram — <span class="bad">ERREUR</span></h2><pre>${esc(e.stack || e)}</pre></section>`);
    }
  }
  if (first) {
    try {
      const { res, lines } = await checkCloudBase(first.p, first.d);
      total += res.pass + res.fail;
      fails += res.fail;
      log(`<section><h2>Base des nuages : humidité en altitude, ${esc(first.p.name)} — ${res.fail ? `<span class="bad">${res.fail} ÉCHEC(S)</span>` : '<span class="ok">OK</span>'} (${res.pass} contrôles réussis)</h2>
        <ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
        ${res.notes.length ? `<ul class="notes">${res.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</section>`);
    } catch (e) {
      fails++;
      log(`<section><h2>Base des nuages — <span class="bad">ERREUR</span></h2><pre>${esc(e.stack || e)}</pre></section>`);
    }
  }
  try {
    const center = { lat: 45.6281, lon: -1.0315 };
    const { res, lines } = await checkGrid(center);
    total += res.pass + res.fail;
    fails += res.fail;
    log(`<section><h2>Carte : points AROME et AROME HD autour de Royan — ${res.fail ? `<span class="bad">${res.fail} ÉCHEC(S)</span>` : '<span class="ok">OK</span>'} (${res.pass} contrôles réussis)</h2>
      <ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      ${res.notes.length ? `<ul class="notes">${res.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</section>`);
  } catch (e) {
    fails++;
    log(`<section><h2>Carte : grille AROME — <span class="bad">ERREUR</span></h2><pre>${esc(e.stack || e)}</pre></section>`);
  }
  try {
    const { res, data, lines } = await checkAirspace();
    total += res.pass + res.fail;
    fails += res.fail;
    log(`<section><h2>Espaces aériens — ${res.fail ? `<span class="bad">${res.fail} ÉCHEC(S)</span>` : '<span class="ok">OK</span>'} (${res.pass} contrôles réussis)</h2>
      <p>${data.zones.length} zones, source ${esc(data.source)} du ${esc(data.sourceDate || '?')}. À comparer à la carte OACI :</p>
      <ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      ${res.notes.length ? `<ul class="notes">${res.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</section>`);
  } catch (e) {
    fails++;
    log(`<section><h2>Espaces aériens — <span class="bad">ERREUR</span></h2><pre>${esc(e.stack || e)}</pre></section>`);
  }
  const meta = await fetchMeta();
  const metaLines = Object.entries(meta).map(([id, r]) => (r ? `${id} : calcul ${new Date(r.init * 1000).toISOString().slice(0, 16)}Z, publié ${new Date(r.avail * 1000).toISOString().slice(11, 16)}Z, toutes les ${r.interval / 3600} h` : `${id} : <b>inconnu</b>`));
  const metaFail = Object.values(meta).filter((r) => !r).length;
  fails += metaFail;
  log(`<section><h2>Heures de calcul — ${metaFail ? `<span class="bad">${metaFail} manquante(s)</span>` : '<span class="ok">OK</span>'}</h2><ul>${metaLines.map((l) => `<li>${l}</li>`).join('')}</ul></section>`);
  log(`<h2 id="verdict">${fails ? `<span class="bad">RÉSULTAT : ${fails} problème(s)</span>` : `<span class="ok">RÉSULTAT : tout est conforme (${total} contrôles)</span>`}</h2>`);
}

main();
