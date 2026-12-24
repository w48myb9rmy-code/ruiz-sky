// RUIZ SKY — le fond de carte redessiné, sur la carte (v1.8.0) : les tuiles peintes par tuiles.js et leurs noms, écrits
// par l'appli dans sa police, jamais les uns sur les autres
import { GridLayer, DomUtil } from '../vendor/leaflet/leaflet.js';
import { chercher, peindre, noms, pointGlobe, PALETTES, ZMAX } from './tuiles.js';
import { placerNoms } from './reperes.js';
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
// Écrit les noms sur la carte ; eviter() : { pris, doux }, boîtes occupées [gauche, haut, droite, bas] dans la vue ;
// couvrir(boîtes) : noms écrits sur des flèches, faute de place à côté
export function creerNoms(map, fond, eviter = () => ({}), couvrir = () => {}) {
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
    couvrir(place.filter((q) => !q.net).map((q) => [q.gauche, q.haut, q.gauche + q.l, q.haut + q.h]));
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
