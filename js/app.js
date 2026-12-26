// RUIZ SKY — contrôleur de l'application
import { APP_NAME, APP_VERSION, MODELS, MODEL_ORDER_FOR_PROFILE, STALE_HOURS, REFRESH_MIN, AERO_MARGIN_MIN, OBS, SAT, AIR } from './config.js';
import * as store from './store.js';
import { fetchRaw, fetchMeta, fetchEnsembles, fetchHumidity, attachHumidity, keptHumidity, parseAll, parseEnsembles, hasForecast, keepModels, dropOldKept, isIncomplete, NO_DATA_HERE, searchPlaces, parseCoords, looksOffline } from './meteo.js';
import { interpolateProfile } from './wind.js';
import { fmtSpeed, speedLabel, cardinal, fmtHeight, windDeg, windFrom } from './units.js';
import { aeroWindow, isAeroDay, minToHHMM, soleilApprox } from './sun.js';
import { isNum, esc, $, dayLabel, heureFr, shortDateTime, whenLabel, enListe, zonedIso, fmtDec, nextHourLabel, icon, fr, frHtml, ageText, grandEcran } from './util.js';
import { buildRuns, buildScale, localNowIso, labelOf, modelByKey, VERDICT_NAME, thermalsAt, slotSummary, axisDial } from './ui.js';
import { thermalAt, TH_NAMES } from './thermal.js';
import { evaluateHour, normalizeProfile, daySlots, nowLevel, allRunsLate, dayWhy, PRESETS, LEVEL_NAMES, LIMIT_FIELDS } from './verdict.js';
import { fetchObsRaw, keepObs, normalizeStations, nearbyStations, fetchStationForecasts, keepStationFc, compareStations, recalage, liveObservation, recordComparisons, reliabilitySummary, metarLatest } from './obs.js';
import { buildObsList, obsSummary, satUrl, satLatestTime, buildSatTabs, radarHtml, peindreRadar } from './obsui.js';
import { analyse as analyseAir, verdictReasons as airReasons, dataAgeDays } from './airspace.js';
import { buildAirSummary, buildAirNear, airSourceText } from './airui.js';
import { loadAirData } from './airdata.js';
import { limitState, BLOCK_MS } from './quota.js';
import { renderPrevol, prevolState, prevolProgress, prevolPoint, PREVOL_TOTAL } from './prevol.js';
import { normalizeMachine, MACHINE_FIELDS, DEFAULT_MACHINE } from './nav.js';
import { WG_MODELS, fetchExtras, parseExtras } from './windgram.js';
import { ciel, css, encreSur, luminance, mix } from './teintes.js';
import { HAUTEURS, NOMS_H, decorSvg } from './scene.js';
import { meilleureHeure } from './phrases.js';
import { creerPrevision, soleil, largeur } from './vueprev.js';
import { phraseGardes } from './prevision.js';
import { creerWindgram } from './vuewg.js';

const DEFAULTS = {
  speed: 'kmh', height: 'm', hours: 'aero', theme: 'auto', model: 'arome', sat: 'mtg_fd:rgb_geocolour',
  mapFond: 'dessin', navVent: false, mapLayers: { wind: true, radar: false, sat: false, stations: true, zones: true, airports: true }, mapH: 0,
  wgModel: 'arome', wgPortee: 1500, wgSeen: false,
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
  jours: null, // heures du jour aéronautique et créneaux de chaque jour (voir slotDays)
  rawObs: null,
  stationFc: null,
  obs: null,
  satTime: {},
  air: { zones: null, airports: null, at: 0, error: null, loading: false },
  airAn: null,
  view: 'forecast',
  // Une seule heure choisie, commune à Prévision, Windgram, Carte et Nav
  day: 0,
  t: null, // « AAAA-MM-JJTHH:00 »
  choisi: null, // heure de la montre au moment du choix ; null : l'appli choisit elle-même
  wg: { raw: {}, parsed: {}, err: {}, loading: {} }, // windgram : données complémentaires par modèle
  scroll: {},
  fetchedAt: 0,
  loading: false,
  offline: false,
  lastError: null,
  lastLimit: null, // limite du serveur météo gratuit atteinte : 'minute', 'hour' ou 'day'
  retryAt: 0, // nouvel essai automatique prévu (ms)
  retryTimer: null,
  lastTry: 0, // dernière demande de prévision (ms)
  partial: 0, // demandes de suite où un modèle n'est pas arrivé
  clockKey: '', // heure affichée comme « maintenant » et ancienneté de la prévision, au dernier affichage
  hadController: false,
  updated: false, // une nouvelle version de l'appli vient de s'installer (page à recharger)
};
S.settings.tabs = normTabs(S.settings.tabs);
// Fond de carte choisi avant la v1.8.0 (photo ou OpenStreetMap) : il est gardé ; le Plan IGN laisse la place au fond dessiné
if (S.settings.mapBase) { if (S.settings.mapBase !== 'plan') S.settings.mapFond = S.settings.mapBase; delete S.settings.mapBase; store.save('settings', S.settings); }

// Modèle choisi par le pilote, tant qu'un autre le remplace à l'écran parce qu'il manque (voir renderAll) ; null sinon.
// Les réglages gardés sur le téléphone sont toujours les siens.
let modeleVoulu = null;
const garderReglages = () => store.save('settings', modeleVoulu ? { ...S.settings, model: modeleVoulu } : S.settings);

const pad3 = (a) => String(Math.round(((a % 360) + 360) % 360)).padStart(3, '0');
const PAGES = ['forecast', 'windgram', 'prevol']; // vues qui défilent comme une page
const HT = (t) => Number(t.slice(11, 13));

// ---------------------------------------------------------------- affichage
function applyTheme() {
  const t = S.settings.theme;
  if (t === 'light' || t === 'dark' || t === 'sun') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  barre(teinteHaut);
}

// Haut de l'écran et barre d'état du téléphone : la teinte du ciel affiché. Encre sombre en plein soleil et sur la
// carte, où le ciel ou le fond de carte sont trop clairs pour l'heure et la batterie, écrites en blanc.
let teinteHaut = '#1b5489';
function barre(c) {
  teinteHaut = c;
  const v = document.documentElement.dataset.theme === 'sun' || !PAGES.includes(S.view) ? '#0c1d33' : c;
  document.documentElement.style.setProperty('--ciel0', v);
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = v; });
}

// Thème montré en ce moment (« Auto » suit le téléphone), et couleurs du fond de carte qui vont avec
const nuit = () => { const t = document.documentElement.dataset.theme; return t === 'dark' || (!t && !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); };
const palette = () => (document.documentElement.dataset.theme === 'sun' ? 'soleil' : nuit() ? 'nuit' : 'jour');

// Ciel des écrans sans prévision (accueil, attente, rien à montrer) et de Prévol : celui de l'heure qu'il est
const FINS_DECOR = [0.16, 0.34, 0.52, 0.64, 0.71, 0.77, 0.82, 0.87, 0.92];
function decor(sel) {
  const el = $(sel);
  const now = new Date();
  const s = soleilApprox(S.loc ? S.loc.lat : 46, S.loc ? S.loc.lon : 0, now);
  let h = now.getHours() + now.getMinutes() / 60;
  // Accueil : l'aile y vole, il fait donc jour (en ULM, le vol de nuit est interdit) : au plus tard, les couleurs du couchant
  if (sel === '#obCiel' && isNum(s.lever)) h = Math.min(Math.max(h, s.lever + 0.5), s.coucher - 0.35);
  let C = ciel(h, { ...s, theme: document.documentElement.dataset.theme });
  let fins = FINS_DECOR;
  const texte = sel !== '#atCiel' && sel !== '#pvCiel';
  if (texte) {
    // Titre et texte au milieu de l'écran : le ciel s'éclaircit plus bas, pour qu'on les lise
    C = [0, 0.6, 1.2, 2.2, 3.4, 4.6, 5.8, 7, 8, 9].map((q) => { const i = Math.floor(q); return i >= 9 ? C[9] : mix(C[i], C[i + 1], q - i); }).concat([C[10], C[11]]);
    fins = [0.2, 0.42, 0.7, 0.78, 0.825, 0.86, 0.89, 0.915, 0.94];
  }
  const encre = encreSur(C[1]);
  document.documentElement.style.setProperty('--sur', encre);
  document.documentElement.style.setProperty('--fil', luminance(C[3]) < 0.045 ? '#aebfd4' : '#0c1d33'); // suspentes, sur le milieu du ciel
  barre(css(C[0]));
  const H = Math.max(1, el.clientHeight || 700);
  el.innerHTML = decorSvg({ W: Math.max(1, el.clientWidth || largeur()), H, C, fins });
  // La petite ligne du bas est écrite sur une couche plus claire : son encre la suit
  const bas = texte && el.parentElement.querySelector('.fine');
  if (bas) bas.style.color = encreSur(C[fins.filter((f) => f * H < bas.offsetTop + bas.offsetHeight / 2).length]);
}

function banner(kind, html) {
  const b = $('#banner');
  const avant = b.hidden ? '' : b.innerHTML;
  if (!kind) { b.hidden = true; b.innerHTML = ''; } else {
    b.className = `banner ${kind}`;
    b.innerHTML = frHtml(html);
    b.hidden = false;
  }
  if ((b.hidden ? '' : b.innerHTML) !== avant) measureBars();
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

// Le département suffit (la région ferait déborder la ligne) ; des coordonnées restent entières
const shortSub = (t) => (/\d/.test(t) ? t : t.split(',')[0]);

function renderLoc() {
  const nom = S.loc ? S.loc.name : 'Choisir un lieu';
  document.querySelectorAll('.nomlieu').forEach((x) => { x.textContent = nom; });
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
  const dits = [];
  if (errs.length) dits.push(`Indisponible pour l'instant : ${errs.map(([k, v]) => `${esc(labelOf(k))} (${esc(v)})`).join(', ')}.`);
  // Modèle gardé : signalé ici s'il n'est plus tout frais et qu'un calcul plus récent existe peut-être
  const gardes = S.data ? phraseGardes(S.data, { perimes: true }) : '';
  if (gardes) dits.push(esc(gardes));
  banner(dits.length ? 'warn' : null, dits.join(' '));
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
  const radar = $('#obsRadar');
  if (!S.obs) {
    box.hidden = !S.rawObs;
    radar.innerHTML = '';
    if (S.rawObs) { $('#obsList').innerHTML = '<li class="empty">Mesures indisponibles.</li>'; $('#obsSummary').textContent = 'Mesures indisponibles pour l’instant.'; }
    return;
  }
  box.hidden = false;
  const u = S.settings.speed;
  const lim = S.profile.limits.aloft;
  $('#obsList').innerHTML = frHtml(buildObsList(S.obs.compared, u, lim));
  const sum = obsSummary(S.obs.recal, S.obs.live, S.obs.compared, u);
  const p = $('#obsSummary');
  p.className = `dit ${sum.cls}`;
  const jeune = S.obs.compared.length ? Math.min(...S.obs.compared.map((s) => s.ageMin)) : null;
  p.textContent = fr(`${sum.text}${jeune == null ? '' : ` Dernière mesure ${ageText(jeune)}.`}`);
  const W = $('#obsBlock').clientWidth + 40;
  radar.hidden = !S.obs.compared.length;
  if (S.obs.compared.length && W > 60) {
    radar.innerHTML = radarHtml({ stations: S.obs.compared, loc: S.loc, W, unit: u, limite: lim });
    const cv = $('#radarFond');
    peindreRadar(cv, S.loc, W, cv.offsetHeight, palette()).catch(() => {});
  }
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
  // Le dessin se place entre la phrase et le détail des zones
  const L = $('#airSummary .airbands');
  if (L) { const c = $('#airCoupe'); $('#airSummary').after(c); c.after(L); L.id = 'airBands'; document.querySelectorAll('#airBlock > .airbands').forEach((x) => { if (x !== L) x.remove(); }); }
  else document.querySelectorAll('#airBlock > .airbands').forEach((x) => x.remove());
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
    const ms = new Date(time.t).getTime();
    const iso = zonedIso(ms, tz(), 0);
    const jour = iso.slice(0, 10) === zonedIso(Date.now(), tz(), 0).slice(0, 10) ? '' : `${dayLabel(iso.slice(0, 10), '2000-01-01')} à `;
    $('#satTime').textContent = fr(`Image de ${jour}${heureFr(iso.slice(11, 16))}, ${ageText((Date.now() - ms) / 60000)}.`);
  } else {
    $('#satTime').textContent = 'Dernière image Meteosat disponible (heure inconnue).';
  }
}

// Pas encore de prévision : la silhouette de la page pendant le téléchargement, sinon de quoi réessayer
function renderWaiting(has) {
  const page = S.view === 'forecast' || S.view === 'windgram';
  const attend = page && !!S.loc && !has && S.loading;
  const rien = page && !!S.loc && !has && !S.loading;
  $('#loading').hidden = !attend;
  $('#nodata').hidden = !rien;
  document.body.classList.toggle('attend', attend); // le message de téléchargement s'écrit dans la silhouette
  if (!S.loc && S.view !== 'prevol' && page) decor('#obCiel');
  else if (attend) decor('#atCiel');
  else if (rien) decor('#ndCiel');
}

// ------------------------------------------------- l'heure choisie, commune à tous les onglets
const nowHour = () => localNowIso(S.data).slice(0, 13);
function winOf(date) {
  const sun = S.data.sun[date];
  return sun ? aeroWindow(sun.sunrise, sun.sunset, AERO_MARGIN_MIN) : null;
}

// Heures du ruban d'un jour : celles du jour aéronautique (on ne vole pas la nuit), ou les 24 h (Réglages)
function heures(i) {
  const date = S.data && S.data.dates[i];
  if (!date) return [];
  const toutes = date.idx.map((k) => S.data.times[k]);
  if (S.settings.hours !== 'aero') return toutes;
  const win = winOf(date.date);
  const jour = toutes.filter((t) => isAeroDay(t, win));
  return jour.length ? jour : toutes;
}

// Heure montrée quand on touche un jour : l'heure en cours aujourd'hui, sinon la meilleure du jour, sinon la même
// heure que celle affichée
function heureDuJour(i, avant = S.t) {
  const L = heures(i);
  const now = nowHour();
  const de = (h) => L.find((t) => HT(t) === h);
  return L.find((t) => t.slice(0, 13) === now) || de(meilleureHeure(S.jours && S.jours[i])) || (avant && de(HT(avant))) || L[Math.min(2, L.length - 1)] || null;
}

// Sans choix de sa part : l'heure en cours ; avant le jour aéronautique, la meilleure heure d'aujourd'hui ; après, celle
// de demain
function heureAuto() {
  const D = S.data.dates;
  const now = nowHour();
  const i = D.findIndex((x) => x.date === now.slice(0, 10));
  const L = heures(i);
  const cur = L.find((t) => t.slice(0, 13) === now);
  if (cur) return { day: i, t: cur };
  const j = L.length && now < L[0].slice(0, 13) ? i : D.findIndex((x) => x.date > now.slice(0, 10));
  if (j >= 0) return { day: j, t: heureDuJour(j, null) };
  const k = i >= 0 ? i : D.length - 1; // prévision toute passée : sa dernière heure
  return { day: k, t: heures(k).slice(-1)[0] || null };
}

// Le choix tient tant que son heure n'est pas passée ; une heure passée qu'il a voulu revoir tient jusqu'à l'heure suivante
function tenirHeure() {
  const now = nowHour();
  const i = S.t ? S.data.dates.findIndex((x) => x.date === S.t.slice(0, 10)) : -1;
  if (S.choisi && i >= 0 && heures(i).includes(S.t) && (S.t.slice(0, 13) >= now || S.choisi === now)) { S.day = i; return; }
  const a = heureAuto();
  S.choisi = null;
  S.day = a.day;
  S.t = a.t;
}

// Tout ce que les écrans ont besoin de savoir de l'heure choisie
function vue() {
  const d = S.data;
  const times = heures(S.day);
  const i = Math.max(0, times.indexOf(S.t));
  const t = times[i];
  const date = d.dates[S.day].date;
  const sun = d.sun[date] || null;
  const now = nowHour();
  const suit = times[i + 1] || null;
  // vent majoré d'après les balises : aujourd'hui, à partir de l'heure en cours, comme le verdict
  const majore = S.obs && S.obs.recal && date === now.slice(0, 10) ? S.obs.recal.factor : 1;
  const facteurDe = (x) => (x.slice(0, 13) >= now ? majore : 1);
  const niv = (x) => { const r = S.verdicts.get(x); return r ? r.level : null; };
  return {
    t, h: HT(t), i, times, date, sun, win: winOf(date),
    etats: times.map((x) => ({ t: x, level: niv(x), passe: x.slice(0, 13) < now })),
    soleil: soleil(sun, S.loc.lat, date),
    maintenant: t.slice(0, 13) === now,
    r: S.verdicts.get(t),
    suivant: suit ? S.verdicts.get(suit) : null,
    tSuivant: suit,
    facteur: facteurDe(t),
    facteurDe,
    md: d.models[S.settings.model] || null,
  };
}

// Une heure (ou un jour) vient d'être choisie : l'écran affiché suit tout de suite, les autres à leur ouverture
function choisir(t) {
  if (!t || t === S.t || !S.data) return;
  const i = S.data.dates.findIndex((x) => x.date === t.slice(0, 10));
  if (i < 0) return;
  const autre = i !== S.day;
  S.t = t;
  S.day = i;
  S.choisi = nowHour();
  hideInfo();
  suivreHeure(autre);
}
function choisirJour(i) {
  const t = heureDuJour(i);
  if (t === S.t) { S.choisi = nowHour(); return; }
  choisir(t);
}
let imageHeure = 0;
function suivreHeure(autre) {
  // Un seul dessin par image pendant que le doigt glisse
  suivreHeure.autre = suivreHeure.autre || autre;
  if (imageHeure) return;
  imageHeure = requestAnimationFrame(() => {
    imageHeure = 0;
    const jour = suivreHeure.autre;
    suivreHeure.autre = false;
    if (!S.data || !S.verdicts) return;
    const v = vue();
    if (S.view === 'forecast') { if (jour) P.tout(v); else P.heure(v, true); } else { P.rubansMaj(v); if (jour) P.joursMaj(v); }
    if (S.view === 'windgram') W.heure(v, jour);
    if (mapApi) mapApi.heure(v);
  });
}

// ------------------------------------------------------- la page Prévision (vueprev.js) et le Windgram (vuewg.js)
const ctxVues = {
  S, barre, terrain, heures, choisir, choisirJour, pad3, vue,
  maintenant: () => localNowIso(S.data),
  jours: () => S.jours || [],
  vieux: isStale,
  bords,
  garderCase,
  palette,
  onglet: (v) => tabOn(v),
};
const P = creerPrevision(ctxVues);

// Version gardée de plus de 6 h (appli restée ouverte, ou rouverte hors ligne) : elle ne compte plus, le modèle manque
const keptTooOld = () => !!S.data && (dropOldKept(S.raw) !== S.raw || dropOldKept(S.rawEns) !== S.rawEns);
function dropKept() {
  if (!keptTooOld()) return;
  S.raw = dropOldKept(S.raw);
  S.rawEns = dropOldKept(S.rawEns);
  S.data = parseAll(S.raw);
  attachHumidity(S.data, S.rawHum);
  S.ens = parseEnsembles(S.rawEns, S.data);
}

function renderAll() {
  dropKept();
  applyTabs();
  renderLoc();
  renderStatus();
  const has = !!(S.data && S.data.times.length);
  $('#onboarding').hidden = !!S.loc || S.view === 'prevol';
  $('#forecast').hidden = !S.loc || !has || S.view !== 'forecast';
  $('#wgView').hidden = !S.loc || !has || S.view !== 'windgram';
  renderWaiting(has);
  if (!has) {
    document.body.classList.remove('pret');
    if (mapApi) mapApi.onData();
    if (S.view === 'prevol') renderPrevolView();
    return;
  }
  document.body.classList.add('pret');
  S.clockKey = clockKey();
  // Modèle choisi absent pour l'instant : un autre le remplace à l'écran, et le choix du pilote revient avec lui
  const voulu = modeleVoulu || S.settings.model;
  const montre = S.data.models[voulu] ? voulu : MODEL_ORDER_FOR_PROFILE.find((k) => S.data.models[k]);
  if (montre) { modeleVoulu = montre === voulu ? null : voulu; S.settings.model = montre; }
  computeVerdicts();
  S.jours = slotDays();
  tenirHeure();
  renderChecklist();
  if (S.view === 'forecast') renderForecast();
  if (S.view === 'windgram') W.tout(vue());
  if (S.view === 'prevol') renderPrevolView();
  majInfo();
  if (mapApi) mapApi.onData();
}

// La page Prévision en entier
function renderForecast() {
  const u = S.settings.speed;
  const lim = S.profile.limits.aloft;
  renderModelTabs();
  renderAir();
  renderObs();
  P.tout(vue());
  renderSat();
  $('#runs').innerHTML = frHtml(buildRuns(S.data, S.meta, S.fetchedAt, Date.now()));
  document.querySelectorAll('.echelle').forEach((x) => { x.innerHTML = frHtml(buildScale(u, lim)); });
  document.querySelectorAll('[data-unit]').forEach((x) => { x.textContent = speedLabel(u); });
}

// L'appli reste ouverte : l'heure « maintenant », les créneaux du jour et l'ancienneté de la prévision
// doivent suivre l'horloge, sans attendre qu'on quitte l'appli et qu'on y revienne
const clockKey = () => (S.data && S.data.times.length ? `${localNowIso(S.data).slice(0, 13)}|${isStale() ? 1 : 0}|${keptTooOld() ? 1 : 0}` : '');

// Un modèle n'est pas arrivé à la dernière demande : l'appli le redemande après 5 min, puis 10, puis 20, sans
// attendre les 30 min habituelles ; dès la première minute si on revient sur l'appli (min : délai, en minutes)
const partialDue = (min = Math.min(REFRESH_MIN, 5 * 2 ** (S.partial - 1))) => S.partial > 0 && navigator.onLine && !limitState() && Date.now() - S.lastTry > min * 60e3;

function clockTick() {
  if (document.visibilityState !== 'visible' || !S.loc || S.loading) return;
  const ageMin = S.fetchedAt ? (Date.now() - S.fetchedAt) / 60000 : Infinity;
  // Prévision de plus de 30 min : nouvelle demande (au plus une toutes les 5 min si le serveur ne répond pas)
  if (navigator.onLine && !(S.retryAt > Date.now()) && ((ageMin > REFRESH_MIN && Date.now() - S.lastTry > 5 * 60e3) || partialDue())) { refresh(); return; }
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

// « reçu à 17 h 02 » : modèle gardé d'un téléchargement précédent ; vide s'il vient du dernier
const keptAt = (mk) => (S.data && S.data.kept[mk] ? `reçu ${whenLabel(S.data.kept[mk].at, Date.now(), tz(), S.data.utcOffset)}` : '');

function renderModelTabs() {
  $('#modelTabs').innerHTML = MODELS.map((m) => {
    const ok = !!S.data.models[m.key];
    return `<button type="button" role="tab" aria-selected="${S.settings.model === m.key}" data-model="${m.key}"${ok ? '' : ' disabled'}>${esc(m.label)}</button>`;
  }).join('');
  const m = modelByKey(S.settings.model);
  $('#modelNote').textContent = m ? fr(`${m.label} · ${m.org} · maille ${m.res}${m.key === 'aromehd' ? ' · vent calculé jusqu’à 100 m' : ''}${m.key === 'ecmwf' ? ' · au-dessus de 100 m : grille de 25 km' : ''}${keptAt(m.key) ? ` · ${keptAt(m.key)}` : ''}`) : '';
}

// Case dont on lit le détail : elle reste marquée quand les tableaux sont redessinés en arrière-plan (prévision
// actualisée, zones arrivées, heure qui change) ; ils ne sont alors pas ramenés sur l'heure choisie
function garderCase(dessiner) {
  const lue = detail && document.querySelector('#secTout td.sel') ? detail : null;
  dessiner();
  const td = lue && [...document.querySelectorAll('#secTout td[data-x]')].find((c) => c.dataset.x === lue);
  if (td) td.classList.add('sel');
  return !!td;
}

// Tableaux complets : la colonne de l'heure choisie est marquée, et amenée juste après les titres des lignes
function bords(v, defiler = true) {
  document.querySelectorAll('#forecast .scroll').forEach((box) => {
    if (!box.offsetParent) return;
    box.querySelectorAll('.ch').forEach((x) => x.classList.remove('ch'));
    const th = box.querySelector(`th[data-t="${v.t}"]`);
    if (th) {
      const j = [...th.parentNode.children].indexOf(th);
      box.querySelectorAll('tr').forEach((tr) => { const c = tr.children[j]; if (c) c.classList.add('ch'); });
      const head = box.querySelector('thead th.rh');
      const avant = th.previousElementSibling !== head ? th.previousElementSibling : th;
      if (defiler) box.scrollLeft = Math.max(0, avant.offsetLeft - head.offsetWidth);
    }
    markEdges(box);
  });
}

// Bords d'une grille qui défile : ombre sous les titres des lignes quand des heures passent dessous,
// estompe à droite tant qu'il en reste à voir
function markEdges(box) {
  box.classList.toggle('moved', box.scrollLeft > 2);
  box.classList.toggle('suite', box.scrollLeft + box.clientWidth < box.scrollWidth - 3);
}

// ------------------------------------------------------- détail d'une case, d'un verdict, d'une hauteur
let detail = null; // détail ouvert : son repère (data-x)
function hideInfo() {
  detail = null;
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
  const profileLabel = () => `${LEVEL_NAMES[S.profile.level].toLowerCase()}, ${S.profile.launch === 'pied' ? 'à pied' : 'en chariot'}${S.profile.custom ? ', limites perso' : ''}`;
  const u = S.settings.speed;
  const sp = (v) => `${fmtSpeed(v, u)} ${speedLabel(u)}`;
  const today = localNowIso(d).slice(0, 10);
  const when = (t) => `${dayLabel(t.slice(0, 10), today)} à ${Number(t.slice(11, 13))} h`;
  const regler = '<button type="button" class="linkbtn" data-aller="limites">Modifier mes limites</button>';
  const windTxt = (speed, dir) => (speed < 1 ? 'vent calme' : `vent du ${cardinal(dir)} (${windDeg(dir)}°), ${sp(speed)}`);

  if (kind === 'v') {
    const r = S.verdicts && S.verdicts.get(a);
    if (!r) return null;
    let html = `<b class="vt v${r.level}">${VERDICT_NAME[r.level]}</b> ${esc(when(a))}`;
    if (!r.reasons.length) html += '<p>Tous les critères de ton profil sont respectés, au pire des modèles et des scénarios.</p>';
    else html += `<ul class="why">${r.reasons.map((x) => `<li class="l${x.level}">${esc(x.text)}</li>`).join('')}</ul>`;
    if (r.heading) html += `<p>Décollage face au vent : cap ${pad3(r.heading.deg)}° (vent de face ≈ ${sp(Math.max(0, r.heading.head))}).</p>`;
    html += `<small>Jugé pour toi (${esc(profileLabel())}), au pire de ${r.n} modèle${r.n > 1 ? 's' : ''}${r.proba ? ` et de ${r.proba.n} scénarios ${esc(r.proba.label)}` : ''}. À confirmer sur place (manche à air, ciel) et avec ton moniteur.</small><p>${regler}</p>`;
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
  // m|w ou g ou c|heure : une des trois mesures de l'écran d'accueil, modèle par modèle, contre la limite
  if (kind === 'm') {
    const L = S.profile.limits;
    const terr = terrain();
    const f = (S.obs && S.obs.recal && b.slice(0, 10) === today && b.slice(0, 13) >= localNowIso(d).slice(0, 13)) ? S.obs.recal.factor : 1;
    const nom = { w: 'Vent moyen à 10 m', g: 'Rafales à 10 m', c: 'Vent de travers, en rafales' }[a];
    const lim = { w: L.wind, g: L.gust, c: L.cross }[a];
    const rows = MODELS.map((m) => {
      const md = d.models[m.key];
      const k = md ? md.idx.get(b) : undefined;
      if (k == null || !isNum(md.w10[k])) return null;
      const w = md.w10[k] * f;
      const g = isNum(md.gust[k]) ? Math.max(md.gust[k] * f, w) : null;
      const v = a === 'w' ? w : a === 'g' ? g : terr && !terr.anyDir ? (isNum(g) ? g : w) * Math.abs(Math.sin(((md.d10[k] - terr.axis) * Math.PI) / 180)) : null;
      return `<tr${v > lim ? ' class="hors"' : ''}><td>${esc(m.label)}</td><td>${v == null ? '—' : fmtSpeed(v, u)}${isNum(md.d10[k]) && a !== 'g' ? ` <i>${windFrom(md.d10[k], md.w10[k])}</i>` : ''}</td></tr>`;
    }).filter(Boolean);
    const axe = a !== 'c' ? '' : terr && terr.anyDir ? '<p>Terrain toutes directions : tu décolles toujours face au vent.</p>' : `<p>Axe de décollage ${pad3(terr.axis)}° / ${pad3(terr.axis + 180)}°.</p>`;
    return `<b>${nom}</b> · ${esc(when(b))}${axe}<table>${rows.join('')}</table>`
      + `<small>En ${speedLabel(u)}${f > 1 ? `, prévision relevée de ${Math.round((f - 1) * 100)} % d'après les balises` : ''}. Ta limite : ${fmtSpeed(lim, u)}. L'écran montre le plus fort, comme le verdict.</small>`
      + `<p>${regler}${a === 'c' ? ' · <button type="button" class="linkbtn" data-aller="axe">Modifier l\'axe</button>' : ''}</p>`;
  }
  // n|heure : le vent à chaque hauteur, modèle par modèle
  if (kind === 'n') {
    const hu = S.settings.height === 'ft' ? 'ft' : 'm';
    const Lm = MODELS.filter((m) => d.models[m.key] && d.models[m.key].idx.has(a));
    const court = { aromehd: 'AROME HD', arome: 'AROME', arpege: 'ARPEGE', iconeu: 'ICON', ecmwf: 'ECMWF' };
    const cellule = (m, hm) => {
      const md = d.models[m.key];
      const k = md.idx.get(a);
      const r = hm <= 10.5 ? (isNum(md.w10[k]) ? { speed: md.w10[k] } : null) : interpolateProfile(md.levels[k], hm);
      const lim = hm <= 10.5 ? S.profile.limits.wind : hm >= 50 && hm <= 305 ? S.profile.limits.aloft : null;
      return `<td${r && lim != null && r.speed > lim ? ' class="hors"' : ''}>${r ? fmtSpeed(r.speed, u) : '—'}</td>`;
    };
    return `<b>Vent à chaque hauteur</b> · ${esc(when(a))}<table class="mat"><thead><tr><th></th>${Lm.map((m) => `<th>${esc(court[m.key] || m.label)}</th>`).join('')}</tr></thead>`
      + `<tbody>${HAUTEURS[hu].map((hm, i) => `<tr><th>${esc(NOMS_H[hu][i])}</th>${Lm.map((m) => cellule(m, hm)).join('')}</tr>`).reverse().join('')}</tbody></table>`
      + `<small>En ${speedLabel(u)}, au-dessus du sol. L'écran montre le plus fort des modèles à chaque hauteur. En rouge : au-delà de ta limite (au sol, et de 50 à 300 m).</small>`;
  }
  if (kind === 'w') return W.detail(a);
  // o|rang : une balise ou un aérodrome du radar
  if (kind === 'o') {
    const s = S.obs && S.obs.compared[Number(a)];
    if (!s) return null;
    const g = isNum(s.gust) ? Math.max(s.gust, s.wind) : null;
    return `<b>${esc(s.name)}</b> · ${s.src === 'METAR' ? 'METAR' : 'balise'} à ${Math.round(s.d)} km<table>`
      + `<tr><td>Mesuré ${esc(ageText(s.ageMin))}</td><td>${sp(s.wind)}${g == null ? '' : `, rafales ${fmtSpeed(g, u)}`}</td></tr>`
      + `<tr><td>Direction</td><td>${windFrom(s.dir, s.wind, { deg: true })}</td></tr>`
      + `<tr><td>Prévu au plus fort</td><td>${s.nModels ? `${sp(s.fcW)}${isNum(s.fcG) ? `, rafales ${fmtSpeed(s.fcG, u)}` : ''}` : '—'}</td></tr></table>`;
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

// Toute la page : ce qui porte un détail (data-x) l'ouvre, ce qui mène à un réglage (data-aller) y va
function onDetail(e) {
  const go = e.target.closest('[data-aller]');
  if (go) { aller(go.dataset.aller); return; }
  const el = e.target.closest('[data-x]');
  if (!el || !S.data) return;
  const msg = describe(el.dataset.x);
  if (!msg) return;
  document.querySelectorAll('td.sel').forEach((x) => x.classList.remove('sel'));
  if (el.closest('.grid')) el.classList.add('sel');
  showInfo(msg, el.dataset.x);
}

function aller(ou) {
  hideInfo();
  if (ou === 'axe') { ouvrir('#sheetPlaces', '#spAxisWrap'); return; }
  if (ou === 'machine') { ouvrir('#sheetSettings', '#setMachine'); return; }
  if (ou === 'limites') { const d = $('#sheetSettings .limits'); if (d) d.open = true; ouvrir('#sheetSettings', '#sheetSettings .limits'); return; }
  ouvrir('#sheetSettings');
}
// Ouvre une feuille, sur un de ses réglages
function ouvrir(feuille, repere) {
  openSheet(feuille);
  const el = repere && $(repere);
  if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
}

function showInfo(msg, x = null) {
  const box = $('#cellInfo');
  detail = x;
  box.innerHTML = `${frHtml(msg)}<button type="button" class="infoclose" aria-label="Fermer">${icon('i-close')}</button>`;
  box.hidden = false;
  box.scrollTop = 0;
}

// Détail resté ouvert pendant une mise à jour en arrière-plan : il est réécrit avec les nouvelles données
function majInfo() {
  const box = $('#cellInfo');
  if (box.hidden || !detail) return;
  const msg = describe(detail);
  if (!msg) { hideInfo(); return; }
  const y = box.scrollTop;
  showInfo(msg, detail);
  box.scrollTop = y;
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
    const okCount = Object.values(raw).filter(hasForecast).length;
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
      const fetchedAt = Date.now();
      // Un modèle qui n'est pas arrivé garde sa dernière version, si elle est assez récente
      const got = keepModels({ raw: S.raw, meta: S.meta, rawEns: S.rawEns, fetchedAt: S.fetchedAt }, { raw, meta, rawEns }, fetchedAt);
      S.partial = isIncomplete(got.raw, got.rawEns) ? S.partial + 1 : 0;
      S.raw = got.raw;
      S.meta = got.meta;
      S.rawEns = got.rawEns;
      S.fetchedAt = fetchedAt;
      S.lastError = null;
      S.data = parseAll(got.raw);
      S.ens = parseEnsembles(got.rawEns, S.data);
      // L'humidité de la prévision précédente ne vaut plus, sauf pour un modèle gardé : en attendant la nouvelle,
      // la base des nuages est estimée depuis le sol (le choix prudent)
      const oldHum = keptHumidity(S.data.kept, S.rawHum);
      S.rawHum = oldHum;
      attachHumidity(S.data, oldHum);
      if (oldHum) saveHumCache(loc, oldHum, fetchedAt);
      humP.then((hum) => {
        if (!hum || loc !== S.loc || S.fetchedAt !== fetchedAt || !S.data) return;
        S.rawHum = { ...hum, ...oldHum };
        attachHumidity(S.data, S.rawHum);
        saveHumCache(loc, S.rawHum, fetchedAt);
        if (!S.loading) renderAll();
      });
      S.rawObs = rawObs;
      // Prévision aux stations : celle d'avant sert en attendant la nouvelle (stations et heures y sont repérées)
      const oldFc = S.stationFc;
      const near = nearbyStations(normalizeStations(rawObs), loc).slice(0, 8);
      const fc = await fetchStationForecasts(near).catch(() => null);
      const stationFc = keepStationFc(oldFc, { ids: near.map((x) => x.id), fc: fc || {} });
      const kept = store.saveForecast(loc, { ...got, rawObs: slimObsForCache(rawObs, loc), stationFc }, fetchedAt);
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
      if (manual) {
        const L = MODELS.filter((m) => (S.data.kept[m.key] ? !S.data.kept[m.key].last : S.data.errors[m.key] && S.data.errors[m.key] !== NO_DATA_HERE)).map((m) => m.label);
        toast(`Prévisions à jour${L.length ? `, sauf ${enListe(L)}` : ''}`);
      }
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
  S.data = null; S.raw = null; S.rawEns = null; S.rawHum = null; S.ens = null; S.meta = null; S.fetchedAt = 0; S.lastError = null; S.rawObs = null; S.stationFc = null; S.obs = null; S.partial = 0;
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
  S.t = null; // nouveau terrain : l'appli reprend l'heure en cours
  S.choisi = null;
  S.scroll.forecast = 0; // nouveau terrain : prévision et windgram repartent du haut
  S.scroll.windgram = 0;
  closeSheets();
  loadCachedThenRefresh();
  if (mapApi) mapApi.onLocation();
  window.scrollTo(0, 0);
}

// --------------------------------------------------------------- windgram : données complémentaires
// Les vents et températures viennent de la prévision ; l'humidité, les nuages en altitude et le vent
// au-dessus de 3 000 m arrivent par un téléchargement à part, gardé pour le hors ligne.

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

// Données complémentaires utilisables : téléchargées avec (ou après) la prévision affichée
function wgFresh(mk) {
  const r = S.wg.raw[mk];
  const g = S.data && S.data.kept[mk]; // modèle gardé : comparé à l'heure de son propre téléchargement
  return !!(r && r.json && r.at >= (g ? g.at : S.fetchedAt) - 15 * 60e3);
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
  if (S.view === 'windgram') W.statut(mk);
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
  if (S.view === 'windgram') W.tout(vue());
}

const W = creerWindgram({ ...ctxVues, modele: wgModelKey, ext: wgExt, frais: wgFresh, garde: keptAt, assurer: ensureWg, montrer: showInfo, cacher: hideInfo, P,
  regler: (patch) => { Object.assign(S.settings, patch); garderReglages(); } });

// ------------------------------------------------------------------ vues
// La carte (et la bibliothèque Leaflet) ne se charge qu'à la première ouverture.
let mapApi = null;
let mapPromise = null;
const mapCtx = {
  state: () => S,
  vue: () => (S.data && S.verdicts && S.data.times.length ? vue() : null),
  heures, choisir, choisirJour,
  lierRuban: (el) => P.lier(el),
  rubans: (v) => { P.rubansMaj(v); P.joursMaj(v); },
  palette,
  // Vent le plus fort des modèles au terrain, à une heure et une hauteur : le même que dans Prévision
  ventTerrain: (t, hm) => { const v = S.data && S.verdicts && S.data.times.length ? vue() : null; return v ? P.ventA(t, hm, v.t === t ? v.facteur : 1) : null; },
  onglet: (v) => tabOn(v),
  ouvrir: (feuille) => ouvrir(feuille),
  fermer: () => closeSheets(),
  setLocation: (loc) => { setLocation(loc); setView('forecast'); },
  saveSettings: (patch) => { Object.assign(S.settings, patch); garderReglages(); },
  saveNav: (n) => { S.nav = { points: n.points || [], loop: !!n.loop, suivie: !!n.suivie }; store.save('nav', S.nav); },
  saveNavs: (list) => { S.navs = list; store.save('navs', list); },
  onFlightChange: (flying) => {
    const b = $('#bottomNav button[data-view="vol"]');
    b.classList.toggle('flying', flying);
    b.lastChild.textContent = flying ? 'En vol' : 'Vol';
    applyTabs();
  },
  openSettings: (sel) => ouvrir('#sheetSettings', sel),
  measure: () => measureBars(),
  setView: (v) => setView(v),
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
  $('#airMap').hidden = !tabOn('map');
  $('#checkBlock').classList.toggle('nopv', !tabOn('prevol'));
  measureBars();
}

// Place prise par la barre du bas et par les bandeaux posés sur le ciel
function measureBars() {
  // Carte en plein écran : onglets masqués, on garde leur dernière mesure
  if (document.body.classList.contains('mapfull')) return;
  const st = document.documentElement.style;
  // Grand écran : les onglets sont en haut, dans l'en-tête ; rien ne prend de place en bas
  st.setProperty('--navh', `${grandEcran() ? 0 : Math.round($('#bottomNav').getBoundingClientRect().height)}px`);
  const h = (sel) => { const b = $(sel); return b.hidden ? 0 : Math.round(b.getBoundingClientRect().height) + 8; };
  const maj = h('#updateBar');
  st.setProperty('--majh', `${maj}px`);
  const bandes = `${maj + h('#banner')}px`;
  if (bandes === st.getPropertyValue('--bandh')) return;
  st.setProperty('--bandh', bandes);
  // Un bandeau arrive, change de taille ou s'en va : le ciel et ce qu'il porte se redessinent à la nouvelle hauteur
  cancelAnimationFrame(measureBars.f);
  measureBars.f = requestAnimationFrame(() => {
    if (!S.data || !S.verdicts || !S.data.times.length) return;
    if (S.view === 'forecast') P.hero(vue());
    if (S.view === 'windgram') W.tout(vue());
    if (S.view === 'prevol') decor('#pvCiel');
  });
}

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
  barre(teinteHaut);
  if (PAGES.includes(view)) {
    if (mapApi) mapApi.hide();
    if (has && S.verdicts) {
      if (view === 'forecast') renderForecast();
      if (view === 'windgram') {
        if (!S.settings.wgSeen) { S.settings.wgSeen = true; garderReglages(); }
        W.tout(vue());
      }
    }
    if (view === 'prevol') renderPrevolView();
    if (swap) window.scrollTo(0, S.scroll[view] || 0);
    suiviMaj();
    return;
  }
  suiviMaj();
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

// L'heure, son verdict et le ruban restent sous la main dès que ceux de la page ont défilé
function suiviMaj() {
  document.body.classList.toggle('defile', PAGES.includes(S.view) && window.scrollY > 6);
  const el = $('#suivi');
  const page = S.view === 'forecast' ? ['#forecast', '#ruban'] : S.view === 'windgram' ? ['#wgView', '#rubanW'] : null;
  const r = page && !$(page[0]).hidden ? $(page[1]).getBoundingClientRect() : null;
  el.hidden = !r;
  if (!r) return;
  el.classList.toggle('cache', r.top > 8);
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
    garderReglages();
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
  garderReglages();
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
  modeleVoulu = null;
  S.profile = normalizeProfile(null);
  S.machine = normalizeMachine(null);
  S.nav = { points: [], loop: true };
  S.navs = [];
  S.favs = [];
  S.loc = null;
  S.t = null;
  S.choisi = null;
  S.data = null;
  S.raw = null;
  S.rawEns = null;
  S.rawHum = null;
  S.ens = null;
  S.rawObs = null;
  S.stationFc = null;
  S.obs = null;
  S.partial = 0;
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
    const [h0, h1] = [v.hours[0], v.hours[v.hours.length - 1]].map((h) => Number(h.slice(11, 13)));
    const quand = h0 === h1 ? `${h0} h` : `${h0} à ${h1} h`;
    out.verdict = { level: v.level, name: VERDICT_NAME[v.level], when: `Maintenant, ${quand}`, court: `${quand} : ${VERDICT_NAME[v.level].toLowerCase()}` };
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
    out.ja = `${heureFr(minToHHMM(win.start))} à ${heureFr(minToHHMM(win.end))}`;
    const m = Number(nowIso.slice(11, 13)) * 60 + Number(nowIso.slice(14, 16));
    const dur = (x) => (x >= 60 ? `${Math.floor(x / 60)}\u00a0h\u00a0${String(x % 60).padStart(2, '0')}` : `${x}\u00a0min`);
    out.jaLeft = m < win.start ? `commence dans ${dur(win.start - m)}` : m <= win.end ? `fin dans ${dur(win.end - m)}` : 'terminé pour aujourd\'hui';
  }
  return out;
}

// Écran Prévol : une carte à la fois, l'aile qui se gonfle, puis la liste complète
const PV = { sec: null, open: null, suite: false, neuf: false, dernier: 0 };

function renderPrevolView() {
  const box = $('#prevolView');
  const foc = box.contains(document.activeElement) ? document.activeElement.closest('[data-pv], summary') : null;
  const quoi = foc && (foc.dataset.pv ? `[data-pv="${foc.dataset.pv}"]` : `details[data-sec="${foc.parentNode.dataset.sec}"] > summary`);
  box.innerHTML = frHtml(renderPrevol(pvLoad(), pvFacts(), { views: TAB_IDS.filter(tabOn), ...PV }));
  PV.neuf = false;
  decor('#pvCiel');
  // Un nouvel affichage (données rafraîchies…) entre les deux touchers garde la confirmation en cours
  const rb = box.querySelector('button[data-pv="reset"]');
  if (rb && !rb.disabled && Date.now() - pvResetArmed < 4000) pvArm(rb);
  const el = quoi && box.querySelector(quoi);
  if (el) el.focus({ preventScroll: true });
  renderChecklist();
}

// Prévision : rappel de la check-list, qui vit dans l'onglet Prévol
function renderChecklist() {
  const pr = prevolProgress(pvLoad());
  $('#checkCount').textContent = `${pr.done} / ${PREVOL_TOTAL}`;
  $('#checkCount').classList.toggle('done', pr.done === PREVOL_TOTAL);
}

// Un point coché ou décoché, sur la carte ou dans la liste
function pvCocher(key, on) {
  const st = pvLoad();
  delete st.done[key]; // recoché, il redevient le dernier : c'est lui que « revenir » décochera
  if (on) st.done[key] = true;
  store.save('prevol', st);
  PV.suite = false;
  PV.neuf = on;
  if (S.view === 'prevol') renderPrevolView();
  return st;
}

function onPrevolChange(e) {
  const inp = e.target.closest('input[data-pv]');
  if (!inp) return;
  const sec = inp.dataset.pv.split('.')[0];
  PV.sec = sec;
  const st = pvCocher(inp.dataset.pv, inp.checked);
  if (!inp.checked) return;
  // Partie terminée dans la liste : elle se replie, la prochaine à faire s'ouvre
  const pr = prevolProgress(st);
  const i = pr.sections.findIndex((x) => x.id === sec);
  if (pr.sections[i].done < pr.sections[i].total) return;
  const next = pr.sections.slice(i + 1).find((x) => x.done < x.total) || pr.sections.find((x) => x.done < x.total);
  PV.open = next ? next.id : null;
  PV.sec = PV.open;
  renderPrevolView();
  const el = next ? $(`#prevolView details[data-sec="${next.id}"]`) : $('#prevolView .pvend');
  const doux = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (next) el.querySelector('summary').focus({ preventScroll: true });
  window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - 90), behavior: doux ? 'smooth' : 'auto' });
}

function onPrevolClick(e) {
  const go = e.target.closest('[data-go]');
  if (go) { setView(go.dataset.go); window.scrollTo(0, 0); return; }
  const s = e.target.closest('summary');
  if (s) {
    // La partie ouverte dans la liste devient celle de la carte
    e.preventDefault();
    const id = s.parentNode.dataset.sec;
    PV.open = PV.open === id ? null : id;
    if (PV.open) { PV.sec = id; PV.suite = false; }
    renderPrevolView();
    return;
  }
  const b = e.target.closest('button[data-pv]');
  if (!b) return;
  const quoi = b.dataset.pv;
  if (quoi === 'suite') { PV.suite = true; renderPrevolView(); return; }
  if (quoi === 'fait') {
    // Deux touchers trop rapprochés ne valident pas deux points : il faut avoir eu le temps de lire
    if (Date.now() - PV.dernier < 450) return;
    PV.dernier = Date.now();
    const sec = b.dataset.key.split('.')[0];
    const st = pvCocher(b.dataset.key, true);
    // Partie finie : la carte passe à la suivante
    const p = prevolPoint(st, sec);
    if (p && p.s.id !== sec) { PV.sec = p.s.id; if (PV.open) { PV.open = p.s.id; renderPrevolView(); } }
    return;
  }
  if (quoi === 'retour') {
    const der = Object.keys(pvLoad().done).pop();
    if (der) { PV.sec = der.split('.')[0]; pvCocher(der, false); }
    return;
  }
  if (quoi !== 'reset') return;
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
  Object.assign(PV, { sec: null, open: null, suite: false });
  renderPrevolView();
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
    measureBars();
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
      measureBars();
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
  document.querySelectorAll('.ouvrelieux').forEach((b) => b.addEventListener('click', () => openSheet('#sheetPlaces')));
  document.querySelectorAll('.ouvrereglages').forEach((b) => b.addEventListener('click', () => openSheet('#sheetSettings')));
  $('#obGps').addEventListener('click', useGps);
  $('#spGps').addEventListener('click', useGps);
  $('#btnRefresh').addEventListener('click', () => refresh({ manual: true }));
  $('#retryBtn').addEventListener('click', () => refresh({ manual: true }));
  if (window.matchMedia) {
    // Le téléphone passe en sombre ou en clair : les dessins reprennent leurs teintes
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', () => renderAll());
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
  $('#apercu').addEventListener('click', () => { const b = $('#apAller'); if (!b.hidden) setView(b.dataset.go); });
  $('#checkBlock').addEventListener('click', (e) => { if (e.target.closest('[data-go]')) { setView('prevol'); window.scrollTo(0, 0); } });
  store.remove('check'); // ancienne check-list de Prévision (avant la v1.5.0)

  // Prévision : l'heure se choisit sur le ruban, sur les courbes et sur le ciel ; un toucher ouvre le détail
  P.lier($('#ruban'));
  P.lier($('#rubanS'));
  P.lierJournee($('#hCiel'));
  P.lierCourbe($('#ventGraphe'));
  P.lierCourbe($('#cielBande'));
  $('#forecast').addEventListener('click', onDetail);
  $('#wgView').addEventListener('click', onDetail);
  $('#suiviV').addEventListener('click', () => showInfo(describe(`v|${S.t}`), `v|${S.t}`));
  document.querySelectorAll('.jours').forEach((el) => el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-day]');
    if (b) choisirJour(Number(b.dataset.day));
  }));
  $('#hDate').addEventListener('click', (e) => { if (e.target.closest('.maint')) { S.choisi = null; tenirHeure(); suivreHeure(true); } });
  document.querySelectorAll('#secTout details').forEach((x) => x.addEventListener('toggle', () => { if (x.open && S.data && S.verdicts) P.tableaux(vue()); }));
  const edges = window.ResizeObserver ? new ResizeObserver((list) => list.forEach((x) => markEdges(x.target))) : null;
  document.querySelectorAll('#forecast .scroll').forEach((box) => {
    box.addEventListener('scroll', () => markEdges(box), { passive: true });
    if (edges) edges.observe(box);
  });
  $('#modelTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-model]');
    if (!b || b.disabled) return;
    modeleVoulu = null;
    S.settings.model = b.dataset.model;
    garderReglages();
    renderModelTabs();
    P.tout(vue());
  });
  $('#satTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sat]');
    if (!b) return;
    S.settings.sat = b.dataset.sat;
    garderReglages();
    renderSat();
  });
  $('#satImg').addEventListener('error', () => { $('#satTime').textContent = 'Image satellite indisponible pour le moment.'; });
  $('#cellInfo').addEventListener('click', (e) => { if (e.target.closest('.infoclose')) hideInfo(); else if (e.target.closest('[data-aller]')) onDetail(e); });
  $('#updateBtn').addEventListener('click', applyUpdate);
  $('#airMap').addEventListener('click', () => {
    S.settings.mapLayers = { ...(S.settings.mapLayers || {}), zones: true };
    garderReglages();
    setView('map');
  });
  $('#bottomNav').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (b) setView(b.dataset.view);
  });
  W.lier();

  let taille = 0;
  let largeurVue = window.innerWidth;
  window.addEventListener('resize', () => {
    measureBars();
    clearTimeout(taille);
    taille = setTimeout(() => {
      // Hauteur seule (barre du navigateur qui se replie) : seul le premier écran se redessine
      const memeLargeur = window.innerWidth === largeurVue;
      largeurVue = window.innerWidth;
      if (!S.data || !S.verdicts || !S.data.times.length) { renderWaiting(!!(S.data && S.data.times.length)); return; }
      if (S.view === 'forecast') { if (memeLargeur) P.hero(vue()); else renderForecast(); }
      if (S.view === 'windgram') W.tout(vue());
      if (S.view === 'prevol' && !memeLargeur) renderPrevolView();
      suiviMaj();
    }, 120);
  });
  let defile = 0;
  window.addEventListener('scroll', () => { if (!defile) defile = requestAnimationFrame(() => { defile = 0; suiviMaj(); }); }, { passive: true });
  window.addEventListener('beforeunload', (e) => {
    if (mapApi && mapApi.flying) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('online', () => { S.offline = false; refresh(); });
  window.addEventListener('omlimit', () => renderStatus());
  window.addEventListener('offline', () => { S.offline = true; renderStatus(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !S.loc) return;
    const ageMin = S.fetchedAt ? (Date.now() - S.fetchedAt) / 60000 : Infinity;
    // D'abord l'heure en cours et le verdict, avec ce qu'on a : une actualisation peut prendre quelques secondes
    if (S.data) renderAll();
    if (ageMin > REFRESH_MIN || partialDue(1)) refresh();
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
