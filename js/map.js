// RUIZ SKY — carte (lot 4)
// Fond IGN ou OpenStreetMap ; vent AROME par hauteur, chargé tout seul pour la partie visible, avec
// d'autant plus de points que l'on zoome (jusqu'à la maille du modèle) ; radar de pluie ; satellite ;
// balises et aérodromes ; terrain, axe et favoris.
// Tout ce que la carte montre vient d'un seul modèle (AROME) : le verdict du terrain,
// calculé avec cinq modèles et les scénarios d'ensemble, reste la référence.
import { map as createLeaflet, tileLayer, layerGroup, marker, divIcon, polyline, polygon, popup, canvas } from '../vendor/leaflet/leaflet.js';
import { MAP, SAT, AERO_MARGIN_MIN, WIND_STEPS, AIR, MODELS } from './config.js';
import { access as airAccess, limitAmslFt, isSurface } from './airspace.js';
import { airStackHtml, zoneStyle } from './airui.js';
import { createNavLayer } from './navmap.js';
import { createFlight } from './flightui.js';
import {
  lattice, chooseLattice, latticePoints, expandBounds, spacingKm, spacingText, fieldWeight, buildFieldUrl, parseFieldBatch,
  windAt, surfaceAt, hasWindAt, recordTimes, nearestRecord, limitLevel, serializeRecords, restoreRecords,
} from './grid.js';
import * as store from './store.js';
import { getJson, friendlyError } from './meteo.js';
import { mapWait, limitState } from './quota.js';
import { distanceKm } from './obs.js';
import { satLatestTime } from './obsui.js';
import { arrow, VERDICT_SYM, VERDICT_NAME } from './ui.js';
import { fmtSpeed, speedLabel, speedFromKmh, cardinal, windFrom, windDeg } from './units.js';
import { windClass, interpolateProfile } from './wind.js';
import { aeroWindow, minutesOf } from './sun.js';
import { isNum, esc, $, dayLabel, shortDateTime, zonedIso, fmtDec, nextHourLabel, icon, fr, frHtml, ageText } from './util.js';

const DATA_CACHE = 'ruizsky-data';
const FIELD_KEY = './__vents-carte-3.json';
// Anciens fichiers à effacer : grille fixe (avant v1.3.0), vents demandés sans « maille exacte » (avant v1.6.2)
const OLD_FIELD_KEYS = ['./__grille-carte.json', './__vents-carte-2.json'];
const FRANCE = { lat: 46.6, lon: 2.4, zoom: 5 };
const RADAR_OPACITY = 0.7;
const LOW_MAP = 360; // hauteur en px d'une carte « basse » : même seuil que « @container carte » dans css/app.css
const BASES = ['plan', 'photo', 'osm'];

let ctx = null; // accès à l'appli : state(), setLocation(), saveSettings(), toast()

const M = {
  map: null,
  base: null,
  baseKey: null,
  windLayer: null,
  stationLayer: null,
  terrainLayer: null,
  zoneLayer: null,
  airportLayer: null,
  zoneRenderer: null,
  zoneCache: new Map(),
  radarLayer: null,
  satLayer: null,
  // Vents : points chargés (clé → point), du moins récemment utilisé au plus récent
  recs: new Map(),
  times: [], // heures où le vent est calculé
  tz: null,
  off: 0,
  hdEnd: '', // dernière heure calculée par AROME HD (il s'arrête plus tôt qu'AROME)
  view: null, // maille et pas affichés : { key, si, sj }
  loading: false,
  error: null,
  errorAt: 0,
  waitUntil: 0,
  timer: null,
  storeTimer: null,
  restored: false,
  gen: 0,
  full: false, // carte en plein écran
  fsApi: false, // plein écran du navigateur demandé (Android, ordinateur)
  t: null,
  radar: { host: '', frames: [], at: 0, error: null, anim: null },
  sat: { id: null, time: null, at: 0 },
  visible: false,
  pending: null,
  mode: 'meteo', // 'meteo', 'nav' ou 'vol'
  nav: null,
  flight: null,
};

// ------------------------------------------------------------- outils
const S = () => ctx.state();
const unit = () => S().settings.speed;
const heights = () => MAP.heights[S().settings.height === 'ft' ? 'ft' : 'm'];
const layersOn = () => ({ wind: true, radar: false, sat: false, stations: true, zones: true, airports: true, ...(S().settings.mapLayers || {}) });
const hIdx = () => Math.min(Math.max(Number(S().settings.mapH) || 0, 0), heights().length - 1);
const pad3 = (a) => String(Math.round(((a % 360) + 360) % 360)).padStart(3, '0');
const tzOf = () => M.tz || (S().data && S().data.timezone) || 'Europe/Paris';
const offOf = () => (M.tz ? M.off : (S().data && S().data.utcOffset) || 0);
const localHHMM = (ms) => zonedIso(ms, tzOf(), offOf()).slice(11, 16);
const ageMin = (ms) => Math.max(0, Math.round((Date.now() - ms) / 60000));
const coordsText = (lat, lon) => `${(+lat).toFixed(4)}, ${(+lon).toFixed(4)}`;


// ------------------------------------------------------------- mise en route
export function createMap(context) {
  ctx = context;
  bindControls();
  return { show, hide, onLocation, onData, reset, get flying() { return !!(M.flight && M.flight.flying); } };
}

function initLeaflet() {
  const st = S();
  const c = st.loc ? [st.loc.lat, st.loc.lon] : [FRANCE.lat, FRANCE.lon];
  store.remove('mapUse'); // ancien compte de la carte (avant la v1.4.1) : remplacé par quota.js
  M.map = createLeaflet('mapCanvas', {
    zoomControl: false,
    center: c,
    zoom: st.loc ? MAP.zoom : FRANCE.zoom,
    minZoom: 5,
    maxZoom: 18,
    tapTolerance: 15,
    // Pas de zoom au double toucher : zoom à deux doigts ou avec les boutons + et −
    doubleClickZoom: false,
  });
  M.map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  M.zoneRenderer = canvas({ padding: 0.3 });
  M.zoneLayer = layerGroup().addTo(M.map);
  M.airportLayer = layerGroup().addTo(M.map);
  M.windLayer = layerGroup().addTo(M.map);
  M.stationLayer = layerGroup().addTo(M.map);
  M.terrainLayer = layerGroup().addTo(M.map);
  setBase(st.settings.mapBase || 'plan');
  // Après chaque geste : les points déjà chargés s'affichent tout de suite, les autres se chargent
  // quand la carte ne bouge plus
  M.map.on('moveend', () => {
    renderWind();
    renderZones();
    renderAirports();
    renderInfo();
    renderMsg();
    scheduleField();
  });
  M.map.on('click', onMapClick);
  // Bulles : la carte revient là où elle était quand on referme une bulle qui l'avait décalée,
  // sauf si on l'a déplacée ou zoomée entre-temps
  // (la bulle ouverte est suivie par ces évènements : son élément reste un instant à l'écran le temps de s'effacer)
  // Classe « bulle » : sur une carte basse, les couches et les boutons s'effacent le temps de la lecture (css/app.css)
  const wrap = $('.mapwrap');
  M.map.on('popupopen', (e) => { M.openPop = e.popup; wrap.classList.add('bulle'); });
  M.map.on('popupclose', (e) => { if (M.openPop === e.popup) { M.openPop = null; wrap.classList.remove('bulle'); } onPopupClose(); });
  M.map.on('dragstart zoomstart', () => { M.popView = null; });
  // La carte change de hauteur quand le panneau du bas change (heures, informations) : Leaflet doit le
  // savoir, sinon la partie « visible » qu'il calcule déborde de l'écran (et on chargerait des points cachés)
  if (window.ResizeObserver) {
    let rt = null;
    new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => { if (M.map && M.visible) M.map.invalidateSize({ pan: false }); }, 100);
    }).observe($('#mapCanvas'));
  }
  M.nav = createNavLayer({ map: M.map, ctx, getTime: () => M.t, winds: navWinds, openPopup });
  M.flight = createFlight({ map: M.map, ctx, winds: navWinds });
}

// Vents candidats pour une branche de navigation (ou le retour au terrain en vol) : point AROME de la
// carte le plus proche (s'il est chargé) et les cinq modèles du terrain, à la hauteur de croisière.
// L'instant du vol tombe entre deux heures de prévision : on prend l'heure en cours ET la suivante,
// et le calcul retient le pire (un vent qui forcit dans l'heure n'est pas vu trop tard).
function navWinds(lat, lon, iso, h) {
  const out = [];
  const d = S().data;
  const next = nextHourLabel(iso, tzOf(), offOf());
  for (const t of [iso, next]) {
    if (!t) continue;
    const tag = t === iso ? '' : `, prévu ${Number(t.slice(11, 13))} h`;
    const n = nearestRecord(M.recs.values(), lat, lon, (r) => r.lattice === 'arome' && hasWindAt(r, t));
    if (n && n.km <= 3) {
      const w = windAt(n.rec, t, h);
      if (w) out.push({ speed: w.speed, dir: w.dir, src: `AROME, carte${tag}` });
    }
    if (!d) continue;
    for (const m of MODELS) {
      const md = d.models[m.key];
      const k = md ? md.idx.get(t) : undefined;
      if (k == null) continue;
      const r = interpolateProfile(md.levels[k], h);
      if (r) out.push({ speed: r.speed, dir: r.dir, src: `${m.label}${tag}` });
    }
  }
  return out;
}

async function show(mode = 'meteo') {
  M.visible = true;
  if (!M.map) initLeaflet();
  const was = M.mode;
  M.mode = mode === 'nav' || mode === 'vol' ? mode : 'meteo';
  if (M.mode !== was) closeInfo(); // la bulle d'un onglet ne reste pas ouverte dans l'autre
  if (M.mode === 'vol') setFull(false); // en vol, le panneau (vitesse, retour, carburant) reste toujours visible
  $('#mapView').classList.toggle('nav', M.mode === 'nav');
  $('#mapView').classList.toggle('vol', M.mode === 'vol');
  M.nav.setActive(M.mode === 'nav');
  M.flight.setActive(M.mode === 'vol');
  M.map.invalidateSize();
  renderControls();
  renderTerrain();
  renderStations();
  renderZones();
  renderAirports();
  renderLegend();
  if (!M.restored) await restoreField(); // les derniers vents gardés s'affichent pendant le chargement
  renderAll();
  const on = layersOn();
  if (on.radar) showRadar();
  if (on.sat) showSat();
  applyPending();
}

function hide() {
  setFull(false);
  M.visible = false;
  stopRadarAnim();
  if (M.flight) M.flight.setActive(false); // le vol continue d'enregistrer s'il est en cours
}

// Nouveau terrain choisi dans l'appli
function onLocation() {
  if (!M.map) return;
  const st = S();
  closeInfo();
  renderTerrain();
  renderStations();
  if (!st.loc) return;
  M.pending = { lat: st.loc.lat, lon: st.loc.lon };
  if (M.visible) applyPending(); // sinon : à la prochaine ouverture de la carte
}

// ------------------------------------------------------------- plein écran
// La carte prend tout l'écran : en-tête et onglets masqués. Restent les couches, les hauteurs, les
// boutons de la carte et une bande réduite avec le jour, l'heure et l'état du terrain. La carte ne
// bouge pas pendant le passage : ce qui était sous le doigt reste au même endroit de l'écran.
function setFull(want) {
  const on = !!want && M.mode !== 'vol';
  if (on === M.full) return;
  const el = $('#mapCanvas');
  const before = el.getBoundingClientRect();
  M.full = on;
  document.body.classList.toggle('mapfull', on);
  const b = $('#mapFull');
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? 'Quitter le plein écran' : 'Carte en plein écran');
  b.querySelector('use').setAttribute('href', on ? '#i-shrink' : '#i-expand');
  if (!on) ctx.measure(); // en-tête et onglets de retour : nouvelles mesures (l'écran a pu tourner)
  if (M.map && M.visible) {
    M.map.invalidateSize({ pan: false });
    const after = el.getBoundingClientRect();
    const dx = Math.round(after.left - before.left);
    const dy = Math.round(after.top - before.top);
    if (dx || dy) M.map.panBy([dx, dy], { animate: false });
  }
  // Navigateurs qui savent masquer leurs propres barres (Android, ordinateur). Sur iPhone, l'appli
  // installée sur l'écran d'accueil occupe déjà tout l'écran.
  try {
    if (on && document.fullscreenEnabled && !document.fullscreenElement && document.documentElement.requestFullscreen) {
      M.fsApi = true;
      document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => { M.fsApi = false; });
    } else if (!on && M.fsApi) {
      M.fsApi = false;
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    }
  } catch (e) {
    M.fsApi = false;
  }
}

// Recentre la carte sur le nouveau terrain ; les vents de la vue se chargent ensuite
function applyPending() {
  const c = M.pending;
  M.pending = null;
  if (c) M.map.setView([c.lat, c.lon], Math.max(M.map.getZoom(), MAP.zoom));
  scheduleField(0);
}

// Prévision du terrain mise à jour (verdicts, mesures, lever / coucher du soleil),
// ou réglages changés (unités, hauteurs, limites, heures affichées)
function onData() {
  if (!M.map) return;
  renderLegend();
  renderTerrain();
  renderStations();
  renderZones();
  renderAirports();
  if (M.times.length) pickTime();
  renderAll();
  if (M.nav) M.nav.refresh();
  if (M.flight) M.flight.refresh();
  if (!M.visible) return;
  // Carte ouverte depuis longtemps : vents (points de plus de 30 min), radar et satellite remis à jour
  scheduleField(0);
  const on = layersOn();
  if (on.radar && !M.radar.anim && Date.now() - M.radar.at > 5 * 60e3) showRadar();
  if (on.sat && Date.now() - M.sat.at > 5 * 60e3) showSat();
}

// « Effacer mes données »
function reset() {
  M.gen += 1; // un chargement en cours sera ignoré
  M.recs.clear();
  M.times = [];
  M.tz = null;
  M.off = 0;
  M.hdEnd = '';
  M.view = null;
  M.loading = false;
  M.error = null;
  M.errorAt = 0;
  M.waitUntil = 0;
  M.t = null;
  M.pending = null;
  clearTimeout(M.timer);
  clearTimeout(M.storeTimer);
  caches.open(DATA_CACHE).then((c) => c.delete(FIELD_KEY)).catch(() => {});
  if (!M.map) return;
  closeInfo();
  M.map.setView([FRANCE.lat, FRANCE.lon], FRANCE.zoom);
  onData();
  if (M.nav) M.nav.refresh();
}

// ------------------------------------------------------------- fond de carte
function setBase(key) {
  const k = MAP.tiles[key] ? key : 'plan';
  const def = MAP.tiles[k];
  if (M.base) M.map.removeLayer(M.base);
  // className : sert seulement au style (fond assombri en thème sombre, voir css/app.css)
  M.base = tileLayer(def.url, { maxNativeZoom: def.maxNativeZoom, maxZoom: 19, attribution: def.attribution, zIndex: 1, className: `base base-${k}` }).addTo(M.map);
  M.baseKey = k;
  $('#mapBase').setAttribute('aria-label', `Changer le fond de carte (actuel : ${def.label})`);
}

// ------------------------------------------------------------- vents de la carte
// Chargés tout seuls pour la partie visible (avec une marge), par lots, quand la carte ne bouge plus.
// Un point déjà chargé et assez frais n'est pas redemandé (AROME ne sort une nouvelle prévision que
// toutes les 3 heures). La carte ne se sert au serveur gratuit d'Open-Meteo que s'il reste de la marge
// (quota.js) : la prévision du terrain passe toujours d'abord ; sinon la carte attend son tour.
const isFresh = (r) => Date.now() - r.at < MAP.field.freshMin * 60e3;
const hhmmOf = (ms) => { const d = new Date(ms); return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`; };

function boundsOf(f = 0) {
  const b = M.map.getBounds();
  return expandBounds({ south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() }, f);
}

// Maille et pas à montrer à ce zoom, pour la hauteur et l'heure choisies. null : zoom trop large.
function currentView() {
  if (!M.map) return null;
  const c = M.map.getCenter();
  const hdOk = !M.t || !M.hdEnd || M.t <= M.hdEnd;
  const v = chooseLattice(M.map.getZoom(), c.lat, heights()[hIdx()].m, { hdOk });
  if (!v) return null;
  // Très grand écran : plus de points que le maximum → plus espacés
  const lp = latticePoints(v.key, v.si, v.sj, boundsOf(MAP.field.margin));
  return { key: v.key, si: lp.si, sj: lp.sj };
}

function remember(recs) {
  for (const r of recs) { M.recs.delete(r.key); M.recs.set(r.key, r); }
  // Mémoire limitée : on oublie les points les moins récemment chargés
  while (M.recs.size > MAP.field.keep) M.recs.delete(M.recs.keys().next().value);
  const all = [...M.recs.values()];
  const arome = all.filter((r) => r.lattice === 'arome');
  M.times = recordTimes(arome.length ? arome : all);
  const hd = recordTimes(all.filter((r) => r.lattice === 'aromehd'));
  M.hdEnd = hd.length ? hd[hd.length - 1] : '';
  const first = all.find((r) => r.tz);
  if (first) { M.tz = first.tz; M.off = first.off; }
}

function scheduleField(delay = MAP.field.waitMs) {
  clearTimeout(M.timer);
  M.timer = null;
  if (!M.visible || !M.map) return;
  M.timer = setTimeout(loadField, Math.max(0, delay));
}

// Charge un lot des points manquants de la vue, puis recommence tant qu'il en manque
async function loadField() {
  M.timer = null;
  if (!M.visible || !M.map || M.loading) return;
  const v = currentView();
  if (!v || (!layersOn().wind && M.mode === 'meteo')) { renderMsg(); return; }
  const want = latticePoints(v.key, v.si, v.sj, boundsOf(MAP.field.margin)).points;
  const missing = want.filter((p) => { const r = M.recs.get(p.key); return !r || !isFresh(r); });
  if (!missing.length) return;
  if (!navigator.onLine) {
    M.error = 'pas de réseau';
    M.errorAt = Date.now();
    renderMsg();
    return;
  }
  const since = Date.now() - M.errorAt;
  if (M.error && since < MAP.field.retryMs) { scheduleField(MAP.field.retryMs - since); return; }
  const batch = missing.slice(0, MAP.field.maxBatch);
  const w = fieldWeight(v.key, batch.length);
  const wait = mapWait(w);
  if (wait > 0) {
    // Plus de marge sous les limites du serveur gratuit : on attend son tour (la vue peut changer d'ici là)
    M.waitUntil = Date.now() + wait;
    renderMsg();
    scheduleField(Math.min(wait, 15000) + 50);
    return;
  }
  M.waitUntil = 0;
  M.loading = true;
  const gen = M.gen;
  renderMsg();
  try {
    const json = await getJson(buildFieldUrl(v.key, batch), { timeout: MAP.timeoutMs, prio: 2, kind: 'map' });
    if (gen !== M.gen) return;
    remember(parseFieldBatch(v.key, json, batch));
    M.error = null;
    M.errorAt = 0;
    pickTime();
    persistSoon();
  } catch (e) {
    if (gen !== M.gen) return;
    M.error = friendlyError(e);
    M.errorAt = Date.now();
  } finally {
    if (gen === M.gen) {
      M.loading = false;
      renderAll();
      if (M.nav) M.nav.refresh();
      scheduleField(M.error ? MAP.field.retryMs : 60);
    }
  }
}

// Garde hors ligne : les points les plus proches du terrain (ou du centre de la carte)
function persistSoon() {
  clearTimeout(M.storeTimer);
  M.storeTimer = setTimeout(persistField, 4000);
}

async function persistField() {
  try {
    const st = S();
    const c = M.map ? M.map.getCenter() : null;
    const ref = st.loc ? { lat: st.loc.lat, lon: st.loc.lon } : c ? { lat: c.lat, lon: c.lng } : null;
    let recs = [...M.recs.values()].filter((r) => Date.now() - r.at < 12 * 3600e3);
    if (ref) recs = recs.map((r) => ({ r, d: distanceKm(ref, r) })).sort((a, b) => a.d - b.d).map((x) => x.r);
    const obj = serializeRecords(recs.slice(0, MAP.field.store));
    const cache = await caches.open(DATA_CACHE);
    await cache.put(FIELD_KEY, new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } }));
  } catch (e) { /* pas de stockage : tant pis, la carte marche en ligne */ }
}

async function restoreField() {
  M.restored = true;
  try {
    const cache = await caches.open(DATA_CACHE);
    for (const k of OLD_FIELD_KEYS) cache.delete(k).catch(() => {});
    const r = await cache.match(FIELD_KEY);
    if (!r) return;
    const recs = restoreRecords(await r.json()).filter((x) => Date.now() - x.at < 12 * 3600e3);
    if (recs.length && !M.recs.size) { remember(recs); pickTime(); }
  } catch (e) { /* rien de gardé */ }
}

// ------------------------------------------------------------- heures
const gridNow = () => zonedIso(Date.now(), tzOf(), offOf());

function dayHours(date) {
  const st = S();
  let list = M.times.filter((t) => t.startsWith(date));
  const sun = st.data && st.data.sun && st.data.sun[date];
  const win = sun ? aeroWindow(sun.sunrise, sun.sunset, AERO_MARGIN_MIN) : null;
  if (st.settings.hours === 'aero' && win) {
    list = list.filter((t) => {
      const m = minutesOf(t);
      return m >= win.start - 60 && m <= win.end + 60;
    });
  }
  // Aujourd'hui : rien avant l'heure en cours
  const nowH = `${gridNow().slice(0, 13)}:00`;
  if (date === nowH.slice(0, 10)) list = list.filter((t) => t >= nowH);
  return { list, win };
}

function gridDays() {
  if (!M.times.length) return [];
  const today = gridNow().slice(0, 10);
  return [...new Set(M.times.map((t) => t.slice(0, 10)))].filter((d) => d >= today && dayHours(d).list.length);
}

const firstGoodHour = (list) => list.find((t) => t.slice(11, 13) >= '10') || list[0];

function pickTime(preferDate) {
  const days = gridDays();
  if (!days.length) { M.t = null; return; }
  if (!preferDate && M.t && days.includes(M.t.slice(0, 10)) && dayHours(M.t.slice(0, 10)).list.includes(M.t)) return;
  const st = S();
  const want = preferDate || (st.data && st.data.dates[st.day] && st.data.dates[st.day].date);
  const date = want && days.includes(want) ? want : days[0];
  const { list } = dayHours(date);
  const today = gridNow().slice(0, 10);
  M.t = date === today ? list[0] : firstGoodHour(list);
}

function stepHour(delta) {
  if (!M.t) return;
  const { list } = dayHours(M.t.slice(0, 10));
  const i = list.indexOf(M.t) + delta;
  if (i >= 0 && i < list.length) { M.t = list[i]; renderTimeChange(); return; }
  // passage au jour suivant / précédent
  const days = gridDays();
  const di = days.indexOf(M.t.slice(0, 10)) + Math.sign(delta);
  if (di < 0 || di >= days.length) return;
  const next = dayHours(days[di]).list;
  M.t = delta > 0 ? next[0] : next[next.length - 1];
  renderTimeChange();
}

function renderTimeChange() {
  closeInfo();
  renderTime();
  renderWind();
  renderInfo();
  renderMsg();
  if (M.nav) M.nav.refresh();
  scheduleField(); // au-delà de l'échéance d'AROME HD, la carte repasse sur AROME
}

// ------------------------------------------------------------- affichage
function renderAll() {
  renderControls();
  renderTime();
  renderWind();
  renderInfo();
  renderLive();
  renderMsg();
}

function renderControls() {
  const on = layersOn();
  document.querySelectorAll('#mapLayers button[data-layer]').forEach((b) => b.setAttribute('aria-pressed', String(!!on[b.dataset.layer])));
  const hs = heights();
  const hi = hIdx();
  const box = $('#mapHeights');
  box.innerHTML = hs.map((h, i) => `<button type="button" role="radio" aria-checked="${i === hi}" data-h="${i}">${esc(fr(h.label))}</button>`).join('');
  box.hidden = !on.wind;
}

function renderTime() {
  const days = gridDays();
  const row = $('#mapHourRow');
  if (!M.t || !days.length) {
    $('#mapDays').innerHTML = '';
    $('#mapHourLabel').textContent = '';
    row.closest('.maptime').classList.add('sansheure');
    row.hidden = true;
    return;
  }
  row.hidden = false;
  row.closest('.maptime').classList.remove('sansheure');
  const today = gridNow().slice(0, 10);
  const cur = M.t.slice(0, 10);
  $('#mapDays').innerHTML = days.map((d) => { const v = ctx.dayCls(d); return `<button type="button" role="tab"${v ? ` class="dv ${v}"` : ''} aria-selected="${d === cur}" data-mday="${d}">${esc(fr(dayLabel(d, today)))}</button>`; }).join('');
  const { list, win } = dayHours(cur);
  const i = Math.max(0, list.indexOf(M.t));
  const r = $('#mapHour');
  r.max = String(Math.max(0, list.length - 1));
  r.value = String(i);
  const m = minutesOf(M.t);
  const night = win && (m < win.start || m > win.end);
  ctx.slide(r, list);
  $('#mapHourLabel').innerHTML = `${M.mode === 'nav' ? '<small>départ</small> ' : ''}${Number(M.t.slice(11, 13))}\u00a0h${night ? ' <small>nuit</small>' : ''}`;
  const di = days.indexOf(cur);
  $('#mapPrev').disabled = i <= 0 && di <= 0;
  $('#mapNext').disabled = i >= list.length - 1 && di >= days.length - 1;
}

// Flèches des points chargés de la vue. Tant qu'AROME HD n'est pas arrivé, AROME le remplace.
function renderWind() {
  if (!M.windLayer) return;
  M.windLayer.clearLayers();
  let v = currentView();
  M.view = v;
  if (!v || !M.t || !layersOn().wind) return;
  const h = heights()[hIdx()].m;
  const L = S().profile && S().profile.limits;
  const u = unit();
  const b = boundsOf(0.04);
  let pts = latticePoints(v.key, v.si, v.sj, b).points.map((p) => M.recs.get(p.key)).filter((r) => r && hasWindAt(r, M.t));
  if (!pts.length && v.key === 'aromehd') {
    const a = { key: 'arome', si: 1, sj: 1 };
    const alt = latticePoints(a.key, a.si, a.sj, b).points.map((p) => M.recs.get(p.key)).filter((r) => r && hasWindAt(r, M.t));
    if (alt.length) { v = a; M.view = a; pts = alt; }
  }
  for (const p of pts) {
    const w = windAt(p, M.t, h);
    if (!w) continue;
    const s = h <= 10 ? surfaceAt(p, M.t) : null;
    const g = s ? s.gust : null;
    const lvl = limitLevel(L, h, w.speed, g);
    // Un seul chiffre (vent moyen) pour laisser lire la carte ; les rafales comptent dans sa couleur
    // (orange / rouge) et sont écrites dans la bulle au toucher
    const html = `<div class="wmk w${windClass(w.speed)} lim${lvl == null ? 0 : lvl}">${arrow(w.dir, w.speed, 'arm')}`
      + `<span><b>${fmtSpeed(w.speed, u)}</b></span></div>`;
    marker([p.lat, p.lon], { icon: divIcon({ className: 'mk', html, iconSize: null }), keyboard: false, interactive: M.mode !== 'nav' })
      .on('click', (e) => openPopup(e.latlng, pointHtml(p, null)))
      .addTo(M.windLayer);
  }
}

function renderStations() {
  if (!M.stationLayer) return;
  M.stationLayer.clearLayers();
  const st = S();
  if (!layersOn().stations || !st.obs || !st.obs.compared) return;
  const u = unit();
  for (const s of st.obs.compared) {
    if (!isNum(s.lat) || !isNum(s.lon)) continue;
    const gust = isNum(s.gust) ? Math.max(s.gust, s.wind) : null;
    const html = `<div class="smk w${windClass(s.wind)}">${arrow(s.dir, s.wind, 'arm')}<span><b>${fmtSpeed(s.wind, u)}</b>${isNum(gust) ? `<i>${fmtSpeed(gust, u)}</i>` : ''}</span></div>`;
    marker([s.lat, s.lon], { icon: divIcon({ className: 'mk', html, iconSize: null }), keyboard: false, zIndexOffset: 500, interactive: M.mode !== 'nav' })
      .on('click', (e) => openPopup(e.latlng, stationHtml(s)))
      .addTo(M.stationLayer);
  }
}

// ------------------------------------------------------------- espaces aériens et aérodromes
const airZones = () => { const a = S().air; return a && a.zones && Array.isArray(a.zones.zones) ? a.zones.zones : null; };
const airQnh = () => { const an = S().airAn; return an && isNum(an.qnh) ? an.qnh : AIR.qnhFallback; };

// Zone assez basse pour concerner un paramoteur (plancher sous AIR.mapFloorFt, terrain au niveau de la mer)
function isLowZone(z) {
  if (isSurface(z.lo)) return true;
  const f = limitAmslFt(z.lo, 0, airQnh());
  return isNum(f) && f < AIR.mapFloorFt;
}

function zoneLatLngs(z) {
  let ll = M.zoneCache.get(z.id);
  if (!ll) {
    ll = z.g.map((g) => {
      const ring = [];
      for (let i = 0; i < g.length; i += 2) ring.push([g[i + 1], g[i]]);
      return ring;
    });
    M.zoneCache.set(z.id, ll);
  }
  return ll;
}

function renderZones() {
  if (!M.zoneLayer) return;
  M.zoneLayer.clearLayers();
  const zones = airZones();
  if (!zones || !layersOn().zones) return;
  const b = M.map.getBounds().pad(0.25);
  const w = b.getWest(), e = b.getEast(), sth = b.getSouth(), n = b.getNorth();
  const prof = S().profile || {};
  const list = [];
  for (const z of zones) {
    if (!z.b || z.b[2] < w || z.b[0] > e || z.b[3] < sth || z.b[1] > n) continue;
    if (!isLowZone(z)) continue;
    list.push({ z, lvl: airAccess(z, prof).level });
  }
  list.sort((a, b2) => a.lvl - b2.lvl); // les zones interdites dessinées en dernier (au-dessus)
  for (const { z, lvl } of list) {
    polygon(zoneLatLngs(z), { ...zoneStyle(lvl), renderer: M.zoneRenderer, interactive: false }).addTo(M.zoneLayer);
  }
}

const APT_KIND = {
  0: 'Aérodrome', 1: 'Terrain de vol à voile', 2: 'Aérodrome', 3: 'Aéroport international', 4: 'Hélistation militaire',
  5: 'Base aérienne militaire', 6: 'Terrain ULM', 7: 'Hélistation', 9: 'Aérodrome', 10: 'Hydrobase', 11: 'Piste',
  12: 'Piste agricole', 13: 'Altiport',
};

function renderAirports() {
  if (!M.airportLayer) return;
  M.airportLayer.clearLayers();
  const a = S().air;
  const list = a && a.airports && Array.isArray(a.airports.airports) ? a.airports.airports : null;
  if (!list || !layersOn().airports || M.map.getZoom() < 8) return;
  const b = M.map.getBounds().pad(0.1);
  for (const ap of list) {
    if (ap.t === 8 || !Array.isArray(ap.p)) continue; // fermé
    const [lon, lat] = ap.p;
    if (!b.contains([lat, lon])) continue;
    const heli = ap.t === 4 || ap.t === 7;
    if (heli && M.map.getZoom() < 10) continue;
    const cls = heli ? 'heli' : ap.t === 6 ? 'ulm' : '';
    const label = heli ? 'H' : esc(ap.icao || (ap.t === 6 ? 'ULM' : ap.n.split(/[\s-]/)[0].slice(0, 8)));
    const html = `<div class="amk ${cls}">${label}${ap.sk ? '<span class="sk">PARA</span>' : ''}</div>`;
    marker([lat, lon], { icon: divIcon({ className: 'mk', html, iconSize: null }), keyboard: false, zIndexOffset: 300, interactive: M.mode !== 'nav' })
      .on('click', (ev) => openPopup(ev.latlng, airportHtml(ap)))
      .addTo(M.airportLayer);
  }
}

function airportHtml(ap) {
  const kind = APT_KIND[ap.t] || 'Aérodrome';
  const meta = [kind];
  if (ap.icao) meta.push(ap.icao);
  if (Array.isArray(ap.e) && isNum(ap.e[0])) meta.push(`altitude ${Math.round(ap.e[1] === 1 ? ap.e[0] * 0.3048 : ap.e[0])} m`);
  if (ap.rw && ap.rw.length) meta.push(`pistes ${ap.rw.join(', ')}`);
  const st = S();
  const dist = st.loc ? distanceKm(st.loc, { lat: ap.p[1], lon: ap.p[0] }) : null;
  if (isNum(dist)) meta.push(`à ${fmtDec(dist, 1)} km de ton terrain`);
  const fq = (ap.fq || []).filter((f) => f[1]).map((f) => `${f[0]}\u00a0${f[1]}`).join(' · ');
  const lines = [];
  if (fq) lines.push(`<p>Fréquences : ${esc(fq)}</p>`);
  if (ap.ppr) lines.push('<p>Accord préalable de l’exploitant obligatoire (PPR).</p>');
  if (ap.pr) lines.push('<p>Terrain privé.</p>');
  if (ap.sk) lines.push('<p class="mwarn"><b>Parachutage</b> : largages au-dessus de ce terrain, jusqu’à plusieurs milliers de mètres. Passe au large.</p>');
  if (!(ap.t === 4 || ap.t === 7)) lines.push(`<p class="ppnote">${st.profile && st.profile.radio ? 'Respecte le circuit et les consignes du terrain (carte VAC).' : 'Sans radio : reste à l’écart de son circuit de piste, et n’y atterris qu’avec l’accord du terrain.'}</p>`);
  else lines.push('<p class="ppnote">Hélicoptères à basse hauteur (secours, notamment) : passe au large.</p>');
  return `<div class="pp"><b class="pph">${esc(ap.n)}</b><small>${esc(meta.join(' · '))}</small>${lines.join('')}</div>`;
}

// Extrémités de l'axe de décollage (d km de part et d'autre du terrain)
function axisEnds(loc, axis, d) {
  const r = (axis * Math.PI) / 180;
  const dLat = (d * Math.cos(r)) / 111.32;
  const dLon = (d * Math.sin(r)) / (111.32 * Math.cos((loc.lat * Math.PI) / 180));
  return [[loc.lat - dLat, loc.lon - dLon], [loc.lat + dLat, loc.lon + dLon]];
}

function renderTerrain() {
  if (!M.terrainLayer) return;
  M.terrainLayer.clearLayers();
  const st = S();
  (st.favs || []).forEach((f, i) => {
    if (st.loc && Math.abs(f.lat - st.loc.lat) < 0.0005 && Math.abs(f.lon - st.loc.lon) < 0.0005) return;
    marker([f.lat, f.lon], { icon: divIcon({ className: 'mk', html: '<div class="fmk"><svg class="ic" aria-hidden="true"><use href="#i-star"/></svg></div>', iconSize: null }), keyboard: false, zIndexOffset: 800, interactive: M.mode !== 'nav' })
      .on('click', (e) => openPopup(e.latlng, favHtml(f, i)))
      .addTo(M.terrainLayer);
  });
  if (!st.loc) return;
  if (isNum(st.loc.axis) && !st.loc.anyDir) {
    polyline(axisEnds(st.loc, st.loc.axis, 0.9), { color: '#ff7a1a', weight: 6, opacity: 0.95, dashArray: '12 8', interactive: false }).addTo(M.terrainLayer);
  }
  marker([st.loc.lat, st.loc.lon], { icon: divIcon({ className: 'mk', html: '<div class="tmk"><svg class="ic" aria-hidden="true"><use href="#i-pin"/></svg></div>', iconSize: null }), keyboard: false, zIndexOffset: 1000, interactive: M.mode !== 'nav' })
    .on('click', (e) => openPopup(e.latlng, terrainHtml()))
    .addTo(M.terrainLayer);
}

function renderInfo() {
  const st = S();
  const parts = [];
  if (M.t && st.verdicts && st.verdicts.get(M.t)) {
    const r = st.verdicts.get(M.t);
    parts.push(`<span class="mv v${r.level}">Ton terrain à ${Number(M.t.slice(11, 13))} h : ${VERDICT_SYM[r.level]} ${esc(VERDICT_NAME[r.level])}</span>`);
  }
  const v = M.view;
  if (v && M.windLayer && M.windLayer.getLayers().length) {
    const Lt = lattice(v.key);
    const r = st.meta && st.meta[Lt.meta];
    const run = r && isNum(r.init) ? `, calcul de ${zonedIso(r.init * 1000, 'UTC', 0).slice(11, 13)} h UTC` : '';
    let txt = `Vent prévu ${Lt.label}${run}, un point tous les ${spacingText(v.key, v.si, v.sj, M.map.getCenter().lat)}`;
    if (v.si === 1 && v.sj === 1) txt += ' (maille du modèle)';
    // Points pas mis à jour (hors ligne, serveur indisponible) : on dit de quand ils datent
    const old = [...M.recs.values()].filter((x) => x.lattice === v.key && !isFresh(x));
    if (old.length && (M.error || !navigator.onLine)) txt += `, téléchargé ${shortDateTime(zonedIso(Math.min(...old.map((x) => x.at)), tzOf(), offOf()))}`;
    parts.push(`<span class="mmodel">${esc(txt)}.</span>`);
  }
  if (st.obs && st.obs.recal) {
    parts.push(`<span class="mwarn">Mesuré +${Math.round((st.obs.recal.factor - 1) * 100)} % au-dessus de la prévision près du terrain : la carte n'est pas corrigée.</span>`);
  }
  $('#mapInfo').innerHTML = frHtml(parts.join(' '));
}

function renderLive(frame) {
  const on = layersOn();
  const parts = [];
  if (on.radar) {
    const f = frame || M.radar.frames[M.radar.frames.length - 1];
    if (M.radar.error && !f) parts.push(`Radar de pluie indisponible (${esc(M.radar.error)}).`);
    else if (f) parts.push(`Pluie radar : image de ${localHHMM(f.time * 1000)} (${ageText(ageMin(f.time * 1000))}).`);
    else parts.push('Pluie radar : chargement…');
  }
  if (on.sat) {
    if (M.sat.time) parts.push(`Satellite : image de ${localHHMM(Date.parse(M.sat.time))} (${ageText(ageMin(Date.parse(M.sat.time)))}).`);
    else parts.push('Satellite : dernière image Meteosat.');
  }
  const p = $('#mapLive');
  p.innerHTML = frHtml(parts.join(' '));
  p.hidden = !parts.length;
  $('#mapLiveRow').classList.toggle('vide', !parts.length);
  const play = $('#mapRadarPlay');
  play.hidden = !on.radar || M.radar.frames.length < 2;
  play.innerHTML = M.radar.anim ? `${icon('i-stop')}<span>Arrêter</span>` : `${icon('i-play')}<span>2 dernières heures</span>`;
}

function renderLegend() {
  const u = unit();
  const edges = [0, ...WIND_STEPS];
  const chips = edges.map((lo, i) => `<span class="w${i}">${Math.round(speedFromKmh(lo, u))}</span>`).join('');
  const open = !!S().settings.mapKeys;
  $('#mapLegend').innerHTML = `<span class="mlscale">${chips}</span><span class="mlunit">${esc(speedLabel(u))}</span>`
    + `<button type="button" id="mapKeys" class="linkbtn" aria-expanded="${open}">Légende${icon('i-down')}</button>`
    + (open ? '<span class="mlkeys"><span class="mlring"><i class="lim1"></i>proche de tes limites</span><span class="mlring"><i class="lim2"></i>au-delà, rafales comprises</span>'
      + '<span class="mlring"><i class="sq"></i>mesure réelle</span>'
      + (layersOn().zones ? '<span class="mlring"><i class="zn"></i>zone interdite pour toi</span><span class="mlring"><i class="zc"></i>prudence</span>' : '') + '</span>' : '');
}

function renderMsg() {
  const st = S();
  const box = $('#mapMsg');
  const shown = !!(M.windLayer && M.windLayer.getLayers().length);
  const windOn = layersOn().wind;
  let txt = '';
  let small = true;
  if (!st.loc && !shown) { txt = 'Choisis un terrain, ou touche la carte pour voir la prévision d’un endroit.'; small = false; }
  if (windOn && M.map && !currentView()) txt = txt || 'Zoome pour voir les vents.';
  else if (windOn && M.waitUntil > Date.now()) {
    // Limite du serveur atteinte : la carte s'arrête (la prévision passe d'abord) ; sinon courte pause
    const lim = limitState();
    txt = lim && lim.scope !== 'minute'
      ? `Vents de la carte en pause : limite ${lim.scope === 'day' ? 'du jour' : 'horaire'} du serveur météo gratuit atteinte, la prévision passe d'abord. Reprise vers ${hhmmOf(M.waitUntil)}.`
      : 'Vents : courte pause pour ménager le serveur météo gratuit…';
    small = !(lim && lim.scope !== 'minute');
  }
  else if (windOn && M.loading) { txt = shown ? 'Chargement des vents…' : 'Chargement des vents AROME…'; small = shown; }
  else if (windOn && M.error) {
    // « nouvel essai dans une minute » n'est pas redit quand le motif l'annonce déjà (serveur saturé, limite à la minute)
    txt = shown ? `Vents non mis à jour (${M.error})${/essai/.test(M.error) ? '' : ' : nouvel essai dans une minute'}.` : `Vents de la carte indisponibles : ${M.error}.`;
    small = shown;
  } else if (windOn && M.recs.size && !M.t) { txt = 'Plus de prévision AROME à venir dans ces données.'; small = false; }
  if ((M.mode === 'nav' && st.loc && !(M.loading && !shown)) || M.mode === 'vol') txt = '';
  box.textContent = fr(txt);
  box.hidden = !txt;
  box.classList.toggle('small', small);
}

// ------------------------------------------------------------- bulles d'information
const popupOpen = () => !!M.openPop;

function openPopup(latlng, html) {
  // Bulle sous les boutons du haut de la carte et à gauche de ceux du côté, déroulante si elle est trop
  // longue ; jamais plus de la moitié de la carte environ, pour qu'on voie toujours la carte autour.
  // Carte basse (LOW_MAP : Nav, Vol, petit téléphone) : les boutons s'effacent, la bulle a toute la carte,
  // sauf la place des alertes de vol, toujours visibles (elles remontent alors à 8 px du haut)
  const { x: w, y: h } = M.map.getSize();
  const low = h <= LOW_MAP;
  let top = low ? 10 : Math.round(($('.mapbar') && $('.mapbar').getBoundingClientRect().height) || 90) + 14;
  if (M.mode === 'vol') {
    const al = $('#flightAlerts').getBoundingClientRect();
    top = Math.max(top, Math.round(low ? 8 + al.height : al.bottom - M.map.getContainer().getBoundingClientRect().top) + 8);
  }
  const left = 12 + (parseFloat(getComputedStyle($('.mapbar')).paddingLeft) || 0); // téléphone couché : pas sous l'encoche
  const maxHeight = Math.round(Math.max(90, Math.min(Math.max(150, h * 0.55), h - top - 52)));
  if (!popupOpen()) M.popView = { center: M.map.getCenter(), zoom: M.map.getZoom() };
  M.popOpenedAt = Date.now();
  // closeOnClick : false — c'est onMapClick qui referme la bulle quand on touche la carte
  popup({ maxWidth: Math.max(220, Math.min(280, w - left - (low ? 42 : 86))), minWidth: 220, maxHeight, closeOnClick: false, autoPanPaddingTopLeft: [left, top], autoPanPaddingBottomRight: low ? [12, 6] : [56, 48], className: 'mpop' })
    .setLatLng(latlng)
    .setContent(frHtml(html))
    .openOn(M.map);
}

// Bulle refermée (bouton ×, toucher sur la carte, touche Échap) : si aucune autre bulle n'a pris sa
// place, la carte revient doucement là où elle était avant que la bulle ne la décale
function onPopupClose() {
  setTimeout(() => {
    if (!M.map || popupOpen()) return;
    const v = M.popView;
    M.popView = null;
    if (v && M.map.getZoom() === v.zoom && !M.map.getCenter().equals(v.center)) M.map.panTo(v.center, { duration: 0.3 });
  }, 0);
}

// Fermeture décidée par l'appli (nouvelle heure, nouveau terrain…) : la carte ne bouge pas
function closeInfo() {
  M.popView = null;
  if (M.map) M.map.closePopup();
}

function whenText() {
  if (!M.t || !M.times.length) return '';
  return `${dayLabel(M.t.slice(0, 10), gridNow().slice(0, 10))} à ${Number(M.t.slice(11, 13))} h`;
}

const hereBtn = (lat, lon) => `<button type="button" class="btn small" data-act="here" data-lat="${(+lat).toFixed(5)}" data-lon="${(+lon).toFixed(5)}">Prévision complète ici</button>`;

// Section « espace aérien » d'une bulle
function airSection(lat, lon, groundM) {
  const zones = airZones();
  if (!zones || !layersOn().zones) return '';
  return `<h4>Espace aérien ici</h4>${airStackHtml(zones, lat, lon, S().profile || {}, { groundFt: (isNum(groundM) ? groundM : 0) / 0.3048, qnh: airQnh() })}`;
}

function pointHtml(p, touched) {
  const u = unit();
  const st = S();
  const rows = heights().slice().reverse().map((h) => {
    const w = windAt(p, M.t, h.m);
    if (!w) return `<tr><th>${esc(h.label)}</th><td></td><td class="na">—</td><td class="na">non calculé</td></tr>`;
    return `<tr><th>${esc(h.label)}</th><td>${arrow(w.dir, w.speed)}</td><td class="w${windClass(w.speed)}"><b>${fmtSpeed(w.speed, u)}</b></td><td>${w.speed < 1 ? 'calme' : `${cardinal(w.dir)} · ${windDeg(w.dir)}°`}</td></tr>`;
  }).join('');
  const s = surfaceAt(p, M.t);
  const extra = [];
  if (s && isNum(s.gust)) extra.push(`rafales au sol ${fmtSpeed(s.gust, u)} ${esc(speedLabel(u))}`);
  if (s && isNum(s.precip)) extra.push(`pluie ${fmtDec(s.precip, 1)} mm`);
  if (s && isNum(s.clow)) extra.push(`nuages bas ${Math.round(s.clow)} %`);
  const dist = st.loc ? distanceKm(st.loc, p) : null;
  const meta = [lattice(p.lattice).label, whenText()];
  if (isNum(p.elev)) meta.push(`sol à ${Math.round(p.elev)} m`);
  if (isNum(dist)) meta.push(`à ${fmtDec(dist, 1)} km de ton terrain`);
  const title = touched ? `Point touché · ${esc(coordsText(touched.lat, touched.lng))}` : 'Vent prévu à ce point';
  const near = touched ? `<p class="ppnote">Valeurs du point de grille le plus proche (${fmtDec(touched.km, 1)} km).</p>` : '';
  const lat = touched ? touched.lat : p.lat;
  const lon = touched ? touched.lng : p.lon;
  return `<div class="pp"><b class="pph">${title}</b><small>${esc(meta.join(' · '))}</small>`
    + airSection(lat, lon, p.elev)
    + `<h4>Vent prévu</h4>${near}`
    + `<table class="ppt"><tbody>${rows}</tbody></table>`
    + `${extra.length ? `<p>${esc(extra.join(' · '))}</p>` : ''}`
    + '<p class="ppnote">Un seul modèle : le verdict de ton terrain (5 modèles) reste la référence.</p>'
    + `${hereBtn(lat, lon)}</div>`;
}

function stationHtml(s) {
  const u = unit();
  const gust = isNum(s.gust) ? Math.max(s.gust, s.wind) : null;
  const kind = s.src === 'METAR' ? 'METAR d’aérodrome' : 'Balise OpenWindMap';
  const dir = windFrom(s.dir, s.wind, { deg: true });
  let cmp = 'Pas de prévision à comparer.';
  if (s.nModels) {
    const r = Math.max(s.ratioW || 0, s.ratioG || 0);
    cmp = `Prévu à cette heure (modèle le plus fort) : ${fmtSpeed(s.fcW, u)}${isNum(s.fcG) ? `, rafales ${fmtSpeed(s.fcG, u)}` : ''} ${esc(speedLabel(u))}`;
    if (r) cmp += ` · mesure ${r >= 1 ? '+' : ''}${Math.round((r - 1) * 100)} %`;
    cmp += '.';
  }
  return `<div class="pp"><b class="pph">${esc(s.name)}</b><small>${kind} · ${Math.round(s.d)} km de ton terrain · ${esc(ageText(Math.round(s.ageMin)))}</small>`
    + `<p class="ppbig"><span class="w${windClass(s.wind)}">${arrow(s.dir, s.wind)}<b>${fmtSpeed(s.wind, u)}</b></span> ${esc(speedLabel(u))}${isNum(gust) ? `, rafales ${fmtSpeed(gust, u)}` : ''} · ${esc(dir)}</p>`
    + `<p>${cmp}</p></div>`;
}

// Axe de décollage d'un terrain, écrit comme partout : les deux sens, ou « toutes directions »
const axisText = (p) => (p.anyDir ? 'toutes directions' : isNum(p.axis) ? `axe ${pad3(p.axis)}°\u00a0/\u00a0${pad3(p.axis + 180)}°` : 'axe non renseigné');

function favHtml(f, i) {
  return `<div class="pp"><b class="pph">${esc(f.name)}</b><small>Terrain favori · ${axisText(f)}</small>`
    + `<button type="button" class="btn small" data-act="fav" data-i="${i}">Voir la prévision</button></div>`;
}

function terrainHtml() {
  const st = S();
  const lines = [];
  if (M.t && st.verdicts && st.verdicts.get(M.t)) {
    const v = st.verdicts.get(M.t);
    lines.push(`<small class="ppwhen">${whenText()}</small><p class="mv v${v.level}">${VERDICT_SYM[v.level]} ${esc(VERDICT_NAME[v.level])}</p>`);
    const reasons = (v.reasons || []).filter((r) => r.level >= 1).slice(0, 3);
    if (reasons.length) lines.push(`<ul class="ppr">${reasons.map((r) => `<li class="l${r.level}">${esc(r.text)}</li>`).join('')}</ul>`);
  }
  return `<div class="pp"><b class="pph">${esc(st.loc.name)}</b><small>Ton terrain · ${axisText(st.loc)}</small>${lines.join('')}</div>`;
}

function onMapClick(e) {
  // Une bulle est ouverte : toucher la carte la referme, sans rien ouvrir d'autre ni ajouter de point.
  // Juste après son ouverture (double toucher), on la laisse.
  if (popupOpen()) {
    if (Date.now() - (M.popOpenedAt || 0) > 450) M.map.closePopup();
    return;
  }
  const ll = e.latlng;
  if (M.mode === 'nav') { M.nav.onMapClick(ll); return; }
  const v = M.view;
  const n = v && M.t ? nearestRecord(M.recs.values(), ll.lat, ll.lng, (r) => r.lattice === v.key && hasWindAt(r, M.t)) : null;
  const sp = v ? spacingKm(v.key, v.si, v.sj, ll.lat) : null;
  if (n && n.km <= Math.max(sp.ns, sp.ew) * 0.6) {
    openPopup(ll, pointHtml(n.rec, { lat: ll.lat, lng: ll.lng, km: n.km }));
    return;
  }
  const st = S();
  const g = st.data && isNum(st.data.elevation) && st.loc && distanceKm(st.loc, { lat: ll.lat, lon: ll.lng }) < 5 ? st.data.elevation : 0;
  openPopup(ll, `<div class="pp"><b class="pph">Point touché</b><small>${esc(coordsText(ll.lat, ll.lng))}</small>${airSection(ll.lat, ll.lng, g)}${hereBtn(ll.lat, ll.lng)}</div>`);
}

function onAction(e) {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const st = S();
  if (b.dataset.act === 'here') {
    const lat = Number(b.dataset.lat);
    const lon = Number(b.dataset.lon);
    ctx.setLocation({ name: 'Point de la carte', sub: coordsText(lat, lon), lat, lon });
  } else if (b.dataset.act === 'fav') {
    const f = st.favs[Number(b.dataset.i)];
    if (f) ctx.setLocation(f);
  }
}

// ------------------------------------------------------------- radar et satellite
function radarLayerFor(f, opacity) {
  return tileLayer(`${M.radar.host}${f.path}/512/{z}/{x}/{y}/${MAP.radarColor}/1_1.png`, {
    tileSize: 512, zoomOffset: -1, maxNativeZoom: 8, maxZoom: 19, opacity, zIndex: 3,
    attribution: 'Radar <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>',
  });
}

async function showRadar() {
  try {
    if (!M.radar.frames.length || Date.now() - M.radar.at > 5 * 60e3) {
      const j = await getJson(MAP.radarApi, { timeout: 15000 });
      M.radar.host = j.host;
      M.radar.frames = ((j.radar && j.radar.past) || []).filter((f) => f && f.path && isNum(f.time));
      M.radar.at = Date.now();
      M.radar.error = null;
    }
    const f = M.radar.frames[M.radar.frames.length - 1];
    if (!f) throw new Error('aucune image');
    if (!layersOn().radar || !M.map) return;
    if (M.radarLayer) M.map.removeLayer(M.radarLayer);
    M.radarLayer = radarLayerFor(f, RADAR_OPACITY).addTo(M.map);
  } catch (e) {
    M.radar.error = friendlyError(e);
  }
  renderLive();
}

function hideRadar() {
  stopRadarAnim();
  if (M.radarLayer) { M.map.removeLayer(M.radarLayer); M.radarLayer = null; }
}

function toggleRadarAnim() {
  if (M.radar.anim) { stopRadarAnim(); return; }
  const frames = M.radar.frames;
  if (frames.length < 2 || !M.map) return;
  const layers = frames.map((f) => radarLayerFor(f, 0).addTo(M.map));
  if (M.radarLayer) M.radarLayer.setOpacity(0);
  let i = 0;
  let loops = 0;
  const tick = () => {
    layers.forEach((l, k) => l.setOpacity(k === i ? RADAR_OPACITY : 0));
    renderLive(frames[i]);
    i += 1;
    if (i >= frames.length) {
      i = 0;
      loops += 1;
      if (loops >= 2) setTimeout(stopRadarAnim, 900);
    }
  };
  M.radar.anim = { layers, timer: setInterval(() => { if (loops < 2) tick(); }, 650) };
  tick();
}

function stopRadarAnim() {
  const a = M.radar.anim;
  if (!a) return;
  clearInterval(a.timer);
  a.layers.forEach((l) => M.map.removeLayer(l));
  M.radar.anim = null;
  if (M.radarLayer) M.radarLayer.setOpacity(RADAR_OPACITY);
  renderLive();
}

async function showSat() {
  const def = SAT.layers.find((l) => l.id === S().settings.sat) || SAT.layers[0];
  if (M.sat.id !== def.id || Date.now() - M.sat.at > 5 * 60e3) {
    M.sat.time = await satLatestTime(def);
    M.sat.id = def.id;
    M.sat.at = Date.now();
  }
  if (!layersOn().sat || !M.map) return;
  if (M.satLayer) M.map.removeLayer(M.satLayer);
  const opts = {
    layers: def.id, format: 'image/png', transparent: true, version: '1.3.0',
    opacity: 0.75, zIndex: 2, maxZoom: 19, attribution: 'Satellite © EUMETSAT',
  };
  if (M.sat.time) opts.time = M.sat.time;
  M.satLayer = tileLayer.wms(SAT.wms, opts).addTo(M.map);
  renderLive();
}

function hideSat() {
  if (M.satLayer) { M.map.removeLayer(M.satLayer); M.satLayer = null; }
}

// ------------------------------------------------------------- commandes
function onLayerToggle(k) {
  const on = layersOn();
  on[k] = !on[k];
  ctx.saveSettings({ mapLayers: on });
  renderControls();
  if (k === 'wind') { renderWind(); renderInfo(); renderMsg(); if (on.wind) scheduleField(0); }
  if (k === 'stations') renderStations();
  if (k === 'zones') { renderZones(); renderLegend(); }
  if (k === 'airports') renderAirports();
  if (k === 'radar') { if (on.radar) showRadar(); else hideRadar(); }
  if (k === 'sat') { if (on.sat) showSat(); else hideSat(); }
  renderLive();
}

function bindControls() {
  $('#mapLayers').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-layer]');
    if (b && M.map) onLayerToggle(b.dataset.layer);
  });
  $('#mapBase').addEventListener('click', () => {
    if (!M.map) return;
    const next = BASES[(BASES.indexOf(M.baseKey) + 1) % BASES.length];
    setBase(next);
    ctx.saveSettings({ mapBase: next });
    ctx.toast(`Fond de carte : ${MAP.tiles[next].label}`);
  });
  $('#mapHeights').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-h]');
    if (!b) return;
    ctx.saveSettings({ mapH: Number(b.dataset.h) });
    closeInfo();
    renderControls();
    renderWind();
    renderInfo();
    renderMsg();
    scheduleField(0); // au sol et à 100 m, les zooms serrés passent sur AROME HD
  });
  $('#mapDays').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mday]');
    if (!b || !M.times.length) return;
    const { list } = dayHours(b.dataset.mday);
    if (!list.length) return;
    M.t = b.dataset.mday === gridNow().slice(0, 10) ? list[0] : firstGoodHour(list);
    renderTimeChange();
  });
  $('#mapHour').addEventListener('input', () => {
    if (!M.t) return;
    const { list } = dayHours(M.t.slice(0, 10));
    const t = list[Number($('#mapHour').value)];
    if (t && t !== M.t) { M.t = t; renderTimeChange(); }
  });
  $('#mapPrev').addEventListener('click', () => stepHour(-1));
  $('#mapNext').addEventListener('click', () => stepHour(1));
  // En vol suivi, le zoom se fait autour de la position, pas du centre de la carte
  const zoom = (d) => {
    if (!M.map) return;
    const me = M.flight && M.flight.followed();
    const z = Math.max(M.map.getMinZoom(), Math.min(M.map.getMaxZoom(), M.map.getZoom() + d));
    if (z === M.map.getZoom()) return;
    if (me) M.map.setZoomAround(me, z); else M.map.setZoom(z);
  };
  $('#mapZoomIn').addEventListener('click', () => zoom(1));
  $('#mapZoomOut').addEventListener('click', () => zoom(-1));
  $('#mapHome').addEventListener('click', () => {
    const st = S();
    if (M.map && st.loc) M.map.setView([st.loc.lat, st.loc.lon], Math.max(M.map.getZoom(), MAP.zoom));
  });
  $('#mapRadarPlay').addEventListener('click', toggleRadarAnim);
  $('#mapLegend').addEventListener('click', (e) => {
    if (!e.target.closest('#mapKeys')) return;
    ctx.saveSettings({ mapKeys: !S().settings.mapKeys });
    renderLegend();
  });
  $('#mapFull').addEventListener('click', () => setFull(!M.full));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && M.full && M.visible) setFull(false); });
  // Sortie du plein écran par le navigateur (touche Échap, geste retour) : la carte suit
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement || !M.fsApi) return;
    M.fsApi = false;
    if (M.full) setFull(false);
  });
  $('#mapCanvas').addEventListener('click', onAction);
}
