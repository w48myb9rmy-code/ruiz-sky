// RUIZ SKY — mode vol (lot 7) : GPS, carte qui suit, instruments, alertes sonores et visuelles, trace GPX.
// Limite des applis web sur iPhone : le GPS s'arrête quand l'écran se verrouille ou que l'appli passe
// en arrière-plan. L'écran est donc maintenu allumé pendant le vol (quand le téléphone le permet).
import { layerGroup, marker, divIcon, polyline, circle } from '../vendor/leaflet/leaflet.js';
import { AERO_MARGIN_MIN, AIR } from './config.js';
import { ALERT, FLIGHT, motion, smooth, smoothAngle, zonesAround, airspaceAlerts, airportAlerts, returnHome, flightAlerts, fuelLeft, shouldRecord, trackSummary, trackGpx, mToFt } from './flight.js';
import { airportsToWatch } from './airspace.js';
import { sunInstants } from './sun.js';
import { normalizeMachine, distanceKm, fmtMin } from './nav.js';
import { fmtSpeed, speedLabel, cardinal } from './units.js';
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

export function createFlight({ map, ctx, winds }) {
  const S = () => ctx.state();
  const layer = layerGroup().addTo(map);
  const F = {
    active: false, flying: false, watchId: null, wake: null, audio: null, muted: false, follow: true,
    pos: null, gs: null, trk: null, start: null, altOffset: 0, startAlts: [], track: [],
    zones: [], zonesAt: null, zonesKnown: false, apts: [], aptsKnown: false, alerts: [], level: 0, lastBeep: 0, timer: null, saveTimer: null, gpsError: null,
    me: null, accCircle: null, line: null, flights: [],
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
    F.ceiling = air.ceiling;
    const home = st.loc ? { lat: st.loc.lat, lon: st.loc.lon } : null;
    F.back = F.pos && home ? returnHome(F.pos, home, { tas: M.tas, burn: M.burn, winds: winds(F.pos.lat, F.pos.lon, isoAt(now), M.cruiseM) }) : null;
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

  // ------------------------------------------------------------------ carte
  function draw() {
    if (!F.pos) return;
    const ll = [F.pos.lat, F.pos.lon];
    const rot = isNum(F.trk) ? F.trk : 0;
    const html = `<div class="memk${isNum(F.trk) ? '' : ' still'}"><svg viewBox="0 0 24 24" style="transform:rotate(${Math.round(rot)}deg)"><path d="M12 2 20 21 12 16.5 4 21Z"/></svg></div>`;
    if (!F.me) F.me = marker(ll, { icon: divIcon({ className: 'mk', html, iconSize: null }), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(layer);
    else { F.me.setLatLng(ll); F.me.setIcon(divIcon({ className: 'mk', html, iconSize: null })); }
    if (!F.accCircle) F.accCircle = circle(ll, { radius: F.pos.acc || 10, color: '#1c64f2', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(layer);
    else { F.accCircle.setLatLng(ll); F.accCircle.setRadius(F.pos.acc || 10); }
    const pts = F.track.map((p) => [p.lat, p.lon]);
    if (!F.line) F.line = polyline(pts, { color: '#ff7a1a', weight: 4, opacity: 0.85, interactive: false }).addTo(layer);
    else F.line.setLatLngs(pts);
    if (F.active && F.follow) center(false);
  }
  // Position suivie au milieu de la partie libre de la carte : sous les alertes, au-dessus des boutons du bas.
  // Sans alerte longue, c'est le milieu de la carte
  function center(animate) {
    const z = Math.max(map.getZoom(), 12);
    const h = map.getSize().y;
    const top = $('#flightAlerts').getBoundingClientRect().bottom - map.getContainer().getBoundingClientRect().top;
    const y = Math.min(h - 24, Math.max(h / 2, (top + h - 62) / 2, top + 22));
    const ll = [F.pos.lat, F.pos.lon];
    map.setView(y > h / 2 + 1 ? map.unproject(map.project(ll, z).subtract([0, Math.round(y - h / 2)]), z) : ll, z, { animate });
  }
  map.on('dragstart', () => { if (F.active && F.follow) { F.follow = false; render(); } });
  map.on('resize', () => { if (F.active && F.follow && F.pos) center(false); }); // panneau ouvert, téléphone tourné

  // ------------------------------------------------------------------ panneau
  // Une valeur trop longue pour sa case se réduit : en vol, rien n'est coupé par « … »
  const fitted = new WeakMap();
  function fit(el) {
    const w = el.clientWidth;
    const key = `${el.textContent}|${w}`;
    if (!w || fitted.get(el) === key) return;
    fitted.set(el, key);
    el.style.fontSize = '';
    if (el.scrollWidth > w) el.style.fontSize = `${Math.max(9.5, Math.floor((parseFloat(getComputedStyle(el).fontSize) * w * 2) / el.scrollWidth) / 2)}px`;
  }
  function render() {
    if (!F.active) return;
    const st = S();
    const u = st.settings.speed;
    const ft = st.settings.height === 'ft';
    const set = (id, v) => { const el = $(id); if (el) el.textContent = typeof v === 'string' ? fr(v) : v; };
    const a = altM();
    set('#fGs', isNum(F.gs) ? fmtSpeed(F.gs, u) : '—');
    set('#fGsU', speedLabel(u));
    set('#fTrk', isNum(F.trk) ? `${String(Math.round(F.trk)).padStart(3, '0')}°` : '—');
    const hgt = isNum(a) ? a - groundM() : null;
    set('#fHgt', isNum(hgt) ? (ft ? Math.round(mToFt(hgt) / 10) * 10 : Math.round(hgt)) : '—');
    set('#fHgtU', ft ? 'ft' : 'm');
    set('#fAlt', isNum(a) ? Math.round(mToFt(a) / 10) * 10 : '—');
    if (F.ceiling) {
      const marginFt = isNum(a) ? F.ceiling.ft - mToFt(a) : null;
      set('#fCeil', `${Math.round(F.ceiling.ft / 10) * 10}`);
      set('#fCeilU', isNum(marginFt) ? `ft · marge ${Math.round(marginFt / 10) * 10}` : 'ft');
    } else if (!F.pos) { set('#fCeil', '—'); set('#fCeilU', '');
    } else if (!F.zonesKnown) { set('#fCeil', '?'); set('#fCeilU', 'non vérifié');
    } else { set('#fCeil', 'libre'); set('#fCeilU', 'sous FL 115'); }
    if (F.back && st.loc) {
      set('#fHome', `${nf1(F.back.d)} km`);
      set('#fHomeDir', `cap ${String(Math.round(F.back.course)).padStart(3, '0')}° (${cardinal(F.back.course)})`);
      set('#fBack', Number.isFinite(F.back.min) ? fmtMin(F.back.min) : 'impossible');
      set('#fBackU', Number.isFinite(F.back.min) && F.back.noWind ? 'vent inconnu' : 'au pire vent');
    } else { set('#fHome', '—'); set('#fHomeDir', ''); set('#fBack', '—'); set('#fBackU', 'au pire vent'); }
    set('#fTime', F.flying ? fmtMin((Date.now() - F.start) / 60000) : '—');
    set('#fFuel', isNum(F.fuel) ? nf1(Math.max(0, F.fuel)) : '—');
    set('#fNight', isNum(F.nightMs) ? (F.nightMs > Date.now() ? fmtMin((F.nightMs - Date.now()) / 60000) : 'nuit') : '—');
    document.querySelectorAll('.fcell b, .fcell i').forEach(fit);
    const box = $('#flightAlerts');
    const list = F.alerts.slice(0, 3);
    box.className = `falerts l${F.level}`;
    // Sans position : la raison s'écrit ici, en haut de la carte (position refusée ou indisponible), pas seulement en bas du panneau
    const idle = F.pos ? '<p class="l0">Aucune alerte.</p>' : F.gpsError ? `<p class="l1">${esc(F.gpsError)}</p>` : '<p class="l0">Recherche de la position…</p>';
    box.innerHTML = frHtml(list.length ? list.map((x) => `<p class="l${x.level}">${x.level >= ALERT.ALARM ? icon('i-alarm') : ''}${esc(x.text)}</p>`).join('') : idle);
    $('#fStart').hidden = F.flying;
    $('#fStop').hidden = !F.flying;
    $('#fMute').setAttribute('aria-pressed', String(!F.muted));
    $('#fMute').innerHTML = `${icon(F.muted ? 'i-mute' : 'i-sound')}<span>${F.muted ? 'Son coupé' : 'Son actif'}</span>`;
    $('#fFollow').setAttribute('aria-pressed', String(F.follow));
    const parts = [];
    if (F.gpsError && F.pos) parts.push(F.gpsError);
    if (F.pos) parts.push(`GPS ± ${Math.round(F.pos.acc)} m${isNum(F.pos.altAcc) ? `, altitude ± ${Math.round(F.pos.altAcc)} m` : ''}`);
    if (F.flying) parts.push(`${F.track.length} points enregistrés${F.wake ? ' · écran maintenu allumé' : ' · écran : garde-le allumé toi-même'}`);
    if (F.flying && F.altOffset) parts.push(`altitude calée sur le terrain (${F.altOffset > 0 ? '+' : ''}${Math.round(F.altOffset)} m)`);
    else if (F.flying && F.calNote) parts.push(F.calNote);
    set('#fStatus', parts.join(' · '));
  }

  function renderFlights() {
    $('#fFlights').innerHTML = F.flights.length // le chiffre et l'unité ne se séparent pas en fin de ligne
      ? F.flights.map((f, i) => `<li><button type="button" class="pick" data-fgpx="${i}">${esc(shortDateTime(zonedIso(f.start, tz(), off())))}<small>${esc(fmtMin(f.summary.min))} · ${esc(nf1(f.summary.dist))} km${isNum(f.summary.maxAlt) ? ` · ${Math.round(f.summary.maxAlt)} m max` : ''} · GPX</small></button><button type="button" class="del" data-fdel="${i}" aria-label="Supprimer ce vol">${icon('i-trash')}</button></li>`).join('')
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
        F.calNote = 'altitude non calée (GPS trop imprécis en vertical au départ)';
      }
    }
    F.flying = true;
    F.start = Date.now();
    F.track = [];
    F.level = 0;
    F.seen = new Map(); // les alertes déjà affichées au sol sonnent une fois au départ
    F.follow = true;
    keepAwake();
    F.saveTimer = setInterval(saveCurrent, 30000);
    const panel = $('#flightPanel').closest('.maptime');
    if (panel) panel.scrollTop = 0;
    ctx.onFlightChange(true);
    evaluate();
    render();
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
    $('#fStop').addEventListener('click', (e) => {
      const b = e.currentTarget;
      if (!b.classList.contains('confirm')) {
        b.classList.add('confirm');
        b.textContent = 'Toucher encore pour terminer';
        setTimeout(() => { b.classList.remove('confirm'); b.textContent = 'Terminer le vol'; }, 4000);
        return;
      }
      b.classList.remove('confirm');
      b.textContent = 'Terminer le vol';
      stopFlight();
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
      $('#flightPanel').hidden = !F.active;
      $('#flightAlerts').hidden = !F.active;
      if (F.active) { watch(); render(); renderFlights(); if (F.pos) draw(); }
      else if (!F.flying) unwatch();
    },
    get flying() { return F.flying; },
    followed: () => (F.active && F.follow && F.pos ? [F.pos.lat, F.pos.lon] : null),
    refresh() { if (F.pos) { evaluate(); render(); } },
  };
}
