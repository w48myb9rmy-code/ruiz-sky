// Exploration (temporaire) : quels fichiers d'espaces aériens sont accessibles, et sous quelle forme ?
import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = process.argv[2] || 'out';
mkdirSync(OUT, { recursive: true });
const BASE = 'https://storage.openaip.net/openaip-system-exports/';
const URLS = ['fr_asp.geojson', 'fr_asp.json', 'fr_asp_v2.txt', 'fr_asp_v1.txt', 'fr_asp.xml'].map((f) => BASE + f);
const ARVERT = { lat: 45.745, lon: -1.125 };
const report = { generated: new Date().toISOString(), files: [] };

const near = (lat, lon, km) => {
  const dy = (lat - ARVERT.lat) * 111.32;
  const dx = (lon - ARVERT.lon) * 111.32 * Math.cos((ARVERT.lat * Math.PI) / 180);
  return Math.hypot(dx, dy) <= km;
};

for (const u of URLS) {
  const f = { url: u };
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'ruiz-sky (github.com/w48myb9rmy-code/ruiz-sky)' } });
    f.status = r.status;
    f.headers = Object.fromEntries(['content-type', 'last-modified', 'content-length', 'access-control-allow-origin', 'etag'].map((h) => [h, r.headers.get(h)]));
    const txt = await r.text();
    f.bytes = txt.length;
    f.head = txt.slice(0, 1500);
    if (r.ok && u.endsWith('.geojson')) {
      const j = JSON.parse(txt);
      const feats = j.features || [];
      f.count = feats.length;
      f.topKeys = Object.keys(j);
      f.propKeys = [...new Set(feats.flatMap((x) => Object.keys(x.properties || {})))];
      const hist = (k) => feats.reduce((a, x) => { const v = JSON.stringify(x.properties && x.properties[k]); a[v] = (a[v] || 0) + 1; return a; }, {});
      f.types = hist('type');
      f.classes = hist('icaoClass');
      f.geomTypes = feats.reduce((a, x) => { const v = x.geometry && x.geometry.type; a[v] = (a[v] || 0) + 1; return a; }, {});
      f.sample = feats.slice(0, 3).map((x) => x.properties);
      const local = feats.filter((x) => {
        const g = x.geometry;
        if (!g) return false;
        const rings = g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
        return rings.some((ring) => ring.some(([lon, lat]) => near(lat, lon, 60)));
      });
      f.localCount = local.length;
      writeFileSync(`${OUT}/local.geojson`, JSON.stringify({ type: 'FeatureCollection', features: local }));
    }
    if (r.ok && u.endsWith('.json') && !u.endsWith('.geojson')) {
      const j = JSON.parse(txt);
      f.isArray = Array.isArray(j);
      const arr = Array.isArray(j) ? j : j.items || [];
      f.count = arr.length;
      f.sample = arr.slice(0, 2);
    }
    if (r.ok && u.endsWith('_v2.txt')) {
      // blocs OpenAIR proches d'Arvert
      const blocks = txt.split(/\n(?=AC )/);
      const loc = blocks.filter((b) => {
        const pts = [...b.matchAll(/(\d+):(\d+):(\d+(?:\.\d+)?)\s*([NS])\s+(\d+):(\d+):(\d+(?:\.\d+)?)\s*([EW])/g)].map((m) => {
          const lat = (+m[1] + m[2] / 60 + m[3] / 3600) * (m[4] === 'S' ? -1 : 1);
          const lon = (+m[5] + m[6] / 60 + m[7] / 3600) * (m[8] === 'W' ? -1 : 1);
          return [lat, lon];
        });
        return pts.some(([la, lo]) => near(la, lo, 60));
      });
      f.blocks = blocks.length;
      f.localBlocks = loc.length;
      writeFileSync(`${OUT}/local-openair.txt`, loc.join('\n'));
    }
  } catch (e) {
    f.error = String(e && e.message || e);
  }
  delete f.head; // gardé ci-dessous pour les fichiers texte seulement
  report.files.push(f);
}
writeFileSync(`${OUT}/explore.json`, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report.files.map((f) => ({ url: f.url, status: f.status, bytes: f.bytes, count: f.count, localCount: f.localCount, localBlocks: f.localBlocks, error: f.error }))));
