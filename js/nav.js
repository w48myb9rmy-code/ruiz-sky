// RUIZ SKY — préparation de navigation (lot 6)
// Fonctions sans affichage (testées hors navigateur) : triangle des vitesses, branches de la route,
// carburant, réserve, demi-tour possible, coucher du soleil, espaces aériens traversés, briefing.
import { isNum } from './util.js';
import { cardinal, windFrom } from './units.js';
import { ACCESS, access, inZone, edgeDistance, zoneBand, bboxDistance, airportsToWatch, airportsNear, airportName, nomZone, APT } from './airspace.js';

export const LEVEL = { OK: 0, CARE: 1, NO: 2 };
export const DEFAULT_MACHINE = {
  tas: 40,        // vitesse air de croisière (km/h)
  burn: 4,        // consommation (L/h)
  tank: 12,       // carburant au départ (L)
  reserveMin: 30, // réserve à garder à l'arrivée (min de vol)
  cruiseM: 300,   // hauteur de croisière (m au-dessus du sol)
  minGs: 12,      // vitesse sol minimale acceptable (km/h)
};
export const MACHINE_FIELDS = [
  { key: 'tas', label: 'Vitesse de croisière (air)', unit: 'km/h', step: 1, min: 15, max: 120 },
  { key: 'burn', label: 'Consommation', unit: 'L/h', step: 0.1, min: 0.5, max: 30 },
  { key: 'tank', label: 'Carburant au départ', unit: 'L', step: 0.5, min: 1, max: 80 },
  { key: 'reserveMin', label: 'Réserve à l’arrivée', unit: 'min', step: 5, min: 0, max: 120 },
  { key: 'cruiseM', label: 'Hauteur de croisière', unit: 'm sol', step: 50, min: 50, max: 1500 },
];

export function normalizeMachine(m) {
  const out = { ...DEFAULT_MACHINE };
  for (const f of MACHINE_FIELDS) {
    const v = m && Number(m[f.key]);
    if (Number.isFinite(v) && v >= f.min && v <= f.max) out[f.key] = v;
  }
  return out;
}

const D2R = Math.PI / 180;
const R_KM = 6371;
const FT_PER_M = 1 / 0.3048;
const norm360 = (a) => ((a % 360) + 360) % 360;

export function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * D2R;
  const dLon = (b.lon - a.lon) * D2R;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Route vraie (°) de a vers b
export function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * D2R) * Math.cos(b.lat * D2R);
  const x = Math.cos(a.lat * D2R) * Math.sin(b.lat * D2R) - Math.sin(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.cos((b.lon - a.lon) * D2R);
  return norm360(Math.atan2(y, x) / D2R);
}

// Point à la fraction f du segment (suffisant pour des branches de quelques dizaines de km)
export const lerp = (a, b, f) => ({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f });

// Triangle des vitesses. course : route à suivre (°) ; tas : vitesse air ; wind : vitesse et direction
// D'OÙ vient le vent. Retour : vitesse sol, cap à tenir, correction de dérive, composantes.
export function windTriangle(course, tas, wSpeed, wFrom) {
  const d = (wFrom - course) * D2R;
  const cross = wSpeed * Math.sin(d); // > 0 : vent venant de la droite
  const head = wSpeed * Math.cos(d);  // > 0 : vent de face
  if (Math.abs(cross) >= tas) return { ok: false, gs: 0, heading: null, wca: null, head, cross };
  const wca = Math.asin(cross / tas);
  const gs = tas * Math.cos(wca) - head;
  return { ok: gs > 0, gs, heading: norm360(course + wca / D2R), wca: wca / D2R, head, cross };
}

// Le pire des vents candidats (vitesse sol la plus faible) pour une route donnée
export function worstWind(course, tas, winds) {
  let best = null;
  for (const w of winds || []) {
    if (!isNum(w.speed) || !isNum(w.dir)) continue;
    const tri = windTriangle(course, tas, w.speed, w.dir);
    const gs = tri.ok ? tri.gs : -1;
    if (!best || gs < best.gs) best = { w, tri, gs };
  }
  return best;
}

// Espaces aériens le long d'un segment, à l'altitude de croisière (ft au-dessus de la mer).
// marginFt : une zone interdite dont le plancher (ou le plafond) est à moins de cette marge au-dessus
// (ou en dessous) de l'altitude de croisière est signalée : on ne tient pas une altitude à 100 ft près.
export function airspaceAlong(zones, a, b, { altFt, groundFt = 0, qnh, profile = {}, stepKm = 0.2, marginKm = 0.5, marginFt = 300 } = {}) {
  const out = [];
  if (!Array.isArray(zones) || !zones.length) return out;
  const d = distanceKm(a, b);
  const n = Math.max(2, Math.ceil(d / stepKm) + 1);
  const mid = lerp(a, b, 0.5);
  const near = zones.filter((z) => z.b && z.g && bboxDistance(z, mid.lat, mid.lon) <= d / 2 + marginKm + 0.5);
  for (const z of near) {
    const { floor, ceil } = zoneBand(z, groundFt, qnh);
    const acc = access(z, profile);
    if (acc.level === ACCESS.FREE) continue;
    const inBand = altFt >= floor && altFt <= ceil;
    const justBelow = altFt < floor && floor - altFt < marginFt; // plancher à moins de marginFt au-dessus
    const justAbove = altFt > ceil && altFt - ceil < marginFt;   // plafond à moins de marginFt en dessous
    const close = inBand || justBelow || justAbove;
    let inside = false;
    let minKm = Infinity;
    for (let i = 0; i < n; i++) {
      const p = lerp(a, b, i / (n - 1));
      if (inZone(z, p.lat, p.lon)) { inside = true; break; }
      if (acc.level === ACCESS.NO && close) minKm = Math.min(minKm, edgeDistance(z, p.lat, p.lon).km);
    }
    if (inside && inBand) out.push({ z, acc, kind: 'traverse' });
    else if (inside && justBelow && acc.level === ACCESS.NO) out.push({ z, acc, kind: 'dessous', gapFt: floor - altFt });
    else if (inside && justAbove && acc.level === ACCESS.NO) out.push({ z, acc, kind: 'dessus', gapFt: altFt - ceil });
    else if (!inside && minKm <= marginKm) out.push({ z, acc, kind: 'frole', km: minKm });
  }
  return out;
}

// Aérodromes dont la branche s'approche trop (circuit de piste, parachutage), à la hauteur de croisière
export function airportsAlong(list, a, b, heightM, stepKm = 0.2) {
  const out = new Map();
  if (!Array.isArray(list) || !list.length) return [];
  const d = distanceKm(a, b);
  const n = Math.max(2, Math.ceil(d / stepKm) + 1);
  const mid = lerp(a, b, 0.5);
  const reach = d / 2 + APT.paraKm + 1;
  const near = list.filter((ap) => distanceKm(mid, { lat: ap.p[1], lon: ap.p[0] }) <= reach);
  if (!near.length) return [];
  for (let i = 0; i < n; i++) {
    const p = lerp(a, b, i / (n - 1));
    for (const x of airportsNear(near, p.lat, p.lon, heightM)) {
      const cur = out.get(x.ap);
      if (!cur || x.km < cur.km) out.set(x.ap, x);
    }
  }
  return [...out.values()].sort((x, y) => x.km - y.km);
}

// Valeur proche d'une limite : une décimale si l'arrondi la rendrait égale à la limite (« 25,3 » et non « 25 »)
const fv = (v, limit) => (Math.round(v) === Math.round(limit) && v !== limit ? v.toFixed(1).replace('.', ',') : String(Math.round(v)));

const fmtMin = (min) => {
  const m = Math.round(min);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};
export { fmtMin };

// Évaluation complète d'une route.
// points : [{ lat, lon, name }] (au moins 2) ; opts :
//   machine, depMs (départ, ms), isoAt(ms) → heure locale « AAAA-MM-JJTHH:00 », winds(lat, lon, iso, hM) → [{ speed, dir, src }],
//   sunriseMs, sunsetMs, nightMs, zones, zonesMissing, airports, airportsMissing, profile, groundFt, qnh, aloftLimit (km/h),
//   verdictAt(iso) → niveau 0..3 du terrain (ou null : pas de verdict à cette heure)
export function evaluateRoute(points, opts) {
  const M = normalizeMachine(opts.machine);
  const issues = [];
  const add = (level, text, leg = null) => issues.push({ level, text, leg });
  if (!Array.isArray(points) || points.length < 2) return { legs: [], issues: [], level: LEVEL.OK, totals: null };
  const home = points[0];
  const altFt = (opts.groundFt || 0) + M.cruiseM * FT_PER_M;
  const reserveL = (M.reserveMin / 60) * M.burn;
  let t = opts.depMs;
  let fuel = M.tank;
  let dist = 0;
  const legs = [];
  const windsAt = (p, ms) => (opts.winds ? opts.winds(p.lat, p.lon, opts.isoAt(ms), M.cruiseM) : []);
  const watch = airportsToWatch(opts.airports, home);

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const d = distanceKm(a, b);
    const course = bearing(a, b);
    const mid = lerp(a, b, 0.5);
    // Première estimation à la vitesse air, puis vent au milieu de la branche à l'heure estimée
    let cands = windsAt(mid, t + ((d / M.tas) / 2) * 3600e3);
    let ww = worstWind(course, M.tas, cands);
    if (ww && ww.gs > 0) {
      const c2 = windsAt(mid, t + ((d / ww.gs) / 2) * 3600e3);
      const w2 = worstWind(course, M.tas, c2);
      if (w2) { ww = w2; cands = c2; }
    }
    // Le vent le plus fort annoncé, quel que soit son sens : un fort vent de dos ne ralentit pas
    // cette branche, mais il secoue autant et il faudra le remonter au retour
    const strongest = (cands || []).filter((w) => isNum(w.speed) && isNum(w.dir)).reduce((m, w) => (!m || w.speed > m.speed ? w : m), null);
    const leg = { i, from: a, to: b, d, course, start: t, issues: [] };
    const legAdd = (level, text) => { leg.issues.push({ level, text }); add(level, text, i); };
    if (!ww) {
      leg.gs = M.tas;
      leg.heading = course;
      leg.wind = null;
      legAdd(LEVEL.CARE, `Branche ${i + 1} : vent inconnu à cette heure, calcul sans vent.`);
    } else {
      leg.wind = ww.w;
      leg.heading = ww.tri.heading;
      leg.wca = ww.tri.wca;
      leg.head = ww.tri.head;
      leg.gs = ww.gs;
      if (!ww.tri.ok || ww.gs < M.minGs) {
        legAdd(LEVEL.NO, `Branche ${i + 1} : vent ${Math.round(ww.w.speed)} km/h du ${cardinal(ww.w.dir)} (${ww.w.src}) — vitesse sol ${ww.gs > 0 ? Math.round(ww.gs) : 0} km/h : tu n'avancerais presque pas.`);
      }
      if (isNum(opts.aloftLimit) && strongest) {
        leg.windMax = strongest;
        if (strongest.speed > opts.aloftLimit) legAdd(LEVEL.NO, `Branche ${i + 1} : vent ${fv(strongest.speed, opts.aloftLimit)} km/h à ${M.cruiseM} m (${strongest.src}) · ta limite en l'air ${Math.round(opts.aloftLimit)}.`);
        else if (strongest.speed >= 0.8 * opts.aloftLimit) legAdd(LEVEL.CARE, `Branche ${i + 1} : vent ${Math.round(strongest.speed)} km/h à ${M.cruiseM} m (${strongest.src}), proche de ta limite en l'air (${Math.round(opts.aloftLimit)}).`);
      }
    }
    const gs = Math.max(leg.gs, 1);
    leg.min = (d / gs) * 60;
    leg.fuel = (leg.min / 60) * M.burn;
    t += leg.min * 60e3;
    fuel -= leg.fuel;
    dist += d;
    leg.end = t;
    leg.fuelLeft = fuel;

    // Espaces aériens sur la branche, à l'altitude de croisière
    leg.air = airspaceAlong(opts.zones, a, b, { altFt, groundFt: opts.groundFt || 0, qnh: opts.qnh, profile: opts.profile });
    for (const x of leg.air) {
      if (x.kind === 'traverse') legAdd(x.acc.level === ACCESS.NO ? LEVEL.NO : LEVEL.CARE, `Branche ${i + 1} : traverse ${nomZone(x.z.n)} — ${x.acc.short || x.acc.why}.`);
      else if (x.kind === 'dessous') legAdd(LEVEL.CARE, `Branche ${i + 1} : passe à moins de ${Math.max(10, Math.ceil(x.gapFt / 10) * 10)} ft sous ${nomZone(x.z.n)} (interdit pour toi au-dessus).`);
      else if (x.kind === 'dessus') legAdd(LEVEL.CARE, `Branche ${i + 1} : passe à moins de ${Math.max(10, Math.ceil(x.gapFt / 10) * 10)} ft au-dessus de ${nomZone(x.z.n)} (interdit pour toi en dessous) : marge trop faible.`);
      else legAdd(LEVEL.CARE, `Branche ${i + 1} : passe à ${Math.round(x.km * 1000 / 50) * 50} m de ${nomZone(x.z.n)} (interdit pour toi).`);
    }

    // Aérodromes : circuits de piste et parachutage
    leg.apts = airportsAlong(watch, a, b, M.cruiseM);
    for (const x of leg.apts) {
      const km = x.km < 0.2 ? 'à la verticale' : `à ${x.km.toFixed(1).replace('.', ',')} km`;
      legAdd(LEVEL.CARE, x.ap.sk
        ? `Branche ${i + 1} : passe ${km} de ${airportName(x.ap)}, terrain avec parachutage : passe au large (largages depuis plusieurs milliers de mètres).`
        : `Branche ${i + 1} : passe ${km} de l'aérodrome ${airportName(x.ap)} : sans radio, reste à l'écart de son circuit de piste.`);
    }

    // Demi-tour possible depuis le point b (retour direct au départ, avec le vent, réserve gardée)
    const isHome = distanceKm(b, home) < 0.3;
    if (!isHome) {
      const back = distanceKm(b, home);
      const cBack = bearing(b, home);
      const wb = worstWind(cBack, M.tas, windsAt(lerp(b, home, 0.5), t + ((back / M.tas) / 2) * 3600e3));
      const gsBack = wb ? wb.gs : M.tas;
      const fuelBack = gsBack > 0 ? ((back / gsBack) * M.burn) : Infinity;
      leg.backFuel = fuelBack;
      leg.backMin = gsBack > 0 ? (back / gsBack) * 60 : Infinity;
      if (fuel - fuelBack < reserveL) legAdd(LEVEL.NO, `Après le point ${i + 2}, le retour direct au départ ne garde plus la réserve (${fuelBack === Infinity ? 'vent trop fort au retour' : `il faudrait ${fuelBack.toFixed(1).replace('.', ',')} L`}).`);
    }
    legs.push(leg);
  }

  const totals = { dist, min: (t - opts.depMs) / 60000, fuel: M.tank - fuel, fuelLeft: fuel, reserveL, arrival: t, depart: opts.depMs };
  if (opts.zonesMissing) add(LEVEL.CARE, 'Zones aériennes non chargées : l\'espace aérien de cette route n\'est pas vérifié (carte OACI, SOFIA-Briefing).');
  if (opts.airportsMissing) add(LEVEL.CARE, 'Aérodromes non chargés : circuits de piste et terrains de parachutage non vérifiés sur cette route (carte OACI).');
  if (fuel < 0) add(LEVEL.NO, `Carburant insuffisant : il manque ${(-fuel).toFixed(1).replace('.', ',')} L.`);
  else if (fuel < reserveL) add(LEVEL.NO, `Réserve entamée : il resterait ${fuel.toFixed(1).replace('.', ',')} L à l'arrivée pour ${reserveL.toFixed(1).replace('.', ',')} L de réserve (${M.reserveMin} min).`);
  if (isNum(opts.nightMs) && t > opts.nightMs) add(LEVEL.NO, 'Arrivée après la fin du jour aéronautique : vol de nuit interdit en ULM.');
  else if (isNum(opts.sunsetMs) && t > opts.sunsetMs) add(LEVEL.CARE, 'Arrivée après le coucher du soleil : lumière faible, marge réduite.');
  if (isNum(opts.sunriseMs) && opts.depMs < opts.sunriseMs - 30 * 60e3) add(LEVEL.NO, 'Départ avant le début du jour aéronautique.');
  // Verdict météo du terrain sur les heures du vol
  if (opts.verdictAt) {
    let worst = -1;
    let at = null;
    let unknown = null;
    const seen = new Set();
    const check = (ms) => {
      const iso = opts.isoAt(ms);
      if (seen.has(iso)) return;
      seen.add(iso);
      const lv = opts.verdictAt(iso);
      if (!isNum(lv) || lv === 3) { if (unknown == null) unknown = ms; return; }
      if (lv > worst) { worst = lv; at = ms; }
    };
    for (let ms = opts.depMs; ms < t; ms += 3600e3) check(ms); // chaque heure touchée par le vol
    check(t);
    // L'heure pleine qui suit l'arrivée encadre la fin du vol (le temps de 11 h 20 est entre ceux de 11 h
    // et de 12 h, et les rafales de 12 h sont celles de l'heure écoulée) ; pas si elle tombe dans la nuit
    // aéronautique, jugée à part à la minute près
    const after = Math.ceil(t / 3600e3) * 3600e3;
    if (after > t && (!isNum(opts.nightMs) || after <= opts.nightMs)) check(after);
    const hh = (ms) => Number(opts.isoAt(ms).slice(11, 13));
    if (worst === 2) add(LEVEL.NO, `Verdict météo du terrain hors de tes limites pendant le vol (${hh(at)} h).`);
    else if (worst === 1) add(LEVEL.CARE, `Verdict météo du terrain « limite » pendant le vol (${hh(at)} h).`);
    if (unknown != null) add(LEVEL.CARE, `Pas de verdict météo du terrain pour une partie du vol (vers ${hh(unknown)} h) : prévision trop ancienne ou trop lointaine.`);
  }
  for (const leg of legs) leg.level = leg.issues.reduce((m, x) => Math.max(m, x.level), LEVEL.OK);
  const level = issues.reduce((m, x) => Math.max(m, x.level), LEVEL.OK);
  issues.sort((x, y) => y.level - x.level);
  return { legs, issues, level, totals, machine: M, altFt };
}

// Texte du briefing (à partager)
export function briefingText(points, ev, { title = 'Navigation', hhmm, speed = (v) => `${Math.round(v)} km/h` } = {}) {
  if (!ev || !ev.totals) return '';
  const M = ev.machine;
  const nf1 = (x) => x.toFixed(1).replace('.', ',');
  const p3 = (a) => String(Math.round(norm360(a))).padStart(3, '0');
  const lines = [];
  lines.push(`RUIZ SKY — ${title}`);
  lines.push(`Départ ${hhmm(ev.totals.depart)} · arrivée ${hhmm(ev.totals.arrival)} · ${nf1(ev.totals.dist)} km · ${fmtMin(ev.totals.min)}`);
  lines.push(`Machine : ${speed(M.tas)} air, ${nf1(M.burn)} L/h, ${nf1(M.tank)} L au départ, réserve ${M.reserveMin} min, croisière ${M.cruiseM} m sol`);
  lines.push('');
  ev.legs.forEach((l, k) => {
    const name = (p, j) => p.name || (j === 0 ? 'Départ' : `Point ${j + 1}`);
    const wind = l.wind ? `${l.wind.speed < 1 ? 'vent calme' : `vent ${speed(l.wind.speed)} ${windFrom(l.wind.dir, l.wind.speed)}`} (${l.wind.src})` : 'vent inconnu';
    lines.push(`${k + 1}. ${name(points[k], k)} → ${name(points[k + 1], k + 1)} : route ${p3(l.course)}°, cap ${l.heading == null ? '?' : `${p3(l.heading)}°`}, ${nf1(l.d)} km, ${wind}, vitesse sol ${speed(l.gs)}, ${fmtMin(l.min)}, ${nf1(l.fuel)} L`);
  });
  lines.push('');
  lines.push(`Carburant : ${nf1(ev.totals.fuel)} L consommés, ${nf1(Math.max(0, ev.totals.fuelLeft))} L restants (réserve ${nf1(ev.totals.reserveL)} L).`);
  if (ev.issues.length) {
    lines.push('');
    lines.push('Alertes :');
    for (const x of ev.issues) lines.push(`${x.level === LEVEL.NO ? '✕' : '!'} ${x.text}`);
  }
  lines.push('');
  lines.push('À vérifier avant de partir : NOTAM et zones temporaires (SOFIA-Briefing), météo officielle, carburant réel.');
  return lines.join('\n');
}

// Fichier GPX de la route (pour d'autres applis)
export function routeGpx(points, name = 'RUIZ SKY') {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const pts = points.map((p, i) => `    <rtept lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"><name>${esc(p.name || (i === 0 ? 'Départ' : `Point ${i + 1}`))}</name></rtept>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="RUIZ SKY" xmlns="http://www.topografix.com/GPX/1/1">\n  <rte>\n    <name>${esc(name)}</name>\n${pts}\n  </rte>\n</gpx>\n`;
}
