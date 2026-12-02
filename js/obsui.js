// RUIZ SKY — affichage des mesures réelles et du satellite (lot 3)
import { SAT } from './config.js';
import { fmtSpeed, speedLabel, cardinal } from './units.js';
import { windClass } from './wind.js';
import { arrow } from './ui.js';
import { isNum, esc } from './util.js';

function ageText(min) {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `il y a ${m} min`;
  return `il y a ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

function ratioText(r) {
  if (!isNum(r)) return '';
  const pct = Math.round((r - 1) * 100);
  return pct >= 0 ? `+${pct} %` : `${pct} %`;
}

export function buildObsList(compared, unit) {
  if (!compared.length) return '<li class="empty">Aucune mesure récente à moins de 60 km.</li>';
  return compared.slice(0, 8).map((s) => {
    const gust = isNum(s.gust) ? Math.max(s.gust, s.wind) : null;
    const cls = windClass(isNum(gust) ? gust : s.wind);
    const dir = isNum(s.dir) ? `du ${cardinal(s.dir)}` : 'direction variable';
    let cmp = '<span class="cmp na">pas de prévision à comparer</span>';
    if (s.nModels) {
      const r = Math.max(s.ratioW || 0, s.ratioG || 0);
      const over = r > 1.15;
      const parts = [`prévu ${fmtSpeed(s.fcW, unit)}${isNum(s.fcG) ? ` · raf. ${fmtSpeed(s.fcG, unit)}` : ''}`];
      if (r) parts.push(ratioText(r));
      cmp = `<span class="cmp${over ? ' over' : ''}">${parts.join(' · ')}</span>`;
    }
    return `<li class="obs"><span class="obsw w${cls}">${arrow(s.dir, s.wind)}<b>${fmtSpeed(s.wind, unit)}</b><i>${isNum(gust) ? fmtSpeed(gust, unit) : '—'}</i></span>`
      + `<span class="obst"><b>${esc(s.name)}</b><small>${s.src === 'METAR' ? 'METAR' : 'balise'} · ${Math.round(s.d)} km · ${esc(ageText(s.ageMin))} · ${dir}</small>${cmp}</span></li>`;
  }).join('');
}

export function obsSummary(recal, live, compared, unit) {
  if (recal) return { cls: 'warn', text: recal.text };
  const near = compared.filter((s) => s.nModels && s.d <= 25);
  if (!near.length) return { cls: '', text: compared.length ? 'Pas de station assez proche (25 km) pour corriger la prévision.' : 'Pas de mesure disponible pour l’instant.' };
  let txt = `Les mesures proches confirment la prévision (aucune ne dépasse de plus de 15 % le modèle le plus fort).`;
  if (live) txt += ` ${live.count > 1 ? 'Le plus fort mesuré près du terrain' : 'Près du terrain'} : ${live.name}, ${fmtSpeed(live.wind, unit)} ${speedLabel(unit)}${isNum(live.gust) ? `, rafales ${fmtSpeed(Math.max(live.gust, live.wind), unit)}` : ''}.`;
  return { cls: 'ok', text: txt };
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
