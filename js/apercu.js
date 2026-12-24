// RUIZ SKY — la carte en petit, sur la page Prévision d'un grand écran (v1.8.0) : le terrain, la route préparée et les
// mesures proches, sur le fond redessiné de l'IGN. Sans la bibliothèque de carte : un dessin, à la bonne échelle.
import { chercher, peindre, placeTuile, PALETTES, ZMAX } from './tuiles.js';

// Vue qui contient tous les points, avec des marges (px) : centre { cx, cy } dans le monde (0 à 1) et zoom de la carte
export function cadrage(points, W, H, { cotes = 48, haut = 48, bas = 48, zmax = 11.5 } = {}) {
  const P = points.map((p) => placeTuile(p.lat, p.lon, 0));
  const [x0, x1] = [Math.min(...P.map((p) => p[0])), Math.max(...P.map((p) => p[0]))];
  const [y0, y1] = [Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[1]))];
  const k = Math.min((W - 2 * cotes) / Math.max(1e-9, x1 - x0), (H - haut - bas) / Math.max(1e-9, y1 - y0), 256 * 2 ** zmax);
  return { zm: Math.log2(Math.max(1, k) / 256), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + (bas - haut) / 2 / Math.max(1, k) };
}
// Place d'un point du globe dans le dessin
export function ecran(v, p, W, H) {
  const [x, y] = placeTuile(p.lat, p.lon, 0);
  const k = 256 * 2 ** v.zm;
  return [W / 2 + (x - v.cx) * k, H / 2 + (y - v.cy) * k];
}

// Le fond, peint tuile par tuile ; rend le nombre de tuiles reçues (0 : pas de réseau)
export async function peindreApercu(cv, v, W, H, palette) {
  const r = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  cv.width = Math.round(W * r);
  cv.height = Math.round(H * r);
  const c = cv.getContext('2d', { alpha: false });
  const P = PALETTES[palette] || PALETTES.jour;
  c.fillStyle = P.vide;
  c.fillRect(0, 0, cv.width, cv.height);
  const z = Math.max(1, Math.min(ZMAX, Math.round(v.zm) - 1));
  const n = 2 ** z;
  const cote = 256 * 2 ** (v.zm - z) * r;
  const [X, Y] = [v.cx * n, v.cy * n];
  const L = [];
  for (let a = Math.floor(X - cv.width / 2 / cote); a <= Math.floor(X + cv.width / 2 / cote); a++) {
    for (let b = Math.floor(Y - cv.height / 2 / cote); b <= Math.floor(Y + cv.height / 2 / cote); b++) {
      L.push(chercher(z, a, b).then((T) => {
        // Bords arrondis au pixel : aucune couture entre deux tuiles
        const bord = (q, t, m) => Math.round((q - t) * cote + m);
        const [g, h] = [bord(a, X, cv.width / 2), bord(b, Y, cv.height / 2)];
        const [d, e] = [bord(a + 1, X, cv.width / 2), bord(b + 1, Y, cv.height / 2)];
        c.save();
        c.translate(g, h);
        c.beginPath();
        c.rect(0, 0, d - g, e - h);
        c.clip();
        peindre(c, T, Math.max(d - g, e - h), v.zm, r, P);
        c.restore();
        return 1;
      }, () => 0));
    }
  }
  return (await Promise.all(L)).reduce((s, x) => s + x, 0);
}
