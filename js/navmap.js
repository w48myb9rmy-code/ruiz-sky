// RUIZ SKY — préparation de navigation sur la carte (lot 6 ; redessinée en v1.8.0)
// La route part du terrain ; chaque toucher sur la carte ajoute un point ; les points se déplacent au doigt.
import { layerGroup, marker, divIcon, polyline, circle } from '../vendor/leaflet/leaflet.js';
import { AERO_MARGIN_MIN, AIR } from './config.js';
import { evaluateRoute, briefingText, routeGpx, normalizeMachine, fmtMin, distanceKm, LEVEL } from './nav.js';
import { airportsToWatch, airportRadiusKm } from './airspace.js';
import { rencontres, coupeNav } from './coupenav.js';
import { fmtSpeed, speedLabel, windFrom } from './units.js';
import { isNum, esc, $, zonedIso, dayLabel, heureFr, wallToMs, icon, fr, frHtml } from './util.js';
import { sunInstants } from './sun.js';
import { ciel, css } from './teintes.js';

const LEVEL_TEXT = ['Possible', 'À revoir', 'À ne pas faire'];
const LEVEL_LONG = ['Navigation possible selon la préparation', 'Navigation à revoir', 'Navigation à ne pas faire ainsi'];
const LEVEL_ICON = ['v-ok', 'v-care', 'v-no'];
const MAX_POINTS = 20;

export function createNavLayer({ map, ctx, getTime, winds, openPopup, etiquettes }) {
  const layer = layerGroup().addTo(map);
  let active = false;
  let last = null; // dernière évaluation
  let vue = ''; // route déjà cadrée

  const S = () => ctx.state();
  const nav = () => S().nav || { points: [], loop: true };
  const save = (n) => ctx.saveNav(n);
  const tz = () => (S().data && S().data.timezone) || 'Europe/Paris';
  const off = () => (S().data && S().data.utcOffset) || 0;
  const hhmm = (ms) => heureFr(zonedIso(ms, tz(), off()).slice(11, 16));
  const isoAt = (ms) => `${zonedIso(ms, tz(), off()).slice(0, 13)}:00`;
  const nf1 = (x) => x.toFixed(1).replace('.', ',');
  const p3 = (a) => String(Math.round(((a % 360) + 360) % 360)).padStart(3, '0');
  const groundFt = () => (S().data && isNum(S().data.elevation) ? S().data.elevation / 0.3048 : 0);
  const qnh = () => { const an = S().airAn; return an && isNum(an.qnh) ? an.qnh : AIR.qnhFallback; };

  function route() {
    const st = S();
    if (!st.loc) return null;
    const home = { lat: st.loc.lat, lon: st.loc.lon, name: st.loc.name || 'Terrain' };
    const n = nav();
    const pts = [home, ...n.points];
    if (n.loop && n.points.length) pts.push(home);
    return pts;
  }
  // La route enregistrée qui est affichée, s'il y en a une
  const memes = (a, b) => a.length === b.length && a.every((p, i) => Math.abs(p.lat - b[i].lat) < 1e-5 && Math.abs(p.lon - b[i].lon) < 1e-5);
  const connue = () => (S().navs || []).find((r) => !!r.loop === !!nav().loop && r.points.length && memes(r.points, nav().points)) || null;

  function depMs() {
    const t = getTime();
    if (!t) return null;
    const ms = wallToMs(t, tz(), off());
    return Number.isFinite(ms) ? ms : null;
  }

  function evaluate() {
    const st = S();
    const pts = route();
    const dep = depMs();
    if (!pts || pts.length < 2 || dep == null || !st.data) { last = null; return null; }
    const date = getTime().slice(0, 10);
    const sun = sunInstants(st.data && st.data.sun && st.data.sun[date], tz(), off());
    last = evaluateRoute(pts, {
      machine: st.machine,
      depMs: dep,
      isoAt,
      winds,
      sunriseMs: sun ? sun.riseMs : null,
      sunsetMs: sun ? sun.setMs : null,
      nightMs: sun ? sun.setMs + AERO_MARGIN_MIN * 60e3 : null,
      zones: st.air && st.air.zones && st.air.zones.zones,
      zonesMissing: !(st.air && st.air.zones && Array.isArray(st.air.zones.zones)),
      airports: st.air && st.air.airports && st.air.airports.airports,
      airportsMissing: !(st.air && st.air.airports && Array.isArray(st.air.airports.airports)),
      profile: st.profile,
      groundFt: groundFt(),
      qnh: qnh(),
      aloftLimit: st.profile && st.profile.limits ? st.profile.limits.aloft : null,
      verdictAt: (iso) => { const v = st.verdicts && st.verdicts.get(iso); return v ? v.level : null; },
    });
    return last;
  }

  // ---------------------------------------------------------------- dessin
  // En Nav : la route et ses points. En vol : la route seulement si on la suit (elle est dessinée par l'écran de vol)
  function draw() {
    layer.clearLayers();
    const pts = route();
    if (!active || !pts || pts.length < 2) return;
    const ev = last;
    const L = pts.map((p) => [p.lat, p.lon]);
    // Aérodromes dont la route s'approche trop : leur cercle
    const vus = new Set();
    for (const l of ev ? ev.legs : []) for (const x of l.apts || []) {
      if (vus.has(x.ap)) continue;
      vus.add(x.ap);
      circle([x.ap.p[1], x.ap.p[0]], { radius: airportRadiusKm(x.ap) * 1000, className: 'cercle', weight: 1.8, dashArray: '6 4', fillOpacity: 0.16, interactive: false }).addTo(layer);
    }
    polyline(L, { className: 'route bord', weight: 10, interactive: false }).addTo(layer);
    for (let i = 0; i < pts.length - 1; i++) {
      const non = ev && ev.legs[i] && ev.legs[i].level === LEVEL.NO;
      polyline([L[i], L[i + 1]], { className: `route${non ? ' non' : ''}`, weight: 5.5, interactive: false }).addTo(layer);
    }
    // Sens de la route : deux chevrons par branche, si elle est assez longue à l'écran
    for (let i = 0; i < pts.length - 1; i++) {
      const a = map.latLngToLayerPoint(L[i]);
      const b = map.latLngToLayerPoint(L[i + 1]);
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      const t = Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
      for (const u of l > 110 ? [0.36, 0.68] : l > 56 ? [0.55] : []) {
        marker(map.layerPointToLatLng([a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u]), {
          icon: divIcon({ className: 'mk chev', html: `<svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden="true" style="transform:translate(-50%,-50%) rotate(${t}deg)"><path d="M-3 -4.5L3 0L-3 4.5"/></svg>`, iconSize: null }), interactive: false, keyboard: false, zIndexOffset: 1100,
        }).addTo(layer);
      }
    }
    nav().points.forEach((p, k) => {
      const m = marker([p.lat, p.lon], {
        icon: divIcon({ className: 'mk pt', html: `<div class="wpt">${k + 2}</div>`, iconSize: null }),
        draggable: true, keyboard: false, zIndexOffset: 1200,
      });
      m.on('dragend', () => {
        const ll = m.getLatLng();
        const cur = nav();
        const pts2 = cur.points.slice();
        pts2[k] = { ...pts2[k], lat: +ll.lat.toFixed(5), lon: +ll.lng.toFixed(5) };
        save({ ...cur, points: pts2 });
        refresh();
      });
      m.on('click', (e) => openPopup(e.latlng, `<div class="pp"><b class="pph">Point ${k + 2}</b><small>${esc(`${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`)}</small><p class="ppnote">Fais-le glisser pour le déplacer.</p><button type="button" class="btn small" data-act="navdel" data-i="${k}">Supprimer ce point</button></div>`));
      m.addTo(layer);
    });
  }
  map.on('zoomend', () => { if (active) draw(); });

  // Toute la route dans la vue
  function cadrer(anime = true) {
    const pts = route();
    if (!pts || pts.length < 2) return false;
    map.fitBounds(pts.map((p) => [p.lat, p.lon]), { paddingTopLeft: [44, Math.round($('.mhaut').getBoundingClientRect().bottom) + 34], paddingBottomRight: [44, 52], maxZoom: 14, animate: anime });
    return true;
  }

  // ---------------------------------------------------------------- panneau
  function render() {
    const st = S();
    const n = nav();
    $('#navLoop').setAttribute('aria-pressed', String(!!n.loop));
    $('#navUndo').disabled = !n.points.length;
    $('#navClear').disabled = !n.points.length;
    const c = connue();
    $('#navTitre').textContent = c ? c.name : n.points.length ? 'Ma route' : 'Nouvelle route';
    const M = normalizeMachine(st.machine);
    $('#navMachineTxt').textContent = fr(`Ta machine : ${fmtSpeed(M.tas, st.settings.speed)} ${speedLabel(st.settings.speed)} dans l’air, ${nf1(M.burn)} L/h, ${nf1(M.tank)} L au départ, réserve ${M.reserveMin} min, croisière à ${M.cruiseM} m.`);
    renderSaved();
    const ev = last;
    const plein = !!(st.loc && n.points.length && ev);
    $('#navCoupe').hidden = !plein;
    $('#navBranches').hidden = !plein;
    $('.navagir').hidden = !plein;
    $('#navVol').hidden = !ctx.onglet('vol');
    $('#navVol').lastChild.data = nav().suivie ? 'Route suivie : ouvrir Vol' : 'Suivre cette route en vol';
    $('#navIssues').hidden = !plein;
    $('#navIssuesT').hidden = !plein;
    $('#navLegs').hidden = !plein;
    $('#navLegsT').hidden = !plein;
    $('#navGpx').disabled = !n.points.length;
    const sum = $('#navSum');
    if (!plein) {
      const t = !st.loc ? 'Choisis d’abord ton terrain de départ.'
        : !n.points.length ? 'Touche la carte pour poser les points de ta route. Elle part de ton terrain, et y revient si « Retour au terrain » est activé. Un point se déplace au doigt.'
          : 'Pas d’heure de départ disponible : il faut la prévision du terrain.';
      sum.innerHTML = `<p class="navhint">${icon('i-route')}<span>${esc(fr(t))}</span></p>`;
      return;
    }
    const T = ev.totals;
    const u = st.settings.speed;
    const today = zonedIso(Date.now(), tz(), off()).slice(0, 10);
    const jour = dayLabel(getTime().slice(0, 10), today);
    const k = ev.issues.length;
    sum.innerHTML = frHtml(`<div class="navtete"><span class="pilule v${ev.level}">${icon(LEVEL_ICON[ev.level])}${esc(LEVEL_TEXT[ev.level])}</span>`
      + `<button type="button" class="navpts" data-voir="points"${k ? '' : ' disabled'}>${k ? `${k} point${k > 1 ? 's' : ''} à vérifier${icon('i-next')}` : 'aucune alerte'}</button></div>`
      + `<dl class="navstats"><div><dd>${esc(nf1(T.dist))} km</dd><dt>distance</dt></div><div><dd>${esc(fmtMin(T.min))}</dd><dt>durée</dt></div>`
      + `<div><dd>${esc(nf1(T.fuel))} L</dd><dt>reste ${esc(nf1(Math.max(0, T.fuelLeft)))} L</dt></div>`
      + `<div><dd>${esc(hhmm(T.arrival))}</dd><dt>arrivée</dt></div></dl>`);
    coupe(ev, M);
    $('#navIssuesT').textContent = k ? 'À vérifier' : fr(LEVEL_LONG[ev.level]);
    $('#navIssues').innerHTML = frHtml(k
      ? ev.issues.map((x) => `<li class="l${x.level}">${icon(LEVEL_ICON[x.level === LEVEL.NO ? 2 : 1])}<span class="sr">${x.level === LEVEL.NO ? 'À ne pas faire : ' : 'Attention : '}</span>${esc(x.text)}</li>`).join('')
      : `<li class="l0">${icon(LEVEL_ICON[0])}Aucune alerte : vent, carburant, réserve, jour aéronautique, zones aériennes et aérodromes connus sont compatibles.</li>`);
    const pts = route();
    const name = (i) => (i === 0 || (n.loop && i === pts.length - 1) ? esc(pts[i].name) : `Point ${i + 1}`);
    $('#navLegsT').textContent = fr(`Branche par branche, départ ${jour === 'Aujourd\'hui' ? 'aujourd’hui' : jour.toLowerCase()} à ${hhmm(T.depart)}`);
    $('#navLegs').innerHTML = frHtml(ev.legs.map((l, i) => `<li class="l${l.level}"><b>${name(i)} → ${name(i + 1)}</b>`
      + `<span>Route ${p3(l.course)}°, cap ${l.heading == null ? '?' : `${p3(l.heading)}°`}, ${esc(nf1(l.d))} km en ${esc(fmtMin(l.min))}, ${esc(nf1(l.fuel))} L</span>`
      + `<span>${l.wind ? `${l.wind.speed < 1 ? 'Vent calme' : `Vent ${esc(fmtSpeed(l.wind.speed, u))} ${esc(speedLabel(u))} ${esc(windFrom(l.wind.dir, l.wind.speed))}`} (${esc(l.wind.src)})` : 'Vent inconnu'}, vitesse sol ${esc(fmtSpeed(l.gs, u))} ${esc(speedLabel(u))}${isNum(l.backMin) && Number.isFinite(l.backMin) ? `. Retour direct : ${esc(fmtMin(l.backMin))}` : ''}</span></li>`).join(''));
  }

  function coupe(ev, M) {
    const st = S();
    const box = $('#navCoupe');
    const W = Math.round(box.clientWidth || $('#mapPanneau').clientWidth || 390);
    const v = ctx.vue();
    const zones = st.air && st.air.zones && Array.isArray(st.air.zones.zones) ? st.air.zones.zones : [];
    const R = rencontres(route(), {
      zones, airports: airportsToWatch(st.air && st.air.airports && st.air.airports.airports, st.loc), profile: st.profile, groundFt: groundFt(), qnh: qnh(), maxM: Math.max(1000, M.cruiseM * 1.55),
    });
    const pal = ctx.palette();
    const C = ciel(v ? Math.max(v.soleil ? v.soleil.lever + 1.8 : 8, Math.min(v.h, v.soleil ? v.soleil.coucher - 2 : 18)) : 8, { lever: v && v.soleil && v.soleil.lever, coucher: v && v.soleil && v.soleil.coucher, theme: pal === 'soleil' ? 'sun' : undefined })
      .map((c) => css(pal === 'nuit' ? c.map((x, i) => x * 0.34 + [11, 22, 38][i] * 0.66) : c));
    const r = coupeNav({ ev, R, W, cruiseM: M.cruiseM, unite: st.settings.height === 'ft' ? 'ft' : 'm', limite: st.profile && st.profile.limits ? st.profile.limits.aloft : undefined, palette: pal, C });
    box.innerHTML = r.html;
    const u = st.settings.speed;
    $('#navBranches').innerHTML = r.branches.map((b) => { const l = ev.legs[b.i]; const vs = `${fmtSpeed(l.gs, u)}\u00a0${speedLabel(u)}`; return b.w < 46 ? '' : `<span style="left:${Math.round(b.x)}px;width:${Math.round(b.w)}px"${l.level === LEVEL.NO ? ' class="non"' : ''}><b>${esc(fr(fmtMin(l.min)))}</b>${b.w < vs.length * 6.7 + 3 ? '' : esc(vs)}</span>`; }).join('');
  }

  function renderSaved() {
    const list = S().navs || [];
    const n = nav();
    const c = connue();
    $('#navSaveRow').hidden = !n.points.length || !!c;
    $('#navSaveTxt').textContent = fr(c ? `« ${c.name} » est affichée sur la carte.` : n.points.length ? 'Donne un nom à la route affichée pour la garder.' : 'Aucune route sur la carte : touche-la, dans l’onglet Nav, pour poser des points.');
    $('#navSaved').innerHTML = list.length
      ? list.map((r, i) => `<li><button type="button" class="pick" data-navload="${i}"><span><span>${esc(r.name)}${r === c ? '<em class="here">affichée</em>' : ''}</span><small>${r.points.length} point${r.points.length > 1 ? 's' : ''}${r.loop ? ', retour au terrain' : ''}</small></span></button><button type="button" class="del" data-navdelsaved="${i}" aria-label="Supprimer ${esc(r.name)}">${icon('i-trash')}</button></li>`).join('')
      : '<li class="empty">Aucune route enregistrée.</li>';
  }

  function refresh() {
    evaluate();
    draw();
    if (active) render();
  }

  // ---------------------------------------------------------------- actions
  function addPoint(latlng) {
    if (!S().loc) { ctx.toast('Choisis d’abord ton terrain'); return; }
    const n = nav();
    if (n.points.length >= MAX_POINTS) { ctx.toast(`${MAX_POINTS} points au maximum`); return; }
    save({ ...n, points: [...n.points, { lat: +latlng.lat.toFixed(5), lon: +latlng.lng.toFixed(5) }] });
    vue = nav().points.map((p) => `${p.lat},${p.lon}`).join(); // la carte ne bouge pas sous le doigt
    refresh();
    etiquettes();
  }

  async function share() {
    const ev = last;
    const pts = route();
    if (!ev || !pts) return;
    const st = S();
    const txt = briefingText(pts, ev, {
      title: `Navigation depuis ${st.loc.name}`,
      hhmm,
      speed: (v) => `${fmtSpeed(v, st.settings.speed)} ${speedLabel(st.settings.speed)}`,
    });
    try {
      if (navigator.share) { await navigator.share({ title: 'Briefing RUIZ SKY', text: txt }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try {
      await navigator.clipboard.writeText(txt);
      ctx.toast('Briefing copié');
    } catch (e) {
      ctx.toast('Partage impossible sur cet appareil');
    }
  }

  async function gpx() {
    const pts = route();
    if (!pts || pts.length < 2) return;
    const name = `RUIZ SKY ${S().loc.name}`;
    const blob = new Blob([routeGpx(pts, name)], { type: 'application/gpx+xml' });
    const file = typeof File === 'function' ? new File([blob], 'route-ruiz-sky.gpx', { type: 'application/gpx+xml' }) : null;
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'route-ruiz-sky.gpx';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  function bind() {
    $('#navUndo').addEventListener('click', () => { const n = nav(); save({ ...n, points: n.points.slice(0, -1) }); refresh(); etiquettes(); });
    $('#navClear').addEventListener('click', (e) => {
      const b = e.currentTarget;
      if (!b.classList.contains('confirm')) {
        b.classList.add('confirm');
        b.textContent = 'Toucher encore pour effacer';
        setTimeout(() => { b.classList.remove('confirm'); b.textContent = 'Tout effacer'; }, 3500);
        return;
      }
      b.classList.remove('confirm');
      b.textContent = 'Tout effacer';
      save({ ...nav(), points: [], suivie: false });
      refresh();
      etiquettes();
      $('#mapPanneau').scrollTop = 0;
    });
    $('#navLoop').addEventListener('click', () => { const n = nav(); save({ ...n, loop: !n.loop }); refresh(); });
    $('#navShare').addEventListener('click', share);
    $('#navGpx').addEventListener('click', gpx);
    $('#navNom').addEventListener('click', () => { renderSaved(); $('#navSaveName').value = ''; ctx.ouvrir('#sheetRoutes'); });
    $('#navVol').addEventListener('click', () => { save({ ...nav(), suivie: true }); ctx.setView('vol'); });
    $('#navSum').addEventListener('click', (e) => {
      if (!e.target.closest('[data-voir]')) return;
      const box = $('#mapPanneau');
      const doux = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      box.scrollTo({ top: $('#navIssuesT').offsetTop - 10, behavior: doux ? 'smooth' : 'auto' });
    });
    $('#navSaveBtn').addEventListener('click', () => {
      const n = nav();
      const name = $('#navSaveName').value.trim();
      if (!n.points.length) { ctx.toast('Route vide'); return; }
      if (!name) { ctx.toast('Donne un nom à la route'); $('#navSaveName').focus(); return; }
      const list = (S().navs || []).filter((r) => r.name !== name);
      list.unshift({ name: name.slice(0, 40), points: n.points, loop: !!n.loop, at: Date.now() });
      ctx.saveNavs(list.slice(0, 20));
      $('#navSaveName').value = '';
      ctx.toast('Route enregistrée');
      render();
    });
    $('#navSaved').addEventListener('click', (e) => {
      const ld = e.target.closest('button[data-navload]');
      const del = e.target.closest('button[data-navdelsaved]');
      const list = S().navs || [];
      if (ld) {
        const r = list[Number(ld.dataset.navload)];
        if (!r) return;
        save({ points: r.points, loop: r.loop });
        ctx.fermer();
        refresh();
        cadrer(false);
        etiquettes();
      } else if (del) {
        if (!del.classList.contains('confirm')) { del.classList.add('confirm'); setTimeout(() => del.classList.remove('confirm'), 3000); return; }
        const i = Number(del.dataset.navdelsaved);
        ctx.saveNavs(list.filter((_, k) => k !== i));
        render();
      }
    });
    $('#navMachine').addEventListener('click', () => ctx.openSettings('#setMachine'));
    $('#mapCanvas').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act="navdel"]');
      if (!b) return;
      const n = nav();
      save({ ...n, points: n.points.filter((_, k) => k !== Number(b.dataset.i)) });
      map.closePopup();
      refresh();
      etiquettes();
    });
  }
  bind();

  return {
    setActive(on) { active = !!on; refresh(); },
    // À l'ouverture de Nav, une route qui n'a pas encore été montrée l'est en entier
    montrer() {
      const cle = nav().points.map((p) => `${p.lat},${p.lon}`).join();
      if (!cle || cle === vue) return;
      vue = cle;
      cadrer(false);
    },
    onMapClick(latlng) { addPoint(latlng); },
    refresh,
    cadrer,
    // Place prise par le trait de la route dans la vue : les noms l'évitent
    boites() {
      const P = (route() || []).map((p) => map.latLngToContainerPoint([p.lat, p.lon]));
      return P.slice(1).flatMap((b, i) => { const a = P[i]; const k = Math.min(60, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 12)); return Array.from({ length: k + 1 }, (_, j) => { const x = a.x + ((b.x - a.x) * j) / k; const y = a.y + ((b.y - a.y) * j) / k; return [x - 6, y - 6, x + 6, y + 6]; }); });
    },
    // Points de la route suivie en vol : [{ lat, lon, name }]
    trajet: () => (nav().suivie && nav().points.length ? route() : null),
    longueur: (pts) => pts.slice(1).reduce((s, p, i) => s + distanceKm(pts[i], p), 0),
    get active() { return active; },
  };
}
