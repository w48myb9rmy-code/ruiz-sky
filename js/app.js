// RUIZ SKY — contrôleur de l'application (lot 1)
import { APP_NAME, APP_VERSION, MODELS, MODEL_ORDER_FOR_PROFILE, STALE_HOURS, REFRESH_MIN } from './config.js';
import * as store from './store.js';
import { fetchRaw, fetchMeta, parseAll, searchPlaces, parseCoords } from './meteo.js';
import { interpolateProfile } from './wind.js';
import { fmtSpeed, speedLabel, cardinal } from './units.js';
import { isNum, esc, $, dayLabel, shortDateTime, zonedIso } from './util.js';
import {
  buildColumns, buildSurfaceTable, buildProfileTable, buildSkyTable, buildRuns, buildScale,
  sunLine, localNowIso, labelOf, modelByKey,
} from './ui.js';

const DEFAULTS = { speed: 'kmh', height: 'm', hours: 'aero', theme: 'auto', model: 'arome' };

const S = {
  settings: { ...DEFAULTS, ...store.load('settings', {}) },
  favs: store.load('favs', []),
  loc: store.load('loc', null),
  raw: null,
  meta: null,
  data: null,
  fetchedAt: 0,
  day: 0,
  loading: false,
  offline: false,
  lastError: null,
  hadController: false,
};

// ---------------------------------------------------------------- affichage
function applyTheme() {
  const t = S.settings.theme;
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

function banner(kind, html) {
  const b = $('#banner');
  if (!kind) { b.hidden = true; b.innerHTML = ''; return; }
  b.className = `banner ${kind}`;
  b.innerHTML = html;
  b.hidden = false;
}

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2800);
}

const fmtWhen = (ms) => shortDateTime(zonedIso(ms, (S.data && S.data.timezone) || 'Europe/Paris', (S.data && S.data.utcOffset) || 0));

function renderLoc() {
  $('#locName').textContent = S.loc ? S.loc.name : 'Choisir un lieu';
  const parts = [];
  const el = S.data && isNum(S.data.elevation) ? S.data.elevation : S.loc && S.loc.elev;
  if (S.loc && isNum(el)) parts.push(`sol à ${Math.round(el)} m`);
  if (S.loc && S.loc.sub) parts.push(S.loc.sub);
  $('#locSub').textContent = parts.join(' · ');
}

function renderStatus() {
  if (!S.loc) { banner(null); return; }
  const age = S.fetchedAt ? (Date.now() - S.fetchedAt) / 3600e3 : Infinity;
  const when = S.fetchedAt ? fmtWhen(S.fetchedAt) : '';
  const tooOld = age > STALE_HOURS;
  if (S.loading && !S.data) { banner('info', 'Téléchargement des prévisions…'); return; }
  if (S.offline || S.lastError) {
    const why = S.offline ? 'Pas de réseau.' : `Serveur météo injoignable (${esc(S.lastError)}).`;
    if (S.data) {
      banner(tooOld ? 'bad' : 'warn', `${why} Affichage de la prévision téléchargée le ${esc(when)}.${tooOld ? ' <b>Trop ancienne pour décider.</b>' : ''}`);
    } else {
      banner('bad', `${why} Aucune prévision en mémoire pour ce lieu.`);
    }
    return;
  }
  if (S.data && tooOld) { banner('bad', `Prévision du ${esc(when)} : <b>trop ancienne pour décider.</b> Actualise.`); return; }
  const errs = S.data ? Object.entries(S.data.errors) : [];
  if (errs.length) {
    banner('warn', `Indisponible pour l'instant : ${errs.map(([k, v]) => `${esc(labelOf(k))} (${esc(v)})`).join(', ')}.`);
    return;
  }
  banner(null);
}

function renderAll() {
  renderLoc();
  renderStatus();
  const has = !!(S.data && S.data.times.length);
  $('#onboarding').hidden = !!S.loc;
  $('#forecast').hidden = !S.loc || !has;
  if (!has) return;
  if (S.day >= S.data.dates.length) S.day = 0;
  if (!S.data.models[S.settings.model]) {
    const alt = MODEL_ORDER_FOR_PROFILE.find((k) => S.data.models[k]);
    if (alt) S.settings.model = alt;
  }
  renderDayTabs();
  renderModelTabs();
  renderTables();
  $('#runs').innerHTML = buildRuns(S.data, S.meta, S.fetchedAt, Date.now());
  $('#scale').innerHTML = buildScale(S.settings.speed);
  $('#scaleUnit').textContent = speedLabel(S.settings.speed);
}

function renderDayTabs() {
  const today = localNowIso(S.data).slice(0, 10);
  $('#dayTabs').innerHTML = S.data.dates.map((d, i) => `<button type="button" role="tab" aria-selected="${i === S.day}" data-day="${i}">${esc(dayLabel(d.date, today))}</button>`).join('');
}

function renderModelTabs() {
  $('#modelTabs').innerHTML = MODELS.map((m) => {
    const ok = !!S.data.models[m.key];
    return `<button type="button" role="tab" aria-selected="${S.settings.model === m.key}" data-model="${m.key}"${ok ? '' : ' disabled'}>${esc(m.label)}</button>`;
  }).join('');
  const m = modelByKey(S.settings.model);
  $('#modelNote').textContent = m ? `${m.label} · ${m.org} · maille ${m.res}${m.key === 'aromehd' ? ' · vent calculé jusqu’à 100 m' : ''}${m.key === 'ecmwf' ? ' · au-dessus de 100 m : grille de 25 km' : ''}` : '';
}

function renderTables() {
  const d = S.data;
  const date = d.dates[S.day];
  const cols = buildColumns(d, date, S.settings, localNowIso(d));
  $('#sunLine').innerHTML = sunLine(cols);
  $('#surfaceTable').innerHTML = buildSurfaceTable(d, cols, S.settings);
  $('#profileTable').innerHTML = buildProfileTable(d, cols, S.settings, S.settings.model);
  $('#skyTable').innerHTML = buildSkyTable(d, cols, S.settings, S.settings.model);
  hideInfo();
  requestAnimationFrame(scrollToNow);
}

// Fait défiler les tableaux pour montrer l'heure actuelle (ou le début de journée)
function scrollToNow() {
  document.querySelectorAll('#forecast .scroll').forEach((box) => {
    const now = box.querySelector('thead th.now');
    const head = box.querySelector('thead th.rh');
    if (now && head) box.scrollLeft = Math.max(0, now.offsetLeft - head.offsetWidth - 46);
    else box.scrollLeft = 0;
  });
}

// ------------------------------------------------------- détail d'une case
function hideInfo() {
  $('#cellInfo').hidden = true;
  document.querySelectorAll('td.sel').forEach((x) => x.classList.remove('sel'));
}

function heightText(hm) {
  if (hm <= 10.5) return 'au sol (10 m)';
  if (S.settings.height === 'ft') return `${Math.round(hm / 0.3048)} ft sol`;
  return `${Math.round(hm)} m sol`;
}

function describe(x) {
  const d = S.data;
  const [kind, a, b, c] = x.split('|');
  const u = S.settings.speed;
  const sp = (v) => `${fmtSpeed(v, u)} ${speedLabel(u)}`;
  const today = localNowIso(d).slice(0, 10);
  const when = (t) => `${dayLabel(t.slice(0, 10), today)} à ${Number(t.slice(11, 13))} h`;
  const windTxt = (speed, dir) => (speed < 1 ? 'vent calme' : `vent du ${cardinal(dir)} (${Math.round(dir)}°), ${sp(speed)}`);

  if (kind === 's' || kind === 'g') {
    const md = d.models[a];
    const k = md ? md.idx.get(b) : undefined;
    if (k == null) return null;
    const lines = [`<b>${esc(labelOf(a))}</b> · ${esc(when(b))}`];
    if (isNum(md.w10[k]) && isNum(md.d10[k])) lines.push(`À 10 m : ${windTxt(md.w10[k], md.d10[k])}`);
    if (isNum(md.gust[k])) lines.push(`Rafales : ${sp(md.gust[k])} <small>(${esc(modelByKey(a).gust)})</small>`);
    return lines.join('<br>');
  }
  if (kind === 'p') {
    const md = d.models[a];
    const k = md ? md.idx.get(b) : undefined;
    const hm = Number(c);
    if (k == null) return null;
    const r = interpolateProfile(md.levels[k], hm);
    const head = `<b>${esc(labelOf(a))}</b> · ${esc(when(b))} · ${esc(heightText(hm))}`;
    if (!r) return `${head}<br>Pas de donnée à cette hauteur pour ce modèle.`;
    const how = r.exact
      ? `Valeur calculée par le modèle${r.level.p ? ` (niveau ${r.level.p} hPa)` : ''}.`
      : `Interpolé entre ${Math.round(r.below.h)} m et ${Math.round(r.above.h)} m sol, les deux niveaux calculés les plus proches.`;
    return `${head}<br>${windTxt(r.speed, r.dir)}<br><small>${how}</small>`;
  }
  if (kind === 'x' || kind === 'e') {
    const rows = MODELS.map((m) => {
      const md = d.models[m.key];
      const k = md ? md.idx.get(a) : undefined;
      if (k == null || !isNum(md.w10[k])) return null;
      return `${esc(m.label)} : ${fmtSpeed(md.w10[k], u)} · rafales ${isNum(md.gust[k]) ? fmtSpeed(md.gust[k], u) : '—'}`;
    }).filter(Boolean);
    const title = kind === 'x' ? 'Le plus fort des modèles' : 'Écart de rafales entre modèles';
    return `<b>${title}</b> · ${esc(when(a))}<br>${rows.join('<br>')}<br><small>Vent moyen · rafales, en ${speedLabel(u)}. ECMWF : rafales = max sur 3 h.</small>`;
  }
  return null;
}

function onGridTap(e) {
  const td = e.target.closest('td[data-x]');
  if (!td) return;
  const msg = describe(td.dataset.x);
  if (!msg) return;
  document.querySelectorAll('td.sel').forEach((x) => x.classList.remove('sel'));
  td.classList.add('sel');
  const box = $('#cellInfo');
  box.innerHTML = `${msg}<button type="button" class="infoclose" aria-label="Fermer">×</button>`;
  box.hidden = false;
}

// ------------------------------------------------------------- données
function setRefreshing(on) {
  $('#btnRefresh').classList.toggle('spin', on);
  $('#btnRefresh').disabled = on;
}

async function refresh({ manual = false } = {}) {
  if (!S.loc || S.loading) return;
  if (!navigator.onLine) {
    S.offline = true;
    renderStatus();
    if (manual) toast('Pas de réseau');
    return;
  }
  S.loading = true;
  S.offline = false;
  setRefreshing(true);
  renderStatus();
  const loc = S.loc;
  try {
    const [raw, meta] = await Promise.all([fetchRaw(loc), fetchMeta().catch(() => null)]);
    if (loc !== S.loc) return; // lieu changé entre-temps
    const okCount = Object.values(raw).filter((r) => r.ok).length;
    if (!okCount) {
      const e = Object.values(raw).find((r) => r.error);
      S.lastError = e ? e.error : 'aucune donnée';
      S.offline = S.lastError === 'réseau indisponible';
    } else {
      S.raw = raw;
      S.meta = meta;
      S.fetchedAt = Date.now();
      S.lastError = null;
      S.data = parseAll(raw);
      if (!store.saveForecast(loc, raw, meta, S.fetchedAt)) toast('Mémoire pleine : prévision non gardée hors ligne');
      if (manual) toast('Prévisions à jour');
    }
  } catch (e) {
    S.lastError = String((e && e.message) || e);
  } finally {
    S.loading = false;
    setRefreshing(false);
    renderAll();
  }
}

function loadCachedThenRefresh() {
  S.data = null; S.raw = null; S.meta = null; S.fetchedAt = 0; S.lastError = null;
  const c = S.loc ? store.loadForecast(S.loc) : null;
  if (c && c.raw) {
    S.raw = c.raw;
    S.meta = c.meta || null;
    S.fetchedAt = c.fetchedAt || 0;
    try { S.data = parseAll(S.raw); } catch (e) { S.data = null; }
  }
  renderAll();
  refresh();
}

function setLocation(loc) {
  S.loc = { name: loc.name, sub: loc.sub || '', lat: +loc.lat, lon: +loc.lon, elev: isNum(loc.elev) ? loc.elev : null };
  store.save('loc', S.loc);
  S.day = 0;
  closeSheets();
  loadCachedThenRefresh();
  window.scrollTo(0, 0);
}

// --------------------------------------------------------------- feuilles
let lastFocus = null;
function openSheet(sel) {
  lastFocus = document.activeElement;
  $('#backdrop').hidden = false;
  const s = $(sel);
  s.hidden = false;
  s.querySelector('[data-close]').focus();
  if (sel === '#sheetPlaces') renderPlaces();
  if (sel === '#sheetSettings') renderSettings();
}

function closeSheets() {
  $('#backdrop').hidden = true;
  document.querySelectorAll('.sheet').forEach((s) => { s.hidden = true; });
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

// Lieux
const coordsText = (p) => `${(+p.lat).toFixed(4)}, ${(+p.lon).toFixed(4)}`;

function renderPlaces() {
  $('#spSaveName').value = S.loc ? S.loc.name : '';
  $('#spSaveRow').hidden = !S.loc;
  const ul = $('#spFavs');
  if (!S.favs.length) {
    ul.innerHTML = '<li class="empty">Aucun terrain enregistré. Choisis un lieu, puis enregistre-le ici.</li>';
    return;
  }
  ul.innerHTML = S.favs.map((f, i) => `<li class="fav"><button type="button" class="pick" data-fav="${i}"><span>${esc(f.name)}<small>${esc(f.sub || coordsText(f))}</small></span></button><button type="button" class="del" data-del="${i}" aria-label="Supprimer ${esc(f.name)}"><svg class="ic"><use href="#i-trash"/></svg></button></li>`).join('');
}

let searchTimer = null;
let searchSeq = 0;
function onSearchInput() {
  clearTimeout(searchTimer);
  const q = $('#spInput').value.trim();
  const ul = $('#spResults');
  const co = parseCoords(q);
  if (co) {
    ul.innerHTML = `<li><button type="button" class="pick" data-co="${co.lat},${co.lon}"><span>Utiliser ces coordonnées<small>${esc(coordsText(co))}</small></span></button></li>`;
    return;
  }
  if (q.length < 2) { ul.innerHTML = ''; return; }
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    ul.innerHTML = '<li class="empty">Recherche…</li>';
    try {
      const res = await searchPlaces(q);
      if (seq !== searchSeq) return;
      S.lastResults = res;
      ul.innerHTML = res.length
        ? res.map((r, i) => `<li><button type="button" class="pick" data-res="${i}"><span>${esc(r.name)}<small>${esc(r.sub)}${isNum(r.elev) ? ` · ${Math.round(r.elev)} m` : ''}</small></span></button></li>`).join('')
        : '<li class="empty">Aucun résultat. Essaie une autre orthographe ou des coordonnées.</li>';
    } catch (e) {
      if (seq === searchSeq) ul.innerHTML = '<li class="empty">Recherche impossible (réseau ?).</li>';
    }
  }, 350);
}

function useGps() {
  if (!('geolocation' in navigator)) { toast('Localisation non disponible sur cet appareil'); return; }
  toast('Recherche de ta position…');
  navigator.geolocation.getCurrentPosition((pos) => {
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    setLocation({ name: 'Ma position', sub: `${lat.toFixed(4)}, ${lon.toFixed(4)} (± ${Math.round(accuracy)} m)`, lat, lon });
  }, (err) => {
    if (err.code === 1) toast('Localisation refusée : autorise-la dans les réglages de l’iPhone');
    else toast('Position introuvable, réessaie à découvert');
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
}

function saveFavorite() {
  if (!S.loc) return;
  const name = $('#spSaveName').value.trim() || S.loc.name;
  const near = (f) => Math.abs(f.lat - S.loc.lat) < 0.0005 && Math.abs(f.lon - S.loc.lon) < 0.0005;
  const existing = S.favs.find(near);
  if (existing) existing.name = name;
  else S.favs.push({ name, sub: S.loc.sub && S.loc.name !== 'Ma position' ? S.loc.sub : coordsText(S.loc), lat: S.loc.lat, lon: S.loc.lon });
  store.save('favs', S.favs);
  S.loc.name = name;
  store.save('loc', S.loc);
  renderPlaces();
  renderLoc();
  toast(existing ? 'Terrain renommé' : 'Terrain enregistré');
}

function onPlacesClick(e) {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.fav != null) { setLocation(S.favs[Number(btn.dataset.fav)]); return; }
  if (btn.dataset.res != null) { const r = S.lastResults[Number(btn.dataset.res)]; setLocation(r); return; }
  if (btn.dataset.co) {
    const [lat, lon] = btn.dataset.co.split(',').map(Number);
    setLocation({ name: 'Point choisi', sub: coordsText({ lat, lon }), lat, lon });
    return;
  }
  if (btn.dataset.del != null) {
    const i = Number(btn.dataset.del);
    if (btn.classList.contains('confirm')) {
      S.favs.splice(i, 1);
      store.save('favs', S.favs);
      renderPlaces();
      toast('Terrain supprimé');
    } else {
      btn.classList.add('confirm');
      btn.setAttribute('aria-label', 'Toucher encore pour supprimer');
      setTimeout(() => btn.classList.remove('confirm'), 3000);
    }
  }
}

// Réglages
function renderSettings() {
  for (const name of ['speed', 'height', 'hours', 'theme']) {
    document.querySelectorAll(`input[name="${name}"]`).forEach((inp) => { inp.checked = inp.value === S.settings[name]; });
  }
  $('#ssVersion').textContent = `v${APP_VERSION}`;
}

function onSettingChange(e) {
  const inp = e.target;
  if (!inp.name || !(inp.name in DEFAULTS)) return;
  S.settings[inp.name] = inp.value;
  store.save('settings', S.settings);
  applyTheme();
  renderAll();
}

function clearData(btn) {
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm');
    btn.textContent = 'Toucher encore pour tout effacer';
    setTimeout(() => { btn.classList.remove('confirm'); btn.textContent = 'Effacer mes données'; }, 4000);
    return;
  }
  store.clearAll();
  S.settings = { ...DEFAULTS };
  S.favs = [];
  S.loc = null;
  S.data = null;
  S.raw = null;
  applyTheme();
  closeSheets();
  renderAll();
  toast('Données effacées');
}

// ------------------------------------------------------- service worker
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  S.hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (S.hadController) $('#updateBar').hidden = false;
    S.hadController = true;
  });
}

// ------------------------------------------------------------- démarrage
function bind() {
  $('#btnPlaces').addEventListener('click', () => openSheet('#sheetPlaces'));
  $('#obSearch').addEventListener('click', () => openSheet('#sheetPlaces'));
  $('#obGps').addEventListener('click', useGps);
  $('#spGps').addEventListener('click', useGps);
  $('#btnSettings').addEventListener('click', () => openSheet('#sheetSettings'));
  $('#btnRefresh').addEventListener('click', () => refresh({ manual: true }));
  $('#backdrop').addEventListener('click', closeSheets);
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheets));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSheets(); hideInfo(); } });
  $('#spInput').addEventListener('input', onSearchInput);
  $('#spInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onSearchInput(); } });
  $('#sheetPlaces').addEventListener('click', onPlacesClick);
  $('#spSave').addEventListener('click', saveFavorite);
  $('#sheetSettings').addEventListener('change', onSettingChange);
  $('#ssClear').addEventListener('click', (e) => clearData(e.currentTarget));
  $('#dayTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-day]');
    if (!b) return;
    S.day = Number(b.dataset.day);
    renderDayTabs();
    renderTables();
  });
  $('#modelTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-model]');
    if (!b || b.disabled) return;
    S.settings.model = b.dataset.model;
    store.save('settings', S.settings);
    renderModelTabs();
    renderTables();
  });
  ['#surfaceTable', '#profileTable'].forEach((sel) => $(sel).addEventListener('click', onGridTap));
  $('#cellInfo').addEventListener('click', (e) => { if (e.target.closest('.infoclose')) hideInfo(); });
  $('#updateBtn').addEventListener('click', () => window.location.reload());
  window.addEventListener('online', () => { S.offline = false; refresh(); });
  window.addEventListener('offline', () => { S.offline = true; renderStatus(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !S.loc) return;
    const ageMin = S.fetchedAt ? (Date.now() - S.fetchedAt) / 60000 : Infinity;
    if (ageMin > REFRESH_MIN) refresh();
    else if (S.data) renderAll(); // met à jour la colonne "maintenant"
  });
}

function init() {
  applyTheme();
  $('#version').textContent = `${APP_NAME} v${APP_VERSION}`;
  bind();
  registerSW();
  if (S.loc) loadCachedThenRefresh();
  else renderAll();
}

init();
