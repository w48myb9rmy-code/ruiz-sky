// RUIZ SKY — la carte (lot 4 ; redessinée en v1.8.0)
// Fond dessiné par l'appli, Plan ou photo IGN, OpenStreetMap ; vent AROME par hauteur, chargé tout seul pour la partie
// visible, avec d'autant plus de points que l'on zoome (jusqu'à la maille du modèle) ; radar de pluie ; satellite ;
// balises et aérodromes ; zones aériennes ; terrain, axe et favoris.
// Le vent de la carte vient d'un seul modèle (AROME) : le verdict du terrain, calculé avec cinq modèles et les
// scénarios d'ensemble, reste la référence. L'heure est celle choisie dans toute l'appli (voir app.js).
import { map as createLeaflet, tileLayer, layerGroup, marker, divIcon, polygon, popup, control } from '../vendor/leaflet/leaflet.js';
import { MAP, SAT, AIR, MODELS } from './config.js';
import { access as airAccess, limitAmslFt, isSurface, nomZone, RELEVANT_AGL_FT } from './airspace.js';
import { airStackHtml } from './airui.js';
import { createNavLayer } from './navmap.js';
import { createFlight } from './flightui.js';
import {
  lattice, chooseLattice, latticePoints, expandBounds, spacingKm, spacingText, pxPerDeg, fieldWeight, buildFieldUrl, parseFieldBatch,
  windAt, surfaceAt, hasWindAt, recordTimes, nearestRecord, limitLevel, serializeRecords, restoreRecords,
} from './grid.js';
import * as store from './store.js';
import { getJson, friendlyError } from './meteo.js';
import { mapWait, limitState } from './quota.js';
import { distanceKm } from './obs.js';
import { satLatestTime } from './obsui.js';
import { VERDICT_ICON, VERDICT_NAME, buildScale } from './ui.js';
import { fmtSpeed, speedLabel, cardinal, windFrom, windDeg } from './units.js';
import { interpolateProfile } from './wind.js';
import { flecheSvg, ton } from './teintes.js';
import { FondDessine, creerNoms } from './fond.js';
import { chercher, peindre, placeTuile, PALETTES } from './tuiles.js';
import { Flux } from './flux.js';
import { Peigne, styleZone, texteZone, placerZones } from './zonescarte.js';
import { ventHtml, mesureHtml, aeroHtml, cotesAerodromes, decalerPastilles, terrainHtml as terrainMarque } from './reperes.js';
import { isNum, esc, $, dayLabel, shortDateTime, zonedIso, fmtDec, nextHourLabel, icon, fr, frHtml, ageText, GRAND, grandEcran } from './util.js';

const DATA_CACHE = 'ruizsky-data';
const FIELD_KEY = './__vents-carte-3.json';
// Anciens fichiers à effacer : grille fixe (avant v1.3.0), vents demandés sans « maille exacte » (avant v1.6.2)
const OLD_FIELD_KEYS = ['./__grille-carte.json', './__vents-carte-2.json'];
const FRANCE = { lat: 46.6, lon: 2.4, zoom: 5 };
const RADAR_OPACITY = 0.7;
const LOW_MAP = 360; // hauteur en px d'une carte « basse » : même seuil que « @container carte » dans css/app.css
const FONDS = ['dessin', 'plan', 'photo', 'osm'];
const NOM_FOND = { dessin: 'RUIZ SKY', plan: 'Plan IGN', photo: 'Photo IGN', osm: 'OpenStreetMap' };
const MODES = { meteo: 'carte', nav: 'nav', vol: 'vol' };

let ctx = null; // accès à l'appli : state(), vue(), setLocation(), saveSettings(), toast()

const M = {
  map: null,
  base: null,
  baseKey: null,
  noms: null,
  marques: new Map(), // flèches affichées : clé du point → { m, html }
  flux: null,
  windLayer: null,
  stationLayer: null,
  aeros: [], // aérodromes affichés : { ap, m }
  pastilles: [], // balises affichées : { id, m }
  decalages: new Map(), // pastilles écartées de ce qu'elles couvraient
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
  t: null, // heure montrée
  radar: { host: '', frames: [], at: 0, error: null, anim: null },
  sat: { id: null, time: null, at: 0 },
  visible: false,
  pending: null,
  mode: 'meteo', // 'meteo', 'nav' ou 'vol'
  nav: null,
  flight: null,
  ruban: null,
};

// ------------------------------------------------------------- outils
const S = () => ctx.state();
const unit = () => S().settings.speed;
const enPieds = () => S().settings.height === 'ft';
const heights = () => MAP.heights[enPieds() ? 'ft' : 'm'];
const layersOn = () => ({ wind: true, radar: false, sat: false, stations: true, zones: true, airports: true, ...(S().settings.mapLayers || {}) });
const hIdx = () => Math.min(Math.max(Number(S().settings.mapH) || 0, 0), heights().length - 1);
const limite = () => { const p = S().profile; return p && p.limits ? p.limits.aloft : undefined; };
const pad3 = (a) => String(Math.round(((a % 360) + 360) % 360)).padStart(3, '0');
const tzOf = () => M.tz || (S().data && S().data.timezone) || 'Europe/Paris';
const offOf = () => (M.tz ? M.off : (S().data && S().data.utcOffset) || 0);
const localHHMM = (ms) => { const s = zonedIso(ms, tzOf(), offOf()); return `${Number(s.slice(11, 13))} h ${s.slice(14, 16)}`; };
const ageMin = (ms) => Math.max(0, Math.round((Date.now() - ms) / 60000));
const coordsText = (lat, lon) => `${(+lat).toFixed(4)}, ${(+lon).toFixed(4)}`;
const HT = (t) => Number(t.slice(11, 13));

// Ce que chaque onglet montre. Nav et Vol : zones et aérodromes toujours ; vent et balises en Nav seulement s'il les demande
function montre(k) {
  if (M.mode === 'meteo' || k === 'radar' || k === 'sat') return layersOn()[k];
  if (k === 'zones' || k === 'airports') return true;
  return M.mode === 'nav' && !!S().settings.navVent;
}
// Hauteur du vent dessiné : celle choisie sur la carte ; en Nav, la hauteur de croisière
const hauteur = () => (M.mode === 'nav' ? S().machine.cruiseM : heights()[hIdx()].m);

// ------------------------------------------------------------- mise en route
export function createMap(context) {
  ctx = context;
  bindControls();
  ctx.lierRuban($('#rubanM'));
  return { show, hide, onLocation, onData, heure, reset, get flying() { return !!(M.flight && M.flight.flying); } };
}

function initLeaflet() {
  const st = S();
  const c = st.loc ? [st.loc.lat, st.loc.lon] : [FRANCE.lat, FRANCE.lon];
  store.remove('mapUse'); // ancien compte de la carte (avant la v1.4.1) : remplacé par quota.js
  M.map = createLeaflet('mapCanvas', {
    zoomControl: false,
    attributionControl: false,
    center: c,
    zoom: st.loc ? MAP.zoom : FRANCE.zoom,
    minZoom: 5,
    maxZoom: 18,
    tapTolerance: 15,
    // Pas de zoom au double toucher : zoom à deux doigts ou avec les boutons + et −
    doubleClickZoom: false,
  });
  // En bas, le dernier ajouté se place à gauche : l'échelle, puis les sources (Leaflet est cité au pied de Prévision)
  control.attribution({ position: 'bottomleft', prefix: false }).addTo(M.map);
  control.scale({ position: 'bottomleft', imperial: false, maxWidth: 80 }).addTo(M.map);
  for (const [nom, z] of [['flux', 350], ['noms', 440], ['etiquettes', 450]]) { const p = M.map.createPane(nom); p.style.zIndex = z; p.style.pointerEvents = 'none'; }
  M.zoneRenderer = new Peigne({ padding: 0.3 });
  M.zoneLayer = layerGroup().addTo(M.map);
  M.flux = new Flux().addTo(M.map);
  M.airportLayer = layerGroup().addTo(M.map);
  M.windLayer = layerGroup().addTo(M.map);
  M.stationLayer = layerGroup().addTo(M.map);
  M.terrainLayer = layerGroup().addTo(M.map);
  setBase(st.settings.mapFond);
  // Après chaque geste : les points déjà chargés s'affichent tout de suite, les autres se chargent
  // quand la carte ne bouge plus
  M.map.on('moveend', () => {
    // En vol, la carte suit la position : tant qu'elle n'a presque pas bougé, ce qui est dessiné autour suffit (batterie)
    if (M.mode === 'vol') {
      const c2 = M.map.project(M.map.getCenter());
      const o = M.ancre;
      if (o && o.z === M.map.getZoom() && o.p.distanceTo(c2) < 70) return;
      M.ancre = { z: M.map.getZoom(), p: c2 };
    } else M.ancre = null;
    renderWind();
    renderZones();
    renderAirports();
    renderEtiquettes();
    renderInfo();
    renderMsg();
    scheduleField();
  });
  M.map.on('zoomstart', () => M.map.getPane('etiquettes').classList.add('bouge'));
  M.map.on('click', onMapClick);
  // Bulles : la carte revient là où elle était quand on referme une bulle qui l'avait décalée,
  // sauf si on l'a déplacée ou zoomée entre-temps
  // (la bulle ouverte est suivie par ces évènements : son élément reste un instant à l'écran le temps de s'effacer)
  // Classe « bulle » : sur une carte basse, les commandes s'effacent le temps de la lecture (css/app.css)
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
  M.nav = createNavLayer({ map: M.map, ctx, getTime: () => M.t, winds: navWinds, openPopup, etiquettes: renderEtiquettes });
  M.flight = createFlight({ map: M.map, ctx, winds: navWinds, route: () => M.nav.trajet() });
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
  const was = M.mode;
  M.mode = mode === 'nav' || mode === 'vol' ? mode : 'meteo';
  $('#mapView').dataset.mode = MODES[M.mode];
  if (!M.map) initLeaflet();
  if (M.mode !== was) {
    closeInfo(); // la bulle d'un onglet ne reste pas ouverte dans l'autre
    $('#mapPanneau').scrollTop = 0;
  }
  if (M.mode === 'vol') setFull(false); // en vol, le panneau (hauteur, vitesse, retour) reste toujours visible
  majHeure();
  if (M.base && M.baseKey === 'dessin') M.base.teinter(ctx.palette());
  M.nav.setActive(M.mode === 'nav');
  M.flight.setActive(M.mode === 'vol');
  M.map.invalidateSize();
  renderControls();
  renderTemps();
  renderTerrain();
  renderStations();
  renderZones();
  renderAirports();
  if (M.mode === 'nav') M.nav.montrer();
  if (grandEcran()) remplirLegende();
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

// ------------------------------------------------------------- l'heure, commune à toute l'appli
// Sans prévision du terrain, l'heure en cours
const gridNow = () => zonedIso(Date.now(), tzOf(), offOf());
function majHeure() {
  const v = ctx.vue();
  M.t = v ? v.t : `${gridNow().slice(0, 13)}:00`;
}
function renderTemps() {
  const v = ctx.vue();
  $('.mtemps').classList.toggle('sans', !v);
  if (v) ctx.rubans(v);
}
// Une autre heure vient d'être choisie (ici ou dans un autre onglet)
function heure() {
  if (!M.map) return;
  const avant = M.t;
  majHeure();
  if (M.t === avant || !M.visible) return;
  closeInfo();
  renderWind();
  renderTerrain();
  renderInfo();
  renderMsg();
  // Pendant que le doigt glisse sur le ruban, la route se recalcule un peu après
  clearTimeout(M.navT);
  M.navT = setTimeout(() => { if (M.nav) M.nav.refresh(); }, M.mode === 'nav' ? 40 : 300);
  scheduleField(); // au-delà de l'échéance d'AROME HD, la carte repasse sur AROME
}

// ------------------------------------------------------------- plein écran
// La carte prend tout l'écran : onglets et couches masqués. Restent les hauteurs, les boutons de la carte et le ruban
// des heures. La carte ne bouge pas pendant le passage : ce qui était sous le doigt reste au même endroit de l'écran.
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
  if (!on) ctx.measure(); // onglets de retour : nouvelles mesures (l'écran a pu tourner)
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
// ou réglages changés (unités, hauteurs, limites, heures affichées, thème)
function onData() {
  if (!M.map) return;
  majHeure();
  if (M.base && M.baseKey === 'dessin') M.base.teinter(ctx.palette());
  renderTemps();
  renderTerrain();
  renderStations();
  renderZones();
  renderAirports();
  renderAll();
  if (M.nav) M.nav.refresh();
  if (M.flight) M.flight.refresh();
  if (!M.visible) return;
  if (grandEcran()) remplirLegende();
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
// Sur la photo ou l'image satellite, tout ce qui est écrit passe en clair avec un halo sombre, quel que soit le thème
const surImage = () => M.baseKey === 'photo' || layersOn().sat;
const teinteCarte = () => (surImage() ? 'nuit' : ctx.palette());
function majImage() {
  const el = $('.mapwrap');
  const oui = surImage();
  if (el.hasAttribute('data-image') === oui) return;
  el.toggleAttribute('data-image', oui);
  if (!M.nav) return; // carte en construction : elle se dessine juste après
  renderZones();
  renderWind();
  renderEtiquettes();
}
// Fond dessiné par l'appli (tuiles vectorielles de l'IGN) ; si son serveur ne répond pas, le Plan IGN prend sa place
function setBase(key) {
  const k = FONDS.includes(key) ? key : 'dessin';
  if (M.base) { M.map.removeLayer(M.base); M.base = null; }
  if (M.noms) { M.noms.fermer(); M.noms = null; nomsPoses = []; }
  M.baseKey = k;
  M.map.getContainer().dataset.fond = k;
  majImage();
  if (k === 'dessin') {
    let rates = 0;
    M.base = new FondDessine({ palette: ctx.palette(), attribution: MAP.tiles.plan.attribution });
    M.noms = creerNoms(M.map, M.base, boitesNoms, (B) => { nomsPoses = B; masquer(zonesPosees.concat(B)); });
    M.base.on('tileload', () => { rates = 0; });
    M.base.on('tileerror', () => {
      rates += 1;
      if (rates < 4 || !navigator.onLine || M.baseKey !== 'dessin') return;
      setBase('plan');
      ctx.toast('Fond RUIZ SKY indisponible pour l’instant : Plan IGN à la place');
    });
    M.base.addTo(M.map);
    return;
  }
  const def = MAP.tiles[k];
  // className : sert seulement au style (fond assombri en thème sombre, voir css/app.css)
  M.base = tileLayer(def.url, { maxNativeZoom: def.maxNativeZoom, maxZoom: 19, attribution: def.attribution, zIndex: 1, className: `base base-${k}` }).addTo(M.map);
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
  const v = chooseLattice(M.map.getZoom(), c.lat, hauteur(), { hdOk });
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
  if (!v || (!montre('wind') && M.mode === 'meteo')) { renderMsg(); return; }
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
    if (recs.length && !M.recs.size) remember(recs);
  } catch (e) { /* rien de gardé */ }
}

// ------------------------------------------------------------- affichage
function renderAll() {
  renderControls();
  renderWind();
  renderInfo();
  renderLive();
  renderMsg();
  renderEtiquettes();
}

function renderControls() {
  const on = layersOn();
  document.querySelectorAll('#mapLayers button[data-layer]').forEach((b) => b.setAttribute('aria-pressed', String(!!on[b.dataset.layer])));
  const hs = heights();
  const hi = hIdx();
  const box = $('#mapHeights');
  // Du plus haut au sol, comme dans l'air
  box.innerHTML = `<small aria-hidden="true">${enPieds() ? 'ft' : 'm'}</small>${hs.map((h, i) => `<button type="button" role="radio" aria-checked="${i === hi}" data-h="${i}" aria-label="${esc(fr(i ? h.label : 'Au sol'))}">${esc(fr(h.label.replace(/ (m|ft)$/, '')))}</button>`).reverse().join('')}`;
  box.hidden = !on.wind;
  const v = $('#navVent');
  if (v) v.setAttribute('aria-pressed', String(!!S().settings.navVent));
}

// Flèches des points chargés de la vue. Tant qu'AROME HD n'est pas arrivé, AROME le remplace.
// Une flèche déjà en place change d'heure sans être recréée : le doigt peut glisser sur le ruban.
function renderWind() {
  if (!M.windLayer) return;
  let v = currentView();
  M.view = v;
  const h = hauteur();
  const L = S().profile && S().profile.limits;
  const u = unit();
  const lim = limite();
  const liste = [];
  if (v && M.t && montre('wind')) {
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
      // Au sol, les rafales comptent dans la couleur du chiffre ; elles sont écrites dans la bulle au toucher
      const s = h <= 10 ? surfaceAt(p, M.t) : null;
      liste.push({ p, w, html: ventHtml(w, u, lim, h <= 10 ? limitLevel(L, h, w.speed, s ? s.gust : null) || 0 : 0) });
    }
  }
  const vus = new Set();
  for (const { p, html } of liste) {
    vus.add(p.key);
    const q = M.marques.get(p.key);
    if (!q) {
      const m = marker([p.lat, p.lon], { icon: divIcon({ className: 'mk', html, iconSize: null }), keyboard: false });
      const o = { m, html, p };
      m.on('click', (e) => openPopup(e.latlng, pointHtml(o.p, null)));
      m.addTo(M.windLayer);
      M.marques.set(p.key, o);
      continue;
    }
    q.p = p;
    if (q.html !== html) { q.html = html; const el = q.m.getElement(); if (el) el.innerHTML = html; }
  }
  let neuves = false;
  for (const [k, q] of M.marques) if (!vus.has(k)) { M.windLayer.removeLayer(q.m); M.marques.delete(k); } else if (!q.vue) { q.vue = true; neuves = true; }
  if (neuves) { masquer(boitesPrises().concat(zonesPosees, nomsPoses)); renderEtiquettes(); }
  // Le courant suit un peu après : il se dessine d'un coup pour toute la vue
  clearTimeout(M.fluxT);
  M.fluxT = setTimeout(() => {
    if (!M.map || !M.flux) return;
    const z = M.map.getZoom();
    const px = v ? pxPerDeg(z, M.map.getCenter().lat) : null;
    const cell = v ? lattice(v.key).cell : 0;
    M.flux.montrer({
      points: M.mode === 'meteo' ? liste.map(({ p, w }) => ({ lat: p.lat, lng: p.lon, v: w.speed, d: w.dir })) : [],
      ecart: v ? Math.max(px.lon * cell * v.sj, px.lat * cell * v.si) : 1, limite: lim, palette: teinteCarte(),
    });
  }, M.marques.size && liste.length ? 60 : 0);
}

function renderStations() {
  if (!M.stationLayer) return;
  M.stationLayer.clearLayers();
  M.pastilles = [];
  const st = S();
  if (!montre('stations') || !st.obs || !st.obs.compared) return;
  for (const s of st.obs.compared) {
    if (!isNum(s.lat) || !isNum(s.lon)) continue;
    const m = marker([s.lat, s.lon], { icon: divIcon({ className: 'mk', html: mesureHtml(s, unit(), limite()), iconSize: null }), keyboard: false, zIndexOffset: 500 })
      .on('click', (e) => openPopup(e.latlng, stationHtml(s)))
      .addTo(M.stationLayer);
    M.pastilles.push({ id: s.id, m });
    decaler(m, M.decalages.has(s.id) ? M.decalages.get(s.id) : [0, 0]);
  }
}
function decaler(m, d) {
  const el = m.getElement() && m.getElement().firstElementChild;
  if (!el) return;
  el.classList.toggle('cachee', !d);
  const [dx, dy] = d || [0, 0];
  el.style.translate = dx || dy ? `${dx}px ${dy}px` : '';
  el.dataset.pointe = dy < 0 ? 'bas' : dy > 0 ? 'haut' : dx > 0 ? 'gauche' : dx < 0 ? 'droite' : '';
  const bord = el.offsetWidth / 2 - 14;
  el.style.setProperty('--px', dy ? `${Math.max(-bord, Math.min(bord, -dx))}px` : '0px');
}
// Aérodrome et mesure au même endroit (METAR), ou balise sous l'étiquette du terrain : les deux se lisent
function placerPastilles() {
  if (!M.pastilles.length) return;
  const pris = boites('#mapCanvas .amk svg, #mapCanvas .tmk .axe g', 0).concat(boites('#mapCanvas .amk span, #mapCanvas .fmk, #mapCanvas .wpt', 2));
  const dessus = boites('#mapCanvas .tmk .pin', 0).concat(boites('#mapCanvas .tbul', 2));
  const P = M.pastilles.map(({ m }) => { const p = M.map.latLngToContainerPoint(m.getLatLng()); return { x: p.x, y: p.y, w: m.getElement().firstElementChild.offsetWidth }; });
  M.decalages = new Map(decalerPastilles(P, pris, dessus).map((d, i) => { decaler(M.pastilles[i].m, d); return [M.pastilles[i].id, d]; }));
}

// ------------------------------------------------------------- espaces aériens et aérodromes
const airZones = () => { const a = S().air; return a && a.zones && Array.isArray(a.zones.zones) ? a.zones.zones : null; };
const airQnh = () => { const an = S().airAn; return an && isNum(an.qnh) ? an.qnh : AIR.qnhFallback; };

// Plancher d'une zone (ft au-dessus de la mer) ; 0 : elle part du sol
const plancher = (z) => (isSurface(z.lo) ? 0 : limitAmslFt(z.lo, 0, airQnh()));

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
  M.zonesVues = [];
  const zones = airZones();
  if (!zones || !montre('zones')) return;
  const b = M.map.getBounds().pad(0.25);
  const w = b.getWest(), e = b.getEast(), sth = b.getSouth(), n = b.getNorth();
  const prof = S().profile || {};
  const pal = teinteCarte();
  const list = [];
  for (const z of zones) {
    if (!z.b || z.b[2] < w || z.b[0] > e || z.b[3] < sth || z.b[1] > n) continue;
    // Zone assez basse pour concerner un paramoteur (plancher sous AIR.mapFloorFt, terrain au niveau de la mer)
    const bas = plancher(z);
    if (!isNum(bas) || bas >= AIR.mapFloorFt) continue;
    list.push({ z, bas, lvl: airAccess(z, prof).level });
  }
  list.sort((a, b2) => a.lvl - b2.lvl || b2.bas - a.bas); // les zones interdites, puis les plus basses, dessinées au-dessus
  for (const q of list) {
    q.style = styleZone(q.z, q.lvl, pal);
    polygon(zoneLatLngs(q.z), { ...q.style, renderer: M.zoneRenderer, interactive: false }).addTo(M.zoneLayer);
  }
  M.zonesVues = list;
}

const APT_KIND = {
  0: 'Aérodrome', 1: 'Terrain de vol à voile', 2: 'Aérodrome', 3: 'Aéroport international', 4: 'Hélistation militaire',
  5: 'Base aérienne militaire', 6: 'Terrain ULM', 7: 'Hélistation', 9: 'Aérodrome', 10: 'Hydrobase', 11: 'Piste',
  12: 'Piste agricole', 13: 'Altiport',
};

function renderAirports() {
  if (!M.airportLayer) return;
  M.airportLayer.clearLayers();
  M.aeros = [];
  const a = S().air;
  const list = a && a.airports && Array.isArray(a.airports.airports) ? a.airports.airports : null;
  if (!list || !montre('airports') || M.map.getZoom() < 8) return;
  const b = M.map.getBounds().pad(0.1);
  for (const ap of list) {
    if (ap.t === 8 || !Array.isArray(ap.p)) continue; // fermé
    const [lon, lat] = ap.p;
    if (!b.contains([lat, lon])) continue;
    const heli = ap.t === 4 || ap.t === 7;
    if (heli && M.map.getZoom() < 10) continue;
    const m = marker([lat, lon], { icon: divIcon({ className: 'mk', html: aeroHtml(ap), iconSize: null }), keyboard: false, zIndexOffset: 300 })
      .on('click', (ev) => openPopup(ev.latlng, airportHtml(ap)))
      .addTo(M.airportLayer);
    M.aeros.push({ ap, m });
  }
  M.aeros.sort((q, r) => !!r.ap.sk - !!q.ap.sk || !!r.ap.icao - !!q.ap.icao); // parachutage, puis code officiel, puis les autres
  placerAeros();
}
// Deux aérodromes proches : leurs noms ne se couvrent pas
function placerAeros() {
  const L = M.aeros.map((q) => {
    const el = q.m.getElement().firstElementChild;
    const p = M.map.latLngToContainerPoint(q.m.getLatLng());
    const s = el.querySelector('span');
    if (!q.w && s) q.w = s.offsetWidth; // mesurée une fois : un nom effacé n'a plus de largeur
    return { el, x: p.x, y: p.y, w: q.w || 0, para: q.ap.sk };
  });
  const terrain = boites('#mapCanvas .tmk .pin', 0).concat(boites('#mapCanvas .tbul', 2));
  cotesAerodromes(L, terrain).forEach((c, i) => { for (const k of ['g', 'h', 'b']) L[i].el.classList.toggle(k, c === k); L[i].el.classList.toggle('nu', c === ''); });
}

function airportHtml(ap) {
  const kind = APT_KIND[ap.t] || 'Aérodrome';
  const meta = [kind];
  if (ap.icao) meta.push(ap.icao);
  if (Array.isArray(ap.e) && isNum(ap.e[0])) meta.push(`altitude ${Math.round(ap.e[1] === 1 ? ap.e[0] * 0.3048 : ap.e[0])} m`);
  if (ap.rw && ap.rw.length) { const L = []; for (let i = 0; i < ap.rw.length; i += 2) L.push(ap.rw.slice(i, i + 2).join('/')); meta.push(`piste${L.length > 1 ? 's' : ''} ${L.join(' et ')}`); }
  const st = S();
  const dist = st.loc ? distanceKm(st.loc, { lat: ap.p[1], lon: ap.p[0] }) : null;
  if (isNum(dist)) meta.push(`à ${fmtDec(dist, 1)} km de ton terrain`);
  const fq = (ap.fq || []).filter((f) => f[1]).map((f) => `${nomZone(f[0])}\u00a0${f[1]}`).join(', ');
  const lines = [];
  if (fq) lines.push(`<p>Fréquences : ${esc(fq)}</p>`);
  if (ap.ppr) lines.push('<p>Accord préalable de l’exploitant obligatoire (PPR).</p>');
  if (ap.pr) lines.push('<p>Terrain privé.</p>');
  if (ap.sk) lines.push('<p class="mwarn"><b>Parachutage</b> : largages au-dessus de ce terrain, jusqu’à plusieurs milliers de mètres. Passe au large.</p>');
  if (!(ap.t === 4 || ap.t === 7)) lines.push(`<p class="ppnote">${st.profile && st.profile.radio ? 'Respecte le circuit et les consignes du terrain (carte VAC).' : 'Sans radio : reste à l’écart de son circuit de piste, et n’y atterris qu’avec l’accord du terrain.'}</p>`);
  else lines.push('<p class="ppnote">Hélicoptères à basse hauteur (secours, notamment) : passe au large.</p>');
  return `<div class="pp"><b class="pph">${esc(nomZone(ap.n))}</b><small>${esc(meta.join(', '))}</small>${lines.join('')}</div>`;
}

function renderTerrain() {
  if (!M.terrainLayer) return;
  M.terrainLayer.clearLayers();
  const st = S();
  (st.favs || []).forEach((f, i) => {
    if (st.loc && Math.abs(f.lat - st.loc.lat) < 0.0005 && Math.abs(f.lon - st.loc.lon) < 0.0005) return;
    marker([f.lat, f.lon], { icon: divIcon({ className: 'mk', html: `<div class="fmk">${icon('i-star')}</div>`, iconSize: null }), keyboard: false, zIndexOffset: 800 })
      .on('click', (e) => openPopup(e.latlng, favHtml(f, i)))
      .addTo(M.terrainLayer);
  });
  if (!st.loc) return;
  const h = heights()[hIdx()].m;
  const w = M.mode === 'meteo' && M.t ? ctx.ventTerrain(M.t, h) : null;
  const r = st.verdicts && M.t ? st.verdicts.get(M.t) : null;
  marker([st.loc.lat, st.loc.lon], {
    icon: divIcon({
      className: 'mk terrain', iconSize: null,
      html: terrainMarque({
        axe: isNum(st.loc.axis) && !st.loc.anyDir ? st.loc.axis : null, niveau: r ? r.level : null,
        vent: w ? fr(`${fmtSpeed(w.speed, unit())} ${speedLabel(unit())}`) : null, ou: fr(h <= 10 ? 'au sol' : `à ${heights()[hIdx()].label}`),
      }),
    }),
    keyboard: false, zIndexOffset: 1000,
  })
    .on('click', (e) => openPopup(e.latlng, terrainHtml()))
    .addTo(M.terrainLayer);
}

// ------------------------------------------------------------- noms et étiquettes, sans jamais se recouvrir
let mesureur = null;
function mesurer(t) {
  if (!mesureur) { mesureur = document.createElement('canvas').getContext('2d'); mesureur.font = '700 11.5px B612, -apple-system, "Segoe UI", Roboto, sans-serif'; }
  return mesureur.measureText(t).width;
}
let zonesPosees = []; // boîtes des étiquettes de zones
let nomsPoses = []; // boîtes des noms de villes écrits par-dessus une flèche
// Place déjà prise dans la vue : commandes, terrain, mesures, aérodromes, points de la route
// Un repère encore en train de glisser après un zoom (appareil lent) compte à sa place d'arrivée, pas là où il passe
function boites(sel, m) {
  const o = M.map.getContainer().getBoundingClientRect();
  return [...document.querySelectorAll(sel)].map((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width) return null;
    let [dx, dy] = [-o.left, -o.top];
    const mk = el.closest('.leaflet-marker-icon');
    if (mk && mk._leaflet_pos) {
      const p = M.map.layerPointToContainerPoint(mk._leaflet_pos);
      const q = mk.getBoundingClientRect();
      [dx, dy] = [p.x - q.left, p.y - q.top];
    }
    return [r.left + dx - m, r.top + dy - m, r.right + dx + m, r.bottom + dy + m];
  }).filter(Boolean);
}
const boitesCommandes = () => boites('.mhaut > *, .mhauteurs, .mcote, .vechelle, .falerts, .mapmsg.small', 4).concat(boites('#mapCanvas .leaflet-control-scale, #mapCanvas .leaflet-control-attribution', 2));
// Sous l'heure et la batterie du téléphone, rien ne se lit
const boiteHaut = () => { const h = $('.mhaut').getBoundingClientRect().top - M.map.getContainer().getBoundingClientRect().top - 6; return h > 8 ? [[0, 0, 4000, h]] : []; };
const boitesPrises = () => boiteHaut().concat(boitesCommandes(), M.nav && M.mode === 'nav' ? M.nav.boites() : [], boites('#mapCanvas .tmk .axe g', 6), boites('#mapCanvas .sta:not(.cachee), #mapCanvas .amk svg, #mapCanvas .amk span, #mapCanvas .wpt, #mapCanvas .tbul, #mapCanvas .tmk .pin, #mapCanvas .fmk', 3));
// Une flèche et son chiffre : on les évite tant qu'il y a de la place à côté
function boitesVent() {
  return [...M.marques.values()].map(({ m }) => { const p = M.map.latLngToContainerPoint(m.getLatLng()); return [p.x - 11, p.y - 9, p.x + 31, p.y + 9]; });
}
const boitesNoms = () => ({ pris: boitesPrises().concat(zonesPosees), doux: boitesVent() });
// Une flèche à moitié cachée par un bouton, une pastille ou une étiquette s'efface : elle ne se lirait pas
function masquer(B) {
  for (const { m } of M.marques.values()) {
    const el = m.getElement();
    if (!el) continue;
    const p = M.map.latLngToContainerPoint(m.getLatLng());
    const cache = B.some(([a, b, c, d]) => p.x - 9 < c && p.x + 27 > a && p.y - 7 < d && p.y + 7 > b);
    if (el.classList.contains('cachee') !== cache) el.classList.toggle('cachee', cache);
  }
}

function renderEtiquettes() {
  clearTimeout(M.etiqT);
  M.etiqT = setTimeout(() => {
    if (!M.map || !M.visible) return;
    placerAeros();
    placerPastilles();
    const pane = M.map.getPane('etiquettes');
    const { x: W, y: H } = M.map.getSize();
    const haut = $('.mhaut').getBoundingClientRect().bottom - M.map.getContainer().getBoundingClientRect().top;
    const zoom = M.map.getZoom();
    const L = zoom < 9 ? [] : (M.zonesVues || []).filter((q) => q.bas < RELEVANT_AGL_FT).sort((a, b) => a.bas - b.bas || b.lvl - a.lvl).slice(0, 14).map((q) => ({
      R: zoneLatLngs(q.z).map((r) => r.map((ll) => { const p = M.map.latLngToContainerPoint(ll); return [p.x, p.y]; })),
      bas: q.bas, lignes: texteZone(q.z, enPieds()), dents: !!q.style.dents, couleur: q.style.color,
    }));
    const { etiquettes, boites } = placerZones(L, { vue: [0, haut, W, H - 24], pris: boitesPrises(), doux: boitesVent(), max: Math.round(Math.min(9, 2 + (W * H) / 60000)), mesurer });
    zonesPosees = boites;
    masquer(boites.concat(nomsPoses));
    const o = M.map.containerPointToLayerPoint([0, 0]);
    pane.innerHTML = etiquettes.map((q) => `<span class="ze" style="width:${Math.ceil(q.w)}px;color:${q.couleur};transform:translate(${Math.round(q.x + o.x)}px,${Math.round(q.y + o.y)}px)">${q.lignes.map(esc).join('<br>')}</span>`).join('');
    pane.classList.remove('bouge');
    if (M.noms) M.noms.ecrire();
  }, 90);
}

function renderInfo() {
  const st = S();
  const v = M.view;
  const parts = [];
  if (v && M.marques.size) {
    const Lt = lattice(v.key);
    const r = st.meta && st.meta[Lt.meta];
    const run = r && isNum(r.init) ? `, calcul de ${zonedIso(r.init * 1000, 'UTC', 0).slice(11, 13)} h UTC` : '';
    let txt = `Vent prévu ${Lt.label}${run}, un point tous les ${spacingText(v.key, v.si, v.sj, M.map.getCenter().lat)}`;
    if (v.si === 1 && v.sj === 1) txt += ' (maille du modèle)';
    // Points pas mis à jour (hors ligne, serveur indisponible) : on dit de quand ils datent
    const old = [...M.recs.values()].filter((x) => x.lattice === v.key && !isFresh(x));
    if (old.length && (M.error || !navigator.onLine)) txt += `, téléchargé ${shortDateTime(zonedIso(Math.min(...old.map((x) => x.at)), tzOf(), offOf()))}`;
    parts.push(`${txt}.`);
  }
  parts.push('Le vent de la carte vient d’un seul modèle : ton verdict, au pire des cinq, reste la référence. Entre les flèches, les traits montrent seulement l’allure du courant.');
  parts.push('Fond dessiné par l’appli d’après les données de l’IGN.');
  $('#mapInfo').textContent = fr(parts.join(' '));
  const a = $('#mapAvis');
  const recal = st.obs && st.obs.recal;
  a.hidden = !recal;
  if (recal) a.textContent = fr(`Mesuré ${Math.round((recal.factor - 1) * 100)} % plus fort que prévu près du terrain : les flèches de la carte ne sont pas corrigées.`);
}

function renderLive(frame) {
  const on = layersOn();
  const parts = [];
  if (on.radar) {
    const f = frame || M.radar.frames[M.radar.frames.length - 1];
    if (M.radar.error && !f) parts.push(`Radar de pluie indisponible (${esc(M.radar.error)}).`);
    else if (f) parts.push(`Pluie à ${localHHMM(f.time * 1000)} (${ageText(ageMin(f.time * 1000))}).`);
    else parts.push('Pluie : chargement…');
  }
  if (on.sat) {
    if (M.sat.time) parts.push(`Satellite à ${localHHMM(Date.parse(M.sat.time))} (${ageText(ageMin(Date.parse(M.sat.time)))}).`);
    else parts.push('Satellite : dernière image Meteosat.');
  }
  $('#mapLive').innerHTML = frHtml(parts.join(' '));
  $('#mapLiveRow').hidden = !parts.length;
  const play = $('#mapRadarPlay');
  play.hidden = !on.radar || M.radar.frames.length < 2;
  play.innerHTML = M.radar.anim ? `${icon('i-stop')}<span>Arrêter</span>` : `${icon('i-play')}<span>2 dernières heures</span>`;
}

function renderMsg() {
  const st = S();
  const box = $('#mapMsg');
  const shown = M.marques.size > 0;
  const windOn = montre('wind');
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
  else if (windOn && M.loading) { txt = shown ? 'Chargement des vents…' : 'Chargement des vents AROME…'; }
  else if (windOn && M.error) {
    // « nouvel essai dans une minute » n'est pas redit quand le motif l'annonce déjà (serveur saturé, limite à la minute)
    txt = shown ? `Vents non mis à jour (${M.error})${/essai/.test(M.error) ? '' : ' : nouvel essai dans une minute'}.` : `Vents de la carte indisponibles : ${M.error}.`;
    small = shown;
  } else if (windOn && !shown && M.times.length && M.t && !M.times.includes(M.t)) {
    // L'heure choisie sort de ce qu'AROME calcule : on dit où il commence, ou où il s'arrête
    const jour = (t) => { const d = dayLabel(t.slice(0, 10), gridNow().slice(0, 10)); return d === 'Aujourd\'hui' ? '' : ` ${d.toLowerCase()} à`; };
    const [a, b] = [M.times[0], M.times[M.times.length - 1]];
    txt = M.t < a ? `Heure passée : les vents de la carte commencent à ${HT(a)} h.` : `Les vents de la carte s'arrêtent${jour(b)} ${HT(b)} h (limite d'AROME).`;
  }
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
  // sauf la place des alertes de vol, toujours visibles
  const { x: w, y: h } = M.map.getSize();
  const low = h <= LOW_MAP;
  const top = low ? 10 : Math.round($('.mhaut').getBoundingClientRect().bottom - M.map.getContainer().getBoundingClientRect().top) + 12;
  // En vol, la bande des alertes, au bas de la carte, n'est jamais couverte
  const bas = 30 + (M.mode === 'vol' ? Math.round($('#flightAlerts').getBoundingClientRect().height) : 0);
  const left = 12 + (parseFloat(getComputedStyle($('.mhaut')).paddingLeft) || 0); // téléphone couché : pas sous l'encoche
  const maxHeight = Math.round(Math.max(90, Math.min(Math.max(150, h * 0.55), h - top - bas - 24)));
  if (!popupOpen()) M.popView = { center: M.map.getCenter(), zoom: M.map.getZoom() };
  M.popOpenedAt = Date.now();
  // closeOnClick : false — c'est onMapClick qui referme la bulle quand on touche la carte
  popup({ maxWidth: Math.max(210, Math.min(290, w - left - (low ? 44 : 118))), minWidth: 210, maxHeight, closeOnClick: false, autoPanPaddingTopLeft: [left, top], autoPanPaddingBottomRight: [low ? 12 : 76, bas], className: 'mpop' })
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
  if (!M.t) return '';
  return `${dayLabel(M.t.slice(0, 10), gridNow().slice(0, 10))} à ${Number(M.t.slice(11, 13))} h`;
}

const hereBtn = (lat, lon) => `<button type="button" class="btn small" data-act="here" data-lat="${(+lat).toFixed(5)}" data-lon="${(+lon).toFixed(5)}">Prévision complète ici</button>`;

// Section « espace aérien » d'une bulle
function airSection(lat, lon, groundM) {
  const zones = airZones();
  if (!zones || !montre('zones')) return '';
  return `<h4>Espace aérien ici</h4>${airStackHtml(zones, lat, lon, S().profile || {}, { groundFt: (isNum(groundM) ? groundM : 0) / 0.3048, qnh: airQnh() })}`;
}

function pointHtml(p, touched) {
  const u = unit();
  const st = S();
  const rows = heights().slice().reverse().map((h) => {
    const w = windAt(p, M.t, h.m);
    if (!w) return `<tr><th>${esc(h.label)}</th><td></td><td class="na">—</td><td class="na">non calculé</td></tr>`;
    return `<tr><th>${esc(h.label)}</th><td>${flecheSvg(w.speed, w.dir, limite(), { t: 20 })}</td><td class="w${ton(w.speed, limite())}"><b>${fmtSpeed(w.speed, u)}</b></td><td>${w.speed < 1 ? 'calme' : `${cardinal(w.dir)} ${windDeg(w.dir)}°`}</td></tr>`;
  }).join('');
  const s = surfaceAt(p, M.t);
  const extra = [];
  if (s && isNum(s.gust)) extra.push(`rafales au sol ${fmtSpeed(s.gust, u)} ${esc(speedLabel(u))}`);
  if (s && isNum(s.precip)) extra.push(`pluie ${fmtDec(s.precip, 1)} mm`);
  if (s && isNum(s.clow)) extra.push(`nuages bas ${Math.round(s.clow)} %`);
  const dist = st.loc ? distanceKm(st.loc, p) : null;
  const meta = [];
  if (touched) meta.push(coordsText(touched.lat, touched.lng));
  if (isNum(p.elev)) meta.push(`sol à ${Math.round(p.elev)} m`);
  if (isNum(dist)) meta.push(`à ${fmtDec(dist, 1)} km de ton terrain`);
  const title = touched ? `Point touché` : 'Vent prévu à ce point';
  const near = touched ? `<p class="ppnote">Valeurs du point de grille le plus proche (${fmtDec(touched.km, 1)} km).</p>` : '';
  const lat = touched ? touched.lat : p.lat;
  const lon = touched ? touched.lng : p.lon;
  return `<div class="pp"><b class="pph">${title}</b><small>${esc(meta.join(', '))}</small>`
    + airSection(lat, lon, p.elev)
    + `<h4>Vent prévu ${esc(whenText().toLowerCase())}</h4>${near}`
    + `<table class="ppt"><tbody>${rows}</tbody></table>`
    + `${extra.length ? `<p>${esc(extra.map((x, i) => (i ? x : x[0].toUpperCase() + x.slice(1))).join(', '))}.</p>` : ''}`
    + `<p class="ppnote">${esc(lattice(p.lattice).label)}, un seul modèle : le verdict de ton terrain, au pire des cinq, reste la référence.</p>`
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
    cmp += r ? `. Mesure : ${r >= 1 ? '+' : ''}${Math.round((r - 1) * 100)} %.` : '.';
  }
  return `<div class="pp"><b class="pph">${esc(s.name)}</b><small>${kind}, à ${Math.round(s.d)} km de ton terrain, ${esc(ageText(Math.round(s.ageMin)))}</small>`
    + `<p class="ppbig"><span class="w${ton(s.wind, limite())}">${flecheSvg(s.wind, s.dir, limite(), { t: 20 })}<b>${fmtSpeed(s.wind, u)}</b></span> ${esc(speedLabel(u))}${isNum(gust) ? `, rafales ${fmtSpeed(gust, u)}` : ''}, ${esc(dir)}</p>`
    + `<p>${cmp}</p></div>`;
}

// Axe de décollage d'un terrain, écrit comme partout : les deux sens, ou « toutes directions »
const axisText = (p) => (p.anyDir ? 'toutes directions' : isNum(p.axis) ? `axe ${pad3(p.axis)}°\u00a0/\u00a0${pad3(p.axis + 180)}°` : 'axe non renseigné');

function favHtml(f, i) {
  return `<div class="pp"><b class="pph">${esc(f.name)}</b><small>Terrain favori, ${axisText(f)}</small>`
    + `<button type="button" class="btn small" data-act="fav" data-i="${i}">Voir la prévision</button></div>`;
}

function terrainHtml() {
  const st = S();
  const lines = [];
  if (M.t && st.verdicts && st.verdicts.get(M.t)) {
    const v = st.verdicts.get(M.t);
    lines.push(`<small class="ppwhen">${whenText()}</small><p class="mv v${v.level}">${icon(VERDICT_ICON[v.level])}${esc(VERDICT_NAME[v.level])}</p>`);
    const reasons = (v.reasons || []).filter((r) => r.level >= 1).slice(0, 3);
    const w = ctx.ventTerrain(M.t, heights()[hIdx()].m);
    if (w) lines.push(`<p>Vent le plus fort des cinq modèles, ${hIdx() ? `à ${esc(heights()[hIdx()].label)}` : 'au sol'} : ${fmtSpeed(w.speed, unit())} ${esc(speedLabel(unit()))}${w.m ? ` (${esc(w.m.label)})` : ''}.</p>`);
    if (reasons.length) lines.push(`<ul class="ppr">${reasons.map((r) => `<li class="l${r.level}">${esc(r.text)}</li>`).join('')}</ul>`);
  }
  return `<div class="pp"><b class="pph">${esc(st.loc.name)}</b><small>Ton terrain, ${axisText(st.loc)}</small>${lines.join('')}</div>`;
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

// ------------------------------------------------------------- fond et légende
// Une vignette de chaque fond, à l'endroit du terrain
function renderFonds() {
  const st = S();
  const c = st.loc ? st.loc : { lat: M.map.getCenter().lat, lon: M.map.getCenter().lng };
  const z = 12;
  const [X, Y] = placeTuile(c.lat, c.lon, z).map(Math.floor);
  const cle = `${X},${Y},${M.baseKey},${ctx.palette()}`;
  if (cle === M.fondsCle) return;
  M.fondsCle = cle;
  $('#mapBases').innerHTML = FONDS.map((k) => `<button type="button" role="radio" aria-checked="${k === M.baseKey}" data-fond="${k}">${k === 'dessin' ? '<canvas width="168" height="168"></canvas>' : `<img alt="" loading="lazy" src="${esc(MAP.tiles[k].url.replace('{z}', z).replace('{x}', X).replace('{y}', Y))}">`}<span>${esc(NOM_FOND[k])}</span></button>`).join('');
  const cv = $('#mapBases canvas');
  chercher(z, X, Y).then((T) => peindre(cv.getContext('2d'), T, 168, z, 2, PALETTES[ctx.palette()])).catch(() => peindre(cv.getContext('2d'), null, 168, z, 2, PALETTES[ctx.palette()]));
}
function remplirLegende() {
  if (!M.map) return;
  renderInfo();
  renderFonds();
  $('#carteLegende .echelle').innerHTML = frHtml(buildScale(unit(), limite()));
  document.querySelectorAll('#carteLegende [data-unit]').forEach((x) => { x.textContent = speedLabel(unit()); });
}
function ouvrirLegende() {
  if (!M.map) return;
  remplirLegende();
  ctx.ouvrir('#sheetCarte');
}
// Sur grand écran, le fond et la légende sont dans le panneau, toujours sous les yeux ; ailleurs, dans leur feuille
function rangerLegende() {
  const L = $('#carteLegende');
  const ou = grandEcran() ? $('#mapPanneau') : $('#sheetCarte');
  if (L.parentNode !== ou) ou.append(L);
}

// ------------------------------------------------------------- commandes
function onLayerToggle(k) {
  const on = layersOn();
  on[k] = !on[k];
  ctx.saveSettings({ mapLayers: on });
  renderControls();
  if (k === 'wind') { renderWind(); renderInfo(); renderMsg(); if (on.wind) scheduleField(0); }
  if (k === 'stations') renderStations();
  if (k === 'zones') renderZones();
  if (k === 'airports') renderAirports();
  if (k === 'radar') { if (on.radar) showRadar(); else hideRadar(); }
  if (k === 'sat') { if (on.sat) showSat(); else hideSat(); majImage(); }
  renderLive();
  renderEtiquettes();
}

function bindControls() {
  $('#mapLayers').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-layer]');
    if (b && M.map) onLayerToggle(b.dataset.layer);
  });
  $('#mapLegende').addEventListener('click', ouvrirLegende);
  rangerLegende();
  window.matchMedia(GRAND).addEventListener('change', () => { rangerLegende(); if (grandEcran()) remplirLegende(); });
  $('#mapBases').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fond]');
    if (!b || !M.map || b.dataset.fond === M.baseKey) return;
    setBase(b.dataset.fond);
    ctx.saveSettings({ mapFond: b.dataset.fond });
    document.querySelectorAll('#mapBases button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    renderEtiquettes();
  });
  $('#mapHeights').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-h]');
    if (!b) return;
    ctx.saveSettings({ mapH: Number(b.dataset.h) });
    closeInfo();
    renderControls();
    renderWind();
    renderTerrain();
    renderInfo();
    renderMsg();
    renderEtiquettes();
    scheduleField(0); // au sol et à 100 m, les zooms serrés passent sur AROME HD
  });
  $('#navVent').addEventListener('click', () => {
    ctx.saveSettings({ navVent: !S().settings.navVent });
    renderControls();
    renderWind();
    renderStations();
    renderMsg();
    renderEtiquettes();
    scheduleField(0);
  });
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
  // En Nav : toute la route ; sinon, le terrain
  $('#mapHome').addEventListener('click', () => {
    const st = S();
    if (!M.map || !st.loc) { if (!st.loc) ctx.ouvrir('#sheetPlaces'); return; }
    if (M.mode === 'nav' && M.nav.cadrer()) return;
    M.map.setView([st.loc.lat, st.loc.lon], Math.max(M.map.getZoom(), MAP.zoom));
  });
  $('#mapRadarPlay').addEventListener('click', toggleRadarAnim);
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
