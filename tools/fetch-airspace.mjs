// RUIZ SKY — espaces aériens et aérodromes de France pour l'appli.
// Source : OpenAIP (export quotidien, licence CC BY-NC 4.0), importé des publications officielles.
// Exécuté chaque jour par GitHub Actions ; résultat publié sur la branche data-airspace.
// Le fichier produit est compact : polygones simplifiés (≈ 20 m), coordonnées à 5 décimales.
import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = process.argv[2] || 'out';
mkdirSync(OUT, { recursive: true });
const BASE = 'https://storage.openaip.net/openaip-system-exports/';
const UA = { 'User-Agent': 'ruiz-sky (github.com/w48myb9rmy-code/ruiz-sky)' };
const status = { generated: new Date().toISOString(), errors: [] };

// Types OpenAIP gardés (les autres ne contraignent pas un paramoteur : FIR, secteurs d'information, routes…)
const KEEP_TYPES = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 14, 17, 18, 19, 20, 21, 23, 24, 25, 26, 28, 29, 30, 31, 32, 34, 36]);
const FT_PER_M = 1 / 0.3048;

// Plancher exprimé en pieds (approximation prudente : FL en pieds pression, m convertis)
function floorFt(l) {
  if (!l || typeof l.value !== 'number') return 0;
  if (l.unit === 6) return l.value * 100;
  if (l.unit === 0) return l.value * FT_PER_M;
  return l.value;
}

// Simplification Douglas-Peucker (tolérance en degrés, latitude corrigée)
function simplify(pts, tol) {
  if (pts.length <= 4) return pts;
  const cos = Math.cos((pts[0][1] * Math.PI) / 180);
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0] * cos, ay = pts[a][1];
    const bx = pts[b][0] * cos, by = pts[b][1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] * cos, py = pts[i][1];
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px, ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > best) { best = d; bi = i; }
    }
    if (bi >= 0 && best > tol * tol) {
      keep[bi] = 1;
      stack.push([a, bi], [bi, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const r5 = (x) => Math.round(x * 1e5) / 1e5;

function hoursText(h) {
  const oh = h && h.operatingHours;
  if (!Array.isArray(oh) || !oh.length) return null;
  const h24 = oh.length === 7 && oh.every((o) => o.startTime === '00:00' && o.endTime === '00:00' && !o.byNotam && !o.sunrise && !o.sunset);
  if (h24) return 'H24';
  const DAYS = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
  return oh.map((o) => `${DAYS[o.dayOfWeek] || o.dayOfWeek} ${o.sunrise ? 'lever' : o.startTime}–${o.sunset ? 'coucher' : o.endTime}${o.byNotam ? ' (NOTAM)' : ''}`).join(', ');
}

async function get(name) {
  const r = await fetch(BASE + name, { headers: UA });
  if (!r.ok) throw new Error(`${name} : HTTP ${r.status}`);
  return { json: await r.json(), date: r.headers.get('last-modified') };
}

// ------------------------------------------------------------------ espaces aériens
try {
  const { json, date } = await get('fr_asp.geojson');
  const feats = json.features || [];
  const zones = [];
  const names = [];
  let points = 0;
  for (const f of feats) {
    const p = f.properties || {};
    const g = f.geometry;
    if (!g || g.type !== 'Polygon' || !Array.isArray(g.coordinates)) continue;
    if (!KEEP_TYPES.has(p.type)) continue;
    if (floorFt(p.lowerLimit) >= 11500) continue; // au-dessus du FL 115 : hors de portée d'un paramoteur
    const rings = g.coordinates.map((ring) => simplify(ring, 0.00018).map(([lon, lat]) => [r5(lon), r5(lat)]));
    let minLon = 180, minLat = 90, maxLon = -180, maxLat = -90;
    for (const ring of rings) for (const [lon, lat] of ring) {
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }
    points += rings.reduce((a, x) => a + x.length, 0);
    const lim = (l) => (l ? [l.value, l.unit, l.referenceDatum] : null);
    const flags = [p.onDemand && 'd', p.onRequest && 'r', p.byNotam && 'n', p.specialAgreement && 's', p.requestCompliance && 'q'].filter(Boolean).join('');
    const z = {
      id: p._id, n: p.name, t: p.type, c: p.icaoClass,
      lo: lim(p.lowerLimit), hi: lim(p.upperLimit),
      b: [minLon, minLat, maxLon, maxLat],
      g: rings.map((ring) => ring.flat()),
    };
    if (flags) z.f = flags;
    const h = hoursText(p.hoursOfOperation);
    if (h && h !== 'H24') z.h = h;
    if (p.remarks) z.rk = String(p.remarks).slice(0, 400);
    if (Array.isArray(p.frequencies) && p.frequencies.length) z.fq = p.frequencies.slice(0, 2).map((q) => [q.name || '', q.value || '']);
    if (p.activity) z.a = p.activity;
    if (p.updatedAt) z.u = String(p.updatedAt).slice(0, 10);
    zones.push(z);
    names.push(`${p.type}\t${p.icaoClass}\t${p.name}\t${JSON.stringify(p.lowerLimit)}\t${JSON.stringify(p.upperLimit)}\t${flags}\t${h || ''}\t${(p.remarks || '').replace(/\s+/g, ' ').slice(0, 160)}`);
  }
  zones.sort((a, b) => a.t - b.t || a.n.localeCompare(b.n));
  const out = { generated: status.generated, source: 'OpenAIP', sourceUrl: BASE + 'fr_asp.geojson', sourceDate: date, licence: 'CC BY-NC 4.0', count: zones.length, zones };
  const txt = JSON.stringify(out);
  writeFileSync(`${OUT}/airspace.json`, txt);
  writeFileSync(`${OUT}/names.tsv`, names.sort().join('\n'));
  status.airspace = { sourceDate: date, features: feats.length, kept: zones.length, points, bytes: txt.length };
} catch (e) {
  status.errors.push(`espaces : ${e.message}`);
}

// ------------------------------------------------------------------ aérodromes
try {
  const { json, date } = await get('fr_apt.geojson');
  const feats = json.features || [];
  const sample = feats.slice(0, 2).map((f) => f.properties);
  writeFileSync(`${OUT}/apt-sample.json`, JSON.stringify(sample, null, 1));
  const apts = [];
  for (const f of feats) {
    const p = f.properties || {};
    const c = f.geometry && f.geometry.coordinates;
    if (!Array.isArray(c)) continue;
    const fq = Array.isArray(p.frequencies) ? p.frequencies.map((q) => [q.name || '', q.value || '', q.type ?? null]).slice(0, 3) : [];
    apts.push({
      id: p._id, icao: p.icaoCode || null, n: p.name, t: p.type,
      p: [r5(c[0]), r5(c[1])],
      e: p.elevation ? [p.elevation.value, p.elevation.unit] : null,
      fq,
      rw: Array.isArray(p.runways) ? p.runways.slice(0, 4).map((r) => r.designator).filter(Boolean) : [],
      pr: p.private || false,
      ppr: p.ppr || false,
      sk: Array.isArray(p.skydiveActivity) ? p.skydiveActivity.length > 0 : !!p.skydiveActivity,
      wi: p.winchOnly || false,
    });
  }
  const txt = JSON.stringify({ generated: status.generated, source: 'OpenAIP', sourceDate: date, licence: 'CC BY-NC 4.0', count: apts.length, airports: apts });
  writeFileSync(`${OUT}/airports.json`, txt);
  status.airports = { sourceDate: date, count: apts.length, bytes: txt.length, propKeys: [...new Set(feats.flatMap((f) => Object.keys(f.properties || {})))] };
} catch (e) {
  status.errors.push(`aérodromes : ${e.message}`);
}

writeFileSync(`${OUT}/status.json`, JSON.stringify(status, null, 1));
console.log(JSON.stringify(status));
if (!status.airspace) process.exit(1);
