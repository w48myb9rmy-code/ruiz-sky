// RUIZ SKY — affichage des mesures réelles et du satellite
import { SAT, OBS } from './config.js';
import { fmtSpeed, speedLabel, windFrom } from './units.js';
import { isNum, esc, ageText } from './util.js';
import { ton, flecheSvg } from './teintes.js';
import { chercher, placeTuile, PALETTES } from './tuiles.js';

function ratioText(r) {
  if (!isNum(r)) return '';
  const pct = Math.round((r - 1) * 100);
  return pct >= 0 ? `+${pct} %` : `${pct} %`;
}

export function buildObsList(compared, unit, limite) {
  if (!compared.length) return '<li class="empty">Aucune mesure récente à moins de 60 km.</li>';
  return compared.slice(0, 8).map((s) => {
    const gust = isNum(s.gust) ? Math.max(s.gust, s.wind) : null;
    const cls = ton(isNum(gust) ? gust : s.wind, limite);
    const dir = windFrom(s.dir, s.wind);
    let cmp = '<span class="cmp na">pas de prévision à comparer</span>';
    if (s.nModels) {
      const r = Math.max(s.ratioW || 0, s.ratioG || 0);
      const over = r > 1.15;
      const parts = [`prévu ${fmtSpeed(s.fcW, unit)}${isNum(s.fcG) ? ` · raf. ${fmtSpeed(s.fcG, unit)}` : ''}`];
      if (r) parts.push(ratioText(r));
      cmp = `<span class="cmp${over ? ' over' : ''}">${parts.join(' · ')}</span>`;
    }
    return `<li class="obs"><span class="obsw w${cls}">${flecheSvg(s.wind, s.dir, limite, { t: 20 })}<b>${fmtSpeed(s.wind, unit)}</b><i>${isNum(gust) ? fmtSpeed(gust, unit) : '—'}</i></span>`
      + `<span class="obst"><b>${esc(s.name)}</b><small>${s.src === 'METAR' ? 'METAR' : 'balise'} · ${Math.round(s.d)} km · ${esc(ageText(s.ageMin))} · ${dir}</small>${cmp}</span></li>`;
  }).join('');
}

// Résumé des mesures, en deux phrases au plus : ce qu'elles disent de la prévision, puis la plus forte près du terrain
export function obsSummary(recal, live, compared, unit) {
  if (recal) return { cls: 'warn', text: recal.text };
  const u = speedLabel(unit);
  const liveTxt = live ? ` ${live.count > 1 ? 'Au plus fort près du terrain' : 'Près du terrain'} : ${live.name}, ${fmtSpeed(live.wind, unit)} ${u}${isNum(live.gust) ? `, rafales ${fmtSpeed(Math.max(live.gust, live.wind), unit)}` : ''}.` : '';
  // Au-delà de 25 km, une mesure plus forte que prévu ne corrige pas la prévision du terrain : elle est seulement dite
  const loin = compared.filter((s) => s.d > OBS.recalRadiusKm && s.nModels && Math.max(s.ratioW || 0, s.ratioG || 0) > OBS.ratioTrigger)[0];
  const parRafales = loin && (loin.ratioG || 0) >= (loin.ratioW || 0);
  const loinTxt = loin ? ` Plus loin, ${loin.name} mesure plus que prévu : ${parRafales ? 'rafales ' : ''}${fmtSpeed(parRafales ? loin.gust : loin.wind, unit)} au lieu de ${fmtSpeed(parRafales ? loin.fcG : loin.fcW, unit)}.` : '';
  const close = compared.filter((s) => s.d <= OBS.recalRadiusKm);
  if (!close.length) return { cls: '', text: compared.length ? `Pas de station assez proche (25 km) pour corriger la prévision.${loinTxt}` : 'Pas de mesure disponible pour l’instant.' };
  // Stations proches, mais aucune prévision à la même heure (prévision gardée trop ancienne, ou prévision
  // au point des stations non reçue) : on le dit, plutôt que « pas de station assez proche »
  if (!close.some((s) => s.nModels)) return { cls: '', text: `Mesures proches reçues, sans prévision de la même heure à leur comparer.${liveTxt}` };
  return { cls: 'ok', text: `Les plus proches confirment la prévision.${liveTxt}${loinTxt}` };
}

// ------------------------------------------------------------------ les mesures autour du terrain
// Le terrain au centre, le nord en haut. L'échelle des distances est une racine carrée : ce qui est proche, et compte
// le plus, prend de la place ; 60 km tiennent quand même sur l'écran.
const RAYON_KM = OBS.radiusKm;
export const radarRayon = (W) => Math.round(Math.min(W * 0.38, 190));
export function radarPoint(d, cap, R) {
  const r = Math.sqrt(Math.max(0, d) / RAYON_KM) * R;
  return [r * Math.sin((cap * Math.PI) / 180), -r * Math.cos((cap * Math.PI) / 180)];
}
const capVers = (a, b) => (Math.atan2((b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI;

// Nom court d'une station : « Marennes – port » → « Marennes », sauf si deux stations finiraient pareilles
export function nomsCourts(stations) {
  const court = stations.map((s) => s.name.split(/\s*[–—]\s*|\s+-\s+|\s*\(/)[0].trim() || s.name);
  return court.map((c, i) => { const n = c.length < 3 || court.indexOf(c) !== court.lastIndexOf(c) ? stations[i].name : c; return n.length > 18 ? `${n.slice(0, 17).trim()}…` : n; });
}

// Place de chaque étiquette : à sa vraie position, puis écartée de ses voisines de ce qu'il faut pour rester lisible
export function radarPlaces(stations, loc, W, H, R, unit) {
  const cx = W / 2;
  const cy = H / 2;
  const courts = nomsCourts(stations);
  const L = stations.map((s, i) => {
    const [dx, dy] = radarPoint(s.d, capVers(loc, s), R);
    const gust = isNum(s.gust) ? Math.max(s.gust, s.wind) : null;
    const v = fmtSpeed(s.wind, unit);
    const g = gust == null ? '' : fmtSpeed(gust, unit);
    const lp = Math.max(50, 36 + v.length * 8.6 + (g ? 4 + g.length * 7 : 0));
    const nom = courts[i];
    const ln = nom.length * 6.7 + 7;
    const x0 = cx + dx;
    // Le nom vers l'extérieur s'il tient, sinon de l'autre côté
    let g0 = dx < 0;
    const tient = (gauche, x) => (gauche ? x - lp / 2 - ln >= 6 : x + lp / 2 + ln <= W - 6);
    if (!tient(g0, x0) && tient(!g0, x0)) g0 = !g0;
    const x = Math.min(W - 8 - lp / 2 - (g0 ? 0 : ln), Math.max(8 + lp / 2 + (g0 ? ln : 0), x0));
    return { s, v, g, nom, gauche: g0, lp, ln, x0, y0: cy + dy, x, y: cy + dy };
  });
  const boite = (q) => [q.x - q.lp / 2 - (q.gauche ? q.ln : 0) - 2, q.x + q.lp / 2 + (q.gauche ? 0 : q.ln) + 2];
  for (let t = 0; t < 60; t++) {
    let bouge = false;
    for (let i = 0; i < L.length; i++) {
      for (let j = i + 1; j < L.length; j++) {
        const [a0, a1] = boite(L[i]);
        const [b0, b1] = boite(L[j]);
        if (a1 <= b0 || b1 <= a0) continue;
        const e = 29 - Math.abs(L[i].y - L[j].y);
        if (e <= 0.1) continue;
        const sens = L[i].y < L[j].y || (L[i].y === L[j].y && i < j) ? 1 : -1;
        L[i].y -= (sens * e) / 2;
        L[j].y += (sens * e) / 2;
        bouge = true;
      }
      // Le terrain, au centre, reste visible
      const [a0, a1] = boite(L[i]);
      const e = 27 - Math.abs(L[i].y - cy);
      if (a0 < cx + 11 && a1 > cx - 11 && e > 0.1) { L[i].y += L[i].y0 < cy ? -e : e; bouge = true; }
      L[i].y = Math.min(H - 14, Math.max(14, L[i].y));
    }
    if (!bouge) break;
  }
  return L;
}

// Les distances des cercles s'écrivent le long du rayon le plus libre : vers l'est, sauf si une mesure y est posée
export function rayonLibre(L, W, H, R) {
  const B = L.map((q) => [q.x - q.lp / 2 - (q.gauche ? q.ln : 0) - 3, q.y - 14, q.x + q.lp / 2 + (q.gauche ? 0 : q.ln) + 3, q.y + 14]);
  const gene = (a) => [10, 25, 50].filter((km) => {
    const [dx, dy] = radarPoint(km, a, R);
    const [x, y, w] = [W / 2 + dx, H / 2 + dy, km === 50 ? 22 : 11];
    return B.some(([e, f, g, i]) => x - w < g && x + w > e && y - 8 < i && y + 8 > f);
  }).length;
  return [90, 120, 60, 150, 180, 210, 240, 270, 300, 330, 0, 30].map((a) => [gene(a), a]).reduce((p, q) => (q[0] < p[0] ? q : p))[1];
}

export function radarHtml({ stations, loc, W, unit, limite }) {
  const R = radarRayon(W);
  const H = R * 2 + 24;
  const cx = W / 2;
  const cy = H / 2;
  const L = radarPlaces(stations.slice(0, 8), loc, W, H, R, unit);
  const rk = (km) => radarPoint(km, 90, R)[0];
  const f = (v) => Math.round(v * 10) / 10;
  const libre = rayonLibre(L, W, H, R);
  return `<canvas id="radarFond" width="${W * 2}" height="${H * 2}" style="width:${W}px;height:${H}px" aria-hidden="true"></canvas>`
    + `<svg class="anneaux" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${[10, 25, 50].map((km) => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(rk(km))}"/>`).join('')}`
    + `${L.map((q) => (Math.abs(q.y - q.y0) > 15 || Math.abs(q.x - q.x0) > q.lp / 2 + 3 ? `<path d="M${f(q.x0)} ${f(q.y0)}L${f(q.x)} ${f(q.y)}"/><circle class="pt" cx="${f(q.x0)}" cy="${f(q.y0)}" r="2.6"/>` : '')).join('')}</svg>`
    + [10, 25, 50].map((km) => { const [dx, dy] = radarPoint(km, libre, R); return `<span class="an" style="left:${f(cx + dx)}px;top:${f(cy + dy)}px">${km}${km === 50 ? ' km' : ''}</span>`; }).join('')
    + '<span class="moi" style="left:50%;top:50%"></span>'
    + L.map((q, i) => {
      const s = q.s;
      const over = s.nModels && Math.max(s.ratioW || 0, s.ratioG || 0) > OBS.ratioTrigger;
      return `<button type="button" class="sta${over ? ' plusfort' : ''}" data-x="o|${i}" style="left:${f(q.x)}px;top:${f(q.y)}px" aria-label="${esc(`${s.name}, ${fmtSpeed(s.wind, unit)} ${speedLabel(unit)}${q.g ? `, rafales ${q.g}` : ''}, ${windFrom(s.dir, s.wind)}, ${ageText(s.ageMin)}`)}">${flecheSvg(s.wind, s.dir, limite, { t: 21, rond: true })}<b>${q.v}</b>${q.g ? `<small>${q.g}</small>` : ''}</button>`
        + `<span class="stan${q.gauche ? ' g' : ''}" aria-hidden="true" style="left:${f(q.gauche ? q.x - q.lp / 2 - 5 : q.x + q.lp / 2 + 5)}px;top:${f(q.y)}px">${esc(q.nom)}</span>`;
    }).join('');
}

// Terre et mer sous les mesures, d'après les tuiles de l'IGN : même centre, même échelle resserrée au loin.
// Sans réseau (ou hors de France), le disque reste uni.
export async function peindreRadar(cv, loc, W, H, theme) {
  const P = PALETTES[theme] || PALETTES.jour;
  const R = radarRayon(W);
  const z = 8;
  const [X, Y] = placeTuile(loc.lat, loc.lon, z);
  const kt = (40075.017 * Math.cos((loc.lat * Math.PI) / 180)) / 2 ** z; // km par tuile
  const d = RAYON_KM / kt;
  const T = [];
  for (let a = Math.floor(X - d); a <= Math.floor(X + d); a++) for (let b = Math.floor(Y - d); b <= Math.floor(Y + d); b++) T.push(chercher(z, a, b, (n) => n === 'hydro_surf').then((t) => ({ a, b, t })));
  const L = (await Promise.all(T.map((q) => q.catch(() => null)))).filter((q) => q && q.t);
  const c = cv.getContext('2d');
  const k = cv.width / W;
  c.setTransform(k, 0, 0, k, (W / 2) * k, (H / 2) * k);
  c.clearRect(-W, -H, 2 * W, 2 * H);
  c.beginPath();
  c.arc(0, 0, R, 0, 7);
  c.save();
  c.clip();
  c.fillStyle = L.length ? P.radar : P.vide;
  c.fillRect(-W, -H, 2 * W, 2 * H);
  c.fillStyle = P.eau;
  for (const { a, b, t } of L) {
    const objets = (t.couches.hydro_surf || { objets: [] }).objets.filter((o) => o.type === 3);
    const pt = (x, y) => { const u = (a + x / 4096 - X) * kt; const v = (b + y / 4096 - Y) * kt; const r = Math.hypot(u, v) || 1e-6; const f = (Math.sqrt(r / RAYON_KM) * R) / r; return [u * f, v * f]; };
    c.beginPath();
    for (const o of objets) {
      let px = 0;
      let py = 0;
      t.trace(o.g, (x, y) => { px = x; py = y; c.moveTo(...pt(x, y)); }, (x, y) => {
        // Un long bord droit devient une courbe à cette échelle : il est découpé tous les 1,5 km
        const n = Math.max(1, Math.ceil((Math.hypot(x - px, y - py) / 4096) * kt / 1.5));
        for (let i = 1; i <= n; i++) c.lineTo(...pt(px + ((x - px) * i) / n, py + ((y - py) * i) / n));
        px = x;
        py = y;
      }, () => c.closePath());
    }
    c.fill();
  }
  c.restore();
}

// Image satellite WMS centrée sur le lieu
export function satUrl(layerId, loc, time) {
  const la = +loc.lat;
  const lo = +loc.lon;
  const p = new URLSearchParams({
    service: 'WMS', request: 'GetMap', version: '1.3.0',
    layers: `${layerId},backgrounds:ne_10m_coastline,backgrounds:ne_boundary_lines_land`,
    styles: '', crs: 'EPSG:4326',
    bbox: [la - SAT.halfLat, lo - SAT.halfLon, la + SAT.halfLat, lo + SAT.halfLon].map((x) => x.toFixed(3)).join(','),
    width: String(SAT.size), height: String(SAT.size), format: 'image/jpeg',
  });
  if (time) p.set('time', time);
  return `${SAT.wms}?${p}`;
}

// Heure de la dernière image disponible pour une couche (petit fichier de description)
export async function satLatestTime(layer) {
  const url = `https://view.eumetsat.int/geoserver/${layer.caps}/ows?service=WMS&request=GetCapabilities&version=1.3.0`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    const t = await r.text();
    const m = t.match(/<Dimension[^>]*name="time"[^>]*default="([^"]+)"/) || t.match(/default="(\d{4}-\d{2}-\d{2}T[^"]+)"/);
    return m ? m[1] : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function buildSatTabs(current) {
  return SAT.layers.map((l) => `<button type="button" role="tab" aria-selected="${l.id === current}" data-sat="${l.id}">${esc(l.label)}</button>`).join('');
}
