// RUIZ SKY — le courant d'air sur la carte : des traits fins qui glissent dans le sens du vent (v1.8.0)
// Leur direction et leur couleur viennent des points du modèle affichés ; entre deux points, le trait passe en douceur.
// Il montre l'allure du vent, pas des valeurs : celles-ci sont écrites à côté des flèches, aux points calculés.
import { Layer, DomUtil } from '../vendor/leaflet/leaflet.js';
import { ton, TONS_NUIT } from './teintes.js';

const COULEURS = ['#2C8F8C', '#1C7072', '#1F8A50', '#127A43', '#B87400', '#D9600F', '#CF4417', '#B4232A', '#7A1F78'];
const PAS = 44;

// Vent en tout point de la vue, d'après les points P : [{ x, y, v, d }] (px ; km/h ; direction d'où il vient).
// portee : au-delà de cette distance d'un point calculé, pas de vent (aucune extrapolation).
export function champVent(P, x0, y0, W, H, portee) {
  const nx = Math.ceil(W / PAS) + 1;
  const ny = Math.ceil(H / PAS) + 1;
  const Q = P.map((p) => { const a = ((p.d + 180) * Math.PI) / 180; return { x: p.x, y: p.y, u: Math.sin(a) * p.v, w: -Math.cos(a) * p.v }; });
  const G = new Array(nx * ny).fill(null);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * PAS;
      const y = y0 + j * PAS;
      let s = 0;
      let u = 0;
      let w = 0;
      let pres = Infinity;
      for (const q of Q) {
        const d2 = (q.x - x) ** 2 + (q.y - y) ** 2;
        if (d2 < pres) pres = d2;
        const k = 1 / (d2 + 60) ** 1.5;
        s += k;
        u += k * q.u;
        w += k * q.w;
      }
      if (s && pres <= portee * portee) G[j * nx + i] = [u / s, w / s];
    }
  }
  return (x, y) => {
    const a = (x - x0) / PAS;
    const b = (y - y0) / PAS;
    const i = Math.floor(a);
    const j = Math.floor(b);
    if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) return null;
    const [p, q, r, t] = [G[j * nx + i], G[j * nx + i + 1], G[(j + 1) * nx + i], G[(j + 1) * nx + i + 1]];
    if (!p || !q || !r || !t) return null;
    const f = a - i;
    const g = b - j;
    const m = (k) => (p[k] * (1 - f) + q[k] * f) * (1 - g) + (r[k] * (1 - f) + t[k] * f) * g;
    return [m(0), m(1)];
  };
}

// Traits du courant dans la vue ; [ox, oy] : place de la vue sur la carte entière (px), pour que le même trait revienne
// au même endroit quand on déplace la carte. Retour : { 'teinte|phase': 'M…' }
export function courant({ P, W, H, ox, oy, portee, limite, marge = 60 }) {
  const vent = champVent(P, -marge, -marge, W + 2 * marge, H + 2 * marge, portee);
  const CX = 54;
  const CY = 61;
  const out = {};
  for (let a = Math.floor((ox - marge) / CX); a * CX < ox + W + marge; a++) {
    for (let b = Math.floor((oy - marge) / CY); b * CY < oy + H + marge; b++) {
      let x = a * CX + ((((b * 37 + a * 13) % 31) + 31) % 31) - 8 - ox;
      let y = b * CY + ((((a * 29 + b * 17) % 37) + 37) % 37) - 4 - oy;
      const L = [[x, y]];
      let force = 0;
      for (let i = 0; i < 9; i++) {
        const q = vent(x, y);
        if (!q) break;
        const v = Math.hypot(q[0], q[1]);
        if (v < 1) break;
        if (i === 4 || !force) force = v;
        x += (q[0] / v) * 9;
        y += (q[1] / v) * 9;
        L.push([x, y]);
      }
      if (L.length < 6) continue;
      const k = `${ton(force, limite)}|${(((a * 3 + b * 5) % 4) + 4) % 4}|${Math.round(force)}`;
      const d = `M${L.map(([p, q]) => `${Math.round(p)} ${Math.round(q)}`).join('L')}`;
      out[k] = (out[k] || '') + d;
    }
  }
  return out;
}

export const Flux = Layer.extend({
  options: { pane: 'flux', palette: 'jour', anime: true },

  onAdd(map) {
    this._svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this._svg.setAttribute('class', 'flux');
    this._svg.setAttribute('aria-hidden', 'true');
    this.getPane().appendChild(this._svg);
    map.on('zoomstart', this._cacher, this);
  },

  onRemove(map) {
    map.off('zoomstart', this._cacher, this);
    this._svg.remove();
    this._svg = null;
  },

  _cacher() { if (this._svg) this._svg.style.opacity = 0; },

  // points : [{ lat, lng, v, d }] ; ecart : distance entre deux points voisins (px)
  montrer({ points, ecart, limite, palette = 'jour', anime = true }) {
    const map = this._map;
    if (!map || !this._svg) return;
    const { x: W, y: H } = map.getSize();
    const P = points.map((p) => { const q = map.latLngToContainerPoint([p.lat, p.lng]); return { x: q.x, y: q.y, v: p.v, d: p.d }; });
    const o = map.getPixelBounds().min;
    const M = P.length ? courant({ P, W, H, ox: o.x, oy: o.y, portee: ecart * 1.25, limite }) : {};
    const phases = [[-4, 0], [-30, 1.7], [-52, 3.6], [-16, 5.1]];
    const fond = [];
    const vif = [];
    for (const [k, d] of Object.entries(M)) {
      const [c, f, v] = k.split('|').map(Number);
      const teinte = palette === 'nuit' ? TONS_NUIT[c] : COULEURS[c];
      fond.push(`<path d="${d}" stroke="${teinte}"/>`);
      vif.push(`<path class="file" d="${d}" stroke="${teinte}" stroke-dashoffset="${phases[f][0]}" style="animation-duration:${Math.min(12, 62 / Math.max(v, 4)).toFixed(1)}s;animation-delay:-${phases[f][1]}s"/>`);
    }
    const s = this._svg;
    s.setAttribute('width', W);
    s.setAttribute('height', H);
    s.classList.toggle('fixe', !anime);
    s.innerHTML = `<g class="lit">${fond.join('')}</g>${anime ? `<g class="vif">${vif.join('')}</g>` : ''}`;
    DomUtil.setPosition(s, map.containerPointToLayerPoint([0, 0]));
    s.style.opacity = '';
  },
});
