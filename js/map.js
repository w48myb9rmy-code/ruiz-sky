// RUIZ SKY — carte (lot 4)
// Fond IGN ou OpenStreetMap ; vent AROME par hauteur sur une grille de 9 × 9 points ;
// radar de pluie ; satellite ; balises et aérodromes ; terrain, axe et favoris.
// Tout ce que la carte montre vient d'un seul modèle (AROME) : le verdict du terrain,
// calculé avec cinq modèles et les scénarios d'ensemble, reste la référence.
import { map as createLeaflet, tileLayer, layerGroup, marker, divIcon, polyline, polygon, popup, canvas } from '../vendor/leaflet/leaflet.js';
import { MAP, SAT, REFRESH_MIN, AERO_MARGIN_MIN, WIND_STEPS, AIR } from './config.js';
import { access as airAccess, limitAmslFt, isSurface } from './airspace.js';
import { airStackHtml, zoneStyle } from './airui.js';
import { createNavLayer } from './navmap.js';
import { createFlight } from './flightui.js';
import { MODELS } from './config.js';
import { interpolateProfile } from './wind.js';
import { gridPoints, buildGridUrl, slimGrid, parseGrid, windAt, surfaceAt, limitLevel, decimation, nearestPoint } from './grid.js';
import { getJson, friendlyError } from './meteo.js';
import { distanceKm } from './obs.js';
import { satLatestTime } from './obsui.js';
import { arrow, VERDICT_SYM, VERDICT_NAME } from './ui.js';
import { fmtSpeed, speedLabel, speedFromKmh, cardinal } from './units.js';
import { windClass } from './wind.js';
import { aeroWindow, minutesOf } from './sun.js';
import { isNum, esc, $, dayLabel, shortDateTime, zonedIso, fmtDec } from './util.js';

const DATA_CACHE = 'ruizsky-data';
const GRID_KEY = './__grille-carte.json';
const FRANCE = { lat: 46.6, lon: 2.4, zoom: 5 };
const RADAR_OPACITY = 0.7;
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
  grid: null,
  gridAt: 0,
  gridLoading: false,
  gridError: null,
  gridSeq: 0,
  gridStored: false,
  t: null,
  step: 1,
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
const tzOf = () => (M.grid && M.grid.timezone) || (S().data && S().data.timezone) || 'Europe/Paris';
const offOf = () => (M.grid ? M.grid.utcOffset : (S().data && S().data.utcOffset) || 0);
const localHHMM = (ms) => zonedIso(ms, tzOf(), offOf()).slice(11, 16);
const ageMin = (ms) => Math.max(0, Math.round((Date.now() - ms) / 60000));
const coordsText = (lat, lon) => `${(+lat).toFixed(4)}, ${(+lon).toFixed(4)}`;

function ageText(min) {
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `il y a ${h} h` : `il y a ${Math.floor(h / 24)} j`;
}

// ------------------------------------------------------------- mise en route
export function createMap(context) {
  ctx = context;
  bindControls();
  return { show, hide, onLocation, onData, reset, get flying() { return !!(M.flight && M.flight.flying); } };
}

function initLeaflet() {
  const st = S();
  const c = st.loc ? [st.loc.lat, st.loc.lon] : [FRANCE.lat, FRANCE.lon];
  M.map = createLeaflet('mapCanvas', {
    zoomControl: false,
    center: c,
    zoom: st.loc ? MAP.zoom : FRANCE.zoom,
    minZoom: 5,
    maxZoom: 18,
    tapTolerance: 15,
  });
  M.map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  M.zoneRenderer = canvas({ padding: 0.3 });
  M.zoneLayer = layerGroup().addTo(M.map);
  M.airportLayer = layerGroup().addTo(M.map);
  M.windLayer = layerGroup().addTo(M.map);
  M.stationLayer = layerGroup().addTo(M.map);
  M.terrainLayer = layerGroup().addTo(M.map);
  setBase(st.settings.mapBase || 'plan');
  M.map.on('zoomend', () => {
    const s = computeStep();
    if (s !== M.step) { M.step = s; renderWind(); }
  });
  M.map.on('moveend', () => {
    updateReloadButton();
    renderZones();
    renderAirports();
  });
  M.map.on('click', onMapClick);
  M.nav = createNavLayer({ map: M.map, ctx, getTime: () => M.t, winds: navWinds, openPopup });
  M.flight = createFlight({ map: M.map, ctx, winds: navWinds });
}

// Vents candidats pour une branche de navigation : grille AROME de la carte (si le point y est)
// et les cinq modèles du terrain, à la hauteur de croisière. Le calcul retient le pire.
function navWinds(lat, lon, iso, h) {
  const out = [];
  if (M.grid) {
    const n = nearestPoint(M.grid, lat, lon);
    if (n && n.km <= MAP.stepKm) {
      const w = windAt(n.point, iso, h);
      if (w) out.push({ speed: w.speed, dir: w.dir, src: 'AROME, carte' });
    }
  }
  const d = S().data;
  if (d) {
    for (const m of MODELS) {
      const md = d.models[m.key];
      const k = md ? md.idx.get(iso) : undefined;
      if (k == null) continue;
      const r = interpolateProfile(md.levels[k], h);
      if (r) out.push({ speed: r.speed, dir: r.dir, src: m.label });
    }
  }
  return out;
}

async function show(mode = 'meteo') {
  M.visible = true;
  if (!M.map) initLeaflet();
  M.mode = mode === 'nav' || mode === 'vol' ? mode : 'meteo';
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
  renderAll();
  renderWind();
  const on = layersOn();
  if (on.radar) showRadar();
  if (on.sat) showSat();
  await applyPending();
}

function hide() {
  M.visible = false;
  stopRadarAnim();
  if (M.flight) M.flight.setActive(false); // le vol continue d'enregistrer s'il est en cours
}

// Nouveau terrain choisi dans l'appli
function onLocation() {
  if (!M.map) return;
  const st = S();
  M.map.closePopup();
  renderTerrain();
  renderStations();
  if (!st.loc) return;
  M.pending = { lat: st.loc.lat, lon: st.loc.lon };
  if (M.visible) applyPending(); // sinon : à la prochaine ouverture de la carte
}

// Recentre la carte et charge les vents du nouveau terrain
function applyPending() {
  const c = M.pending;
  M.pending = null;
  if (!c) return ensureGrid();
  M.map.setView([c.lat, c.lon], Math.max(M.map.getZoom(), MAP.zoom));
  return ensureGrid({ center: c });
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
  if (M.grid) pickTime();
  renderAll();
  if (M.nav) M.nav.refresh();
  if (M.flight) M.flight.refresh();
  if (!M.visible) return;
  // Carte ouverte depuis longtemps : vents, radar et satellite remis à jour avec le reste
  if (!M.gridLoading && Date.now() - M.gridAt > REFRESH_MIN * 60e3) ensureGrid();
  const on = layersOn();
  if (on.radar && !M.radar.anim && Date.now() - M.radar.at > 5 * 60e3) showRadar();
  if (on.sat && Date.now() - M.sat.at > 5 * 60e3) showSat();
}

// « Effacer mes données »
function reset() {
  M.grid = null;
  M.gridAt = 0;
  M.gridStored = false;
  M.gridError = null;
  M.t = null;
  M.pending = null;
  M.gridSeq += 1;
  M.gridLoading = false;
  if (!M.map) return;
  M.map.closePopup();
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

// ------------------------------------------------------------- grille de vent
async function storeGrid(obj) {
  try {
    const c = await caches.open(DATA_CACHE);
    await c.put(GRID_KEY, new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } }));
  } catch (e) { /* pas de stockage : tant pis, la carte marche en ligne */ }
}

async function restoreGrid(center) {
  try {
    const c = await caches.open(DATA_CACHE);
    const r = await c.match(GRID_KEY);
    if (!r) return false;
    const o = await r.json();
    if (!o || !o.center || !Array.isArray(o.raw) || distanceKm(o.center, center) > 30) return false;
    M.grid = parseGrid(o.raw, o.points, o.center);
    M.gridAt = o.at || 0;
    M.gridStored = true;
    M.step = computeStep();
    pickTime();
    return true;
  } catch (e) {
    return false;
  }
}

// Charge (ou recharge) la grille. Sans centre imposé : celle déjà affichée, sinon le terrain.
async function ensureGrid({ center = null, force = false } = {}) {
  const st = S();
  const c = center || (M.grid ? M.grid.center : st.loc ? { lat: st.loc.lat, lon: st.loc.lon } : null);
  if (!c) { renderAll(); return; }
  const sameSpot = M.grid && distanceKm(M.grid.center, c) < 0.5;
  const fresh = sameSpot && !M.gridStored && Date.now() - M.gridAt < REFRESH_MIN * 60e3;
  if (fresh && !force) { renderAll(); return; }
  if (!M.grid) {
    await restoreGrid(c); // la dernière grille gardée s'affiche pendant le téléchargement
    renderAll();
  }
  if (!navigator.onLine) {
    M.gridError = 'pas de réseau';
    renderAll();
    return;
  }
  const seq = ++M.gridSeq;
  M.gridLoading = true;
  M.gridError = null;
  renderAll();
  try {
    const points = gridPoints(c);
    const json = await getJson(buildGridUrl(points), { timeout: MAP.timeoutMs, prio: 2 });
    if (seq !== M.gridSeq) return;
    const raw = slimGrid(json);
    M.grid = parseGrid(raw, points, c);
    M.gridAt = Date.now();
    M.gridStored = false;
    M.step = computeStep();
    pickTime();
    storeGrid({ center: c, at: M.gridAt, points, raw });
  } catch (e) {
    if (seq !== M.gridSeq) return;
    M.gridError = friendlyError(e);
  } finally {
    if (seq === M.gridSeq) {
      M.gridLoading = false;
      renderAll();
      if (M.nav) M.nav.refresh();
    }
  }
}

// Écart en pixels entre deux points voisins de la grille → combien en montrer
function computeStep() {
  if (!M.grid || !M.map) return 1;
  const mid = (MAP.n - 1) / 2;
  const a = M.grid.points.find((p) => p.r === mid && p.c === mid);
  const b = M.grid.points.find((p) => p.r === mid && p.c === mid + 1);
  if (!a || !b) return 1;
  const pa = M.map.latLngToContainerPoint([a.lat, a.lon]);
  const pb = M.map.latLngToContainerPoint([b.lat, b.lon]);
  return decimation(Math.hypot(pb.x - pa.x, pb.y - pa.y));
}

// ------------------------------------------------------------- heures
const gridNow = () => zonedIso(Date.now(), M.grid.timezone, M.grid.utcOffset);

function dayHours(date) {
  const st = S();
  let list = M.grid.times.filter((t) => t.startsWith(date));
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
  if (!M.grid) return [];
  const today = gridNow().slice(0, 10);
  return [...new Set(M.grid.times.map((t) => t.slice(0, 10)))].filter((d) => d >= today && dayHours(d).list.length);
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
  if (M.map) M.map.closePopup();
  renderTime();
  renderWind();
  renderInfo();
  if (M.nav) M.nav.refresh();
}

// ------------------------------------------------------------- affichage
function renderAll() {
  renderControls();
  renderTime();
  renderWind();
  renderInfo();
  renderLive();
  renderMsg();
  updateReloadButton();
}

function renderControls() {
  const on = layersOn();
  document.querySelectorAll('#mapLayers button[data-layer]').forEach((b) => b.setAttribute('aria-pressed', String(!!on[b.dataset.layer])));
  const hs = heights();
  const hi = hIdx();
  const box = $('#mapHeights');
  box.innerHTML = hs.map((h, i) => `<button type="button" role="radio" aria-checked="${i === hi}" data-h="${i}">${esc(h.label)}</button>`).join('');
  box.hidden = !on.wind;
}

function renderTime() {
  const days = gridDays();
  const row = $('#mapHourRow');
  if (!M.t || !days.length) {
    $('#mapDays').innerHTML = '';
    row.hidden = true;
    return;
  }
  row.hidden = false;
  const today = gridNow().slice(0, 10);
  const cur = M.t.slice(0, 10);
  $('#mapDays').innerHTML = days.map((d) => `<button type="button" role="tab" aria-selected="${d === cur}" data-mday="${d}">${esc(dayLabel(d, today))}</button>`).join('');
  const { list, win } = dayHours(cur);
  const i = Math.max(0, list.indexOf(M.t));
  const r = $('#mapHour');
  r.max = String(Math.max(0, list.length - 1));
  r.value = String(i);
  const m = minutesOf(M.t);
  const night = win && (m < win.start || m > win.end);
  $('#mapHourLabel').textContent = `${M.mode === 'nav' ? 'Départ ' : ''}${Number(M.t.slice(11, 13))} h${night ? ' · nuit' : ''}`;
  const di = days.indexOf(cur);
  $('#mapPrev').disabled = i <= 0 && di <= 0;
  $('#mapNext').disabled = i >= list.length - 1 && di >= days.length - 1;
}

function renderWind() {
  if (!M.windLayer) return;
  M.windLayer.clearLayers();
  if (!M.grid || !M.t || !layersOn().wind) return;
  const h = heights()[hIdx()].m;
  const L = S().profile && S().profile.limits;
  const u = unit();
  const mid = (MAP.n - 1) / 2;
  for (const p of M.grid.points) {
    if (M.step > 1 && ((p.r - mid) % M.step || (p.c - mid) % M.step)) continue;
    const w = windAt(p, M.t, h);
    if (!w) continue;
    const s = h <= 10 ? surfaceAt(p, M.t) : null;
    const g = s ? s.gust : null;
    const lvl = limitLevel(L, h, w.speed, g);
    const html = `<div class="wmk w${windClass(w.speed)} lim${lvl == null ? 0 : lvl}">${arrow(w.dir, w.speed, 'arm')}`
      + `<span><b>${fmtSpeed(w.speed, u)}</b>${isNum(g) ? `<i>${fmtSpeed(g, u)}</i>` : ''}</span></div>`;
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
  const fq = (ap.fq || []).filter((f) => f[1]).map((f) => `${f[0]} ${f[1]}`).join(' · ');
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
  if (M.grid) {
    const r = st.meta && st.meta[MAP.meta];
    const run = r && isNum(r.init) ? `, calcul de ${zonedIso(r.init * 1000, 'UTC', 0).slice(11, 13)} h UTC` : '';
    let txt = `Vent prévu ${MAP.label}${run}`;
    if (M.gridStored || M.gridError) txt += `, téléchargé ${shortDateTime(zonedIso(M.gridAt, tzOf(), offOf()))}`;
    parts.push(`${esc(txt)}.`);
  }
  if (M.t && st.verdicts && st.verdicts.get(M.t)) {
    const v = st.verdicts.get(M.t);
    parts.push(`<span class="mv v${v.level}">Ton terrain à ${Number(M.t.slice(11, 13))} h : ${VERDICT_SYM[v.level]} ${esc(VERDICT_NAME[v.level])}</span>`);
  }
  if (st.obs && st.obs.recal) {
    parts.push(`<span class="mwarn">Mesuré +${Math.round((st.obs.recal.factor - 1) * 100)} % au-dessus de la prévision près du terrain : la carte n'est pas corrigée.</span>`);
  }
  $('#mapInfo').innerHTML = parts.join(' ');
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
  p.innerHTML = parts.join(' ');
  p.hidden = !parts.length;
  const play = $('#mapRadarPlay');
  play.hidden = !on.radar || M.radar.frames.length < 2;
  play.textContent = M.radar.anim ? '■ Arrêter' : '▶ 2 dernières heures';
}

function renderLegend() {
  const u = unit();
  const edges = [0, ...WIND_STEPS];
  const chips = edges.map((lo, i) => `<span class="w${i}">${Math.round(speedFromKmh(lo, u))}</span>`).join('');
  $('#mapLegend').innerHTML = `<span class="mlscale">${chips}</span><small>${esc(speedLabel(u))}</small>`
    + '<span class="mlring"><i class="lim1"></i>proche de tes limites <i class="lim2"></i>au-delà</span>'
    + '<span class="mlring"><i class="sq"></i>mesure réelle</span>'
    + (layersOn().zones ? '<span class="mlring"><i class="zn"></i>zone interdite pour toi <i class="zc"></i>prudence</span>' : '');
}

function renderMsg() {
  const st = S();
  const box = $('#mapMsg');
  let txt = '';
  if (!st.loc) txt = 'Choisis un terrain, ou touche la carte pour voir la prévision d’un endroit.';
  else if (M.gridLoading && !M.grid) txt = 'Chargement des vents AROME…';
  else if (M.gridError && !M.grid) txt = `Vents de la carte indisponibles : ${M.gridError}.`;
  else if (M.grid && !M.t) txt = 'Plus de prévision AROME à venir dans ces données : actualise la carte.';
  else if (M.gridLoading) txt = 'Mise à jour des vents…';
  if ((M.mode === 'nav' && st.loc && !(M.gridLoading && !M.grid)) || M.mode === 'vol') txt = '';
  box.textContent = txt;
  box.hidden = !txt;
  box.classList.toggle('small', !!M.grid && !!M.t);
}

function updateReloadButton() {
  const btn = $('#mapReload');
  if (!M.map || M.gridLoading || (!S().loc && !M.grid)) { btn.hidden = true; return; }
  const c = M.map.getCenter();
  const ref = M.grid ? M.grid.center : S().loc;
  btn.hidden = distanceKm(ref, { lat: c.lat, lon: c.lng }) <= MAP.reloadKm;
}

// ------------------------------------------------------------- bulles d'information
function openPopup(latlng, html) {
  // Bulle sous les boutons du haut de la carte, déroulante si elle est trop longue
  const top = Math.round(($('.mapbar') && $('.mapbar').getBoundingClientRect().height) || 90) + 14;
  const maxHeight = Math.max(160, M.map.getSize().y - top - 60);
  popup({ maxWidth: 300, minWidth: 230, maxHeight, autoPanPaddingTopLeft: [12, top], autoPanPaddingBottomRight: [56, 12], className: 'mpop' })
    .setLatLng(latlng)
    .setContent(html)
    .openOn(M.map);
}

function whenText() {
  if (!M.t || !M.grid) return '';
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
    return `<tr><th>${esc(h.label)}</th><td>${arrow(w.dir, w.speed)}</td><td class="w${windClass(w.speed)}"><b>${fmtSpeed(w.speed, u)}</b></td><td>${cardinal(w.dir)} · ${pad3(w.dir)}°</td></tr>`;
  }).join('');
  const s = surfaceAt(p, M.t);
  const extra = [];
  if (s && isNum(s.gust)) extra.push(`rafales au sol ${fmtSpeed(s.gust, u)} ${esc(speedLabel(u))}`);
  if (s && isNum(s.precip)) extra.push(`pluie ${fmtDec(s.precip, 1)} mm`);
  if (s && isNum(s.clow)) extra.push(`nuages bas ${Math.round(s.clow)} %`);
  const dist = st.loc ? distanceKm(st.loc, p) : null;
  const meta = [MAP.label, whenText()];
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
  const dir = isNum(s.dir) ? `du ${cardinal(s.dir)} (${pad3(s.dir)}°)` : 'direction variable';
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

function favHtml(f, i) {
  return `<div class="pp"><b class="pph">${esc(f.name)}</b><small>Terrain favori${isNum(f.axis) ? ` · axe ${pad3(f.axis)}°` : ''}</small>`
    + `<button type="button" class="btn small" data-act="fav" data-i="${i}">Voir la prévision</button></div>`;
}

function terrainHtml() {
  const st = S();
  const lines = [];
  if (M.t && st.verdicts && st.verdicts.get(M.t)) {
    const v = st.verdicts.get(M.t);
    lines.push(`<p class="mv v${v.level}">${whenText()} : ${VERDICT_SYM[v.level]} ${esc(VERDICT_NAME[v.level])}</p>`);
    const reasons = (v.reasons || []).filter((r) => r.level >= 1).slice(0, 3);
    if (reasons.length) lines.push(`<ul class="ppr">${reasons.map((r) => `<li>${esc(r.text)}</li>`).join('')}</ul>`);
  }
  const axis = isNum(st.loc.axis) && !st.loc.anyDir ? `axe ${pad3(st.loc.axis)}° / ${pad3(st.loc.axis + 180)}°` : st.loc.anyDir ? 'toutes directions' : 'axe non renseigné';
  return `<div class="pp"><b class="pph">${esc(st.loc.name)}</b><small>Ton terrain · ${axis}</small>${lines.join('')}</div>`;
}

function onMapClick(e) {
  const ll = e.latlng;
  if (M.mode === 'nav') { M.nav.onMapClick(ll); return; }
  const n = M.grid && M.t ? nearestPoint(M.grid, ll.lat, ll.lng) : null;
  if (n && n.km <= MAP.stepKm * 0.75) {
    openPopup(ll, pointHtml(n.point, { lat: ll.lat, lng: ll.lng, km: n.km }));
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
    attribution: 'Radar <a href="https://www.rainviewer.com/">RainViewer</a>',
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
  if (k === 'wind') renderWind();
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
    if (M.map) M.map.closePopup();
    renderControls();
    renderWind();
  });
  $('#mapDays').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mday]');
    if (!b || !M.grid) return;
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
  $('#mapZoomIn').addEventListener('click', () => M.map && M.map.zoomIn());
  $('#mapZoomOut').addEventListener('click', () => M.map && M.map.zoomOut());
  $('#mapHome').addEventListener('click', () => {
    const st = S();
    if (M.map && st.loc) M.map.setView([st.loc.lat, st.loc.lon], Math.max(M.map.getZoom(), MAP.zoom));
  });
  $('#mapReload').addEventListener('click', () => {
    if (!M.map) return;
    const c = M.map.getCenter();
    ensureGrid({ center: { lat: +c.lat.toFixed(4), lon: +c.lng.toFixed(4) }, force: true });
  });
  $('#mapRadarPlay').addEventListener('click', toggleRadarAnim);
  $('#mapCanvas').addEventListener('click', onAction);
}
