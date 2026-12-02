// RUIZ SKY — mode vol (lot 7)
// Fonctions sans affichage (testées hors navigateur) : lissage GPS, vitesse et route, alertes d'espace
// aérien à la position et à l'altitude courantes, retour au terrain (temps, carburant), fin du jour
// aéronautique, résumé et fichier GPX du vol.
import { isNum } from './util.js';
import { cardinal } from './units.js';
import { ACCESS, access, inZone, edgeDistance, zoneBand, bboxDistance, airportsNear, airportName } from './airspace.js';
import { distanceKm, bearing, worstWind } from './nav.js';

export const ALERT = { NONE: 0, WARN: 1, ALARM: 2 };
const FT_PER_M = 1 / 0.3048;

export const FLIGHT = {
  warnKm: 1.0,        // zone interdite à moins de 1 km : avertissement
  alarmKm: 0.3,       // à moins de 300 m : alarme
  warnBelowFt: 200,   // plancher interdit à moins de 200 ft au-dessus : avertissement
  warnAboveFt: 200,   // plafond d'une zone interdite à moins de 200 ft en dessous : avertissement
  altBadM: 25,        // précision verticale au-delà : altitude trop incertaine pour caler le départ
  aptScanKm: 8,       // aérodromes examinés autour de la position
  gpsBadM: 50,        // précision horizontale au-delà : GPS imprécis
  gpsStaleS: 10,      // pas de position depuis : GPS perdu
  sunsetWarnMin: 20,  // marge avant la fin du jour aéronautique, temps de retour compris
  zoneScanKm: 6,      // zones examinées autour de la position
};

// Vitesse (km/h) et route (°) entre deux positions horodatées
export function motion(prev, cur) {
  if (!prev || !cur) return null;
  const dt = (cur.t - prev.t) / 1000;
  if (!(dt > 0.5)) return null;
  const d = distanceKm(prev, cur);
  return { speed: (d / dt) * 3600, track: d > 0.003 ? bearing(prev, cur) : null, dt };
}

// Lissage exponentiel d'une vitesse (km/h) ; route lissée par composantes
export function smooth(prev, next, a = 0.35) {
  if (!isNum(prev)) return next;
  if (!isNum(next)) return prev;
  return prev + a * (next - prev);
}
export function smoothAngle(prev, next, a = 0.35) {
  if (!isNum(prev)) return next;
  if (!isNum(next)) return prev;
  const r = Math.PI / 180;
  const x = (1 - a) * Math.cos(prev * r) + a * Math.cos(next * r);
  const y = (1 - a) * Math.sin(prev * r) + a * Math.sin(next * r);
  let d = Math.atan2(y, x) / r;
  if (d < 0) d += 360;
  return d;
}

// Zones à surveiller autour d'une position (pré-filtre, à refaire de temps en temps)
export function zonesAround(zones, pos, km = FLIGHT.zoneScanKm) {
  if (!Array.isArray(zones)) return [];
  return zones.filter((z) => z.b && z.g && bboxDistance(z, pos.lat, pos.lon) <= km);
}

// Alertes d'espace aérien à la position et à l'altitude courantes (ft au-dessus de la mer)
// Retour : { level, items: [{ level, text, z }], ceiling: { ft, z } | null }
export function airspaceAlerts(zones, pos, altFt, { profile = {}, qnh, groundFt = 0 } = {}) {
  const items = [];
  let ceiling = null;
  for (const z of zones) {
    const acc = access(z, profile);
    if (acc.level === ACCESS.CARE && z.t === 2) {
      // Zone dangereuse (tirs, largages…) : avertissement si l'on y est, à son altitude
      const b = zoneBand(z, groundFt, qnh);
      if (altFt <= b.ceil && (b.surface || altFt >= b.floor) && inZone(z, pos.lat, pos.lon)) {
        items.push({ level: ALERT.WARN, z, text: `Dans la zone dangereuse ${z.n} : activité possible (tirs, largages). Sors-en si elle est active.` });
      }
      continue;
    }
    if (acc.level !== ACCESS.NO) continue;
    const band = zoneBand(z, groundFt, qnh);
    const floor = band.surface ? -Infinity : band.floor; // zone au sol : jamais « en dessous »
    const ceil = band.ceil;
    const inside = inZone(z, pos.lat, pos.lon);
    const inBand = altFt >= floor && altFt <= ceil;
    const below = floor !== -Infinity && altFt < floor;
    const nearBelow = below && floor - altFt < FLIGHT.warnBelowFt;            // la zone commence juste au-dessus
    const nearAbove = altFt > ceil && altFt - ceil < FLIGHT.warnAboveFt;      // la zone finit juste en dessous
    const r10 = (ft) => Math.round(ft / 10) * 10;
    if (inside && below && (!ceiling || floor < ceiling.ft)) ceiling = { ft: floor, z };
    if (inside && inBand) {
      items.push({ level: ALERT.ALARM, z, text: `Tu es dans ${z.n} (${acc.short || 'interdit pour toi'}) : sors-en.` });
    } else if (inside && nearBelow) {
      items.push({ level: ALERT.WARN, z, text: `${z.n} juste au-dessus : plancher à ${r10(floor)} ft, tu es à ${r10(altFt)} ft. Descends.` });
    } else if (inside && nearAbove) {
      items.push({ level: ALERT.WARN, z, text: `${z.n} juste en dessous : son plafond est à ${r10(ceil)} ft, tu es à ${r10(altFt)} ft. Ne descends pas.` });
    } else if (!inside && (inBand || nearBelow || nearAbove)) {
      const e = edgeDistance(z, pos.lat, pos.lon);
      if (e.km <= FLIGHT.alarmKm) items.push({ level: ALERT.ALARM, z, text: `${z.n} à ${Math.round(e.km * 1000 / 10) * 10} m, direction ${cardinal(e.dir)} : fais demi-tour.` });
      else if (e.km <= FLIGHT.warnKm) items.push({ level: ALERT.WARN, z, text: `${z.n} à ${Math.round(e.km * 1000 / 50) * 50} m, direction ${cardinal(e.dir)}.` });
    }
  }
  items.sort((a, b) => b.level - a.level);
  return { level: items.length ? items[0].level : ALERT.NONE, items, ceiling };
}

// Aérodromes trop proches (circuit de piste, parachutage), à la hauteur sol courante (m)
// list : aérodromes à surveiller (airportsToWatch). Retour : [{ level, text, ap }]
export function airportAlerts(list, pos, heightM) {
  return airportsNear(list, pos.lat, pos.lon, heightM).slice(0, 2).map((x) => {
    const where = x.km < 0.2 ? 'à ta verticale' : `à ${x.km.toFixed(1).replace('.', ',')} km, direction ${cardinal(x.dir)}`;
    return {
      level: ALERT.WARN,
      ap: x.ap,
      text: x.ap.sk
        ? `Parachutage à ${airportName(x.ap)}, ${where} : éloigne-toi.`
        : `Aérodrome ${airportName(x.ap)} ${where} : reste à l'écart de son circuit de piste.`,
    };
  });
}

// Retour au terrain : distance, route, temps et carburant avec le pire vent connu
export function returnHome(pos, home, { tas = 40, burn = 4, winds = [] } = {}) {
  const d = distanceKm(pos, home);
  const course = bearing(pos, home);
  if (d < 0.05) return { d, course, min: 0, fuel: 0, gs: null };
  const ww = worstWind(course, tas, winds);
  const gs = ww ? ww.gs : tas;
  if (!(gs > 0)) return { d, course, min: Infinity, fuel: Infinity, gs: 0, wind: ww && ww.w };
  const min = (d / gs) * 60;
  // noWind : aucun vent connu à cette heure (prévision absente ou trop ancienne), calcul sans vent
  return { d, course, min, fuel: (min / 60) * burn, gs, wind: ww && ww.w, noWind: !ww };
}

// Carburant restant estimé (L) d'après le temps moteur
export function fuelLeft(machine, elapsedMin) {
  return machine.tank - (machine.burn * elapsedMin) / 60;
}

// Alertes de vol hors espace aérien : carburant, nuit, GPS
//  nightUnknown : en vol, heure de fin du jour aéronautique inconnue (prévision absente pour aujourd'hui)
export function flightAlerts({ fuel, reserveL, back, nowMs, nightMs, gps, nightUnknown = false }) {
  const items = [];
  if (gps && gps.stale) items.push({ level: ALERT.ALARM, text: 'Position GPS perdue : les alertes ne fonctionnent plus.' });
  else if (gps && gps.bad) items.push({ level: ALERT.WARN, text: `GPS imprécis (± ${Math.round(gps.acc)} m).` });
  if (isNum(fuel) && back && (isNum(back.fuel) || back.fuel === Infinity)) {
    const margin = fuel - back.fuel - reserveL;
    if (!Number.isFinite(back.fuel)) items.push({ level: ALERT.ALARM, text: 'Vent trop fort pour revenir au terrain : pose-toi en sécurité.' });
    else if (margin < 0) items.push({ level: ALERT.ALARM, text: `Carburant : rentre maintenant (retour ${Math.round(back.min)} min, réserve entamée).` });
    else if (margin < reserveL * 0.5) items.push({ level: ALERT.WARN, text: `Carburant : pense au retour (${Math.round(back.min)} min de retour).` });
  }
  if (isNum(nightMs) && isNum(nowMs)) {
    // Sans terrain de retour connu (ou retour impossible), la fin du jour compte quand même
    const backMin = back && Number.isFinite(back.min) ? back.min : 0;
    const left = (nightMs - nowMs) / 60000 - backMin;
    if (left < 0) items.push({ level: ALERT.ALARM, text: 'Fin du jour aéronautique : rentre et pose-toi.' });
    else if (left < FLIGHT.sunsetWarnMin) items.push({ level: ALERT.WARN, text: `Fin du jour aéronautique dans ${Math.round((nightMs - nowMs) / 60000)} min${backMin ? ` (retour ${Math.round(backMin)} min)` : ''}.` });
  } else if (nightUnknown) {
    items.push({ level: ALERT.WARN, text: 'Heure de fin du jour inconnue (prévision trop ancienne) : surveille le coucher du soleil.' });
  }
  items.sort((a, b) => b.level - a.level);
  return items;
}

// Ajoute un point à la trace si l'on a bougé ou après un délai
export function shouldRecord(last, p, { minM = 8, maxS = 5 } = {}) {
  if (!last) return true;
  if ((p.t - last.t) / 1000 >= maxS) return true;
  return distanceKm(last, p) * 1000 >= minM;
}

export function trackSummary(track) {
  if (!track || track.length < 2) return { dist: 0, min: 0, maxAlt: null, maxSpeed: null };
  let dist = 0;
  let maxAlt = null;
  let maxSpeed = null;
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1];
    const b = track[i];
    dist += distanceKm(a, b);
    const m = motion(a, b);
    if (m && m.dt >= 2 && m.speed < 200) maxSpeed = maxSpeed == null ? m.speed : Math.max(maxSpeed, m.speed);
  }
  for (const p of track) if (isNum(p.alt)) maxAlt = maxAlt == null ? p.alt : Math.max(maxAlt, p.alt);
  return { dist, min: (track[track.length - 1].t - track[0].t) / 60000, maxAlt, maxSpeed };
}

export function trackGpx(track, name = 'Vol RUIZ SKY') {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const pts = track.map((p) => `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${isNum(p.alt) ? `<ele>${p.alt.toFixed(1)}</ele>` : ''}<time>${new Date(p.t).toISOString()}</time></trkpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="RUIZ SKY" xmlns="http://www.topografix.com/GPX/1/1">\n  <trk>\n    <name>${esc(name)}</name>\n    <trkseg>\n${pts}\n    </trkseg>\n  </trk>\n</gpx>\n`;
}

export const mToFt = (m) => m * FT_PER_M;
