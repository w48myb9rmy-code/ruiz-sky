// RUIZ SKY — le fond de carte redessiné, sur la carte (v1.8.0) : les tuiles peintes par tuiles.js et leurs noms, écrits
// par l'appli dans sa police, jamais les uns sur les autres
import { GridLayer, DomUtil } from '../vendor/leaflet/leaflet.js';
import { chercher, peindre, noms, pointGlobe, PALETTES, ZMAX } from './tuiles.js';
import { esc } from './util.js';

const COTE = 512; // une tuile de l'IGN sur 512 points d'écran : moins de téléchargements, un dessin plus aéré

export const FondDessine = GridLayer.extend({
  options: { tileSize: COTE, minZoom: 1, maxZoom: 19, className: 'base base-dessin', zIndex: 1, keepBuffer: 1, updateWhenZooming: false, palette: 'jour' },

  createTile(coords, done) {
    const cv = DomUtil.create('canvas', 'leaflet-tile');
    const r = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    cv.width = COTE * r;
    cv.height = COTE * r;
    const z = Math.min(ZMAX, coords.z - 1);
    const dz = coords.z - 1 - z;
    const x = Math.floor(coords.x / 2 ** dz);
    const y = Math.floor(coords.y / 2 ** dz);
    cv.infos = { z, x, y, dz, zc: coords.z, r, ox: (coords.x - x * 2 ** dz) * COTE * r, oy: (coords.y - y * 2 ** dz) * COTE * r, T: null, noms: [] };
    chercher(z, x, y).then((T) => {
      cv.infos.T = T;
      cv.infos.noms = noms(T);
      this.peindreTuile(cv);
      done(null, cv);
      this.fire('nomsprets');
    }).catch((e) => { this.peindreTuile(cv); done(e, cv); });
    return cv;
  },

  peindreTuile(cv) {
    const i = cv.infos;
    const c = cv.getContext('2d', { alpha: false });
    peindre(c, i.T, cv.width, i.zc, i.r, PALETTES[this.options.palette] || PALETTES.jour, { ox: i.ox, oy: i.oy, part: 2 ** i.dz });
  },

  // Thème changé : les tuiles déjà là sont repeintes, sans rien retélécharger
  teinter(palette) {
    if (palette === this.options.palette) return;
    this.options.palette = palette;
    for (const t of Object.values(this._tiles || {})) if (t.el && t.el.infos) this.peindreTuile(t.el);
  },

  // Tuiles affichées au zoom courant
  presentes() {
    const z = this._map ? this._map.getZoom() : -1;
    return Object.values(this._tiles || {}).filter((t) => t.el && t.el.infos && t.coords.z === z && t.el.infos.T).map((t) => t.el.infos);
  },
});

// ------------------------------------------------------------------ noms
const TAILLES = { 1: 17, 2: 16, 3: 14.5, 4: 13, 5: 12.5, 6: 12, 7: 11.5, 8: 11.5, 9: 11.5, 10: 11 };
// Rang le plus petit écrit à chaque zoom
const rangMax = (z) => (z <= 7 ? 3 : z <= 9 ? 5 : z <= 11 ? 6 : z === 12 ? 9 : 10);
let mesure = null;
function largeurTexte(t, taille, gras) {
  if (!mesure) mesure = document.createElement('canvas').getContext('2d');
  mesure.font = `${gras ? 600 : 500} ${taille}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif`;
  return mesure.measureText(t).width;
}
// Un long nom de forêt ou de pointe tient sur deux lignes
function couper(t, max, taille) {
  const mots = t.split(' ');
  if (mots.length < 2 || largeurTexte(t, taille, false) <= max) return [t];
  let best = null;
  for (let i = 1; i < mots.length; i++) {
    const L = [mots.slice(0, i).join(' '), mots.slice(i).join(' ')];
    const w = Math.max(...L.map((x) => largeurTexte(x, taille, false)));
    if (!best || w < best.w) best = { w, L };
  }
  return best.L;
}

// Choisit la place de chaque nom. L : [{ nom, genre, rang, angle, x, y (px dans la vue) }] ; pris : boîtes déjà occupées ;
// doux : boîtes à éviter s'il y a de la place à côté (les flèches du vent)
export function placerNoms(L, { W, H, z, pris = [], doux = [], max = 40 }) {
  const boites = pris.slice();
  const libre = ([a, b, c, d]) => a > -30 && c < W + 30 && !boites.some(([e, f, g, h]) => a < g && c > e && b < h && d > f);
  const calme = ([a, b, c, d]) => !doux.some(([e, f, g, h]) => a < g && c > e && b < h && d > f);
  const out = [];
  const vus = new Set();
  for (const q of L.slice().sort((a, b) => a.rang - b.rang || a.nom.length - b.nom.length)) {
    if (out.length >= max || q.rang > rangMax(z)) continue;
    if (q.x < -40 || q.y < -20 || q.x > W + 40 || q.y > H + 20) continue;
    const cle = `${q.nom}|${q.genre}`;
    if (vus.has(cle)) continue;
    const taille = TAILLES[q.rang] || 11;
    if (q.genre === 'ville') {
      const w = largeurTexte(q.nom, taille, q.rang <= 5) + 4;
      const h = taille + 5;
      const pt = z < 13 && q.rang <= 6;
      const p = pt ? 7 : 0;
      const places = pt ? [['d', q.x + p, q.y - h / 2], ['g', q.x - p - w, q.y - h / 2], ['h', q.x - w / 2, q.y - h - 3], ['b', q.x - w / 2, q.y + 4],
        ['hd', q.x + 2, q.y - h - 2], ['hg', q.x - w - 2, q.y - h - 2], ['bd', q.x + 2, q.y + 3], ['bg', q.x - w - 2, q.y + 3],
        ...[-w / 2, 4, -w - 4, -w * 0.25, -w * 0.75].flatMap((e) => [['H', q.x + e, q.y - h - 9], ['B', q.x + e, q.y + 10]])] : [['c', q.x - w / 2, q.y - h / 2]];
      const bons = places.filter(([, a, b]) => a > 2 && a + w < W - 2 && libre([a - 3, b - 2, a + w + 3, b + h + 2]));
      const bon = bons.find(([, a, b]) => calme([a, b, a + w, b + h])) || (q.rang <= 3 ? bons[0] : null);
      if (!bon) continue;
      vus.add(cle);
      boites.push([bon[1] - 3, bon[2] - 2, bon[1] + w + 3, bon[2] + h + 2]);
      if (pt) boites.push([q.x - 5, q.y - 5, q.x + 5, q.y + 5]);
      // Le point de la ville s'efface sous une flèche du vent ou son chiffre : le nom, à côté, suffit
      out.push({ ...q, taille, lignes: [q.nom], gauche: bon[1], haut: bon[2], l: w, h, pt: pt && calme([q.x - 3, q.y - 3, q.x + 3, q.y + 3]) });
      continue;
    }
    const plat = q.genre !== 'eau' || Math.abs(q.angle) <= 4;
    const coupe = plat ? couper(q.nom, 92, taille) : [q.nom];
    const formes = (coupe.length > 1 && q.genre === 'eau' ? [coupe, [q.nom]] : [coupe]).map((lignes) => {
      const w = Math.max(...lignes.map((t) => largeurTexte(t, taille, false))) + 4;
      const h = lignes.length * (taille + 3) + 2;
      const a = (Math.abs(q.angle) * Math.PI) / 180;
      return { lignes, w, h, bw: w * Math.cos(a) + h * Math.sin(a), bh: w * Math.sin(a) + h * Math.cos(a) };
    });
    // La mer est grande : son nom glisse entre deux rangées de flèches plutôt que d'en couvrir une
    const loin = !plat || q.genre !== 'eau' ? 0 : q.rang === 1 ? 48 : 16;
    let mis = null;
    for (let r = 0; r <= loin && !(mis && mis.calme); r += 8) {
      for (const [dx, dy] of r ? [[0, -r], [0, r], [-r, 0], [r, 0], [-r, -r], [r, -r], [-r, r], [r, r]] : [[0, 0]]) {
        for (const f of formes) {
          const x = q.x + dx;
          const y = q.y + dy;
          const b = [x - f.bw / 2 - 4, y - f.bh / 2 - 3, x + f.bw / 2 + 4, y + f.bh / 2 + 3];
          if (b[0] < 0 || b[2] > W || !libre(b)) continue;
          if (calme(b)) { mis = { f, x, y, b, calme: true }; break; }
          if (!mis && q.rang <= 3) mis = { f, x, y, b, calme: false };
        }
        if (mis && mis.calme) break;
      }
    }
    if (!mis) continue;
    vus.add(cle);
    boites.push(mis.b);
    out.push({ ...q, taille, lignes: mis.f.lignes, gauche: mis.x - mis.f.w / 2, haut: mis.y - mis.f.h / 2, l: mis.f.w, h: mis.f.h, pt: false });
  }
  return out;
}

// Écrit les noms sur la carte ; eviter() : { pris, doux }, boîtes occupées [gauche, haut, droite, bas] dans la vue
export function creerNoms(map, fond, eviter = () => ({})) {
  const pane = map.getPane('noms') || map.createPane('noms');
  pane.classList.add('noms');
  let visible = true;
  let attente = 0;
  function ecrire() {
    attente = 0;
    if (!visible) { pane.innerHTML = ''; return; }
    const { x: W, y: H } = map.getSize();
    const L = [];
    for (const i of fond.presentes()) {
      for (const n of i.noms) {
        const p = map.latLngToContainerPoint(pointGlobe(i.x + n.x, i.y + n.y, i.z));
        L.push({ ...n, x: p.x, y: p.y });
      }
    }
    const o = map.containerPointToLayerPoint([0, 0]);
    const place = placerNoms(L, { W, H, z: map.getZoom(), ...eviter(), max: Math.round(Math.min(60, (W * H) / 7000)) });
    pane.innerHTML = place.map((q) => {
      const x = Math.round(q.gauche + o.x);
      const y = Math.round(q.haut + o.y);
      const tour = q.genre === 'eau' && Math.abs(q.angle) > 4 ? ` rotate(${Math.round(q.angle)}deg)` : '';
      return `${q.pt ? `<i style="transform:translate(${Math.round(q.x + o.x) - 3}px,${Math.round(q.y + o.y) - 3}px)"></i>` : ''}`
        + `<span class="${q.genre} r${Math.min(6, q.rang)}" style="width:${Math.ceil(q.l)}px;font-size:${q.taille}px;line-height:${q.taille + 3}px;transform:translate(${x}px,${y}px)${tour}">${q.lignes.map(esc).join('<br>')}</span>`;
    }).join('');
    pane.classList.remove('bouge');
  }
  const bientot = () => { if (!attente) attente = setTimeout(ecrire, 60); };
  const cacher = () => pane.classList.add('bouge');
  map.on('zoomstart', cacher);
  fond.on('nomsprets', bientot);
  return {
    ecrire: bientot,
    fermer() { visible = false; clearTimeout(attente); map.off('zoomstart', cacher); fond.off('nomsprets', bientot); pane.innerHTML = ''; },
  };
}
