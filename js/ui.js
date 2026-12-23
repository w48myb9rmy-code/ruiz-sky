// Construction des tableaux (fonctions pures : texte HTML à partir des données)
import { MODELS, HEIGHT_ROWS, AERO_MARGIN_MIN, WIND_STEPS } from './config.js';
import { fmtSpeed, speedLabel, fmtHeight, speedFromKmh } from './units.js';
import { interpolateProfile, windClass, spreadClass, findInversion, cloudBaseAt } from './wind.js';
import { aeroWindow, minutesOf, hhmm, minToHHMM } from './sun.js';
import { isNum, esc, fmtDec, fullDate, shortDateTime, zonedIso, dayLabel, icon } from './util.js';
import { thermalAt } from './thermal.js';
import { runIsLate, dayWhy } from './verdict.js';

export const modelByKey = (k) => MODELS.find((m) => m.key === k);
export const labelOf = (k) => (modelByKey(k) ? modelByKey(k).label : k);

export function localNowIso(d) {
  return zonedIso(Date.now(), d.timezone, d.utcOffset);
}

// Colonnes (heures) affichées pour un jour
export function buildColumns(d, date, settings, nowIso) {
  const sun = d.sun[date.date] || null;
  const win = sun ? aeroWindow(sun.sunrise, sun.sunset, AERO_MARGIN_MIN) : null;
  let idx = date.idx;
  if (settings.hours === 'aero' && win) {
    idx = idx.filter((i) => {
      const m = minutesOf(d.times[i]);
      return m >= win.start - 60 && m <= win.end + 60;
    });
  }
  const nowHour = nowIso ? nowIso.slice(0, 13) : '';
  return {
    date: date.date,
    sun,
    win,
    list: idx.map((i) => {
      const t = d.times[i];
      const m = minutesOf(t);
      return {
        i, t,
        label: `${Number(t.slice(11, 13))}h`,
        night: win ? m < win.start || m > win.end : false,
        now: t.slice(0, 13) === nowHour,
      };
    }),
  };
}

export function sunLine(cols) {
  const date = esc(fullDate(cols.date));
  if (!cols.sun || !cols.win) return `<b>${date}</b>`;
  return `<b>${date}</b><span>lever ${hhmm(cols.sun.sunrise)} · coucher ${hhmm(cols.sun.sunset)}</span>`
    + `<span class="aero">jour aéronautique <em>${minToHHMM(cols.win.start)} → ${minToHHMM(cols.win.end)}</em></span>`;
}

const colCls = (c) => `${c.night ? ' night' : ''}${c.now ? ' now' : ''}`;

function headRow(cols, corner) {
  return `<thead><tr><th class="rh corner" scope="col">${esc(corner)}</th>${cols.list.map((c) => {
    const tag = c.now ? '<small>maint.</small>' : c.night ? '<small>nuit</small>' : '';
    return `<th scope="col" class="${colCls(c).trim()}"><span>${c.label}</span>${tag}</th>`;
  }).join('')}</tr></thead>`;
}

// sym : dessin de la flèche ('ar' pleine dans les tableaux, 'arm' fine sur la carte)
export function arrow(dir, speed, sym = 'ar') {
  if (!isNum(dir) || !isNum(speed) || speed < 1) return '<svg class="arr calm" aria-hidden="true"><use href="#calm"/></svg>';
  const r = Math.round((dir + 180) % 360);
  return `<svg class="arr" style="transform:rotate(${r}deg)" aria-hidden="true"><use href="#${sym}"/></svg>`;
}

const at = (md, t) => (md ? md.idx.get(t) : undefined);

// Statistiques "tous modèles" à une heure donnée (vent moyen et rafales à 10 m)
export function statsAt(d, t) {
  let maxW = null, maxG = null, minG = null, n = 0, nG = 0;
  for (const m of MODELS) {
    const md = d.models[m.key];
    const k = at(md, t);
    if (k == null) continue;
    const w = md.w10[k];
    // Prudence : une rafale annoncée sous le vent moyen (rare) compte comme le vent moyen
    const g = isNum(md.gust[k]) ? Math.max(md.gust[k], isNum(w) ? w : md.gust[k]) : null;
    if (isNum(w)) { n++; maxW = maxW == null ? w : Math.max(maxW, w); }
    if (isNum(g)) { nG++; maxG = maxG == null ? g : Math.max(maxG, g); minG = minG == null ? g : Math.min(minG, g); }
  }
  return { maxW, maxG, minG, n, nG };
}

// Thermiques estimés les plus forts à une heure, tous modèles : { m, w, top, cu, cls, per } ou null
export function thermalsAt(d, t) {
  let best = null;
  const per = [];
  for (const m of MODELS) {
    const md = d.models[m.key];
    const k = at(md, t);
    if (k == null) continue;
    const r = thermalAt(md, k);
    if (!r || !isNum(r.w)) continue;
    per.push({ m, ...r });
    if (!best || r.w > best.w) best = { m, ...r };
  }
  return best ? { ...best, per } : null;
}

const topTxt = (top, unit) => fmtHeight(top, unit).replace(/ (m|ft)$/, '');

// Début (r0) et fin (r1) d'une suite d'heures de même niveau : elles se dessinent d'un seul tenant
function runCls(list, i) {
  const same = (a, b) => a != null && b != null && a === b;
  return `${same(list[i - 1], list[i]) ? '' : ' r0'}${same(list[i + 1], list[i]) ? '' : ' r1'}`;
}

// Cadran d'axe : la bande de décollage dans sa direction (nord en haut), toutes directions, ou « ? »
export function axisDial(p) {
  const known = !!p && isNum(p.axis) && !p.anyDir;
  const mark = p && p.anyDir ? '<circle class="any" cx="12" cy="12" r="5.4"/>'
    : known ? `<path class="axe" d="M12 6.4v11.2" transform="rotate(${Math.round(p.axis)} 12 12)"/>`
      : '<text x="12" y="16">?</text>';
  return `<svg class="dial" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.4"/><path class="n" d="M12 1.6v2.2"/>${mark}</svg>`;
}

// Glissière des heures : couleur de chaque heure (niveau 0 à 3, ou null) et quelques repères sous la piste.
// Le centre du curseur va de THUMB px du bord gauche à THUMB px du bord droit : la piste s'y cale.
const THUMB = 13;
export const LEVEL_VAR = ['var(--go)', 'var(--care)', 'var(--nogo)', 'var(--unk)'];
export function hourTrack(times, levelOf) {
  const n = times.length;
  if (!n) return { track: '', ticks: '' };
  const at0 = (f) => `calc(${THUMB}px + (100% - ${2 * THUMB}px) * ${Math.round(f * 1e4) / 1e4})`;
  const col = times.map((t) => LEVEL_VAR[levelOf(t)] || 'var(--track)');
  const stops = [];
  for (let i = 0, from = '0'; i < n; i++) {
    if (i < n - 1 && col[i + 1] === col[i]) continue;
    const to = i === n - 1 ? '100%' : at0((i + 0.5) / (n - 1));
    stops.push(`${col[i]} ${from} ${to}`);
    from = to;
  }
  const step = n > 16 ? 3 : n > 9 ? 2 : 1;
  const ticks = times.map((t, i) => {
    const h = Number(t.slice(11, 13));
    return h % step ? '' : `<span style="left:${n < 2 ? '50%' : at0(i / (n - 1))}">${h}h</span>`;
  }).join('');
  return { track: `linear-gradient(90deg, ${stops.join(', ')})`, ticks };
}

// Case « Thermiques » : force (m/s) et plafond ; « – » quand l'air est calme
function thermCell(r, c, unit, x) {
  if (!r) return `<td class="na${colCls(c)}">—</td>`;
  if (!r.cls) return `<td class="th0${colCls(c)}" data-x="${x}"><b>–</b></td>`;
  return `<td class="th${r.cls}${colCls(c)}" data-x="${x}"><b>${fmtDec(r.w, 1)}</b><i>${esc(topTxt(r.top, unit))}</i></td>`;
}

export const VERDICT_SYM = ['✓', '!', '✕', '?'];
export const VERDICT_ICON = ['v-ok', 'v-care', 'v-no', 'v-unk'];
export const VERDICT_NAME = ['Dans tes limites', 'Limite', 'Hors de tes limites', 'Impossible de conclure'];

export function buildSurfaceTable(d, cols, st, extra = {}) {
  const u = st.speed;
  const V = extra.verdicts;
  let html = headRow(cols, speedLabel(u));
  html += '<tbody>';
  if (V) {
    html += `<tr class="vrow"><th class="rh" scope="row">Verdict<small>${esc(extra.profileLabel || '')}</small></th>`;
    // Suites d'heures de même verdict, sans mélanger le jour et la nuit aéronautiques
    const runs = cols.list.map((c) => { const r = V.get(c.t); return r ? `${r.level}${c.night ? 'n' : ''}` : null; });
    cols.list.forEach((c, i) => {
      const r = V.get(c.t);
      if (!r) { html += `<td class="na${colCls(c)}">—</td>`; return; }
      html += `<td class="v${r.level}${runCls(runs, i)}${colCls(c)}" data-x="v|${c.t}" aria-label="${VERDICT_NAME[r.level]}"><span class="vs">${icon(VERDICT_ICON[r.level])}</span></td>`;
    });
    html += '</tr>';
  }
  html += '<tr class="throw"><th class="rh" scope="row">Thermiques<small>m/s · plafond</small></th>';
  for (const c of cols.list) html += thermCell(thermalsAt(d, c.t), c, st.height, `t|${c.t}`);
  html += '</tr>';
  for (const m of MODELS) {
    const md = d.models[m.key];
    html += `<tr><th class="rh" scope="row">${esc(m.label)}<small>${esc(m.res)}</small></th>`;
    for (const c of cols.list) {
      const k = at(md, c.t);
      const w = k != null ? md.w10[k] : null;
      const dir = k != null ? md.d10[k] : null;
      const g = k != null ? md.gust[k] : null;
      if (!isNum(w) || !isNum(dir)) { html += `<td class="na${colCls(c)}">—</td>`; continue; }
      html += `<td class="w${windClass(isNum(g) ? g : w)}${colCls(c)}" data-x="s|${m.key}|${c.t}">`
        + `${arrow(dir, w)}<b>${fmtSpeed(w, u)}</b><i>${isNum(g) ? fmtSpeed(g, u) : '—'}</i></td>`;
    }
    html += '</tr>';
  }
  html += '<tr class="sep"><th class="rh" scope="row">Le plus fort<small>tous modèles</small></th>';
  for (const c of cols.list) {
    const s = statsAt(d, c.t);
    if (!s.n) { html += `<td class="na${colCls(c)}">—</td>`; continue; }
    html += `<td class="w${windClass(isNum(s.maxG) ? s.maxG : s.maxW)}${colCls(c)}" data-x="x|${c.t}">`
      + `<b>${fmtSpeed(s.maxW, u)}</b><i>${isNum(s.maxG) ? fmtSpeed(s.maxG, u) : '—'}</i>`
      + `${s.n < 2 ? '<small class="few">1 seul</small>' : ''}</td>`;
  }
  html += '</tr>';
  html += '<tr><th class="rh" scope="row">Écart rafales<small>entre modèles</small></th>';
  for (const c of cols.list) {
    const s = statsAt(d, c.t);
    if (s.nG < 2) { html += `<td class="na${colCls(c)}">—</td>`; continue; }
    const spr = s.maxG - s.minG;
    html += `<td class="${spreadClass(spr)}${colCls(c)}" data-x="e|${c.t}"><b>${fmtSpeed(spr, u)}</b></td>`;
  }
  html += '</tr>';
  if (V) {
    html += '<tr><th class="rh" scope="row">Scénarios<small>au-delà de tes limites</small></th>';
    for (const c of cols.list) {
      const r = V.get(c.t);
      const p = r && r.proba;
      if (!p) { html += `<td class="na${colCls(c)}">—</td>`; continue; }
      const cls = p.p >= 0.5 ? 'sp2' : p.p >= 0.2 ? 'sp1' : 'sp0';
      html += `<td class="${cls}${colCls(c)}" data-x="v|${c.t}"><b>${Math.round(p.p * 100)}</b><i>%</i></td>`;
    }
    html += '</tr>';
  }
  html += '</tbody>';
  return html;
}

// Liste des jours avec leurs créneaux (bandeau coloré du jour aéronautique)
const hourTxt = (t) => `${Number(t.slice(11, 13))} h`;
// Une heure seule est écrite « vers 14 h » : le verdict vaut pour 14 h, pas pour toute l'heure qui suit
function rangesText(ranges) {
  return ranges.map((r) => (r.start === r.end ? `vers ${hourTxt(r.start)}` : `${hourTxt(r.start)}–${hourTxt(r.end)}`)).join(', ');
}
export function slotSummary(slots) {
  if (!slots || !slots.ranges.length) return { cls: 'v2', text: 'Aucun créneau dans tes limites' };
  if (slots.bestLevel === 0) return { cls: 'v0', text: `Dans tes limites : ${rangesText(slots.ranges)}` };
  if (slots.bestLevel === 1) return { cls: 'v1', text: `Au mieux limite : ${rangesText(slots.ranges)}` };
  return { cls: 'v2', text: 'Aucun créneau dans tes limites' };
}
// Pourquoi un jour n'a pas de créneau vert : pour chaque couleur, les raisons qui touchent le plus
// d'heures (heures du jour aéronautique ; aujourd'hui, celles qui restent). Rien si un créneau est vert.
export function slotWhy(day, today, nowIso) {
  if (!day || !day.evals.length || (day.slots && day.slots.bestLevel === 0)) return [];
  const hours = day.date === today && nowIso ? day.evals.filter((e) => e.t.slice(0, 13) >= nowIso.slice(0, 13)) : day.evals;
  const w = dayWhy(hours);
  const out = [];
  if (w.unknown.length) out.push({ cls: 'v3', label: 'Inconnu', text: w.unknown.join(', ') });
  if (w.red.length) out.push({ cls: 'v2', label: 'Rouge', text: w.red.join(', ') });
  if (w.orange.length) out.push({ cls: 'v1', label: 'Orange', text: w.orange.join(', ') });
  return out;
}

// Résumé d'un jour : ses créneaux, ou « Pas de données »
export const daySummary = (day) => (day.evals.length ? slotSummary(day.slots) : { cls: 'v3', text: 'Pas de données' });

export function buildSlots(days, today, nowIso, selected) {
  // Les mêmes colonnes d'heures pour tous les jours : les créneaux se comparent d'une ligne à l'autre
  const hours = [...new Set(days.flatMap((d) => d.evals.map((e) => e.t.slice(11, 13))))].sort();
  const cell = (h) => hours.indexOf(h) + 1;
  const strips = `style="--n:${Math.max(1, hours.length)}"`;
  const axis = hours.length ? `<li class="saxis" aria-hidden="true"><span></span><span class="strip" ${strips}>${hours
    .filter((h) => Number(h) % 3 === 0).map((h) => `<b style="grid-column:${cell(h)}">${Number(h)}h</b>`).join('')}</span></li>` : '';
  return axis + days.map((day, i) => {
    const sum = daySummary(day);
    // Suites de même niveau (les heures passées forment leur propre suite, pâle)
    const isPast = (e) => !!nowIso && e.t.slice(0, 13) < nowIso.slice(0, 13);
    const runs = day.evals.map((e) => `${e.level}${isPast(e) ? 'p' : ''}`);
    const strip = day.evals.map((e, k) => {
      const now = nowIso && e.t.slice(0, 13) === nowIso.slice(0, 13);
      return `<i class="v${e.level}${runCls(runs, k)}${isPast(e) ? ' past' : ''}${now ? ' now' : ''}" style="grid-column:${cell(e.t.slice(11, 13))}" title="${hourTxt(e.t)}"></i>`;
    }).join('');
    const why = slotWhy(day, today, nowIso).map((w) => `<span class="sw"><b class="${w.cls}">${esc(w.label)}</b> : ${esc(w.text)}</span>`).join('');
    return `<li><button type="button" class="slot${i === selected ? ' on' : ''}" data-day="${i}">`
      + `<span class="sd">${esc(dayLabel(day.date, today))}</span>`
      + `<span class="strip" ${strips} aria-hidden="true">${strip}</span>`
      + `<span class="stxt"><span class="ss ${sum.cls}">${esc(sum.text)}</span>${why}</span></button></li>`;
  }).join('');
}

export function buildProfileTable(d, cols, st, modelKey) {
  const md = d.models[modelKey];
  const u = st.speed;
  const rows = HEIGHT_ROWS[st.height] || HEIGHT_ROWS.m;
  const model = modelByKey(modelKey);
  let html = headRow(cols, speedLabel(u));
  html += '<tbody>';
  // Plafond des thermiques : un trait pointillé au-dessus de la plus haute ligne qu'ils atteignent
  const asc = rows.map((r) => r.m).sort((a, b) => a - b);
  const therm = new Map();
  const ttop = new Map();
  for (const c of cols.list) {
    const k = at(md, c.t);
    const th = k != null ? thermalAt(md, k) : null;
    therm.set(c.t, th);
    if (!th || !th.cls) continue;
    let rm = null;
    for (const m of asc) if (m <= th.top) rm = m;
    if (rm != null) ttop.set(c.t, rm);
  }
  for (const row of [...rows].reverse()) {
    html += `<tr><th class="rh" scope="row">${esc(row.label)}</th>`;
    for (const c of cols.list) {
      const k = at(md, c.t);
      const r = k != null ? interpolateProfile(md.levels[k], row.m) : null;
      const tt = ttop.get(c.t) === row.m ? ' ttop' : '';
      if (!r) { html += `<td class="na${tt}${colCls(c)}">—</td>`; continue; }
      html += `<td class="w${windClass(r.speed)}${r.exact ? '' : ' itp'}${tt}${colCls(c)}" data-x="p|${modelKey}|${c.t}|${row.m}">`
        + `${arrow(r.dir, r.speed)}<b>${fmtSpeed(r.speed, u)}</b></td>`;
    }
    html += '</tr>';
  }
  html += '<tr class="sep throw"><th class="rh" scope="row">Thermiques<small>m/s · plafond</small></th>';
  for (const c of cols.list) html += thermCell(therm.get(c.t), c, st.height, `h|${modelKey}|${c.t}`);
  html += '</tr>';
  html += `<tr><th class="rh" scope="row">Rafales sol<small>${esc(model ? model.gustShort : '')}</small></th>`;
  for (const c of cols.list) {
    const k = at(md, c.t);
    const g = k != null ? md.gust[k] : null;
    html += isNum(g)
      ? `<td class="w${windClass(g)}${colCls(c)}" data-x="g|${modelKey}|${c.t}"><b>${fmtSpeed(g, u)}</b></td>`
      : `<td class="na${colCls(c)}">—</td>`;
  }
  html += '</tr>';
  html += '<tr><th class="rh" scope="row">Rafales − moyen<small>au sol</small></th>';
  for (const c of cols.list) {
    const k = at(md, c.t);
    const g = k != null ? md.gust[k] : null;
    const w = k != null ? md.w10[k] : null;
    if (!isNum(g) || !isNum(w)) { html += `<td class="na${colCls(c)}">—</td>`; continue; }
    const dlt = Math.max(0, g - w);
    html += `<td class="${spreadClass(dlt)}${colCls(c)}" data-x="g|${modelKey}|${c.t}"><b>${fmtSpeed(dlt, u)}</b></td>`;
  }
  html += '</tr></tbody>';
  return html;
}

const cloudCls = (v) => (v >= 90 ? 'cl4' : v >= 75 ? 'cl3' : v >= 50 ? 'cl2' : v >= 25 ? 'cl1' : '');

// Pictogramme du ciel d'une heure, tiré des données déjà téléchargées (aucun appel en plus) :
// averse orageuse possible (pluie ≥ 0,5 mm et CAPE ≥ 800 J/kg), pluie (≥ 1 mm), pluie faible (≥ 0,1 mm),
// brouillard (visibilité < 1 km), puis la couverture : le plus couvert des nuages bas et moyens,
// les nuages hauts comptant pour moitié (un voile de cirrus laisse passer le soleil).
export const SKY = {
  storm: { id: 'sky-storm', label: 'Averse orageuse possible' },
  rain2: { id: 'sky-rain2', label: 'Pluie' },
  rain: { id: 'sky-rain', label: 'Pluie faible' },
  fog: { id: 'sky-fog', label: 'Brouillard' },
  overcast: { id: 'sky-overcast', label: 'Couvert' },
  cloudy: { id: 'sky-cloudy', label: 'Nuageux' },
  cloudyN: { id: 'sky-cloudy-n', label: 'Nuageux' },
  few: { id: 'sky-few', label: 'Peu nuageux' },
  fewN: { id: 'sky-few-n', label: 'Peu nuageux' },
  clear: { id: 'sky-clear', label: 'Ciel dégagé' },
  clearN: { id: 'sky-clear-n', label: 'Nuit dégagée' },
};

export function skyKind({ clow, cmid, chigh, precip, cape, vis, night = false }) {
  const p = isNum(precip) ? precip : 0;
  if (p >= 0.5 && isNum(cape) && cape >= 800) return SKY.storm;
  if (p >= 1) return SKY.rain2;
  if (p >= 0.1) return SKY.rain;
  if (isNum(vis) && vis < 1000) return SKY.fog;
  const parts = [clow, cmid, isNum(chigh) ? chigh / 2 : null].filter(isNum);
  if (!parts.length) return null;
  const cover = Math.max(...parts);
  if (cover >= 85) return SKY.overcast;
  if (cover >= 50) return night ? SKY.cloudyN : SKY.cloudy;
  if (cover >= 20) return night ? SKY.fewN : SKY.few;
  return night ? SKY.clearN : SKY.clear;
}

function skyRow(md, cols) {
  let html = '<tr><th class="rh" scope="row">Ciel<small>aperçu</small></th>';
  for (const c of cols.list) {
    const k = at(md, c.t);
    const s = k != null ? skyKind({ clow: md.clow[k], cmid: md.cmid[k], chigh: md.chigh[k], precip: md.precip[k], cape: md.cape[k], vis: md.vis ? md.vis[k] : null, night: c.night }) : null;
    html += s
      ? `<td class="skyc${colCls(c)}"><svg class="skyi" viewBox="0 0 24 24" role="img" aria-label="${esc(s.label)}"><title>${esc(s.label)}</title><use href="#${s.id}"/></svg></td>`
      : `<td class="na${colCls(c)}">—</td>`;
  }
  return `${html}</tr>`;
}

function invText(inv, unit) {
  const f = (h) => (h <= 2 ? 'sol' : unit === 'ft' ? String(Math.round(h / 0.3048 / 100) * 100) : String(Math.round(h / 10) * 10));
  return `${f(inv.base)}–${f(inv.top)}`;
}

export function buildSkyTable(d, cols, st, modelKey) {
  const md = d.models[modelKey];
  const hu = st.height === 'ft' ? 'ft' : 'm';
  const rows = [
    { label: 'Nuages bas', sub: '%', get: (k) => md.clow[k], txt: (v) => String(Math.round(v)), cls: cloudCls },
    { label: 'Nuages moyens', sub: '%', get: (k) => md.cmid[k], txt: (v) => String(Math.round(v)), cls: cloudCls },
    { label: 'Nuages hauts', sub: '%', get: (k) => md.chigh[k], txt: (v) => String(Math.round(v)), cls: cloudCls },
    { label: 'Pluie', sub: 'mm sur l\'heure', get: (k) => md.precip[k], txt: (v) => (v < 0.05 ? '0' : fmtDec(v, 1)), cls: (v) => (v >= 0.1 ? 'rain' : '') },
    { label: 'Température', sub: '°C à 2 m', get: (k) => md.t2[k], txt: (v) => String(Math.round(v)), cls: () => '' },
    { label: 'Écart T − Td', sub: '°C (humidité)', get: (k) => (isNum(md.t2[k]) && isNum(md.td2[k]) ? md.t2[k] - md.td2[k] : null), txt: (v) => fmtDec(Math.max(0, v), 1), cls: (v) => (v <= 1 ? 'sp2' : v <= 2 ? 'sp1' : '') },
    { label: 'Base nuages', sub: `${hu} sol (estim.)`, get: (k) => (cloudBaseAt(md, k) || {}).base ?? null, txt: (v) => (v > 3000 ? (st.height === 'ft' ? '>9800' : '>3000') : fmtHeight(v, st.height).replace(/ (m|ft)$/, '')), cls: (v) => (v < 300 ? 'sp1' : '') },
    { label: 'Inversion', sub: `base–sommet (${hu})`, get: (k) => (md.temps[k] && md.temps[k].length >= 2 ? { inv: findInversion(md.temps[k]) } : null), txt: (o) => (o.inv ? invText(o.inv, st.height) : ''), cls: (o) => (o.inv ? 'inv' : '') },
    { label: 'CAPE', sub: 'J/kg (instabilité)', get: (k) => md.cape[k], txt: (v) => String(Math.round(v)), cls: (v) => (v >= 1000 ? 'sp2' : v >= 300 ? 'sp1' : '') },
  ];
  let html = headRow(cols, '');
  html += `<tbody>${skyRow(md, cols)}`;
  for (const r of rows) {
    html += `<tr><th class="rh" scope="row">${esc(r.label)}<small>${esc(r.sub)}</small></th>`;
    for (const c of cols.list) {
      const k = at(md, c.t);
      const v = k != null ? r.get(k) : null;
      const ok = v != null && (typeof v === 'object' || isNum(v));
      if (!ok) { html += `<td class="na${colCls(c)}">—</td>`; continue; }
      const cls = r.cls(v);
      html += `<td class="${cls}${colCls(c)}">${esc(r.txt(v))}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody>';
  return html;
}

// Fraîcheur des données
export function buildRuns(d, meta, fetchedAt, nowMs) {
  const fmt = (ms) => shortDateTime(zonedIso(ms, d.timezone, d.utcOffset));
  const items = [`<li><b>Téléchargé</b><span>${fetchedAt ? esc(fmt(fetchedAt)) : '—'}</span></li>`];
  for (const m of MODELS) {
    const ok = !!d.models[m.key];
    const r = meta ? meta[m.sources[0].meta] : null;
    let status;
    let detail;
    if (!ok) {
      status = '<em class="st bad">indisponible</em>';
      detail = esc(d.errors[m.key] || '');
    } else if (!r) {
      status = '<em class="st">?</em>';
      detail = 'heure de calcul inconnue';
    } else {
      const late = runIsLate(r, nowMs) === true;
      status = late ? '<em class="st warn">en retard</em>' : '<em class="st ok">à jour</em>';
      detail = `calcul du ${esc(fmt(r.init * 1000))}, publié ${esc(fmt(r.avail * 1000).replace(/^.* à /, 'à '))}`;
    }
    items.push(`<li><b>${esc(m.label)}</b><span>${detail}</span>${status}</li>`);
  }
  return items.join('');
}

// Légende de l'échelle de vent dans l'unité choisie
export function buildScale(unit) {
  const edges = [0, ...WIND_STEPS];
  return edges.map((lo, i) => {
    const hi = edges[i + 1];
    const a = Math.round(speedFromKmh(lo, unit));
    const txt = hi == null ? `≥ ${a}` : `${a}–${Math.round(speedFromKmh(hi, unit))}`;
    return `<span class="chip w${i}">${txt}</span>`;
  }).join('');
}
