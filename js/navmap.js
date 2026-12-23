// RUIZ SKY — préparation de navigation sur la carte (lot 6)
// La route part du terrain ; chaque toucher sur la carte ajoute un point ; les points se déplacent au doigt.
import { layerGroup, marker, divIcon, polyline } from '../vendor/leaflet/leaflet.js';
import { AERO_MARGIN_MIN, AIR } from './config.js';
import { evaluateRoute, briefingText, routeGpx, normalizeMachine, fmtMin, LEVEL } from './nav.js';
import { fmtSpeed, speedLabel, windFrom } from './units.js';
import { isNum, esc, $, zonedIso, dayLabel, wallToMs, icon, fr, frHtml } from './util.js';
import { sunInstants } from './sun.js';

const LEVEL_COLOR = ['#178a4c', '#e08a00', '#cc2f26'];
const LEVEL_TEXT = ['Navigation possible selon la préparation', 'Navigation à revoir', 'Navigation à ne pas faire ainsi'];
const LEVEL_SYM = ['✓', '!', '✕'];
const LEVEL_ICON = ['v-ok', 'v-care', 'v-no'];
const MAX_POINTS = 20;

export function createNavLayer({ map, ctx, getTime, winds, openPopup }) {
  const layer = layerGroup().addTo(map);
  let active = false;
  let last = null; // dernière évaluation

  const S = () => ctx.state();
  const nav = () => S().nav || { points: [], loop: true };
  const save = (n) => ctx.saveNav(n);
  const tz = () => (S().data && S().data.timezone) || 'Europe/Paris';
  const off = () => (S().data && S().data.utcOffset) || 0;
  const hhmm = (ms) => { const s = zonedIso(ms, tz(), off()); return `${Number(s.slice(11, 13))} h ${s.slice(14, 16)}`; };
  const isoAt = (ms) => `${zonedIso(ms, tz(), off()).slice(0, 13)}:00`;
  const nf1 = (x) => x.toFixed(1).replace('.', ',');
  const p3 = (a) => String(Math.round(((a % 360) + 360) % 360)).padStart(3, '0');

  function route() {
    const st = S();
    if (!st.loc) return null;
    const home = { lat: st.loc.lat, lon: st.loc.lon, name: st.loc.name || 'Terrain' };
    const n = nav();
    const pts = [home, ...n.points];
    if (n.loop && n.points.length) pts.push(home);
    return pts;
  }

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
    if (!pts || pts.length < 2 || dep == null) { last = null; return null; }
    const date = getTime().slice(0, 10);
    const sun = sunInstants(st.data && st.data.sun && st.data.sun[date], tz(), off());
    const an = st.airAn;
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
      groundFt: st.data && isNum(st.data.elevation) ? st.data.elevation / 0.3048 : 0,
      qnh: an && isNum(an.qnh) ? an.qnh : AIR.qnhFallback,
      aloftLimit: st.profile && st.profile.limits ? st.profile.limits.aloft : null,
      verdictAt: (iso) => { const v = st.verdicts && st.verdicts.get(iso); return v ? v.level : null; },
    });
    return last;
  }

  // ---------------------------------------------------------------- dessin
  function draw() {
    layer.clearLayers();
    const pts = route();
    if (!pts || pts.length < 2) return;
    const ev = last;
    for (let i = 0; i < pts.length - 1; i++) {
      const lv = ev && ev.legs[i] ? ev.legs[i].level : 0;
      polyline([[pts[i].lat, pts[i].lon], [pts[i + 1].lat, pts[i + 1].lon]], { color: LEVEL_COLOR[lv], weight: 5, opacity: 0.9, interactive: false }).addTo(layer);
    }
    const n = nav();
    n.points.forEach((p, k) => {
      const m = marker([p.lat, p.lon], {
        icon: divIcon({ className: 'mk', html: `<div class="wpt">${k + 2}</div>`, iconSize: null }),
        draggable: active, keyboard: false, zIndexOffset: 1200, interactive: active,
      });
      m.on('dragend', () => {
        const ll = m.getLatLng();
        const cur = nav();
        const pts2 = cur.points.slice();
        pts2[k] = { ...pts2[k], lat: +ll.lat.toFixed(5), lon: +ll.lng.toFixed(5) };
        save({ ...cur, points: pts2 });
        refresh();
      });
      m.on('click', (e) => openPopup(e.latlng, `<div class="pp"><b class="pph">Point ${k + 2}</b><small>${esc(`${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`)}</small><button type="button" class="btn small" data-act="navdel" data-i="${k}">Supprimer ce point</button></div>`));
      m.addTo(layer);
    });
  }

  // ---------------------------------------------------------------- panneau
  function render() {
    const panel = $('#navPanel');
    if (!panel) return;
    const st = S();
    const n = nav();
    $('#navLoop').setAttribute('aria-pressed', String(!!n.loop));
    $('#navUndo').disabled = !n.points.length;
    $('#navClear').disabled = !n.points.length;
    const M = normalizeMachine(st.machine);
    $('#navMachineTxt').textContent = fr(`Machine : ${fmtSpeed(M.tas, st.settings.speed)} ${speedLabel(st.settings.speed)} air · ${nf1(M.burn)} L/h · ${nf1(M.tank)} L au départ · réserve ${M.reserveMin} min · croisière ${M.cruiseM} m sol`);
    renderSaved();
    if (!st.loc) {
      $('#navSum').innerHTML = '<p class="navhint">Choisis d’abord ton terrain de départ.</p>';
      $('#navIssues').innerHTML = '';
      $('#navLegs').innerHTML = '';
      $('#navShare').disabled = true;
      $('#navGpx').disabled = true;
      return;
    }
    const ev = last;
    $('#navShare').disabled = !ev;
    $('#navGpx').disabled = !n.points.length;
    if (!n.points.length) {
      $('#navSum').innerHTML = frHtml('<p class="navhint">Touche la carte pour ajouter les points de ta route. Elle part de ton terrain et y revient si « Retour au terrain » est activé. Déplace un point au doigt pour l’ajuster.</p>');
      $('#navIssues').innerHTML = '';
      $('#navLegs').innerHTML = '';
      return;
    }
    if (!ev) {
      $('#navSum').innerHTML = frHtml('<p class="navhint">Pas d’heure de départ disponible : il faut la prévision du terrain.</p>');
      $('#navIssues').innerHTML = '';
      $('#navLegs').innerHTML = '';
      return;
    }
    const T = ev.totals;
    const u = st.settings.speed;
    const today = zonedIso(Date.now(), tz(), off()).slice(0, 10);
    const day = dayLabel(getTime().slice(0, 10), today);
    $('#navSum').innerHTML = frHtml(`<p class="navverdict v${ev.level}">${LEVEL_SYM[ev.level]} ${esc(LEVEL_TEXT[ev.level])}</p>`
      + `<div class="navstats"><div><small>Distance</small><b>${esc(nf1(T.dist))} km</b></div>`
      + `<div><small>Durée</small><b>${esc(fmtMin(T.min))}</b></div>`
      + `<div><small>Carburant</small><b>${esc(nf1(T.fuel))} L</b><i>reste ${esc(nf1(Math.max(0, T.fuelLeft)))} L</i></div>`
      + `<div><small>Arrivée</small><b>${esc(hhmm(T.arrival))}</b><i>${esc(day)}, <span class="nb">départ ${esc(hhmm(T.depart))}</span></i></div></div>`);
    $('#navIssues').innerHTML = frHtml(ev.issues.length
      ? ev.issues.map((x) => `<li class="l${x.level}">${icon(LEVEL_ICON[x.level === LEVEL.NO ? 2 : 1])}<span class="sr">${x.level === LEVEL.NO ? 'À ne pas faire : ' : 'Attention : '}</span>${esc(x.text)}</li>`).join('')
      : `<li class="l0">${icon(LEVEL_ICON[0])}Aucune alerte : vent, carburant, réserve, jour aéronautique, zones aériennes et aérodromes connus sont compatibles.</li>`);
    const pts = route();
    const name = (k) => (k === 0 || (n.loop && k === pts.length - 1) ? esc(pts[k].name) : `Point ${k + 1}`);
    $('#navLegs').innerHTML = frHtml(ev.legs.map((l, k) => `<li class="l${l.level}"><b>${name(k)} → ${name(k + 1)}</b>`
      + `<span>route ${p3(l.course)}° · cap ${l.heading == null ? '?' : `${p3(l.heading)}°`} · ${esc(nf1(l.d))} km · ${esc(fmtMin(l.min))} · ${esc(nf1(l.fuel))} L</span>`
      + `<span>${l.wind ? `${l.wind.speed < 1 ? 'vent calme' : `vent ${esc(fmtSpeed(l.wind.speed, u))} ${esc(speedLabel(u))} ${esc(windFrom(l.wind.dir, l.wind.speed))}`} (${esc(l.wind.src)})` : 'vent inconnu'} · vitesse sol ${esc(fmtSpeed(l.gs, u))} ${esc(speedLabel(u))}${isNum(l.backMin) && Number.isFinite(l.backMin) ? ` · retour direct ${esc(fmtMin(l.backMin))}` : ''}</span></li>`).join(''));
  }

  function renderSaved() {
    const list = S().navs || [];
    $('#navSaved').innerHTML = list.length
      ? list.map((r, i) => `<li><button type="button" class="pick" data-navload="${i}">${esc(r.name)}<small>${r.points.length} point${r.points.length > 1 ? 's' : ''}${r.loop ? ', retour au terrain' : ''}</small></button><button type="button" class="del" data-navdelsaved="${i}" aria-label="Supprimer ${esc(r.name)}">${icon('i-trash')}</button></li>`).join('')
      : '<li class="empty">Aucune route enregistrée.</li>';
  }

  function refresh() {
    evaluate();
    draw();
    render();
  }

  // ---------------------------------------------------------------- actions
  function addPoint(latlng) {
    if (!S().loc) { ctx.toast('Choisis d’abord ton terrain'); return; }
    const n = nav();
    if (n.points.length >= MAX_POINTS) { ctx.toast(`${MAX_POINTS} points au maximum`); return; }
    save({ ...n, points: [...n.points, { lat: +latlng.lat.toFixed(5), lon: +latlng.lng.toFixed(5) }] });
    refresh();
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
    $('#navUndo').addEventListener('click', () => { const n = nav(); save({ ...n, points: n.points.slice(0, -1) }); refresh(); });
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
      save({ ...nav(), points: [] });
      refresh();
    });
    $('#navLoop').addEventListener('click', () => { const n = nav(); save({ ...n, loop: !n.loop }); refresh(); });
    $('#navShare').addEventListener('click', share);
    $('#navGpx').addEventListener('click', gpx);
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
      renderSaved();
    });
    $('#navSaved').addEventListener('click', (e) => {
      const ld = e.target.closest('button[data-navload]');
      const del = e.target.closest('button[data-navdelsaved]');
      const list = S().navs || [];
      if (ld) {
        const r = list[Number(ld.dataset.navload)];
        if (!r) return;
        save({ points: r.points, loop: r.loop });
        refresh();
        if (r.points.length) map.fitBounds(r.points.map((p) => [p.lat, p.lon]).concat([[S().loc.lat, S().loc.lon]]), { padding: [40, 40] });
      } else if (del) {
        if (!del.classList.contains('confirm')) { del.classList.add('confirm'); setTimeout(() => del.classList.remove('confirm'), 3000); return; }
        const i = Number(del.dataset.navdelsaved);
        ctx.saveNavs(list.filter((_, k) => k !== i));
        renderSaved();
      }
    });
    $('#navMachine').addEventListener('click', () => ctx.openSettings('#machineFields'));
    $('#mapCanvas').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act="navdel"]');
      if (!b) return;
      const n = nav();
      save({ ...n, points: n.points.filter((_, k) => k !== Number(b.dataset.i)) });
      map.closePopup();
      refresh();
    });
  }
  bind();

  return {
    setActive(on) { active = !!on; $('#navPanel').hidden = !active; refresh(); },
    onMapClick(latlng) { addPoint(latlng); },
    refresh,
    get active() { return active; },
  };
}
