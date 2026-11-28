// RUIZ SKY — thermiques estimés
// Aucun modèle d'Open-Meteo ne donne directement la force des thermiques sur la France
// (ni hauteur de couche limite, ni flux de chaleur pour AROME et ARPEGE). On l'estime donc,
// comme les outils de vol libre, à partir de ce que chaque modèle donne :
//  1. le plafond : une bulle d'air partie du sol (température à 2 m + TRIGGER) monte en se
//     refroidissant de 9,8 °C par km ; les thermiques s'arrêtent là où elle devient plus froide
//     que l'air autour (couche stable, inversion), ou à la base des cumulus si l'air condense avant ;
//  2. la force : vitesse convective de Deardorff, W* = (g / T × flux de chaleur × plafond)^(1/3),
//     le flux venant du soleil reçu au sol (HEAT_SHARE de ce rayonnement chauffe l'air).
// C'est une estimation, à confronter au terrain : elle se trompe surtout près de la mer
// (brise, sol humide) et sous un ciel qui change vite.
import { condensationHeight } from './wind.js';
import { isNum } from './util.js';

export const DRY_LAPSE = 0.0098; // °C par mètre (adiabatique sèche)
export const TRIGGER = 0.5; // °C de surchauffe de la bulle au départ
export const HEAT_SHARE = 0.25; // part du rayonnement solaire qui réchauffe l'air
export const RHO_CP = 1206; // J/(m³·K) : masse volumique × chaleur massique de l'air
export const MIN_SUN = 20; // W/m² : en dessous, pas de chauffage du sol (nuit, aube)
// Classes affichées (m/s) : 0 calme, 1 faibles, 2 modérés, 3 forts
export const TH_STEPS = [0.6, 1.2, 2.0];
export const TH_NAMES = ['calmes', 'faibles', 'modérés', 'forts'];

// Plafond des thermiques secs (m sol) d'après le profil de température.
// levels : [{ h: m sol, t: °C }] (dont h = 2 pour la température à 2 m).
// Renvoie { top, capped } — capped : le profil s'arrête avant que la bulle ne soit stoppée.
export function dryThermalTop(levels, t2) {
  const L = (levels || []).filter((l) => isNum(l.t) && isNum(l.h)).sort((a, b) => a.h - b.h);
  if (!isNum(t2) || L.length < 3 || L[L.length - 1].h < 500) return null; // profil trop court
  const t0 = t2 + TRIGGER;
  const parcel = (h) => t0 - DRY_LAPSE * (h - 2);
  let prevH = 2;
  let prevD = TRIGGER; // à 2 m, la bulle a TRIGGER °C d'avance
  for (const l of L) {
    if (l.h <= 2) continue;
    const d = parcel(l.h) - l.t;
    if (d <= 0) {
      const f = prevD / (prevD - d);
      return { top: prevH + f * (l.h - prevH), capped: false };
    }
    prevH = l.h;
    prevD = d;
  }
  return { top: prevH, capped: true };
}

// Vitesse convective W* (m/s) : ordre de grandeur de la vitesse verticale des thermiques
export function wStar(swr, top, t2) {
  if (!isNum(swr) || !isNum(top) || !isNum(t2)) return null;
  if (swr < MIN_SUN || top < 50) return 0;
  const flux = (HEAT_SHARE * swr) / RHO_CP; // K·m/s
  return Math.cbrt((9.81 / (t2 + 273.15)) * flux * top);
}

export function thermalClass(w) {
  if (!isNum(w)) return null;
  let c = 0;
  while (c < TH_STEPS.length && w >= TH_STEPS[c]) c++;
  return c;
}

// Thermiques d'un modèle à une heure : { w, top, cu, capped, cls } ou null
//  top : plafond utile (m sol) ; cu : base des cumulus quand les thermiques l'atteignent
export function thermalAt(md, k) {
  if (!md || k == null || !md.swr) return null;
  const t2 = md.t2[k];
  const swr = md.swr[k];
  const dry = dryThermalTop(md.temps && md.temps[k], t2);
  if (!dry || !isNum(swr)) return null;
  const base = condensationHeight(t2, md.td2[k]);
  const cu = isNum(base) && base < dry.top && swr >= MIN_SUN ? base : null;
  const top = cu != null ? cu : dry.top;
  const w = wStar(swr, top, t2);
  return { w, top, cu, capped: dry.capped && cu == null, cls: thermalClass(w) };
}
