// RUIZ SKY — affichage des espaces aériens (lot 5) : bloc du terrain, bulles de la carte
import { AIR } from './config.js';
import { ACCESS, ACCESS_NAME, access, limitText, limitAmslFt, isSurface, inZone, heightText, typeShort, typeLong, className, dataAgeDays } from './airspace.js';
import { isNum, esc, shortDateTime, zonedIso } from './util.js';

const ACC_CLS = ['af', 'ac', 'an'];

export function zoneTitle(z) {
  const cls = className(z);
  const kind = typeShort(z);
  const parts = [kind];
  if (cls && !['R', 'D', 'P'].includes(kind)) parts.push(`classe ${cls}`);
  return parts.join(' · ');
}

const vert = (z, opt) => `${limitText(z.lo, opt)} → ${limitText(z.hi, opt)}`;

// Tranches au-dessus du terrain : du sol au plafond, avec ce qui s'y applique
export function buildAirSummary(an, profile) {
  if (!an) return '';
  const opt = { groundFt: an.groundFt, qnh: an.qnh };
  if (an.blocked.length) {
    const x = an.blocked[0];
    return `<p class="airbig an">✕ Ton terrain est dans <b>${esc(x.z.n)}</b> (${esc(zoneTitle(x.z))}, ${esc(vert(x.z, opt))}).</p>`
      + `<p class="airwhy">${esc(x.acc.why)}</p>`;
  }
  const rows = [];
  const firstFloor = an.here.length ? an.here[0].floor : null;
  const top = an.ceiling ? an.ceiling.floor : null;
  // Sol → premier plancher : rien de particulier (classe G)
  const freeTop = [firstFloor, top].filter(isNum).reduce((a, b) => Math.min(a, b), Infinity);
  if (Number.isFinite(freeTop)) {
    rows.push(`<li class="af"><b>Du sol à ${esc(heightText(freeTop))}</b> : espace libre (classe G).</li>`);
  } else {
    rows.push('<li class="af"><b>Du sol au FL 115</b> : aucune zone répertoriée au-dessus du terrain.</li>');
  }
  for (const x of an.here) {
    if (x.floor >= (top ?? Infinity) && x !== an.ceiling) continue; // au-dessus du plafond : sans objet
    const cls = ACC_CLS[x.acc.level];
    const from = isSurface(x.z.lo) ? 'Dès le sol' : `À partir de ${heightText(x.floor)}`;
    rows.push(`<li class="${cls}"><b>${esc(from)}</b> : ${esc(x.z.n)} · ${esc(zoneTitle(x.z))} · jusqu’à ${esc(limitText(x.z.hi, opt))}.`
      + `<small>${esc(x.acc.why)}</small></li>`);
    if (x === an.ceiling) break;
  }
  // Phrase de tête : jusqu'où c'est libre, puis ce qui est seulement « prudence », puis l'interdit
  const agl = (ft) => (ft - an.groundFt > 150 ? ` (≈ ${heightText(Math.max(0, ft - an.groundFt))} au-dessus du terrain)` : '');
  const careBelowCeiling = an.care && (!an.ceiling || an.care.floor < an.ceiling.floor);
  let head;
  if (careBelowCeiling && an.ceiling) {
    head = `Libre jusqu’à <b>${esc(heightText(an.care.floor))}</b>, puis prudence (${esc(zoneTitle(an.care.z))}) jusqu’à <b>${esc(heightText(an.ceiling.floor))}</b> : interdit au-dessus.`;
  } else if (an.ceiling) {
    head = `Reste sous <b>${esc(heightText(an.ceiling.floor))}</b> au-dessus de la mer${esc(agl(an.ceiling.floor))} : interdit au-dessus.`;
  } else if (careBelowCeiling) {
    head = `Libre jusqu’à <b>${esc(heightText(an.care.floor))}</b>, puis prudence (${esc(zoneTitle(an.care.z))}). Pas de zone interdite pour toi au-dessus du terrain sous le FL 115.`;
  } else {
    head = 'Pas de zone interdite pour toi au-dessus du terrain sous le FL 115.';
  }
  return `<p class="airbig">${head}</p><ul class="airbands">${rows.join('')}</ul>`;
}

export function buildAirNear(an) {
  if (!an) return '';
  if (!an.near.length) return `<li class="empty">Aucune autre zone basse à moins de ${AIR.radiusKm} km.</li>`;
  const opt = { groundFt: an.groundFt, qnh: an.qnh };
  return an.near.slice(0, 8).map((x) => {
    const km = x.km < 1 ? '< 1 km' : `${Math.round(x.km)} km`;
    return `<li class="${ACC_CLS[x.acc.level]}"><span class="airdot" aria-hidden="true"></span><span><b>${esc(x.z.n)}</b>`
      + `<small>${esc(km)} direction ${esc(x.card)} · ${esc(vert(x.z, opt))} · ${esc(zoneTitle(x.z))}</small>`
      + `<small class="acc">${esc(ACCESS_NAME[x.acc.level])} : ${esc(x.acc.why)}</small></span></li>`;
  }).join('');
}

export function airSourceText(data, tz, offset) {
  if (!data) return '';
  const t = Date.parse(data.sourceDate || data.generated || '');
  const when = Number.isFinite(t) ? shortDateTime(zonedIso(t, tz, offset)) : '?';
  const age = dataAgeDays(data);
  const old = isNum(age) && age > AIR.staleDays ? ` · ⚠ données de plus de ${Math.floor(age)} jours` : '';
  return `Zones : OpenAIP (importées des publications officielles), mises à jour le ${when}${old}. La carte OACI et l’AIP du SIA font foi.`;
}

// Bulle de la carte : toutes les zones au point touché, du bas vers le haut
export function airStackHtml(zones, lat, lon, profile, { groundFt = 0, qnh } = {}) {
  const list = [];
  for (const z of zones) {
    if (!z.g || !inZone(z, lat, lon)) continue;
    const floor = isSurface(z.lo) ? groundFt : limitAmslFt(z.lo, groundFt, qnh);
    list.push({ z, floor: isNum(floor) ? floor : 0, acc: access(z, profile) });
  }
  if (!list.length) return '<p class="ppair af">Aucune zone répertoriée ici sous le FL 115 (classe G).</p>';
  list.sort((a, b) => a.floor - b.floor);
  const opt = { groundFt, qnh };
  return `<ul class="ppair">${list.map((x) => `<li class="${ACC_CLS[x.acc.level]}"><b>${esc(x.z.n)}</b>`
    + `<small>${esc(zoneTitle(x.z))} · ${esc(vert(x.z, opt))}</small>`
    + `<small class="acc">${esc(ACCESS_NAME[x.acc.level])} : ${esc(x.acc.short || x.acc.why)}</small></li>`).join('')}</ul>`;
}

// Style des polygones de la carte selon l'accès
export function zoneStyle(level) {
  if (level === ACCESS.NO) return { color: '#d0021b', weight: 2, opacity: 0.9, fillColor: '#d0021b', fillOpacity: 0.1 };
  if (level === ACCESS.CARE) return { color: '#e67700', weight: 1.6, opacity: 0.9, dashArray: '7 5', fillColor: '#f59f00', fillOpacity: 0.05 };
  return { color: '#2f6fd6', weight: 1, opacity: 0.7, dashArray: '3 5', fillOpacity: 0.02 };
}

export { typeLong };
