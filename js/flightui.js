// RUIZ SKY — mode vol (lot 7 ; redessiné en v1.8.0) : GPS, carte qui suit, instruments, alertes sonores et visuelles, trace GPX.
// L'écran se lit d'un coup d'œil, en plein soleil : la hauteur, la vitesse, le retour, et l'alerte quand il y en a une.
// Limite des applis web sur iPhone : le GPS s'arrête quand l'écran se verrouille ou que l'appli passe
// en arrière-plan. L'écran est donc maintenu allumé pendant le vol (quand le téléphone le permet).
import { layerGroup, marker, divIcon, polyline, circle } from '../vendor/leaflet/leaflet.js';
import { AERO_MARGIN_MIN, AIR } from './config.js';
import { ALERT, FLIGHT, motion, smooth, smoothAngle, zonesAround, airspaceAlerts, airportAlerts, returnHome, flightAlerts, fuelLeft, shouldRecord, trackSummary, trackGpx, mToFt } from './flight.js';
import { ACCESS, access, airportsToWatch, airportRadiusKm, airportName, inZone, nomZone, zoneBand, zoneColor } from './airspace.js';
import { sunInstants } from './sun.js';
import { normalizeMachine, distanceKm, fmtMin, worstWind } from './nav.js';
import { fmtSpeed, speedLabel, cardinal } from './units.js';
import { haies } from './formes.js';
import { sigleZone } from './prevision.js';
import { isNum, esc, $, zonedIso, shortDateTime, icon, fr, frHtml } from './util.js';

const CACHE = 'ruizsky-data';
const KEY_CUR = './__vol-en-cours.json';
const KEY_LIST = './__vols.json';
const MAX_FLIGHTS = 10;

async function cacheGet(key) {
  try { const c = await caches.open(CACHE); const r = await c.match(key); return r ? await r.json() : null; } catch (e) { return null; }
}
async function cachePut(key, data) {
  try { const c = await caches.open(CACHE); await c.put(key, new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } })); } catch (e) { /* rien */ }
}
async function cacheDel(key) {
  try { const c = await caches.open(CACHE); await c.delete(key); } catch (e) { /* rien */ }
}

export function createFlight({ map, ctx, winds, route = () => null }) {
  const S = () => ctx.state();
  const layer = layerGroup().addTo(map);
  const F = {
    active: false, flying: false, watchId: null, wake: null, audio: null, muted: false, follow: true,
    pos: null, gs: null, trk: null, start: null, altOffset: 0, startAlts: [], track: [],
    zones: [], zonesAt: null, zonesKnown: false, apts: [], aptsKnown: false, alerts: [], level: 0, lastBeep: 0, timer: null, saveTimer: null, gpsError: null,
    me: null, accCircle: null, flights: [], traits: {}, etapes: null, cle: '', wpI: 1, wpMin: Infinity, wp: null, angle: 0,
  };

  const tz = () => (S().data && S().data.timezone) || 'Europe/Paris';
  const off = () => (S().data && S().data.utcOffset) || 0;
  const isoAt = (ms) => `${zonedIso(ms, tz(), off()).slice(0, 13)}:00`;
  const groundM = () => (S().data && isNum(S().data.elevation) ? S().data.elevation : (S().loc && isNum(S().loc.elev) ? S().loc.elev : 0));
  const nf1 = (x) => x.toFixed(1).replace('.', ',');

  // ------------------------------------------------------------------ son
  function audio() {
    if (F.audio) return F.audio;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      F.audio = AC ? new AC() : null;
    } catch (e) { F.audio = null; }
    return F.audio;
  }
  function beep(freq, startS, durS) {
    const a = F.audio;
    if (!a) return;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = 'square';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, a.currentTime + startS);
    g.gain.exponentialRampToValueAtTime(0.35, a.currentTime + startS + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + startS + durS);
    o.connect(g).connect(a.destination);
    o.start(a.currentTime + startS);
    o.stop(a.currentTime + startS + durS + 0.05);
  }
  function sound(level) {
    if (F.muted || !F.audio) return;
    if (F.audio.state === 'suspended') F.audio.resume().catch(() => {});
    if (level >= ALERT.ALARM) { beep(988, 0, 0.18); beep(988, 0.25, 0.18); beep(988, 0.5, 0.3); }
    else if (level === ALERT.WARN) beep(660, 0, 0.25);
  }

  // ------------------------------------------------------------------ écran allumé
  async function keepAwake() {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible' && !F.wake) {
        F.wake = await navigator.wakeLock.request('screen');
        F.wake.addEventListener('release', () => { F.wake = null; });
      }
    } catch (e) { F.wake = null; }
  }
  const saveCurrent = () => cachePut(KEY_CUR, { start: F.start, altOffset: F.altOffset, track: F.track });
  document.addEventListener('visibilitychange', () => {
    if (!F.flying) return;
    if (document.visibilityState === 'visible') keepAwake();
    else saveCurrent(); // l'appli passe en arrière-plan : la trace est gardée tout de suite, pas seulement toutes les 30 s
  });

  // ------------------------------------------------------------------ GPS
  function watch() {
    if (F.watchId != null || !('geolocation' in navigator)) return;
    F.watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    if (!F.timer) F.timer = setInterval(tick, 2000);
  }
  function unwatch() {
    if (F.watchId != null) navigator.geolocation.clearWatch(F.watchId);
    F.watchId = null;
    if (F.timer) clearInterval(F.timer);
    F.timer = null;
  }
  function onErr(e) {
    F.gpsError = e && e.code === 1 ? 'Accès à la position refusé : autorise-le dans les réglages du téléphone (iPhone : Réglages › Confidentialité et sécurité › Service de localisation).' : 'Position indisponible pour le moment.';
    render();
  }
  function onPos(p) {
    const c = p.coords;
    const fix = { lat: c.latitude, lon: c.longitude, alt: isNum(c.altitude) ? c.altitude : null, acc: c.accuracy, altAcc: c.altitudeAccuracy, t: p.timestamp || Date.now() };
    F.gpsError = null;
    const m = motion(F.pos, fix);
    const sp = isNum(c.speed) && c.speed >= 0 ? c.speed * 3.6 : m ? m.speed : null;
    if (isNum(sp) && sp < 250) F.gs = smooth(F.gs, sp);
    const hd = isNum(c.heading) && c.heading >= 0 && isNum(sp) && sp > 3 ? c.heading : m && m.track != null && m.speed > 3 ? m.track : null;
    if (isNum(hd)) F.trk = smoothAngle(F.trk, hd);
    F.pos = fix;
    // Altitudes au sol avant le départ, pour caler l'altitude : seulement quand le GPS est assez précis
    // en vertical (une altitude fausse de 40 m au départ fausserait toute la suite du vol)
    if (!F.flying && isNum(fix.alt) && !(isNum(fix.altAcc) && fix.altAcc > FLIGHT.altBadM)) { F.startAlts.push(fix.alt); if (F.startAlts.length > 5) F.startAlts.shift(); }
    if (F.flying && shouldRecord(F.track[F.track.length - 1], fix)) {
      F.track.push({ lat: +fix.lat.toFixed(6), lon: +fix.lon.toFixed(6), alt: isNum(fix.alt) ? +(fix.alt + F.altOffset).toFixed(1) : null, t: fix.t });
    }
    if (!F.zonesAt || distanceKm(F.zonesAt, fix) > 2 || Date.now() - F.zonesAt.t > 60000) {
      const st = S();
      const all = st.air && st.air.zones && st.air.zones.zones;
      F.zonesKnown = Array.isArray(all);
      F.zones = zonesAround(all, fix);
      // Aérodromes autour (hors hélistations, terrains fermés et le terrain de départ)
      const allApts = st.air && st.air.airports && st.air.airports.airports;
      F.aptsKnown = Array.isArray(allApts);
      const apts = airportsToWatch(allApts, st.loc);
      F.apts = apts.filter((ap) => distanceKm(fix, { lat: ap.p[1], lon: ap.p[0] }) <= FLIGHT.aptScanKm);
      F.zonesAt = { lat: fix.lat, lon: fix.lon, t: Date.now() };
    }
    evaluate();
    render(); // d'abord les alertes : la carte se centre dans la place qu'elles laissent
    draw();
  }
  function tick() { if (F.pos) { evaluate(); render(); } else render(); }

  // ------------------------------------------------------------------ calculs
  const altM = () => (F.pos && isNum(F.pos.alt) ? F.pos.alt + F.altOffset : null);

  function evaluate() {
    const st = S();
    const now = Date.now();
    const items = [];
    const gps = F.pos ? { stale: (now - F.pos.t) / 1000 > FLIGHT.gpsStaleS, bad: F.pos.acc > FLIGHT.gpsBadM, acc: F.pos.acc } : null;
    let air = { level: 0, items: [], ceiling: null };
    const a = altM();
    const M = normalizeMachine(st.machine);
    // Sans altitude GPS, les alertes sont calculées à la hauteur de croisière réglée (mieux qu'aucune alerte)
    const assumed = F.pos && !isNum(a);
    const altUse = assumed ? groundM() + M.cruiseM : a;
    F.altAssumed = assumed;
    if (F.pos && !F.zonesKnown) {
      items.push({ level: ALERT.WARN, text: 'Zones aériennes non chargées : aucune alerte d\'espace aérien. Carte OACI en main.' });
    } else if (F.pos) {
      const an = st.airAn;
      air = airspaceAlerts(F.zones, F.pos, mToFt(altUse), { profile: st.profile, qnh: an && isNum(an.qnh) ? an.qnh : AIR.qnhFallback, groundFt: mToFt(groundM()) });
      items.push(...air.items);
    }
    if (assumed) items.push({ level: ALERT.WARN, text: `Altitude GPS indisponible : alertes de zone calculées pour ${M.cruiseM} m au-dessus du terrain.` });
    if (F.pos && F.zonesKnown && !F.aptsKnown) items.push({ level: ALERT.WARN, text: 'Aérodromes non chargés : aucune alerte de circuit de piste ni de parachutage.' });
    if (F.pos) items.push(...airportAlerts(F.apts, F.pos, altUse - groundM()));
    F.dessus = F.pos && F.zonesKnown && isNum(a) ? auDessus(mToFt(a)) : null;
    const home = st.loc ? { lat: st.loc.lat, lon: st.loc.lon } : null;
    const W = F.pos ? winds(F.pos.lat, F.pos.lon, isoAt(now), M.cruiseM) : [];
    F.back = F.pos && home ? returnHome(F.pos, home, { tas: M.tas, burn: M.burn, winds: W }) : null;
    // Vent prévu dans la direction suivie : de face (> 0) ou dans le dos
    const ww = isNum(F.trk) && W.length ? worstWind(F.trk, M.tas, W) : null;
    F.vent = ww ? ww.tri : null;
    etape(M);
    const date = isoAt(now).slice(0, 10);
    const sun = sunInstants(st.data && st.data.sun && st.data.sun[date], tz(), off());
    const nightMs = sun ? sun.setMs + AERO_MARGIN_MIN * 60e3 : null;
    F.nightMs = nightMs;
    const elapsed = F.flying ? (now - F.start) / 60000 : 0;
    F.fuel = F.flying ? fuelLeft(M, elapsed) : M.tank;
    items.push(...flightAlerts({ fuel: F.flying ? F.fuel : null, reserveL: (M.reserveMin / 60) * M.burn, back: F.back, nowMs: now, nightMs: F.flying ? nightMs : null, gps, nightUnknown: F.flying && nightMs == null }));
    items.sort((x, y) => y.level - x.level);
    F.alerts = items;
    const level = items.length ? items[0].level : 0;
    // Son (en vol seulement) : à chaque alerte nouvelle — même si une autre du même niveau est déjà
    // affichée —, puis toutes les 10 s tant qu'une alarme dure. Une alerte qui disparaît et revient
    // dans la minute (GPS qui hésite) ne resonne pas.
    const seen = F.seen || (F.seen = new Map());
    let fresh = 0;
    for (const x of items) {
      const k = `${x.level}|${x.z ? `z${x.z.id || x.z.n}` : x.ap ? `a${x.ap.id || x.ap.n}` : x.text.replace(/[\d,]+/g, '#')}`;
      const last = seen.get(k);
      if (last == null || now - last > 60000) fresh = Math.max(fresh, x.level);
      seen.set(k, now);
    }
    for (const [k, t] of seen) if (now - t > 120000) seen.delete(k);
    const play = fresh >= ALERT.WARN ? Math.max(fresh, level >= ALERT.ALARM ? level : 0) : (level >= ALERT.ALARM && now - F.lastBeep > 10000 ? level : 0);
    if (F.flying && play) { sound(play); F.lastBeep = now; }
    F.level = level;
  }

  // Ce qu'il y a au-dessus de la tête : le premier plancher de zone, interdite ou non, et la zone où l'on est déjà
  function auDessus(altFt) {
    const st = S();
    const an = st.airAn;
    let zone = null;
    let dans = null;
    for (const z of F.zones) {
      const n = access(z, st.profile).level;
      if (n === ACCESS.FREE || !inZone(z, F.pos.lat, F.pos.lon)) continue;
      const b = zoneBand(z, mToFt(groundM()), an && isNum(an.qnh) ? an.qnh : AIR.qnhFallback);
      if (b.surface || altFt >= b.floor) { if (altFt <= b.ceil && !dans) dans = z; continue; }
      if (!zone || b.floor < zone.ft) zone = { ft: b.floor, z, teinte: zoneColor(z, n) };
    }
    return { zone, dans };
  }

  // Route suivie : prochain point, passé quand on l'a survolé ou qu'on s'en éloigne après l'avoir frôlé
  function etape(M) {
    const R = route();
    if (!R || !F.pos) { F.wp = null; return; }
    const cle = R.map((p) => `${p.lat},${p.lon}`).join();
    if (cle !== F.cle) { F.cle = cle; F.wpI = 1; F.wpMin = Infinity; }
    let d = distanceKm(F.pos, R[F.wpI]);
    F.wpMin = Math.min(F.wpMin, d);
    if (F.flying && F.wpI < R.length - 1 && (d < 0.25 || (F.wpMin < 0.8 && d > F.wpMin + 0.25))) { F.wpI += 1; F.wpMin = Infinity; d = distanceKm(F.pos, R[F.wpI]); }
    const gs = isNum(F.gs) && F.gs > 8 ? F.gs : M.tas;
    const fin = F.wpI === R.length - 1;
    F.wp = { d, min: (d / gs) * 60, nom: fin && distanceKm(R[0], R[F.wpI]) < 0.05 ? 'Terrain' : `Point ${F.wpI + 1}`, reste: R.slice(F.wpI), i: F.wpI };
  }

  // ------------------------------------------------------------------ carte
  const AILE = '<path class="v0" d="M0 -20V-62M-6 -55L0 -63L6 -55"/><path class="v1" d="M0 -20V-62M-6 -55L0 -63L6 -55"/><path class="a0" d="M-34 11C-32 -3 -17 -13 0 -13S32 -3 34 11C24 5 12 3 0 3S-24 5 -34 11Z"/><path class="a1" d="M-34 11C-32 -3 -17 -13 0 -13S32 -3 34 11C24 5 12 3 0 3S-24 5 -34 11Z"/><path class="a2" d="M-33 8C-30 -3 -17 -12.5 0 -12.5S30 -3 33 8C27 -1 15 -7.5 0 -7.5S-27 -1 -33 8Z"/><path class="a3" d="M-22 -4.5V3.4M-11 -7V2.6M0 -7.5V2.6M11 -7V2.6M22 -4.5V3.4"/>';
  function trait(nom, pts, opt) {
    const q = F.traits[nom];
    if (!pts || pts.length < 2) { if (q) { q.remove(); delete F.traits[nom]; } return; }
    if (q) q.setLatLngs(pts); else F.traits[nom] = polyline(pts, { interactive: false, ...opt }).addTo(layer);
  }
  function draw() {
    if (!F.pos) return;
    const ll = [F.pos.lat, F.pos.lon];
    // L'aile tourne avec la route suivie, par le plus court chemin ; à l'arrêt, elle n'annonce aucune direction
    if (isNum(F.trk)) F.angle += ((((F.trk - F.angle) % 360) + 540) % 360) - 180;
    if (!F.me) {
      F.accCircle = circle(ll, { radius: F.pos.acc || 10, className: 'precision', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(layer);
      F.me = marker(ll, { icon: divIcon({ className: 'mk', html: `<div class="memk"><svg width="150" height="150" viewBox="-75 -75 150 150" aria-hidden="true"><g>${AILE}</g></svg></div>`, iconSize: null }), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(layer);
    } else { F.me.setLatLng(ll); F.accCircle.setLatLng(ll); F.accCircle.setRadius(F.pos.acc || 10); }
    const el = F.me.getElement();
    if (el) {
      el.firstChild.classList.toggle('still', !isNum(F.trk));
      el.querySelector('g').style.transform = `rotate(${Math.round(F.angle)}deg)`;
    }
    const st = S();
    const vol = F.active;
    const pts = F.track.map((p) => [p.lat, p.lon]);
    trait('fil', vol && st.loc && distanceKm(F.pos, st.loc) > 0.15 ? [[st.loc.lat, st.loc.lon], ll] : null, { className: 'fil', weight: 2.6, dashArray: '3 6' });
    const reste = vol && F.wp ? [ll, ...F.wp.reste.map((p) => [p.lat, p.lon])] : null;
    trait('reste0', reste, { className: 'route bord', weight: 9 });
    trait('reste', reste, { className: 'route', weight: 4.5, dashArray: '11 6' });
    trait('trace0', pts, { className: 'route bord', weight: 10 });
    trait('trace', pts, { className: 'route', weight: 6 });
    etapes(vol && F.wp ? F.wp : null);
    if (F.active && F.follow) center(false);
  }
  // Points restants de la route, et aérodromes en alerte
  function etapes(wp) {
    const L = wp ? wp.reste.map((p, i) => ({ p, n: wp.i + i + 1 })).filter(({ p }) => !(S().loc && distanceKm(p, S().loc) < 0.05)) : [];
    const A = F.active ? F.alerts.filter((x) => x.ap).map((x) => x.ap) : [];
    const cle = `${L.map((q) => `${q.n}:${q.p.lat},${q.p.lon}`).join()}|${A.map((x) => x.n).join()}`;
    if (cle === F.etapesCle) return;
    F.etapesCle = cle;
    if (F.etapes) F.etapes.clearLayers(); else F.etapes = layerGroup().addTo(layer);
    for (const ap of A) circle([ap.p[1], ap.p[0]], { radius: airportRadiusKm(ap) * 1000, className: 'cercle', weight: 2.4, dashArray: '7 4', fillOpacity: 0.22, interactive: false }).addTo(F.etapes);
    for (const { p, n } of L) marker([p.lat, p.lon], { icon: divIcon({ className: 'mk', html: `<div class="wpt">${n}</div>`, iconSize: null }), interactive: false, keyboard: false, zIndexOffset: 1200 }).addTo(F.etapes);
  }
  // Position suivie au milieu de la partie libre de la carte : sous les boutons du haut, au-dessus de la bande des alertes,
  // un peu plus bas que le centre pour voir plus loin devant
  function center(animate) {
    const z = Math.max(map.getZoom(), 12);
    const { x: w, y: h } = map.getSize();
    const o = map.getContainer().getBoundingClientRect();
    const haut = $('.mhaut').getBoundingClientRect().bottom - o.top;
    const bas = $('#flightAlerts').getBoundingClientRect().top - o.top;
    const y = haut + (Math.max(haut + 60, bas) - haut) * 0.54;
    const tape = $('#volEchelle');
    const x = tape.hidden || w > 700 ? w / 2 : (w - 60) / 2;
    const p = map.project([F.pos.lat, F.pos.lon], z).subtract([Math.round(x - w / 2), Math.round(y - h / 2)]);
    map.setView(map.unproject(p, z), z, { animate });
  }
  map.on('dragstart', () => { if (F.active && F.follow) { F.follow = false; render(); } });
  // Carte trop basse entre les boutons du haut et la bande : la colonne se réduit au zoom, puis s'efface (deux doigts zooment)
  function serrer() {
    const libre = $('#flightAlerts').getBoundingClientRect().top - $('.mhaut').getBoundingClientRect().bottom;
    $('#mapView').dataset.libre = libre < 122 ? 'rien' : libre < 176 ? 'peu' : 'oui';
  }
  map.on('resize', () => { if (!F.active) return; render(); serrer(); if (F.follow && F.pos) center(false); }); // panneau ouvert, téléphone tourné

  // ------------------------------------------------------------------ panneau
  const nomAero = (ap) => { const n = nomZone(ap.n); const L = n.split(' '); while (L.length > 1 && L.join(' ').length > 14) L.pop(); return `${n.length > 16 ? L.join(' ') : n}${ap.icao ? ` ${ap.icao}` : ''}`; };
  const poser = (sel, v) => { const el = $(sel); const t = typeof v === 'string' ? fr(v) : String(v); if (el && el.textContent !== t) el.textContent = t; return el; };
  // Grand chiffre : quatre caractères et plus tiennent dans la même place, un peu plus petits
  const grand = (sel, v) => { const el = poser(sel, v); el.dataset.n = v === '—' ? 'rien' : el.textContent.length; };
  const p3 = (a) => String(Math.round(((a % 360) + 360) % 360)).padStart(3, '0');
  const pied = (m) => Math.round(mToFt(m) / 10) * 10;

  function render() {
    if (!F.active) return;
    const st = S();
    const u = st.settings.speed;
    const ft = st.settings.height === 'ft';
    const M = normalizeMachine(st.machine);
    const a = altM();
    const hgt = isNum(a) ? a - groundM() : null;
    $('#fTitre').classList.toggle('vole', F.flying);
    poser('#fDuree', F.flying ? `En vol, ${fmtMin((Date.now() - F.start) / 60000)}` : 'Au sol');
    grand('#fGs', isNum(F.gs) ? fmtSpeed(F.gs, u) : '—');
    poser('#fGsU', speedLabel(u));
    grand('#fHgt', isNum(hgt) ? (ft ? pied(hgt) : Math.round(hgt)) : '—');
    poser('#fHgtU', ft ? 'ft' : 'm');
    // Sous la hauteur : le premier plancher de zone au-dessus de la tête, et la marge qui reste
    const c = F.dessus && F.dessus.zone;
    const bas = (m) => (ft ? `${Math.floor(mToFt(m) / 10) * 10} ft` : `${Math.floor(m / 5) * 5} m`); // une marge s'arrondit vers le bas
    poser('#fCeil', !F.pos ? '' : !F.zonesKnown ? 'espace aérien non vérifié' : !F.dessus ? 'altitude GPS inconnue'
      : c ? `${sigleZone(c.z, 10)} ${bas(c.ft * 0.3048 - a)} plus haut` : F.dessus.dans ? `dans ${sigleZone(F.dessus.dans, 14)}` : 'rien jusqu’au FL 115');
    const v = F.vent;
    poser('#fVent', !v || !isNum(F.trk) ? '' : Math.abs(v.head) < 2 ? 'vent prévu de travers' : `vent prévu ${v.head > 0 ? 'de face' : 'arrière'} ${fmtSpeed(Math.abs(v.head), u)}`);
    const fl = $('#fFleche');
    if (F.back && st.loc) {
      const loin = F.back.d >= 0.05;
      poser('#fHome', loin ? `${nf1(F.back.d)} km` : '0 km');
      poser('#fBack', !loin ? 'au terrain' : Number.isFinite(F.back.min) ? `retour ${fmtMin(F.back.min)}` : 'retour impossible');
      poser('#fHomeDir', loin ? `cap ${p3(F.back.course)}° (${cardinal(F.back.course)})` : 'sur place');
      // La flèche montre le terrain par rapport à ta route ; à l'arrêt, le nord est en haut
      const r = F.back.course - (isNum(F.trk) ? F.trk : 0);
      F.fleche = (F.fleche || 0) + ((((r - (F.fleche || 0)) % 360) + 540) % 360) - 180;
      fl.style.transform = `rotate(${Math.round(F.fleche)}deg)`;
      fl.style.opacity = loin ? 1 : 0.35;
      const w = (((r % 360) + 360) % 360);
      fl.setAttribute('aria-label', fr(isNum(F.trk) ? `Terrain ${w < 45 || w > 315 ? 'devant toi' : w < 135 ? 'à ta droite' : w < 225 ? 'derrière toi' : 'à ta gauche'}` : `Terrain au ${cardinal(F.back.course)}`));
    } else { poser('#fHome', '—'); poser('#fBack', st.loc ? 'retour' : 'terrain à choisir'); poser('#fHomeDir', '—'); fl.style.opacity = 0.35; }
    poser('#fFuel', isNum(F.fuel) ? `${nf1(Math.max(0, F.fuel))} L` : '—');
    // Autonomie avant d'entamer la réserve
    const reserve = (M.reserveMin / 60) * M.burn;
    const auto = isNum(F.fuel) ? ((F.fuel - reserve) / M.burn) * 60 : null;
    poser('#fAuto', auto == null ? '' : auto > 0 ? `${fmtMin(auto)} + réserve` : 'sur la réserve');
    $('.vfuel').classList.toggle('bas', auto != null && auto <= 0);
    poser('#fTrk', isNum(F.trk) ? `${p3(F.trk)}° (${cardinal(F.trk)})` : '—');
    poser('#fAlt', isNum(a) ? `${pied(a)} ft` : '—');
    poser('#fNight', isNum(F.nightMs) ? (F.nightMs > Date.now() ? `dans ${fmtMin((F.nightMs - Date.now()) / 60000)}` : 'passée') : '—');
    poser('#fPoint', F.wp ? `${F.wp.nom} : ${nf1(F.wp.d)} km, ${fmtMin(F.wp.min)}` : '');
    poser('#fGps', F.pos ? `GPS à ${Math.round(F.pos.acc)} m près` : '');
    const box = $('#flightAlerts');
    const list = F.alerts.slice(0, 3);
    // Un avertissement tient en deux temps : ce qui se passe, puis ce qu'il faut faire
    const ligne = (x) => {
      // Noms courts : « RMZ Rochefort », « Rochefort LFDN » ; la raison d'une interdiction passe avec ce qu'il faut faire
      let t = x.text;
      if (x.z) t = t.replace(x.z.n, nomZone(x.z.n)).replace(/ \(([^()]*)\) : (.)/, (_, r, c1) => ` : ${r}, ${c1}`);
      if (x.ap) t = t.replace(airportName(x.ap), nomAero(x.ap));
      t = t.replace(/ à (\d)/g, ' à\u00a0$1'); // « à 2,9 km » ne se coupe pas
      const i = t.indexOf(' : ');
      const [a1, b1] = i > 0 ? [t.slice(0, i), t.slice(i + 3)] : [t.replace(/\.$/, ''), ''];
      return `<p class="l${x.level}">${icon('i-alarm')}<span><b>${esc(a1)}</b>${b1 ? ` <span>${esc(b1[0].toUpperCase() + b1.slice(1))}</span>` : ''}</span></p>`;
    };
    // Sans position : la raison s'écrit ici, au bas de la carte (position refusée ou indisponible)
    const calme = F.pos ? `<p class="l0">${icon('v-ok')}<span>Aucune alerte</span></p>` : F.gpsError ? `<p class="l1">${icon('i-alarm')}<span><b>Pas de position</b> <span>${esc(F.gpsError)}</span></span></p>` : '<p class="l0"><span>Recherche de la position…</span></p>';
    box.className = `falerts l${F.level}`;
    const html = frHtml(list.length ? list.map(ligne).join('') : calme);
    if (F.alertesHtml !== html) {
      F.alertesHtml = html;
      box.innerHTML = html;
      // Les commandes et l'échelle restent au-dessus de la bande ; la position suivie aussi
      $('#mapView').style.setProperty('--alh', `${Math.round(box.getBoundingClientRect().height)}px`);
      serrer();
      if (F.follow && F.pos) center(false);
    }
    echelle(hgt, c, ft);
    $('#fStart').hidden = F.flying;
    $('#fFin').hidden = !F.flying;
    $('#fRoute').hidden = !F.wp;
    const m = $('#fMute');
    m.setAttribute('aria-pressed', String(!F.muted));
    m.querySelector('use').setAttribute('href', F.muted ? '#i-mute' : '#i-sound');
    $('#fFollow').setAttribute('aria-pressed', String(F.follow));
    const parts = [];
    if (F.gpsError && F.pos) parts.push(F.gpsError);
    if (F.pos && isNum(F.pos.altAcc)) parts.push(`Altitude GPS à ${Math.round(F.pos.altAcc)} m près.`);
    if (F.back && F.back.d >= 0.05) parts.push(F.back.noWind ? 'Temps de retour sans vent : prévision absente à cette heure.' : 'Temps de retour calculé au pire vent prévu.');
    if (F.flying) parts.push(`${F.track.length} points enregistrés. ${F.wake ? 'L’écran est maintenu allumé.' : 'Garde l’écran allumé toi-même.'}`);
    if (F.flying && F.altOffset) parts.push(`Altitude calée sur le terrain (${F.altOffset > 0 ? '+' : ''}${Math.round(F.altOffset)} m).`);
    else if (F.flying && F.calNote) parts.push(F.calNote);
    poser('#fStatus', parts.join(' '));
  }

  // Échelle des hauteurs, au bord de la carte : toi en orange, et le premier plancher interdit au-dessus
  const CIEL = ['#F5EBD0', '#E6ECE4', '#D3E5EC', '#BBD8EA', '#9CC6E2', '#7BB0D6', '#5B97C6', '#3877AE'];
  function echelle(h, c, ft) {
    const el = $('#volEchelle');
    const sans = !isNum(h);
    if (el.hidden !== sans) el.hidden = sans;
    if (sans || !el.offsetParent) return;
    const Ht = el.clientHeight;
    const pl = c ? c.ft * 0.3048 - groundM() : null;
    const pas = ft ? 304.8 : 200;
    const max = Math.max(ft ? 914.4 : 800, Math.ceil((h + pas * 0.9) / pas) * pas);
    const Y = (m) => Ht - 6 - (Math.max(0, Math.min(m, max)) / max) * (Ht - 6);
    const n1 = (x) => Math.round(x * 10) / 10;
    const P = CIEL.map((q, i) => `<rect width="48" y="${n1(Y((max * (i + 1)) / 8))}" height="${n1((Ht - 6) / 8 + 1)}" fill="${q}"/>`);
    const T = [];
    const y0 = Y(h);
    for (let m = pas / 2; m < max; m += pas / 2) {
      const plein = Math.round(m / pas) * pas === Math.round(m * 1000) / 1000 || Math.abs(m / pas - Math.round(m / pas)) < 0.01;
      P.push(`<path d="M48 ${n1(Y(m))}h-${plein ? 10 : 6}" stroke="#0C1D33" stroke-width="1.6"/>`);
      if (plein && Math.abs(Y(m) - y0) > 21 && Y(m) > 12 && !(isNum(pl) && Y(m) < Y(pl) + 12)) T.push(`<text x="5" y="${n1(Y(m) + 4)}" class="et">${ft ? Math.round(m / 0.3048) : m}</text>`);
    }
    if (isNum(pl) && pl < max) {
      const yp = Y(pl);
      P.push(`<rect width="48" height="${n1(yp)}" fill="url(#hvol)"/><path d="M0 ${n1(yp)}h48" stroke="#0C1D33" stroke-width="2.2"/>`);
      if (yp > 22 && Math.abs(yp / 2 - y0) > 20) T.push(`<text x="24" y="${n1(yp / 2 + 5)}" class="ez">${esc(sigleZone(c.z, 5))}</text>`);
    }
    P.push(haies(60, Ht - 5, '#21505A'), `<rect y="${Ht - 6}" width="48" height="8" fill="#21505A"/>`);
    el.innerHTML = `<svg width="66" height="${Ht}" viewBox="-14 0 66 ${Ht}"><defs><clipPath id="cvol"><rect width="48" height="${Ht}" rx="14"/></clipPath><pattern id="hvol" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${c && c.teinte === 2 ? '#C7352B' : '#0C1D33'}" fill-opacity="${c && c.teinte === 2 ? 0.34 : 0.06}"/><path d="M0 0V7" stroke="#0C1D33" stroke-width="1.8" opacity=".5"/></pattern></defs>`
      + `<g clip-path="url(#cvol)">${P.join('')}</g>${T.join('')}`
      + `<g transform="translate(0 ${n1(Math.min(Ht - 14, Math.max(14, y0)))})"><path class="moi" d="M-12 0l12 -10h42a5 5 0 0 1 5 5v10a5 5 0 0 1 -5 5h-42z"/><text x="21" y="5" class="em">${ft ? pied(h) : Math.round(h)}</text></g></svg>`;
  }

  function renderFlights() {
    $('#fFlights').innerHTML = F.flights.length // le chiffre et l'unité ne se séparent pas en fin de ligne
      ? F.flights.map((f, i) => `<li><button type="button" class="pick" data-fgpx="${i}"><span><span>${esc(shortDateTime(zonedIso(f.start, tz(), off())))}</span><small>${esc(fmtMin(f.summary.min))}, ${esc(nf1(f.summary.dist))} km${isNum(f.summary.maxAlt) ? `, ${Math.round(f.summary.maxAlt)} m au plus haut` : ''}. Partager le GPX</small></span></button><button type="button" class="del" data-fdel="${i}" aria-label="Supprimer ce vol">${icon('i-trash')}</button></li>`).join('')
      : '<li class="empty">Aucun vol enregistré.</li>';
  }

  // ------------------------------------------------------------------ vol
  async function startFlight() {
    audio();
    if (F.audio && F.audio.state === 'suspended') F.audio.resume().catch(() => {});
    beep(660, 0, 0.12); // le son est débloqué par ce toucher
    watch();
    const st = S();
    const g = groundM();
    // Altitude calée sur le terrain si l'on décolle près de lui (corrige l'écart du GPS)
    F.altOffset = 0;
    F.calNote = '';
    if (st.loc && F.pos && distanceKm(F.pos, st.loc) < 1.5) {
      if (F.startAlts.length) {
        const avg = F.startAlts.reduce((x, y) => x + y, 0) / F.startAlts.length;
        F.altOffset = g - avg;
      } else {
        F.calNote = 'Altitude non calée : GPS trop imprécis en vertical au départ.';
      }
    }
    F.flying = true;
    F.start = Date.now();
    F.track = [];
    F.level = 0;
    F.seen = new Map(); // les alertes déjà affichées au sol sonnent une fois au départ
    F.follow = true;
    F.wpI = 1;
    F.wpMin = Infinity;
    keepAwake();
    F.saveTimer = setInterval(saveCurrent, 30000);
    $('#mapPanneau').scrollTop = 0;
    ctx.onFlightChange(true);
    evaluate();
    render();
    draw();
  }

  async function stopFlight() {
    F.flying = false;
    if (F.saveTimer) clearInterval(F.saveTimer);
    F.saveTimer = null;
    try { if (F.wake) await F.wake.release(); } catch (e) { /* rien */ }
    F.wake = null;
    if (F.track.length >= 2) {
      const rec = { start: F.start, end: Date.now(), summary: trackSummary(F.track), track: F.track };
      F.flights = [rec, ...F.flights].slice(0, MAX_FLIGHTS);
      await cachePut(KEY_LIST, F.flights);
      ctx.toast(`Vol enregistré : ${fmtMin(rec.summary.min)}, ${nf1(rec.summary.dist)} km`);
    } else {
      ctx.toast('Vol terminé (trop court pour être enregistré)');
    }
    await cacheDel(KEY_CUR);
    ctx.onFlightChange(false);
    if (!F.active) unwatch();
    renderFlights();
    render();
  }

  async function shareGpx(i) {
    const f = F.flights[i];
    if (!f) return;
    const name = `Vol RUIZ SKY ${shortDateTime(zonedIso(f.start, tz(), off()))}`;
    const blob = new Blob([trackGpx(f.track, name)], { type: 'application/gpx+xml' });
    const fname = `vol-${zonedIso(f.start, tz(), off()).slice(0, 16).replace(/[:T]/g, '-')}.gpx`; // heure du terrain, comme le titre
    const file = typeof File === 'function' ? new File([blob], fname, { type: 'application/gpx+xml' }) : null;
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  function bind() {
    $('#fStart').addEventListener('click', startFlight);
    // Fin du vol : un geste franc, d'un bord à l'autre ; relâché avant la fin, il revient à sa place
    const fin = $('#fStop');
    const boite = $('#fFin');
    const placer = (v) => { boite.style.setProperty('--g', String(v / 100)); boite.classList.toggle('loin', v >= 90); };
    fin.addEventListener('input', () => placer(Number(fin.value)));
    fin.addEventListener('change', () => {
      const v = Number(fin.value);
      fin.value = '0';
      placer(0);
      if (v >= 90 && F.flying) stopFlight();
    });
    $('#fRoute').addEventListener('click', () => {
      ctx.saveNav({ ...S().nav, suivie: false });
      F.wpI = 1;
      evaluate();
      render();
      draw();
      ctx.toast('Route retirée de Vol, gardée dans Nav');
    });
    $('#fMute').addEventListener('click', () => { F.muted = !F.muted; if (!F.muted) { audio(); beep(660, 0, 0.1); } render(); });
    $('#fFollow').addEventListener('click', () => { F.follow = !F.follow; if (F.follow && F.pos) center(true); render(); });
    $('#fFlights').addEventListener('click', async (e) => {
      const g = e.target.closest('button[data-fgpx]');
      const d = e.target.closest('button[data-fdel]');
      if (g) shareGpx(Number(g.dataset.fgpx));
      if (d) {
        if (!d.classList.contains('confirm')) { d.classList.add('confirm'); setTimeout(() => d.classList.remove('confirm'), 3000); return; }
        F.flights = F.flights.filter((_, k) => k !== Number(d.dataset.fdel));
        await cachePut(KEY_LIST, F.flights);
        renderFlights();
      }
    });
  }
  bind();

  // Vols gardés, et vol interrompu (appli rechargée en vol) : on le termine proprement
  (async () => {
    F.flights = (await cacheGet(KEY_LIST)) || [];
    const cur = await cacheGet(KEY_CUR);
    if (cur && Array.isArray(cur.track) && cur.track.length >= 2) {
      F.flights = [{ start: cur.start, end: cur.track[cur.track.length - 1].t, summary: trackSummary(cur.track), track: cur.track }, ...F.flights].slice(0, MAX_FLIGHTS);
      await cachePut(KEY_LIST, F.flights);
      ctx.toast('Vol interrompu récupéré dans « Mes vols »');
    }
    await cacheDel(KEY_CUR);
    renderFlights();
  })();

  return {
    setActive(on) {
      F.active = !!on;
      if (F.active) { watch(); if (F.pos) evaluate(); render(); serrer(); renderFlights(); }
      else if (!F.flying) unwatch();
      draw(); // ailleurs que dans Vol : ta position et ta trace seulement
    },
    get flying() { return F.flying; },
    followed: () => (F.active && F.follow && F.pos ? [F.pos.lat, F.pos.lon] : null),
    refresh() { if (F.pos) { evaluate(); render(); draw(); } },
  };
}
