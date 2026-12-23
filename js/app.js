// RUIZ SKY — contrôleur de l'application (lots 1 à 4)
import { APP_NAME, APP_VERSION, MODELS, MODEL_ORDER_FOR_PROFILE, STALE_HOURS, REFRESH_MIN, AERO_MARGIN_MIN, OBS, SAT, AIR } from './config.js';
import * as store from './store.js';
import { fetchRaw, fetchMeta, fetchEnsembles, fetchHumidity, attachHumidity, parseAll, parseEnsembles, searchPlaces, parseCoords, looksOffline } from './meteo.js';
import { interpolateProfile, cloudBaseAt } from './wind.js';
import { fmtSpeed, speedLabel, cardinal, fmtHeight, windDeg } from './units.js';
import { aeroWindow, isAeroDay, minToHHMM, minutesOf } from './sun.js';
import { isNum, esc, $, dayLabel, shortDateTime, zonedIso, fmtDec, nextHourLabel, icon, fr, frHtml, ageText } from './util.js';
import {
  buildColumns, buildSurfaceTable, buildProfileTable, buildSkyTable, buildRuns, buildScale, buildSlots,
  sunLine, localNowIso, labelOf, modelByKey, VERDICT_NAME, VERDICT_SYM, thermalsAt, slotSummary, daySummary, axisDial, hourTrack, LEVEL_VAR,
} from './ui.js';
import { thermalAt, TH_NAMES } from './thermal.js';
import { evaluateHour, normalizeProfile, daySlots, nowLevel, allRunsLate, dayWhy, PRESETS, LEVEL_NAMES, LIMIT_FIELDS } from './verdict.js';
import { fetchObsRaw, keepObs, normalizeStations, nearbyStations, fetchStationForecasts, compareStations, recalage, liveObservation, recordComparisons, reliabilitySummary, metarLatest } from './obs.js';
import { buildObsList, obsSummary, satUrl, satLatestTime, buildSatTabs } from './obsui.js';
import { analyse as analyseAir, verdictReasons as airReasons, dataAgeDays } from './airspace.js';
import { buildAirSummary, buildAirNear, airSourceText } from './airui.js';
import { loadAirData } from './airdata.js';
import { limitState, BLOCK_MS } from './quota.js';
import { renderPrevol, prevolState, prevolProgress, PREVOL_TOTAL } from './prevol.js';
import { normalizeMachine, MACHINE_FIELDS, DEFAULT_MACHINE } from './nav.js';
import {
  WG_MODELS, WG_TOPS, renderWindgram, renderSounding, soundingRange, fetchExtras, parseExtras, profileAt, rowsFor, wgScale, freezingLevel,
} from './windgram.js';

const DEFAULTS = {
  speed: 'kmh', height: 'm', hours: 'aero', theme: 'auto', model: 'arome', sat: 'mtg_fd:rgb_geocolour',
  mapBase: 'plan', mapLayers: { wind: true, radar: false, sat: false, stations: true, zones: true, airports: true }, mapH: 0,
  wgModel: 'arome', wgTop: 4000, wgSeen: false,
  tabs: { windgram: true, map: true, nav: true, prevol: true, vol: true }, // onglets de la barre du bas (Prévision : toujours)
};
const TAB_IDS = ['windgram', 'map', 'nav', 'prevol', 'vol'];
const normTabs = (t) => Object.fromEntries(TAB_IDS.map((k) => [k, !(t && t[k] === false)]));
const S = {
  settings: { ...DEFAULTS, ...store.load('settings', {}) },
  profile: normalizeProfile(store.load('profile', null)),
  favs: store.load('favs', []),
  loc: store.load('loc', null),
  machine: normalizeMachine(store.load('machine', null)),
  nav: store.load('nav', null) || { points: [], loop: true },
  navs: store.load('navs', []),
  raw: null,
  rawEns: null,
  rawHum: null, // humidité en altitude des modèles (base des nuages), téléchargée à part
  meta: null,
  data: null,
  ens: null,
  verdicts: null,
  rawObs: null,
  stationFc: null,
  obs: null,
  satTime: {},
  air: { zones: null, airports: null, at: 0, error: null, loading: false },
  airAn: null,
  view: 'forecast',
  // Windgram : heure choisie (garde la même heure d'un jour à l'autre) et données complémentaires par modèle
  wg: { hour: null, raw: {}, parsed: {}, err: {}, loading: {}, reveal: true },
  scroll: {},
  fetchedAt: 0,
  day: 0,
  loading: false,
  offline: false,
  lastError: null,
  lastLimit: null, // limite du serveur météo gratuit atteinte : 'minute', 'hour' ou 'day'
  retryAt: 0, // nouvel essai automatique prévu (ms)
  retryTimer: null,
  lastTry: 0, // dernière demande de prévision (ms)
  clockKey: '', // heure affichée comme « maintenant » et ancienneté de la prévision, au dernier affichage
  hadController: false,
  updated: false, // une nouvelle version de l'appli vient de s'installer (page à recharger)
};
S.settings.tabs = normTabs(S.settings.tabs);

const pad3 = (a) => String(Math.round(((a % 360) + 360) % 360)).padStart(3, '0');

// ---------------------------------------------------------------- affichage
function applyTheme() {
  const t = S.settings.theme;
  if (t === 'light' || t === 'dark' || t === 'sun') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  barColor();
}

// Barre d'état du téléphone (ou du navigateur) : la couleur du haut de l'en-tête, dans le thème affiché
function barColor() {
  const c = getComputedStyle(document.documentElement).getPropertyValue('--hdr1').trim();
  if (c) document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = c; });
}

// En-tête : la teinte du ciel de l'heure au terrain (aube, jour, couchant, nuit aéronautique)
function paintSky() {
  const d = S.data;
  const now = d && d.times.length ? localNowIso(d) : null;
  const sun = now && d.sun[now.slice(0, 10)];
  let phase = 'day';
  if (sun) {
    const m = minutesOf(now);
    const rise = minutesOf(sun.sunrise);
    const set = minutesOf(sun.sunset);
    if (m < rise - AERO_MARGIN_MIN || m > set + AERO_MARGIN_MIN) phase = 'night';
    else if (m < rise + 60) phase = 'dawn';
    else if (m > set - 60) phase = 'dusk';
  }
  document.documentElement.dataset.sky = phase;
}

function banner(kind, html) {
  const b = $('#banner');
  if (!kind) { b.hidden = true; b.innerHTML = ''; return; }
  b.className = `banner ${kind}`;
  b.innerHTML = frHtml(html);
  b.hidden = false;
}

function toast(text) {
  const t = $('#toast');
  t.textContent = fr(text);
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2800);
}

const tz = () => (S.data && S.data.timezone) || 'Europe/Paris';
const fmtWhen = (ms) => shortDateTime(zonedIso(ms, tz(), (S.data && S.data.utcOffset) || 0));
const isStale = () => !S.fetchedAt || (Date.now() - S.fetchedAt) / 3600e3 > STALE_HOURS;

function terrain() {
  if (!S.loc) return null;
  if (S.loc.anyDir) return { anyDir: true };
  if (isNum(S.loc.axis)) return { axis: S.loc.axis };
  return null;
}

function profileLabel() {
  return `${LEVEL_NAMES[S.profile.level]} · ${S.profile.launch === 'pied' ? 'à pied' : 'chariot'}${S.profile.custom ? ' · limites perso' : ''}`;
}

// Le département suffit (la région ferait déborder la ligne) ; des coordonnées restent entières
const shortSub = (t) => (/\d/.test(t) ? t : t.split(',')[0]);

function renderLoc() {
  $('#locName').textContent = S.loc ? S.loc.name : 'Choisir un lieu';
  const parts = [];
  const el = S.data && isNum(S.data.elevation) ? S.data.elevation : S.loc && S.loc.elev;
  if (S.loc && isNum(el)) parts.push(`sol à ${Math.round(el)} m`);
  if (S.loc && S.loc.sub) parts.push(shortSub(S.loc.sub));
  $('#locSub').textContent = fr(parts.join(' · '));
}

function renderStatus() {
  if (!S.loc) { banner(null); return; }
  const age = S.fetchedAt ? (Date.now() - S.fetchedAt) / 3600e3 : Infinity;
  const when = S.fetchedAt ? fmtWhen(S.fetchedAt) : '';
  const tooOld = age > STALE_HOURS;
  const minuteWait = limitState();
  if (S.loading && !S.data) {
    banner('info', minuteWait && minuteWait.scope === 'minute' ? 'Serveur météo gratuit très demandé : la prévision arrive dans une minute environ…' : 'Téléchargement des prévisions…');
    return;
  }
  if (S.offline || S.lastError) {
    const next = S.retryAt > Date.now() ? ` Nouvel essai automatique vers ${clock(S.retryAt)}.` : ' Nouvel essai automatique à la prochaine ouverture.';
    // Prévision de plus de 30 min (ou absente) et téléphone en ligne : l'appli redemande d'elle-même toutes les
    // 5 min environ (voir clockTick) ; hors ligne, elle redemande dès que le réseau revient
    const again = age * 60 > REFRESH_MIN && navigator.onLine ? ' Nouvel essai automatique dans 5 min environ.' : '';
    const why = S.offline ? `${navigator.onLine ? 'Pas de réseau, ou réseau trop faible.' : 'Pas de réseau.'}${again}`
      : S.lastLimit ? `${LIMIT_BANNER[S.lastLimit] || 'Le serveur météo gratuit refuse pour l\'instant'}.${next}`
        : `Serveur météo injoignable (${esc(S.lastError)}).${again}`;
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

// Mesures : stations proches, comparaison avec la prévision, majoration et mesure en direct
function slimObsForCache(rawObs, loc) {
  if (!rawObs) return null;
  // On ne garde hors ligne que les stations à moins de 60 km
  const keep = (lat, lon) => Math.abs(lat - loc.lat) < 0.8 && Math.abs(lon - loc.lon) < 1.1;
  return {
    errors: rawObs.errors,
    pioupiou: rawObs.pioupiou ? { attribution: rawObs.pioupiou.attribution, data: rawObs.pioupiou.data.filter((x) => keep(x.lat, x.lon)) } : null,
    metar: rawObs.metar ? { generated: rawObs.metar.generated, stations: (rawObs.metar.stations || []).filter((x) => keep(x.lat, x.lon)) } : null,
  };
}

function computeObs() {
  S.obs = null;
  if (!S.rawObs || !S.loc) return;
  const near = nearbyStations(normalizeStations(S.rawObs), S.loc).slice(0, 8);
  const compared = compareStations(near, S.stationFc && S.stationFc.fc, S.stationFc && S.stationFc.ids);
  S.obs = { compared, recal: recalage(compared), live: liveObservation(compared), errors: S.rawObs.errors || [], metarAt: metarLatest(S.rawObs.metar) };
}

// Pression au niveau de la mer la plus basse prévue sur les 24 h à venir (conversion des niveaux de vol)
function lowestQnh() {
  const d = S.data;
  if (!d) return { qnh: AIR.qnhFallback, known: false };
  const now = localNowIso(d).slice(0, 13);
  const end = zonedIso(Date.now() + 24 * 3600e3, tz(), d.utcOffset).slice(0, 13);
  let min = null;
  for (const md of Object.values(d.models)) {
    if (!md.pmsl) continue;
    md.times.forEach((t, k) => {
      const v = md.pmsl[k];
      const h = t.slice(0, 13);
      if (isNum(v) && h >= now && h <= end) min = min == null ? v : Math.min(min, v);
    });
  }
  return min == null ? { qnh: AIR.qnhFallback, known: false } : { qnh: min, known: true };
}

function computeAir() {
  S.airAn = null;
  if (!S.loc || !S.air.zones || !Array.isArray(S.air.zones.zones)) return;
  const elevM = S.data && isNum(S.data.elevation) ? S.data.elevation : isNum(S.loc.elev) ? S.loc.elev : 0;
  const q = lowestQnh();
  S.airAn = analyseAir(S.air.zones.zones, S.loc, { groundFt: elevM / 0.3048, profile: S.profile, qnh: q.qnh, radiusKm: AIR.radiusKm });
  S.airAn.qnhKnown = q.known;
}

function computeVerdicts() {
  const d = S.data;
  const map = new Map();
  const stale = isStale();
  const terr = terrain();
  computeObs();
  computeAir();
  const air = airReasons(S.airAn);
  // Zones aériennes absentes ou trop anciennes : l'espace aérien n'est pas vérifié, pas de vert
  if (!S.airAn) {
    air.push({ level: 1, tag: 'zones', text: S.air.loading ? 'Zones aériennes en cours de chargement : espace aérien pas encore vérifié.' : 'Zones aériennes non chargées : espace aérien non vérifié (carte OACI, SOFIA-Briefing).' });
  } else {
    const age = dataAgeDays(S.air.zones);
    if (isNum(age) && age > AIR.oldDays) air.push({ level: 1, tag: 'zones', text: `Zones aériennes vieilles de ${Math.floor(age)} jours : ouvre l'appli avec du réseau pour les mettre à jour, et vérifie la carte OACI.` });
  }
  // Tous les modèles reçus sont en retard sur leur rythme de calcul (panne à la source) : pas de vert
  if (allRunsLate(d, S.meta)) air.push({ level: 1, tag: 'late', text: 'Tous les modèles sont en retard sur leur rythme de calcul : prévision moins fraîche que d\'habitude (voir « Fraîcheur des données »).' });
  const nowIso = localNowIso(d);
  const nowHour = nowIso.slice(0, 13);
  const nextHour = zonedIso(Date.now() + 3600e3, tz(), d.utcOffset).slice(0, 13);
  const today = nowIso.slice(0, 10);
  for (const t of d.times) {
    const sun = d.sun[t.slice(0, 10)];
    const win = sun ? aeroWindow(sun.sunrise, sun.sunset, AERO_MARGIN_MIN) : null;
    const h = t.slice(0, 13);
    const opts = { win, noSun: !sun, stale, ens: S.ens, air };
    if (S.obs && S.obs.recal && t.slice(0, 10) === today && h >= nowHour) opts.adjust = S.obs.recal;
    if (S.obs && S.obs.live && (h === nowHour || h === nextHour)) opts.live = S.obs.live;
    map.set(t, evaluateHour(d, t, S.profile, terr, opts));
  }
  S.verdicts = map;
}

function renderObs() {
  const box = $('#obsBlock');
  if (!S.obs) { box.hidden = !S.rawObs; if (S.rawObs) { $('#obsList').innerHTML = '<li class="empty">Mesures indisponibles.</li>'; $('#obsSummary').textContent = ''; } return; }
  box.hidden = false;
  const u = S.settings.speed;
  $('#obsList').innerHTML = frHtml(buildObsList(S.obs.compared, u));
  const sum = obsSummary(S.obs.recal, S.obs.live, S.obs.compared, u);
  const p = $('#obsSummary');
  p.className = `obssum ${sum.cls}`;
  p.textContent = fr(sum.text);
  const notes = [];
  if (S.obs.errors.length) notes.push(S.obs.errors.join(', '));
  if (S.obs.metarAt) {
    // Aucun METAR assez récent pour servir (90 min) : on dit de quand date le dernier reçu
    const min = (Date.now() - S.obs.metarAt) / 60000;
    if (min > OBS.maxAgeMin) notes.push(`METAR : dernier relevé reçu ${ageText(min)}`);
  }
  // une phrase par remarque : majuscule et point
  $('#obsNote').textContent = fr(notes.map((n) => `${n[0].toUpperCase()}${n.slice(1)}.`).join(' '));
  $('#obsUnit').textContent = speedLabel(u);
  // Fiabilité locale des prévisions (historique des comparaisons, 30 jours)
  const rel = reliabilitySummary(store.load(`rel.${store.locKey(S.loc)}`, []));
  const pr = $('#obsRel');
  pr.hidden = false;
  if (!rel.enough) {
    pr.className = 'obsrel';
    pr.textContent = fr(`Fiabilité locale : ${rel.n} comparaison${rel.n > 1 ? 's' : ''} mesure / prévision gardée${rel.n > 1 ? 's' : ''} pour ce terrain ; il en faut au moins 5 pour en tirer une tendance.`);
  } else {
    const pct = Math.round((rel.median - 1) * 100);
    const often = rel.share >= 0.3;
    pr.className = `obsrel${often ? ' warn' : ''}`;
    pr.textContent = fr(`Fiabilité locale (30 jours, ${rel.n} comparaisons) : le vent mesuré a dépassé de plus de 15 % la prévision la plus forte ${rel.over} fois ; écart médian ${pct >= 0 ? '+' : ''}${pct} %.${often ? ' Ici, les modèles sous-estiment souvent le vent : garde de la marge.' : ''}`);
  }
}

function renderAir() {
  const box = $('#airBlock');
  if (!S.loc) { box.hidden = true; return; }
  box.hidden = false;
  const P = S.profile;
  $('#airProfile').textContent = fr(`Pour toi : paramoteur ${P.radio ? 'avec' : 'sans'} radio aviation, ${P.transponder ? 'avec' : 'sans'} transpondeur (modifiable dans Réglages).`);
  // Zones pas encore chargées ou indisponibles : pas de titre « Zones basses… » au-dessus d'une liste vide
  box.querySelector('.airh').hidden = !S.airAn;
  $('#airNear').hidden = !S.airAn;
  $('#airSource').hidden = !S.airAn;
  if (!S.airAn) {
    $('#airSummary').innerHTML = frHtml(`<p class="airbig">${S.air.loading ? 'Chargement des zones aériennes…' : `Zones aériennes indisponibles${S.air.error ? ` (${esc(S.air.error)})` : ''}. Consulte la carte OACI et SOFIA-Briefing.`}</p>`);
    $('#airNear').innerHTML = '';
    $('#airSource').textContent = '';
    return;
  }
  $('#airSummary').innerHTML = frHtml(buildAirSummary(S.airAn, P));
  $('#airNear').innerHTML = frHtml(buildAirNear(S.airAn));
  const q = S.airAn.qnhKnown ? `Niveaux de vol convertis avec la pression la plus basse prévue sur 24 h (${Math.round(S.airAn.qnh)} hPa).` : `Niveaux de vol convertis avec une pression prudente de ${AIR.qnhFallback} hPa.`;
  $('#airSource').textContent = fr(`${airSourceText(S.air.zones, tz(), (S.data && S.data.utcOffset) || 0)} ${q}${S.air.error ? ` Dernière mise à jour impossible (${S.air.error}).` : ''}`);
}

async function loadAir({ force = false } = {}) {
  if (S.air.loading) return;
  S.air.loading = true;
  const apply = (r) => {
    S.air.zones = r.zones || S.air.zones;
    S.air.airports = r.airports || S.air.airports;
    S.air.at = r.at || S.air.at;
  };
  try {
    const r = await loadAirData({ force, onCached: (c) => { apply(c); renderAll(); } });
    apply(r);
    S.air.error = r.error;
  } catch (e) {
    S.air.error = String((e && e.message) || e);
  } finally {
    S.air.loading = false;
    renderAll();
  }
}

let satSeq = 0;
async function renderSat() {
  if (!S.loc) return;
  const id = SAT.layers.some((l) => l.id === S.settings.sat) ? S.settings.sat : SAT.layers[0].id;
  const layer = SAT.layers.find((l) => l.id === id);
  $('#satTabs').innerHTML = buildSatTabs(id);
  $('#satHint').textContent = layer.hint;
  const seq = ++satSeq;
  const img = $('#satImg');
  if (!navigator.onLine) { img.removeAttribute('src'); $('#satTime').textContent = 'Image satellite indisponible hors ligne.'; return; }
  let time = S.satTime[id];
  if (!time || Date.now() - time.at > 10 * 60000) {
    const t = await satLatestTime(layer);
    time = { t, at: Date.now() };
    S.satTime[id] = time;
  }
  if (seq !== satSeq) return;
  img.src = satUrl(id, S.loc, time.t);
  if (time.t) {
    const ageMin = Math.round((Date.now() - new Date(time.t).getTime()) / 60000);
    $('#satTime').textContent = fr(`Image du ${shortDateTime(zonedIso(new Date(time.t).getTime(), tz(), 0))} (${ageText(ageMin)}), Meteosat.`);
  } else {
    $('#satTime').textContent = 'Dernière image Meteosat disponible (heure inconnue).';
  }
}

// Pas encore de prévision : la silhouette de la page pendant le téléchargement, sinon de quoi réessayer
function renderWaiting(has) {
  const page = S.view === 'forecast' || S.view === 'windgram';
  $('#loading').hidden = !(page && S.loc && !has && S.loading);
  $('#nodata').hidden = !(page && S.loc && !has && !S.loading);
}

function renderAll() {
  applyTabs();
  renderLoc();
  renderStatus();
  const has = !!(S.data && S.data.times.length);
  $('#onboarding').hidden = !!S.loc || S.view === 'prevol';
  $('#forecast').hidden = !S.loc || !has || S.view !== 'forecast';
  $('#wgView').hidden = !S.loc || !has || S.view !== 'windgram';
  renderWaiting(has);
  paintSky();
  if (!has) {
    if (mapApi) mapApi.onData();
    if (S.view === 'prevol') renderPrevolView();
    return;
  }
  if (S.day >= S.data.dates.length) S.day = 0;
  S.clockKey = clockKey();
  if (!S.data.models[S.settings.model]) {
    const alt = MODEL_ORDER_FOR_PROFILE.find((k) => S.data.models[k]);
    if (alt) S.settings.model = alt;
  }
  computeVerdicts();
  renderAir();
  renderObs();
  renderSat();
  renderSlots();
  renderDayTabs();
  renderModelTabs();
  renderTables();
  renderChecklist();
  if (S.view === 'prevol') renderPrevolView();
  $('#runs').innerHTML = frHtml(buildRuns(S.data, S.meta, S.fetchedAt, Date.now()));
  $('#scale').innerHTML = buildScale(S.settings.speed);
  $('#scaleUnit').textContent = speedLabel(S.settings.speed);
  document.querySelectorAll('[data-unit]').forEach((x) => { x.textContent = speedLabel(S.settings.speed); });
  if (S.view === 'windgram') renderWg();
  if (mapApi) mapApi.onData();
}

// L'appli reste ouverte : l'heure « maintenant », les créneaux du jour et l'ancienneté de la prévision
// doivent suivre l'horloge, sans attendre qu'on quitte l'appli et qu'on y revienne
const clockKey = () => (S.data && S.data.times.length ? `${localNowIso(S.data).slice(0, 13)}|${isStale() ? 1 : 0}` : '');

function clockTick() {
  if (document.visibilityState !== 'visible' || !S.loc || S.loading) return;
  const ageMin = S.fetchedAt ? (Date.now() - S.fetchedAt) / 60000 : Infinity;
  // Prévision de plus de 30 min : nouvelle demande (au plus une toutes les 5 min si le serveur ne répond pas)
  if (ageMin > REFRESH_MIN && navigator.onLine && !(S.retryAt > Date.now()) && Date.now() - S.lastTry > 5 * 60e3) { refresh(); return; }
  if (S.data && S.data.times.length && clockKey() !== S.clockKey) renderAll();
}

// Verdict « maintenant » : le pire de l'heure en cours et de l'heure pleine suivante (voir nowLevel)
function nowVerdict() {
  const d = S.data;
  if (!d || !S.verdicts) return null;
  const h0 = `${localNowIso(d).slice(0, 13)}:00`;
  const h1 = nextHourLabel(h0, tz(), d.utcOffset);
  const sun = h1 ? d.sun[h1.slice(0, 10)] : null;
  const win = sun ? aeroWindow(sun.sunrise, sun.sunset, AERO_MARGIN_MIN) : null;
  return nowLevel((h) => S.verdicts.get(h), h0, h1, !!h1 && isAeroDay(h1, win));
}

// Heures du jour aéronautique de chaque jour, et créneaux (aujourd'hui : heures à venir seulement)
function slotDays() {
  const d = S.data;
  const nowIso = localNowIso(d);
  const today = nowIso.slice(0, 10);
  return d.dates.map((date) => {
    const sun = d.sun[date.date];
    const win = sun ? aeroWindow(sun.sunrise, sun.sunset, AERO_MARGIN_MIN) : null;
    const evals = date.idx.map((i) => d.times[i]).filter((t) => isAeroDay(t, win)).map((t) => { const v = S.verdicts.get(t); return { t, level: v.level, reasons: v.reasons }; });
    // Aujourd'hui : les créneaux ne portent que sur les heures à venir
    const upcoming = date.date === today ? evals.filter((e) => e.t.slice(0, 13) >= nowIso.slice(0, 13)) : evals;
    return { date: date.date, evals, slots: upcoming.length ? daySlots(upcoming) : null };
  });
}

function renderSlots() {
  const nowIso = localNowIso(S.data);
  $('#slots').innerHTML = frHtml(buildSlots(slotDays(), nowIso.slice(0, 10), nowIso, S.day));
  $('#chipProfile').innerHTML = `${icon('i-pilot')}<span>${esc(profileLabel())}</span>`;
  const terr = terrain();
  const chip = $('#chipAxis');
  const txt = !terr ? 'Axe de décollage : à renseigner' : terr.anyDir ? 'Terrain : toutes directions' : `Axe ${pad3(terr.axis)}°\u00a0/\u00a0${pad3(terr.axis + 180)}°`;
  chip.innerHTML = `${axisDial(terr)}<span>${esc(fr(txt))}</span>`;
  chip.classList.toggle('warn', !terr);
}

// Onglets des jours ; le trait sous chaque jour reprend la couleur de son résumé (carte des créneaux)
function dayTabsHtml() {
  const today = localNowIso(S.data).slice(0, 10);
  const days = slotDays();
  return S.data.dates.map((d, i) => `<button type="button" role="tab" class="dv ${daySummary(days[i]).cls}" aria-selected="${i === S.day}" data-day="${i}">${esc(fr(dayLabel(d.date, today)))}</button>`).join('');
}

function renderDayTabs() {
  $('#dayTabs').innerHTML = dayTabsHtml();
}

function renderModelTabs() {
  $('#modelTabs').innerHTML = MODELS.map((m) => {
    const ok = !!S.data.models[m.key];
    return `<button type="button" role="tab" aria-selected="${S.settings.model === m.key}" data-model="${m.key}"${ok ? '' : ' disabled'}>${esc(m.label)}</button>`;
  }).join('');
  const m = modelByKey(S.settings.model);
  $('#modelNote').textContent = m ? fr(`${m.label} · ${m.org} · maille ${m.res}${m.key === 'aromehd' ? ' · vent calculé jusqu’à 100 m' : ''}${m.key === 'ecmwf' ? ' · au-dessus de 100 m : grille de 25 km' : ''}`) : '';
}

function renderTables() {
  const d = S.data;
  const date = d.dates[S.day];
  const cols = buildColumns(d, date, S.settings, localNowIso(d));
  // Détail d'une case ouvert : il reste ouvert, mis à jour, quand les tableaux sont redessinés en
  // arrière-plan (prévision actualisée, zones arrivées, heure qui change) et que la case existe toujours
  const box = $('#cellInfo');
  const sel = box.hidden ? null : document.querySelector('#surfaceTable td.sel, #profileTable td.sel');
  const keep = sel ? { table: sel.closest('table').id, x: sel.dataset.x, top: box.scrollTop } : null;
  $('#sunLine').innerHTML = frHtml(sunLine(cols));
  $('#surfaceTable').innerHTML = frHtml(buildSurfaceTable(d, cols, S.settings, { verdicts: S.verdicts, profileLabel: LEVEL_NAMES[S.profile.level] }));
  $('#profileTable').innerHTML = frHtml(buildProfileTable(d, cols, S.settings, S.settings.model));
  $('#skyTable').innerHTML = frHtml(buildSkyTable(d, cols, S.settings, S.settings.model));
  requestAnimationFrame(markAllEdges);
  hideInfo();
  if (keep) {
    const td = [...document.querySelectorAll(`#${keep.table} td[data-x]`)].find((c) => c.dataset.x === keep.x);
    const msg = td ? describe(keep.x) : null;
    if (msg) {
      td.classList.add('sel');
      showInfo(msg);
      box.scrollTop = keep.top;
      return; // on lisait cette case : les tableaux ne sont pas ramenés sur l'heure en cours
    }
  }
  requestAnimationFrame(scrollToNow);
}

function selectDay(i) {
  S.day = i;
  renderSlots();
  renderDayTabs();
  renderTables();
}

// Fait défiler les tableaux pour montrer l'heure actuelle (ou le début de journée), calés sur le bord de
// l'heure précédente : aucune colonne coupée contre les titres des lignes
function scrollToNow() {
  document.querySelectorAll('#forecast .scroll').forEach((box) => {
    const now = box.querySelector('thead th.now');
    const head = box.querySelector('thead th.rh');
    const before = now && now.previousElementSibling !== head ? now.previousElementSibling : now;
    box.scrollLeft = before && head ? Math.max(0, before.offsetLeft - head.offsetWidth) : 0;
  });
}

// Bords d'une grille qui défile : ombre sous les titres des lignes quand des heures passent dessous,
// estompe à droite tant qu'il en reste à voir
function markEdges(box) {
  box.classList.toggle('moved', box.scrollLeft > 2);
  box.classList.toggle('suite', box.scrollLeft + box.clientWidth < box.scrollWidth - 3);
}
const markAllEdges = () => document.querySelectorAll('#forecast .scroll, #wgScroll').forEach(markEdges);

// ------------------------------------------------------- détail d'une case
function hideInfo() {
  $('#cellInfo').hidden = true;
  document.querySelectorAll('td.sel').forEach((x) => x.classList.remove('sel'));
}

// Hauteur d'un niveau calculé par un modèle, au mètre (ou au pied) près, dans l'unité choisie
const levelText = (hm) => (S.settings.height === 'ft' ? `${Math.round(hm / 0.3048)} ft` : `${Math.round(hm)} m`);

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
  const windTxt = (speed, dir) => (speed < 1 ? 'vent calme' : `vent du ${cardinal(dir)} (${windDeg(dir)}°), ${sp(speed)}`);

  if (kind === 'v') {
    const r = S.verdicts && S.verdicts.get(a);
    if (!r) return null;
    let html = `<b class="vt v${r.level}">${VERDICT_NAME[r.level]}</b> ${esc(when(a))} · ${esc(profileLabel())}`;
    if (!r.reasons.length) html += '<p>Tous les critères de ton profil sont respectés, au pire des modèles et des scénarios.</p>';
    else html += `<ul class="why">${r.reasons.map((x) => `<li class="l${x.level}">${esc(x.text)}</li>`).join('')}</ul>`;
    if (r.heading) html += `<p>Décollage face au vent : cap ${pad3(r.heading.deg)}° (vent de face ≈ ${sp(Math.max(0, r.heading.head))}).</p>`;
    html += `<small>${r.n} modèle${r.n > 1 ? 's' : ''} comparé${r.n > 1 ? 's' : ''}${r.proba ? `, ${r.proba.n} scénarios ${esc(r.proba.label)}` : ''}. À confirmer sur place (manche à air, ciel) et avec ton moniteur.</small>`;
    return html;
  }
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
      : `Interpolé entre ${levelText(r.below.h)} et ${levelText(r.above.h)} sol, les deux niveaux calculés les plus proches.`;
    return `${head}<br>${windTxt(r.speed, r.dir)}<br><small>${how}</small>`;
  }
  if (kind === 't' || kind === 'h') {
    // t|heure : tous modèles · h|modèle|heure : un modèle
    const t = kind === 't' ? a : b;
    let list = [];
    if (kind === 't') list = (thermalsAt(d, t) || { per: [] }).per;
    else {
      const md = d.models[a];
      const k = md ? md.idx.get(b) : undefined;
      const r = k != null ? thermalAt(md, k) : null;
      if (r) list = [{ m: modelByKey(a), ...r }];
    }
    if (!list.length) return null;
    const hu = S.settings.height;
    const line = (r) => {
      if (!r.cls) return `${esc(r.m.label)} : calmes`;
      const top = r.capped ? `au-delà de ${fmtHeight(r.top, hu)}` : `jusqu'à ${fmtHeight(r.top, hu)} sol`;
      return `${esc(r.m.label)} : ${TH_NAMES[r.cls]}, ≈ ${fmtDec(r.w, 1)} m/s, ${top}${r.cu != null ? ` (cumulus vers ${fmtHeight(r.cu, hu)})` : ''}`;
    };
    const title = kind === 't' ? 'Thermiques estimés, tous modèles' : `Thermiques estimés · ${esc(labelOf(a))}`;
    return `<b>${title}</b> · ${esc(when(t))}<br>${list.map(line).join('<br>')}`
      + '<br><small>Estimés à partir du soleil reçu au sol et du profil de température : vitesse verticale typique et hauteur où ils s\'arrêtent. '
      + 'En paramoteur, ce sont surtout des turbulences : modérés ou forts, vole plutôt tôt le matin ou en fin de journée. Près de la mer, souvent surestimés.</small>';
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
  showInfo(msg);
}

function showInfo(msg) {
  const box = $('#cellInfo');
  box.innerHTML = `${frHtml(msg)}<button type="button" class="infoclose" aria-label="Fermer">${icon('i-close')}</button>`;
  box.hidden = false;
  box.scrollTop = 0;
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
  S.lastTry = Date.now();
  S.offline = false;
  setRefreshing(true);
  renderStatus();
  // Lieu encore sans prévision : la silhouette de la page remplace « Pas de prévision à afficher » pendant le téléchargement
  renderWaiting(!!(S.data && S.data.times.length));
  const loc = S.loc;
  try {
    // Humidité en altitude (base des nuages) : à part, sans faire attendre la prévision
    const humP = fetchHumidity(loc).catch(() => null);
    const [raw, meta, rawEns, gotObs] = await Promise.all([fetchRaw(loc), fetchMeta().catch(() => null), fetchEnsembles(loc).catch(() => null), fetchObsRaw().catch(() => null)]);
    if (loc !== S.loc) return; // lieu changé entre-temps
    // Mesures : ce qui vient d'arriver, complété par ce qu'on avait des sources restées muettes
    const rawObs = keepObs(S.rawObs, gotObs);
    const okCount = Object.values(raw).filter((r) => r.ok).length;
    if (!okCount) {
      const e = Object.values(raw).find((r) => r.error);
      S.lastError = e ? e.error : 'aucune donnée';
      // Connexion du téléphone, ou serveur météo seul ? Les mesures (autres serveurs) servent de témoin
      S.offline = looksOffline(S.lastError, !!(gotObs && (gotObs.pioupiou || gotObs.metar)), navigator.onLine);
      S.lastLimit = (Object.values(raw).find((r) => r.limit) || {}).limit || null;
      // Les mesures viennent d'autres serveurs que la prévision : arrivées malgré tout, elles s'affichent et
      // jugent l'heure en cours, au lieu de laisser à l'écran celles du dernier téléchargement réussi
      S.rawObs = rawObs;
      scheduleRetry(S.lastLimit);
    } else {
      S.lastLimit = null;
      scheduleRetry(null);
      S.raw = raw;
      S.meta = meta;
      S.rawEns = rawEns;
      S.fetchedAt = Date.now();
      S.lastError = null;
      S.data = parseAll(raw);
      S.ens = parseEnsembles(rawEns, S.data);
      // L'humidité de la prévision précédente ne vaut plus : en attendant la nouvelle, la base des
      // nuages est estimée depuis le sol (le choix prudent)
      S.rawHum = null;
      const fetchedAt = S.fetchedAt;
      humP.then((hum) => {
        if (!hum || loc !== S.loc || S.raw !== raw || !S.data) return;
        S.rawHum = hum;
        attachHumidity(S.data, hum);
        saveHumCache(loc, hum, fetchedAt);
        if (!S.loading) renderAll();
      });
      S.rawObs = rawObs;
      S.stationFc = null;
      const near = nearbyStations(normalizeStations(rawObs), loc).slice(0, 8);
      const fc = await fetchStationForecasts(near).catch(() => null);
      const stationFc = fc ? { ids: near.map((x) => x.id), fc } : null;
      const kept = store.saveForecast(loc, { raw, meta, rawEns, rawObs: slimObsForCache(rawObs, loc), stationFc }, fetchedAt);
      // Lieu changé pendant ce dernier téléchargement : la prévision reçue est gardée pour l'ancien lieu,
      // rien de plus (l'affichage est déjà celui du nouveau lieu)
      if (loc !== S.loc) return;
      S.stationFc = stationFc;
      if (!kept) toast('Mémoire pleine : prévision non gardée hors ligne');
      // Fiabilité locale : on garde chaque comparaison mesure / prévision (30 jours)
      computeObs();
      if (S.obs && S.stationFc) {
        const rk = `rel.${store.locKey(loc)}`;
        store.save(rk, recordComparisons(store.load(rk, []), S.obs.compared));
      }
      S.wg.err = {};
      if (S.settings.wgSeen) ensureWg(wgModelKey()); // prêt hors ligne pour qui s'en sert
      if (manual) toast('Prévisions à jour');
    }
  } catch (e) {
    if (loc === S.loc) S.lastError = String((e && e.message) || e);
  } finally {
    S.loading = false;
    setRefreshing(false);
    renderAll();
    // Lieu changé pendant le téléchargement : la prévision du nouveau lieu part aussitôt (sa demande avait été
    // écartée, un téléchargement étant en cours ; sans cela il resterait sans prévision et sans explication)
    if (S.loc && loc !== S.loc) refresh();
  }
}

// Bandeau quand le serveur météo gratuit refuse : quelle limite est atteinte
const LIMIT_BANNER = {
  minute: 'Trop de demandes en une minute au serveur météo gratuit',
  hour: 'Limite horaire du serveur météo gratuit atteinte',
  day: 'Limite du jour du serveur météo gratuit atteinte (10 000 demandes par jour depuis ta connexion)',
};

// Heure locale courte (« 11 h 42 »)
function clock(ms) {
  const d = new Date(ms);
  return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
}

// Limite du serveur météo gratuit atteinte : nouvel essai automatique quand elle doit être levée
// (une minute, ou 30 min pour l'heure et le jour), si l'appli est à l'écran ; sinon à la réouverture.
function scheduleRetry(scope) {
  clearTimeout(S.retryTimer);
  S.retryTimer = null;
  S.retryAt = 0;
  if (!scope) return;
  const lim = limitState();
  const delay = Math.max(15e3, (lim ? lim.until - Date.now() : BLOCK_MS[scope] || 60e3) + 2000);
  S.retryAt = Date.now() + delay;
  S.retryTimer = setTimeout(() => {
    S.retryTimer = null;
    S.retryAt = 0;
    if (document.visibilityState === 'visible') refresh();
    else renderStatus();
  }, delay);
}

function loadCachedThenRefresh() {
  S.data = null; S.raw = null; S.rawEns = null; S.rawHum = null; S.ens = null; S.meta = null; S.fetchedAt = 0; S.lastError = null; S.rawObs = null; S.stationFc = null; S.obs = null;
  loadWgCache();
  const c = S.loc ? store.loadForecast(S.loc) : null;
  if (c && c.raw) {
    S.raw = c.raw;
    S.meta = c.meta || null;
    S.rawEns = c.rawEns || null;
    S.rawObs = c.rawObs || null;
    S.stationFc = c.stationFc || null;
    S.fetchedAt = c.fetchedAt || 0;
    try { S.data = parseAll(S.raw); S.ens = parseEnsembles(S.rawEns, S.data); } catch (e) { S.data = null; S.ens = null; }
    const h = store.load(humKey(S.loc), null);
    if (S.data && h && h.raw && h.at === S.fetchedAt) { S.rawHum = h.raw; try { attachHumidity(S.data, h.raw); } catch (e) { S.rawHum = null; } }
  }
  renderAll();
  refresh();
}

// Humidité en altitude gardée avec la prévision d'un seul lieu (elle ne sert qu'avec cette prévision-là)
const humKey = (loc) => `hum.${store.locKey(loc)}`;
function saveHumCache(loc, raw, at) {
  const key = humKey(loc);
  store.removeOthers('hum.', key);
  store.save(key, { at, raw });
}

function setLocation(loc) {
  S.loc = {
    name: loc.name, sub: loc.sub || '', lat: +loc.lat, lon: +loc.lon,
    elev: isNum(loc.elev) ? loc.elev : null,
    axis: isNum(loc.axis) ? loc.axis : null,
    anyDir: !!loc.anyDir,
  };
  store.save('loc', S.loc);
  S.day = 0;
  S.scroll.forecast = 0; // nouveau terrain : prévision et windgram repartent du haut
  S.scroll.windgram = 0;
  closeSheets();
  loadCachedThenRefresh();
  if (mapApi) mapApi.onLocation();
  window.scrollTo(0, 0);
}

// --------------------------------------------------------------- windgram
// Même présentation que les outils de vol libre, pour comparer : un modèle à la fois, de 0 à 4 000 m.
// Les vents et températures viennent de la prévision ; l'humidité, les nuages en altitude et le vent
// au-dessus de 3 000 m arrivent par un téléchargement à part, gardé pour le hors ligne.
const wgKey = (loc) => `wg.${store.locKey(loc)}`;
const WG_RETRY_MS = 120e3; // après un échec, pas de nouvel essai automatique avant 2 min

function loadWgCache() {
  S.wg.raw = {}; S.wg.parsed = {}; S.wg.err = {}; S.wg.loading = {};
  if (!S.loc) return;
  const c = store.load(wgKey(S.loc), null);
  if (c && typeof c === 'object') for (const k of WG_MODELS) if (c[k] && c[k].json && c[k].json.hourly) S.wg.raw[k] = c[k];
}

function saveWgCache() {
  if (!S.loc) return;
  const key = wgKey(S.loc);
  store.removeOthers('wg.', key); // un seul lieu gardé : la place est comptée sur le téléphone
  if (store.save(key, S.wg.raw)) return;
  const mk = wgModelKey();
  store.save(key, mk && S.wg.raw[mk] ? { [mk]: S.wg.raw[mk] } : {});
}

function wgModelKey() {
  const d = S.data;
  if (!d) return null;
  if (WG_MODELS.includes(S.settings.wgModel) && d.models[S.settings.wgModel]) return S.settings.wgModel;
  return WG_MODELS.find((k) => d.models[k]) || null;
}

const wgTop = () => (WG_TOPS.includes(Number(S.settings.wgTop)) ? Number(S.settings.wgTop) : 4000);

// Données complémentaires utilisables : téléchargées avec (ou après) la prévision affichée
function wgFresh(mk) {
  const r = S.wg.raw[mk];
  return !!(r && r.json && r.at >= S.fetchedAt - 15 * 60e3);
}

function wgExt(mk) {
  const md = S.data && S.data.models[mk];
  const r = S.wg.raw[mk];
  if (!md || !r || !wgFresh(mk)) return null;
  const c = S.wg.parsed[mk];
  if (c && c.md === md && c.json === r.json) return c.ext;
  const ext = parseExtras(md, r.json);
  S.wg.parsed[mk] = { md, json: r.json, ext };
  return ext;
}

async function ensureWg(mk) {
  if (!mk || !S.loc || !S.data || wgFresh(mk) || S.wg.loading[mk] || !navigator.onLine) return;
  const e = S.wg.err[mk];
  if (e && Date.now() - e.at < WG_RETRY_MS) return;
  const loc = S.loc;
  S.wg.loading[mk] = true;
  if (S.view === 'windgram') renderWgStatus(mk);
  const r = await fetchExtras(loc, mk).catch((x) => ({ ok: false, error: String((x && x.message) || x) }));
  S.wg.loading[mk] = false;
  if (loc !== S.loc) return; // lieu changé entre-temps
  if (r.ok) {
    S.wg.raw[mk] = { at: Date.now(), mode: r.mode, json: r.json };
    delete S.wg.err[mk];
    saveWgCache();
  } else {
    S.wg.err[mk] = { msg: r.error, at: Date.now() };
  }
  if (S.view === 'windgram') renderWg();
}

function renderWgStatus(mk) {
  const el = $('#wgStatus');
  let txt = '';
  if (!mk) txt = '';
  else if (wgFresh(mk)) {
    const mode = S.wg.raw[mk].mode;
    if (mode === 'lite') txt = 'Humidité et nuages en altitude téléchargés ; le vent au-dessus de 3 000 m n’est pas disponible pour ce modèle.';
    else if (mode === 'min') txt = 'Humidité en altitude téléchargée ; les nuages en altitude et le vent au-dessus de 3 000 m ne sont pas disponibles pour ce modèle.';
  }
  else if (S.wg.loading[mk]) txt = 'Téléchargement de l’humidité, des nuages et du vent jusqu’à 4 000 m…';
  else if (S.wg.err[mk]) txt = `Humidité et nuages en altitude indisponibles (${S.wg.err[mk].msg}) : le reste vient de la prévision.`;
  else if (!navigator.onLine) txt = 'Hors ligne : humidité et nuages en altitude indisponibles ; le reste vient de la prévision gardée.';
  el.textContent = fr(txt);
}

function wgColumns() {
  const d = S.data;
  return buildColumns(d, d.dates[S.day], S.settings, localNowIso(d));
}

// Heure du sondage : celle choisie, sinon l'heure actuelle ; la plus proche parmi les colonnes du jour
function wgSelTime(cols) {
  if (!cols.list.length) return null;
  let h = S.wg.hour;
  if (!Number.isFinite(h)) h = Number(localNowIso(S.data).slice(11, 13));
  const hr = (c) => Number(c.t.slice(11, 13));
  let best = cols.list[0];
  for (const c of cols.list) if (Math.abs(hr(c) - h) < Math.abs(hr(best) - h)) best = c;
  return best.t;
}

function soundingSummary(md, k, sd) {
  const hu = S.settings.height;
  const parts = [];
  const th = sd.th;
  if (th && th.cls) {
    const top = th.capped ? `au-delà de ${fmtHeight(th.top, hu)}` : `jusqu'à ${fmtHeight(th.top, hu)} sol`;
    parts.push(`Thermiques ${TH_NAMES[th.cls]} ≈ ${fmtDec(th.w, 1)} m/s, ${top}${th.cu != null ? ', arrêtés par les cumulus' : ''}.`);
  } else if (th) parts.push('Pas de thermiques notables.');
  else parts.push('Thermiques : pas d’estimation à cette heure.');
  const cb = (cloudBaseAt(md, k) || {}).base;
  if (isNum(cb)) parts.push(`Base des nuages estimée ${cb > 3000 ? `à plus de ${hu === 'ft' ? '9 800 ft' : '3 000 m'}` : `≈ ${fmtHeight(cb, hu)}`} sol.`);
  const fz = freezingLevel(sd.profile.temp);
  // Sol à 0 °C ou moins : l'isotherme est au sol (« vers 0 m d'altitude » ne dirait rien)
  if (fz != null) parts.push(fz <= 2 ? 'Gel dès le sol.' : `0 °C vers ${fmtHeight(sd.profile.elev + fz, hu)} d'altitude.`);
  return esc(parts.join(' '));
}

function renderWg() {
  const d = S.data;
  if (!d || !d.times.length || S.view !== 'windgram') return;
  if (S.day >= d.dates.length) S.day = 0;
  const today = localNowIso(d).slice(0, 10);
  $('#wgDays').innerHTML = dayTabsHtml();
  const mk = wgModelKey();
  $('#wgModels').innerHTML = WG_MODELS.map((k) => {
    const ok = !!d.models[k];
    return `<button type="button" role="tab" aria-selected="${k === mk}" data-model="${k}"${ok ? '' : ' disabled'}>${esc(labelOf(k))}</button>`;
  }).join('');
  const top = wgTop();
  document.querySelectorAll('input[name="wgtop"]').forEach((r) => { r.checked = Number(r.value) === top; });
  const ft = S.settings.height === 'ft';
  $('#wgTop2').textContent = fr(ft ? 'Jusqu’à 6 500 ft' : 'Jusqu’à 2 000 m');
  $('#wgTop4').textContent = fr(ft ? 'Jusqu’à 13 000 ft' : 'Jusqu’à 4 000 m');
  $('#wgScale').innerHTML = wgScale(S.settings.speed);
  $('#wgScaleUnit').textContent = speedLabel(S.settings.speed);
  const cols = wgColumns();
  $('#wgSun').innerHTML = frHtml(sunLine(cols));
  const box = $('#wgChart');
  const sdBox = $('#sdChart');
  const empty = $('#wgEmpty');
  if (!mk) {
    box.hidden = true;
    empty.hidden = true;
    sdBox.innerHTML = '';
    $('#wgNote').textContent = 'Aucun modèle ne donne le vent en altitude pour l’instant.';
    $('#sdWhen').textContent = '';
    $('#sdSum').textContent = '';
    renderWgStatus(null);
    return;
  }
  const md = d.models[mk];
  const m = modelByKey(mk);
  const ext = wgExt(mk);
  const sel = wgSelTime(cols);
  const wg = renderWindgram({ md, ext, cols, st: S.settings, top, sel, width: Math.min(1100, (box.clientWidth || $('#wgView').clientWidth || 366) - 4), label: m.label });
  box.hidden = !wg.hasData;
  empty.hidden = wg.hasData;
  empty.textContent = wg.hasData ? '' : fr(`${m.label} ne prévoit pas ce jour-là : choisis un autre modèle.`);
  if (wg.hasData) {
    // Le graphique défile sur le côté : on garde la position, et l'heure choisie reste visible
    const sc = $('#wgScroll');
    const keep = sc.scrollLeft;
    $('#wgAxis').innerHTML = wg.axis;
    sc.innerHTML = wg.body;
    const si = cols.list.findIndex((c) => c.t === sel);
    const vis = sc.clientWidth;
    const max = Math.max(0, wg.bodyWidth - vis);
    let left = keep;
    if (si >= 0 && vis > 0) {
      // calé sur le bord d'une colonne : pas de chiffre coupé à gauche
      const x0 = si * wg.cw;
      if (S.wg.reveal) left = Math.round((x0 + wg.cw / 2 - vis / 2) / wg.cw) * wg.cw;
      else if (x0 < keep) left = x0;
      else if (x0 + wg.cw > keep + vis) left = Math.ceil((x0 + wg.cw - vis) / wg.cw) * wg.cw;
    }
    sc.scrollLeft = Math.min(max, Math.max(0, left));
    markEdges(sc);
    if (vis > 0) S.wg.reveal = false;
  }
  $('#wgNote').textContent = fr(`${m.label} · ${m.org} · maille ${m.res} · sol du modèle à ${Math.round(md.elevation)} m${mk === 'ecmwf' ? ' · en altitude : grille de 25 km' : ''}`);
  // Curseur des heures (comme le curseur temporel des sites de vol libre)
  const idx = cols.list.findIndex((c) => c.t === sel);
  const range = $('#wgHour');
  range.max = String(Math.max(0, cols.list.length - 1));
  range.value = String(Math.max(0, idx));
  setSlide(range, cols.list.map((c) => c.t));
  $('#wgHourLabel').textContent = sel ? fr(`${Number(sel.slice(11, 13))} h`) : '—';
  $('#wgPrev').disabled = idx <= 0;
  $('#wgNext').disabled = idx < 0 || idx >= cols.list.length - 1;
  // Sondage de l'heure choisie (axe des températures fixe pour la journée)
  const k = sel ? md.idx.get(sel) : undefined;
  const ks = cols.list.map((c) => md.idx.get(c.t)).filter((x) => x != null);
  const sd = renderSounding({ md, ext, k, st: S.settings, top, width: Math.min(900, (sdBox.clientWidth || 372) - 12), xr: soundingRange(md, ext, ks, top) });
  sdBox.innerHTML = sd.ok ? sd.svg : '';
  $('#sdWhen').textContent = sel ? fr(`${m.label} · ${dayLabel(sel.slice(0, 10), today)} à ${Number(sel.slice(11, 13))} h`) : '';
  $('#sdSum').innerHTML = sd.ok ? frHtml(soundingSummary(md, k, sd)) : 'Pas de donnée à cette heure pour ce modèle.';
  renderWgStatus(mk);
  ensureWg(mk);
}

// Glissière des heures : sa piste reprend le verdict de chaque heure au terrain, avec quelques repères dessous
function setSlide(range, times) {
  const level = (t) => { const v = S.verdicts && S.verdicts.get(t); return v ? v.level : null; };
  const { track, ticks } = hourTrack(times, level);
  range.style.setProperty('--piste', track || 'var(--track)');
  range.style.setProperty('--pt', LEVEL_VAR[level(times[Number(range.value)])] || 'var(--accent)');
  $(`#${range.id}Ticks`).innerHTML = ticks;
}

function stepWg(delta) {
  const cols = wgColumns();
  const i = cols.list.findIndex((c) => c.t === wgSelTime(cols));
  const c = cols.list[i + delta];
  if (!c) return;
  S.wg.hour = Number(c.t.slice(11, 13));
  hideInfo();
  renderWg();
}

// Détail d'un point du windgram : heure touchée, altitude la plus proche
function describeWg(t, alt) {
  const d = S.data;
  const mk = wgModelKey();
  const md = mk ? d.models[mk] : null;
  const k = md ? md.idx.get(t) : undefined;
  if (k == null) return null;
  const pr = profileAt(md, wgExt(mk), k);
  const { rows } = rowsFor(pr.elev, wgTop());
  let row = rows[0];
  for (const r of rows) if (Math.abs(r.at - alt) < Math.abs(row.at - alt)) row = r;
  const u = S.settings.speed;
  const hu = S.settings.height;
  const today = localNowIso(d).slice(0, 10);
  const where = row.ground ? 'au sol (10 m)' : `${fmtHeight(row.alt, hu)} d'altitude (${fmtHeight(row.h, hu)} sol)`;
  const lines = [`<b>${esc(labelOf(mk))}</b> · ${esc(dayLabel(t.slice(0, 10), today))} à ${Number(t.slice(11, 13))} h · ${esc(where)}`];
  const r = interpolateProfile(pr.wind, row.h);
  if (!r) lines.push('Pas de donnée à cette hauteur pour ce modèle.');
  else lines.push(r.speed < 1 ? 'Vent calme' : `Vent du ${cardinal(r.dir)} (${windDeg(r.dir)}°), ${fmtSpeed(r.speed, u)} ${speedLabel(u)}`);
  const th = thermalAt(md, k);
  if (th && th.cls) lines.push(`Thermiques ${TH_NAMES[th.cls]} ≈ ${fmtDec(th.w, 1)} m/s, ${th.capped ? `au-delà de ${fmtHeight(th.top, hu)}` : `jusqu'à ${fmtHeight(th.top, hu)} sol`}${th.cu != null ? ` (cumulus vers ${fmtHeight(th.cu, hu)})` : ''}`);
  else if (th) lines.push('Pas de thermiques notables');
  const pc = (v) => (isNum(v) ? `${Math.round(v)}\u00a0%` : '—');
  lines.push(`Nuages bas ${pc(md.clow[k])} · moyens ${pc(md.cmid[k])} · hauts ${pc(md.chigh[k])} · pluie ${isNum(md.precip[k]) ? `${fmtDec(md.precip[k], 1)} mm` : '—'}`);
  let cl = null;
  for (const c of pr.cloud) if (!cl || Math.abs(c.h - row.h) < Math.abs(cl.h - row.h)) cl = c;
  if (cl && Math.abs(cl.h - row.h) < 300) lines.push(`Nuages à cette altitude : ${Math.round(cl.cc)}\u00a0%`);
  if (r && !r.exact) lines.push(`<small>Vent interpolé entre ${levelText(r.below.h)} et ${levelText(r.above.h)} sol, les deux niveaux calculés les plus proches.</small>`);
  return lines.join('<br>');
}

function onWgTap(e) {
  const hit = e.target.closest('rect.wghit');
  if (!hit) return;
  const svg = hit.ownerSVGElement;
  const t = hit.getAttribute('data-t');
  const box = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  const yy = (e.clientY - box.top) * (vb && box.height ? vb.height / box.height : 1);
  const top = Number(svg.dataset.top);
  const ct = Number(svg.dataset.ct);
  const ch = Number(svg.dataset.ch);
  const alt = ((ct + ch - yy) / ch) * top;
  S.wg.hour = Number(t.slice(11, 13));
  renderWg();
  const msg = describeWg(t, alt);
  if (msg) showInfo(msg);
}

// ------------------------------------------------------------------ vues
// La carte (et la bibliothèque Leaflet) ne se charge qu'à la première ouverture.
let mapApi = null;
let mapPromise = null;
const mapCtx = {
  state: () => S,
  setLocation: (loc) => { setLocation(loc); setView('forecast'); },
  saveSettings: (patch) => { Object.assign(S.settings, patch); store.save('settings', S.settings); },
  saveNav: (n) => { S.nav = { points: n.points || [], loop: !!n.loop }; store.save('nav', S.nav); },
  saveNavs: (list) => { S.navs = list; store.save('navs', list); },
  onFlightChange: (flying) => {
    const b = $('#bottomNav button[data-view="vol"]');
    b.classList.toggle('flying', flying);
    b.lastChild.textContent = flying ? 'En vol' : 'Vol';
    $('#mapView').classList.toggle('inflight', flying);
    applyTabs();
  },
  openSettings: (sel) => {
    openSheet('#sheetSettings');
    const el = sel && $(sel);
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }));
  },
  measure: () => measureBars(),
  slide: setSlide,
  // Couleur du résumé d'un jour (carte des créneaux), pour ses onglets sur la carte
  dayCls: (date) => {
    if (!S.data || !S.data.times.length || !S.verdicts || !S.verdicts.has(S.data.times[0])) return '';
    const day = slotDays().find((x) => x.date === date);
    return day ? daySummary(day).cls : '';
  },
  toast,
};

// Onglets affichés (Réglages › Affichage) : Prévision toujours ; Vol aussi tant qu'un vol est en cours
function tabOn(v) {
  if (v === 'forecast') return true;
  if (v === 'vol' && mapApi && mapApi.flying) return true;
  return (S.settings.tabs || {})[v] !== false;
}

// Barre du bas et boutons qui mènent à un onglet : affichés seulement si l'onglet l'est
function applyTabs() {
  let n = 0;
  document.querySelectorAll('#bottomNav button[data-view]').forEach((b) => {
    const on = tabOn(b.dataset.view);
    b.hidden = !on;
    if (on) n += 1;
  });
  $('#bottomNav').hidden = n < 2; // Prévision seule : pas de barre
  $('#airMap').parentElement.hidden = !tabOn('map');
  $('#checkBlock').classList.toggle('nopv', !tabOn('prevol'));
  measureBars();
}

function measureBars() {
  // Carte en plein écran : en-tête et onglets masqués, on garde leurs dernières mesures
  if (document.body.classList.contains('mapfull')) return;
  const st = document.documentElement.style;
  st.setProperty('--hdrh', `${Math.round($('header.top').getBoundingClientRect().height)}px`);
  st.setProperty('--navh', `${Math.round($('#bottomNav').getBoundingClientRect().height)}px`);
}

const PAGES = ['forecast', 'windgram', 'prevol']; // vues qui défilent comme une page

async function setView(v) {
  const view = ['map', 'nav', 'vol', 'windgram', 'prevol'].includes(v) ? v : 'forecast';
  const prev = S.view;
  // Chaque page garde sa position (aussi après un passage par Carte, Nav ou Vol)
  const swap = PAGES.includes(view) && prev !== view;
  if (PAGES.includes(prev) && prev !== view) S.scroll[prev] = window.scrollY;
  S.view = view;
  document.body.dataset.view = view;
  document.querySelectorAll('#bottomNav button').forEach((b) => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  $('#mapView').hidden = PAGES.includes(view);
  const has = !!(S.data && S.data.times.length);
  $('#forecast').hidden = view !== 'forecast' || !S.loc || !has;
  $('#wgView').hidden = view !== 'windgram' || !S.loc || !has;
  $('#prevolView').hidden = view !== 'prevol';
  $('#onboarding').hidden = !!S.loc || view === 'prevol';
  renderWaiting(has);
  hideInfo();
  measureBars();
  if (PAGES.includes(view)) {
    if (mapApi) mapApi.hide();
    if (view === 'windgram') {
      if (!S.settings.wgSeen) { S.settings.wgSeen = true; store.save('settings', S.settings); }
      S.wg.reveal = true;
      renderWg();
    }
    if (view === 'prevol') renderPrevolView();
    if (swap) window.scrollTo(0, S.scroll[view] || 0);
    return;
  }
  try {
    if (!mapApi && !mapPromise && S.updated) {
      // Une nouvelle version s'est installée depuis l'ouverture : la carte n'est pas encore chargée, et la
      // charger maintenant mélangerait deux versions. On recharge l'appli, qui rouvre cet onglet.
      try { sessionStorage.setItem('ruizsky.view', view); } catch (e) { /* rien */ }
      window.location.reload();
      return;
    }
    if (!mapApi) {
      mapPromise = mapPromise || import('./map.js').then((m) => m.createMap(mapCtx));
      mapApi = await mapPromise;
    }
    if (S.view === view) await mapApi.show(view === 'map' ? 'meteo' : view);
  } catch (e) {
    mapPromise = null;
    const box = $('#mapMsg');
    box.hidden = false;
    box.textContent = fr(navigator.onLine ? `Carte indisponible : ${(e && e.message) || e}` : 'Carte indisponible : ouvre-la une première fois avec du réseau.');
  }
}

// --------------------------------------------------------------- feuilles
let lastFocus = null;
function openSheet(sel) {
  lastFocus = document.activeElement;
  $('#backdrop').hidden = false;
  const s = $(sel);
  s.hidden = false;
  s.scrollTop = 0;
  // Le titre reçoit le focus : le lecteur d'écran l'annonce, et aucun bouton ne s'entoure à l'ouverture
  const h = s.querySelector('.sheethead h2');
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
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
const nearLoc = (f) => S.loc && Math.abs(f.lat - S.loc.lat) < 0.0005 && Math.abs(f.lon - S.loc.lon) < 0.0005;

function axisOptions() {
  let html = '<option value="">Non renseigné</option><option value="any">Toutes directions (grand terrain dégagé)</option>';
  for (let a = 0; a < 180; a += 10) {
    html += `<option value="${a}">${pad3(a)}° / ${pad3(a + 180)}° (${cardinal(a)} – ${cardinal(a + 180)})</option>`;
  }
  return html;
}

function renderPlaces() {
  $('#spSaveName').value = S.loc ? S.loc.name : '';
  $('#spSaveRow').hidden = !S.loc;
  $('#spAxisWrap').hidden = !S.loc;
  if (S.loc) {
    const sel = $('#spAxis');
    if (!sel.options.length) sel.innerHTML = axisOptions();
    sel.value = S.loc.anyDir ? 'any' : isNum(S.loc.axis) ? String((Math.round(S.loc.axis / 10) * 10) % 180) : '';
    $('#spDial').innerHTML = axisDial(terrain());
  }
  const ul = $('#spFavs');
  if (!S.favs.length) {
    ul.innerHTML = '<li class="empty">Aucun terrain enregistré. Choisis un lieu, puis enregistre-le ici.</li>';
    return;
  }
  ul.innerHTML = S.favs.map((f, i) => {
    const axis = f.anyDir ? 'toutes directions' : isNum(f.axis) ? `axe ${pad3(f.axis)}°\u00a0/\u00a0${pad3(f.axis + 180)}°` : 'axe non renseigné';
    return `<li class="fav"><button type="button" class="pick" data-fav="${i}">${axisDial(f)}<span><span>${esc(f.name)}${nearLoc(f) ? '<em class="here">affiché</em>' : ''}</span><small>${esc(shortSub(f.sub || coordsText(f)))} · ${axis}</small></span></button><button type="button" class="del" data-del="${i}" aria-label="Supprimer ${esc(f.name)}"><svg class="ic"><use href="#i-trash"/></svg></button></li>`;
  }).join('');
}

function onAxisChange() {
  if (!S.loc) return;
  const v = $('#spAxis').value;
  S.loc.anyDir = v === 'any';
  S.loc.axis = v === '' || v === 'any' ? null : Number(v);
  store.save('loc', S.loc);
  const fav = S.favs.find(nearLoc);
  if (fav) { fav.axis = S.loc.axis; fav.anyDir = S.loc.anyDir; store.save('favs', S.favs); }
  renderPlaces();
  if (S.data) renderAll();
  toast('Axe enregistré');
}

let searchTimer = null;
let searchSeq = 0;
function onSearchInput() {
  clearTimeout(searchTimer);
  const q = $('#spInput').value.trim();
  const ul = $('#spResults');
  const co = parseCoords(q);
  if (co) {
    ul.innerHTML = `<li><button type="button" class="pick" data-co="${co.lat},${co.lon}">${icon('i-pin')}<span>Utiliser ces coordonnées<small>${esc(coordsText(co))}</small></span></button></li>`;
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
        ? res.map((r, i) => `<li><button type="button" class="pick" data-res="${i}">${icon('i-pin')}<span>${esc(r.name)}<small>${esc(r.sub)}${isNum(r.elev) ? ` · ${Math.round(r.elev)} m` : ''}</small></span></button></li>`).join('')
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
    if (err.code === 1) toast('Localisation refusée : autorise-la dans les réglages du téléphone');
    else toast('Position introuvable, réessaie à découvert');
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
}

function saveFavorite() {
  if (!S.loc) return;
  const name = $('#spSaveName').value.trim() || S.loc.name;
  const existing = S.favs.find(nearLoc);
  if (existing) {
    existing.name = name;
    existing.axis = S.loc.axis;
    existing.anyDir = S.loc.anyDir;
  } else {
    S.favs.push({
      name,
      sub: S.loc.sub && S.loc.name !== 'Ma position' ? S.loc.sub : coordsText(S.loc),
      lat: S.loc.lat, lon: S.loc.lon, axis: S.loc.axis, anyDir: S.loc.anyDir,
    });
  }
  store.save('favs', S.favs);
  S.loc.name = name;
  store.save('loc', S.loc);
  renderPlaces();
  renderLoc();
  toast(existing ? 'Terrain mis à jour' : 'Terrain enregistré');
}

function onPlacesClick(e) {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.fav != null) { setLocation(S.favs[Number(btn.dataset.fav)]); return; }
  if (btn.dataset.res != null) { setLocation(S.lastResults[Number(btn.dataset.res)]); return; }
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

// Réglages et profil
function renderSettings() {
  for (const name of ['speed', 'height', 'hours', 'theme']) {
    document.querySelectorAll(`input[name="${name}"]`).forEach((inp) => { inp.checked = inp.value === S.settings[name]; });
  }
  document.querySelectorAll('#sheetSettings input[data-tab]').forEach((inp) => { inp.checked = inp.dataset.tab === 'forecast' || S.settings.tabs[inp.dataset.tab] !== false; });
  const P = S.profile;
  const checks = { plevel: P.level, plaunch: P.launch, pradio: P.radio ? '1' : '0', ptransp: P.transponder ? '1' : '0' };
  for (const [name, val] of Object.entries(checks)) {
    document.querySelectorAll(`input[name="${name}"]`).forEach((inp) => { inp.checked = inp.value === val; });
  }
  $('#limitFields').innerHTML = LIMIT_FIELDS.map((f) => {
    const v = P.limits[f.key];
    const changed = v !== PRESETS[P.level][f.key];
    return `<label class="lim${changed ? ' changed' : ''}"><span>${esc(f.label)}</span><span class="limin"><input type="number" inputmode="decimal" min="0" step="${f.step}" data-lim="${f.key}" value="${v}"><em>${esc(f.unit)}</em></span></label>`;
  }).map(frHtml).join('');
  $('#ssVersion').textContent = `v${APP_VERSION}`;
  $('#machineFields').innerHTML = MACHINE_FIELDS.map((f) => {
    const v = S.machine[f.key];
    const changed = v !== DEFAULT_MACHINE[f.key];
    return `<label class="lim${changed ? ' changed' : ''}"><span>${esc(f.label)}</span><span class="limin"><input type="number" inputmode="decimal" min="${f.min}" max="${f.max}" step="${f.step}" data-mach="${f.key}" value="${v}"><em>${esc(f.unit)}</em></span></label>`;
  }).join('');
}

function saveProfile() {
  S.profile = normalizeProfile(S.profile);
  store.save('profile', S.profile);
  if (S.data) renderAll();
}

function onSettingChange(e) {
  const inp = e.target;
  if (inp.dataset.tab) {
    if (inp.dataset.tab === 'forecast') return;
    S.settings.tabs = { ...S.settings.tabs, [inp.dataset.tab]: inp.checked };
    store.save('settings', S.settings);
    applyTabs();
    if (!tabOn(S.view)) setView('forecast');
    else if (S.view === 'prevol') renderPrevolView();
    return;
  }
  if (inp.dataset.mach) {
    const f = MACHINE_FIELDS.find((x) => x.key === inp.dataset.mach);
    const v = Number(String(inp.value).replace(',', '.'));
    if (f && Number.isFinite(v) && v >= f.min && v <= f.max) {
      S.machine = normalizeMachine({ ...S.machine, [f.key]: v });
      store.save('machine', S.machine);
      inp.closest('.lim').classList.toggle('changed', v !== DEFAULT_MACHINE[f.key]);
      if (mapApi) mapApi.onData();
    } else {
      inp.value = S.machine[inp.dataset.mach];
      toast(f ? `Valeur entre ${f.min} et ${f.max} ${f.unit}` : 'Valeur refusée');
    }
    return;
  }
  if (inp.dataset.lim) {
    const v = Number(String(inp.value).replace(',', '.'));
    if (Number.isFinite(v) && v >= 0) {
      S.profile.limits[inp.dataset.lim] = v;
      S.profile.custom = LIMIT_FIELDS.some((f) => S.profile.limits[f.key] !== PRESETS[S.profile.level][f.key]);
      saveProfile();
      inp.closest('.lim').classList.toggle('changed', v !== PRESETS[S.profile.level][inp.dataset.lim]);
    } else {
      inp.value = S.profile.limits[inp.dataset.lim];
    }
    return;
  }
  if (inp.name === 'plevel') {
    S.profile.level = inp.value;
    S.profile.limits = { ...PRESETS[inp.value] };
    S.profile.custom = false;
    saveProfile();
    renderSettings();
    return;
  }
  if (inp.name === 'plaunch') { S.profile.launch = inp.value; saveProfile(); return; }
  if (inp.name === 'pradio') { S.profile.radio = inp.value === '1'; saveProfile(); return; }
  if (inp.name === 'ptransp') { S.profile.transponder = inp.value === '1'; saveProfile(); return; }
  if (!inp.name || !(inp.name in DEFAULTS)) return;
  S.settings[inp.name] = inp.value;
  store.save('settings', S.settings);
  applyTheme();
  renderAll();
}

function resetLimits() {
  S.profile.limits = { ...PRESETS[S.profile.level] };
  S.profile.custom = false;
  saveProfile();
  renderSettings();
  toast('Limites du préréglage rétablies');
}

function clearData(btn) {
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm');
    btn.textContent = 'Toucher encore pour tout effacer';
    setTimeout(() => { btn.classList.remove('confirm'); btn.textContent = 'Effacer mes données'; }, 4000);
    return;
  }
  store.clearAll();
  if ('caches' in window) caches.delete('ruizsky-data').catch(() => {});
  if (mapApi) mapApi.reset();
  S.settings = { ...DEFAULTS };
  S.profile = normalizeProfile(null);
  S.machine = normalizeMachine(null);
  S.nav = { points: [], loop: true };
  S.navs = [];
  S.favs = [];
  S.loc = null;
  S.data = null;
  S.raw = null;
  S.rawEns = null;
  S.rawHum = null;
  S.ens = null;
  S.rawObs = null;
  S.stationFc = null;
  S.obs = null;
  applyTheme();
  closeSheets();
  renderAll();
  toast('Données effacées');
}

// ------------------------------------------------------- Prévol
let pvResetArmed = 0; // heure du premier toucher sur « Tout décocher » (il en faut deux en 4 s)
let pvResetTimer = null;
const pvArm = (b) => { b.textContent = 'Confirmer : tout décocher'; b.classList.add('warn'); };
// Cases cochées gardées pour la journée (heure du terrain), remises à zéro le lendemain
const pvToday = () => zonedIso(Date.now(), tz(), 0).slice(0, 10);
const pvLoad = () => prevolState(store.load('prevol', null), pvToday());

// Ce que l'appli sait déjà pour aujourd'hui : terrain, verdict de l'heure, jour aéronautique
function pvFacts() {
  const out = {};
  if (S.loc) out.place = S.loc.name;
  const d = S.data;
  if (!d || !d.times.length) return out;
  const nowIso = localNowIso(d);
  // Verdicts à jour pour ces données (sinon on attend le prochain affichage)
  const ready = S.verdicts && S.verdicts.has(d.times[0]) && S.verdicts.has(d.times[d.times.length - 1]);
  const v = ready && nowVerdict();
  if (v) {
    out.verdict = { level: v.level, sym: VERDICT_SYM[v.level], name: VERDICT_NAME[v.level], when: `Maintenant (${v.hours.map((h) => `${Number(h.slice(11, 13))} h`).join('–')})` };
    // Les raisons principales, d'un mot, quand ce n'est pas vert
    const w = dayWhy(v.hours.map((h) => S.verdicts.get(h)).filter((x) => x && x.level === v.level));
    const why = v.level === 2 ? w.red : v.level === 1 ? w.orange : v.level === 3 ? w.unknown : [];
    if (why.length) out.verdict.why = why.join(', ');
  }
  const day = ready && slotDays().find((x) => x.date === nowIso.slice(0, 10));
  if (day && day.evals.length) out.slots = day.slots ? slotSummary(day.slots) : { cls: 'v3', text: 'Plus de créneau aujourd\'hui' };
  const sun = d.sun[nowIso.slice(0, 10)];
  const win = sun ? aeroWindow(sun.sunrise, sun.sunset, AERO_MARGIN_MIN) : null;
  if (win) {
    out.ja = `${minToHHMM(win.start)} → ${minToHHMM(win.end)}`;
    const m = Number(nowIso.slice(11, 13)) * 60 + Number(nowIso.slice(14, 16));
    const dur = (x) => (x >= 60 ? `${Math.floor(x / 60)}\u00a0h\u00a0${String(x % 60).padStart(2, '0')}` : `${x}\u00a0min`);
    out.jaLeft = m < win.start ? `commence dans ${dur(win.start - m)}` : m <= win.end ? `fin dans ${dur(win.end - m)}` : 'terminé pour aujourd\'hui';
  }
  return out;
}

function renderPrevolView(keepOpen = true) {
  const box = $('#prevolView');
  const open = keepOpen ? [...box.querySelectorAll('details[open]')].map((x) => x.dataset.sec) : [];
  const info = !!box.querySelector('.infobtn[aria-expanded="true"]');
  box.innerHTML = frHtml(renderPrevol(pvLoad(), pvFacts(), { views: TAB_IDS.filter(tabOn) }));
  if (open.length) box.querySelectorAll('details.pvsec').forEach((x) => { x.open = open.includes(x.dataset.sec); });
  if (info) { box.querySelector('.infobtn').setAttribute('aria-expanded', 'true'); $('#hPv').hidden = false; }
  // Un nouvel affichage (données rafraîchies…) entre les deux touchers garde la confirmation en cours
  const rb = box.querySelector('button[data-pv="reset"]');
  if (rb && !rb.disabled && Date.now() - pvResetArmed < 4000) pvArm(rb);
  renderChecklist();
}

// Prévision : rappel de la check-list, qui vit dans l'onglet Prévol
function renderChecklist() {
  const pr = prevolProgress(pvLoad());
  $('#checkCount').textContent = `${pr.done} / ${PREVOL_TOTAL}`;
  $('#checkCount').classList.toggle('done', pr.done === PREVOL_TOTAL);
}

// Après une coche, la barre et les anneaux avancent depuis leur valeur d'avant : on voit ce qui vient de changer
const pvGauges = (box) => [...box.querySelectorAll('.pvprog span, .pvn')];
function pvAdvance(box, before, key) {
  const now = pvGauges(box);
  const val = (x) => (x.classList.contains('pvn') ? ['--p', x.style.getPropertyValue('--p')] : ['width', x.style.width]);
  const goal = now.map(val);
  if (before.length !== now.length) return;
  now.forEach((x, i) => x.style.setProperty(goal[i][0], before[i][1]));
  box.getBoundingClientRect(); // la valeur d'avant est prise en compte, puis la nouvelle s'anime
  now.forEach((x, i) => x.style.setProperty(goal[i][0], goal[i][1]));
  const inp = box.querySelector(`input[data-pv="${key}"]`);
  if (inp) inp.closest('.pvitem').classList.add('vient');
}

function onPrevolChange(e) {
  const inp = e.target.closest('input[data-pv]');
  if (!inp) return;
  const key = inp.dataset.pv;
  const st = pvLoad();
  if (inp.checked) st.done[key] = true;
  else delete st.done[key];
  store.save('prevol', st);
  const secId = inp.closest('details.pvsec') && inp.closest('details.pvsec').dataset.sec;
  const box = $('#prevolView');
  const before = pvGauges(box).map((x) => (x.classList.contains('pvn') ? ['--p', x.style.getPropertyValue('--p')] : ['width', x.style.width]));
  renderPrevolView();
  pvAdvance(box, before, key);
  const again = box.querySelector(`input[data-pv="${key}"]`);
  if (again) again.focus({ preventScroll: true });
  if (!secId || !inp.checked) return;
  // Partie terminée : elle se replie et la prochaine partie à faire s'ouvre en haut de l'écran
  const pr = prevolProgress(st);
  const i = pr.sections.findIndex((x) => x.id === secId);
  if (i < 0 || pr.sections[i].done < pr.sections[i].total) return;
  box.querySelector(`details[data-sec="${secId}"]`).open = false;
  const next = pr.sections.slice(i + 1).find((x) => x.done < x.total) || pr.sections.find((x) => x.done < x.total);
  const el = next ? box.querySelector(`details[data-sec="${next.id}"]`) : box.querySelector('.pvend');
  if (!el) return;
  if (next) { el.open = true; el.querySelector('summary').focus({ preventScroll: true }); }
  const hdr = Math.round($('header.top').getBoundingClientRect().height);
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - hdr - 8), behavior: smooth ? 'smooth' : 'auto' });
}

function onPrevolClick(e) {
  const go = e.target.closest('[data-go]');
  if (go) { setView(go.dataset.go); window.scrollTo(0, 0); return; }
  const b = e.target.closest('button[data-pv="reset"]');
  if (!b) return;
  // Deux touchers pour tout décocher (pas de remise à zéro par erreur)
  clearTimeout(pvResetTimer);
  if (Date.now() - pvResetArmed >= 4000) {
    pvResetArmed = Date.now();
    pvArm(b);
    pvResetTimer = setTimeout(() => {
      pvResetArmed = 0;
      const nb = $('#prevolView button[data-pv="reset"]');
      if (nb) { nb.textContent = 'Tout décocher'; nb.classList.remove('warn'); }
    }, 4000);
    return;
  }
  pvResetArmed = 0;
  store.save('prevol', { date: pvToday(), done: {} });
  renderPrevolView(false);
  toast('Prévol remise à zéro');
}

// ------------------------------------------------------- service worker
// Une nouvelle version s'installe à côté de celle qui tourne et attend : rien ne change sous une page
// ouverte. Le bandeau « Recharger » la met en service ; sinon elle prend la suite à la prochaine ouverture.
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  S.hadController = !!sw.controller;
  const offer = (reg) => {
    if (!reg.waiting || !sw.controller) return;
    S.swReg = reg;
    $('#updateBar').hidden = false;
  };
  sw.register('sw.js').then((reg) => {
    offer(reg); // une version attend déjà (installée lors d'une ouverture précédente)
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (nw) nw.addEventListener('statechange', () => { if (nw.state === 'installed') offer(reg); });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch(() => {});
  sw.addEventListener('controllerchange', () => {
    // La nouvelle version vient de prendre la main (bouton « Recharger », ou une autre fenêtre de l'appli) :
    // cette page est rechargée pour ne pas mélanger deux versions — jamais toute seule pendant un vol
    if (S.hadController) {
      S.updated = true;
      if (!(mapApi && mapApi.flying)) { window.location.reload(); return; }
      $('#updateBar').hidden = false;
    }
    S.hadController = true;
  });
}

function applyUpdate() {
  if (mapApi && mapApi.flying) { toast('Termine d\'abord le vol : la mise à jour attendra'); return; }
  const w = S.swReg && S.swReg.waiting;
  if (!w) { window.location.reload(); return; }
  w.postMessage('skipWaiting'); // la page se recharge dès que la nouvelle version a pris la main
  setTimeout(() => window.location.reload(), 4000); // filet de sécurité
}

// ------------------------------------------------------------- démarrage
function bind() {
  $('#btnPlaces').addEventListener('click', () => openSheet('#sheetPlaces'));
  $('#obSearch').addEventListener('click', () => openSheet('#sheetPlaces'));
  $('#obGps').addEventListener('click', useGps);
  $('#spGps').addEventListener('click', useGps);
  $('#btnSettings').addEventListener('click', () => openSheet('#sheetSettings'));
  $('#chipProfile').addEventListener('click', () => openSheet('#sheetSettings'));
  $('#chipAxis').addEventListener('click', () => openSheet('#sheetPlaces'));
  $('#btnRefresh').addEventListener('click', () => refresh({ manual: true }));
  $('#retryBtn').addEventListener('click', () => refresh({ manual: true }));
  // « i » d'un bloc : son explication se déplie ou se replie
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.infobtn');
    if (!b) return;
    const p = document.getElementById(b.getAttribute('aria-controls'));
    if (!p) return;
    p.hidden = !p.hidden;
    p.classList.toggle('vient', !p.hidden);
    b.setAttribute('aria-expanded', String(!p.hidden));
  });
  const edges = window.ResizeObserver ? new ResizeObserver((list) => list.forEach((x) => markEdges(x.target))) : null;
  document.querySelectorAll('#forecast .scroll, #wgScroll').forEach((box) => {
    box.addEventListener('scroll', () => markEdges(box), { passive: true });
    if (edges) edges.observe(box);
  });
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', barColor);
  }
  $('#backdrop').addEventListener('click', closeSheets);
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheets));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSheets(); hideInfo(); } });
  $('#spInput').addEventListener('input', onSearchInput);
  $('#spInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onSearchInput(); } });
  $('#sheetPlaces').addEventListener('click', onPlacesClick);
  $('#spAxis').addEventListener('change', onAxisChange);
  $('#spSave').addEventListener('click', saveFavorite);
  $('#sheetSettings').addEventListener('change', onSettingChange);
  $('#limReset').addEventListener('click', resetLimits);
  $('#ssClear').addEventListener('click', (e) => clearData(e.currentTarget));
  $('#ssHelp').addEventListener('click', () => { closeSheets(); openSheet('#sheetHelp'); });
  $('#prevolView').addEventListener('change', onPrevolChange);
  $('#prevolView').addEventListener('click', onPrevolClick);
  $('#checkBlock').addEventListener('click', (e) => { if (e.target.closest('[data-go]')) { setView('prevol'); window.scrollTo(0, 0); } });
  store.remove('check'); // ancienne check-list de Prévision (avant la v1.5.0)
  $('#slots').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-day]');
    if (!b) return;
    selectDay(Number(b.dataset.day));
    $('#surfaceTable').closest('.block').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#dayTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-day]');
    if (b) selectDay(Number(b.dataset.day));
  });
  $('#modelTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-model]');
    if (!b || b.disabled) return;
    S.settings.model = b.dataset.model;
    store.save('settings', S.settings);
    renderModelTabs();
    renderTables();
  });
  $('#satTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sat]');
    if (!b) return;
    S.settings.sat = b.dataset.sat;
    store.save('settings', S.settings);
    renderSat();
  });
  $('#satImg').addEventListener('error', () => { $('#satTime').textContent = 'Image satellite indisponible pour le moment.'; });
  ['#surfaceTable', '#profileTable'].forEach((sel) => $(sel).addEventListener('click', onGridTap));
  $('#cellInfo').addEventListener('click', (e) => { if (e.target.closest('.infoclose')) hideInfo(); });
  $('#updateBtn').addEventListener('click', applyUpdate);
  $('#airMap').addEventListener('click', () => {
    S.settings.mapLayers = { ...(S.settings.mapLayers || {}), zones: true };
    store.save('settings', S.settings);
    setView('map');
  });
  $('#bottomNav').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (b) setView(b.dataset.view);
  });
  $('#wgDays').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-day]');
    if (!b) return;
    selectDay(Number(b.dataset.day));
    S.wg.reveal = true;
    renderWg();
  });
  $('#wgModels').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-model]');
    if (!b || b.disabled) return;
    S.settings.wgModel = b.dataset.model;
    store.save('settings', S.settings);
    hideInfo();
    S.wg.reveal = true;
    renderWg();
  });
  document.querySelectorAll('input[name="wgtop"]').forEach((r) => r.addEventListener('change', () => {
    S.settings.wgTop = Number(r.value);
    store.save('settings', S.settings);
    hideInfo();
    S.wg.reveal = true;
    renderWg();
  }));
  let wgRaf = 0; // un seul dessin par image pendant que le doigt glisse sur le curseur
  $('#wgHour').addEventListener('input', () => {
    const c = wgColumns().list[Number($('#wgHour').value)];
    if (!c) return;
    S.wg.hour = Number(c.t.slice(11, 13));
    hideInfo();
    if (!wgRaf) wgRaf = requestAnimationFrame(() => { wgRaf = 0; renderWg(); });
  });
  $('#wgPrev').addEventListener('click', () => stepWg(-1));
  $('#wgNext').addEventListener('click', () => stepWg(1));
  $('#wgChart').addEventListener('click', onWgTap);
  window.addEventListener('resize', measureBars);
  let wgResize = null;
  window.addEventListener('resize', () => {
    if (S.view !== 'windgram') return;
    clearTimeout(wgResize);
    wgResize = setTimeout(renderWg, 150);
  });
  window.addEventListener('beforeunload', (e) => {
    if (mapApi && mapApi.flying) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('online', () => { S.offline = false; refresh(); });
  window.addEventListener('omlimit', () => renderStatus());
  window.addEventListener('offline', () => { S.offline = true; renderStatus(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !S.loc) return;
    const ageMin = S.fetchedAt ? (Date.now() - S.fetchedAt) / 60000 : Infinity;
    if (ageMin > REFRESH_MIN) refresh();
    else if (S.data) renderAll(); // met à jour la colonne "maintenant" et le verdict
    if (Date.now() - S.air.at > AIR.refreshHours * 3600e3) loadAir();
  });
}

function init() {
  applyTheme();
  $('#version').textContent = `${APP_NAME} v${APP_VERSION}`;
  document.body.dataset.view = 'forecast';
  measureBars();
  bind();
  registerSW();
  loadAir(); // lancé d'abord : le premier affichage sait que les zones aériennes sont en cours de chargement
  if (S.loc) loadCachedThenRefresh();
  else renderAll();
  setInterval(clockTick, 60e3);
  // Après un rechargement demandé par une mise à jour : retour sur l'onglet voulu
  let want = null;
  try { want = sessionStorage.getItem('ruizsky.view'); sessionStorage.removeItem('ruizsky.view'); } catch (e) { /* rien */ }
  if (want && tabOn(want)) setView(want);
}

init();
