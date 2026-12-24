// RUIZ SKY — le fond de carte redessiné : lecture et peinture des tuiles vectorielles de l'IGN (v1.8.0)
// Le Plan IGN existe aussi sous forme de formes et de noms (service gratuit data.geopf.fr) : l'appli les peint elle-même,
// avec ses couleurs, de jour comme de nuit, et ne garde que ce qui sert en l'air : l'eau, les marais, les bois, le bâti,
// les routes, les voies ferrées et les noms. Sans Leaflet : ce fichier sert à la carte (fond.js) et au radar des mesures.
export const urlTuile = (z, x, y) => `https://data.geopf.fr/tms/1.0.0/PLAN.IGN/${z}/${x}/${y}.pbf`;
export const ZMAX = 16; // au-delà, la tuile du zoom 16 est agrandie

// ------------------------------------------------------------------ lecture (format « Mapbox Vector Tile »)
// voulu(nom) : couches à lire. Retour : { nom: { ext, objets: [{ type, a (attributs), g (place dans le fichier) }] }, trace }
export function lire(buf, voulu = () => true) {
  const B = new Uint8Array(buf);
  const D = new DataView(buf);
  const td = new TextDecoder();
  // Entiers de taille variable, par multiplication : les décalages de bits de JavaScript s'arrêtent à 32 bits
  const vi = (p) => { let r = 0; let s = 1; let b; do { b = B[p.i++]; r += (b & 127) * s; s *= 128; } while (b & 128); return r; };
  const zz = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
  const champs = (i, fin, f) => {
    const p = { i };
    while (p.i < fin) {
      const k = vi(p);
      const t = k & 7;
      const n = k >> 3;
      if (t === 0) f(n, vi(p));
      else if (t === 2) { const l = vi(p); f(n, [p.i, p.i + l]); p.i += l; } else if (t === 5) { f(n, D.getFloat32(p.i, true)); p.i += 4; } else if (t === 1) { f(n, D.getFloat64(p.i, true)); p.i += 8; } else throw new Error('tuile illisible');
    }
  };
  const texte = (v) => td.decode(B.subarray(v[0], v[1]));
  const couches = {};
  champs(0, B.length, (n, v) => {
    if (n !== 3) return;
    const c = { nom: '', ext: 4096, cles: [], vals: [], bruts: [] };
    champs(v[0], v[1], (m, w) => {
      if (m === 1) c.nom = texte(w);
      else if (m === 2) c.bruts.push(w);
      else if (m === 3) c.cles.push(w);
      else if (m === 4) c.vals.push(w);
      else if (m === 5) c.ext = w;
    });
    if (!voulu(c.nom)) return;
    const cles = c.cles.map(texte);
    const vals = c.vals.map((w) => { let x = null; champs(w[0], w[1], (q, y) => { x = q === 1 ? texte(y) : q === 6 ? zz(y) : q === 7 ? !!y : y; }); return x; });
    couches[c.nom] = {
      ext: c.ext,
      objets: c.bruts.map((w) => {
        const o = { type: 0, a: {}, g: null };
        champs(w[0], w[1], (q, y) => {
          if (q === 3) o.type = y;
          else if (q === 4) o.g = y;
          else if (q === 2) { const p = { i: y[0] }; while (p.i < y[1]) { const k = cles[vi(p)]; o.a[k] = vals[vi(p)]; } }
        });
        return o;
      }),
    };
  });
  // Parcourt la forme d'un objet : debut(x, y), suite(x, y), ferme()
  const trace = (g, debut, suite, ferme) => {
    if (!g) return;
    const p = { i: g[0] };
    let x = 0;
    let y = 0;
    while (p.i < g[1]) {
      const k = vi(p);
      const cmd = k & 7;
      if (cmd === 7) { ferme(); continue; }
      for (let n = k >> 3; n > 0; n--) { x += zz(vi(p)); y += zz(vi(p)); if (cmd === 1) debut(x, y); else suite(x, y); }
    }
  };
  return { couches, trace };
}

// ------------------------------------------------------------------ téléchargement, gardé en mémoire
// La copie du navigateur (21 jours) est reprise même un peu vieille : la carte s'ouvre aussi sans réseau là où on l'a déjà vue
const memoire = new Map();
export function chercher(z, x, y, voulu = null) {
  const n = 2 ** z;
  const xx = ((x % n) + n) % n;
  if (y < 0 || y >= n) return Promise.resolve(null);
  const k = `${z}/${xx}/${y}${voulu ? '*' : ''}`;
  if (memoire.has(k)) { const v = memoire.get(k); memoire.delete(k); memoire.set(k, v); return v; }
  const p = fetch(urlTuile(z, xx, y), { cache: 'force-cache' }).then(async (r) => {
    if (r.status === 404 || r.status === 204) return null; // hors de la zone couverte
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return lire(await r.arrayBuffer(), voulu || PEINTES);
  });
  p.catch(() => memoire.delete(k));
  memoire.set(k, p);
  while (memoire.size > 90) memoire.delete(memoire.keys().next().value);
  return p;
}

const COUCHES = new Set(['bati_zone_surf', 'bati_zai', 'bati_surf', 'ocs_vegetation_surf', 'ocs_nature_sol_surf', 'hydro_surf', 'hydro_reseau', 'ferre', 'routier_route', 'routier_route_sup', 'routier_liaison', 'routier_chemin',
  'toponyme_localite_ponc', 'toponyme_hydro_lin', 'toponyme_hydro_ponc', 'toponyme_ocs_ponc', 'toponyme_ocs_lin', 'toponyme_oro_ponc', 'toponyme_oro_lin']);
const PEINTES = (nom) => COUCHES.has(nom);

// ------------------------------------------------------------------ couleurs
export const PALETTES = {
  jour: { terre: '#F2F6EE', radar: '#E6EEE0', vide: '#E8EFF6', eau: '#9BC9E3', eau2: '#B9DAEA', marais: '#D3E8EC', bois: '#C3DCC0', lande: '#DCE8D0', vigne: '#E9EEDA', sable: '#F5EAD0', estran: '#EAE8DB', bati: '#DADFDD', maison: '#C6CDCB', route: '#FFFFFF', bord: '#CBD5CE', rail: '#A9B4B0' },
  nuit: { terre: '#17283B', radar: '#1F3348', vide: '#1A2B40', eau: '#114A6E', eau2: '#17506F', marais: '#183547', bois: '#1C3D38', lande: '#1C3338', vigne: '#1E3239', sable: '#36434C', estran: '#2A3A46', bati: '#2B3C50', maison: '#3A4D63', route: '#465E79', bord: '#101E2E', rail: '#54667B' },
  soleil: { terre: '#FFFFFF', radar: '#EDF3E8', vide: '#E3EBF3', eau: '#86C1EA', eau2: '#B5DBF3', marais: '#D3EBF3', bois: '#B4DBAE', lande: '#DCEED6', vigne: '#EDF3DD', sable: '#F7E7BC', estran: '#EFE9D2', bati: '#CFD6D4', maison: '#AEB9B6', route: '#FFFFFF', bord: '#8E9CA9', rail: '#7D8A93' },
};

const VEG = { ZONE_BOISEE: 'bois', ZONE_PEUPLERAIE: 'bois', ZONE_FORET_OUVERTE: 'bois', ZONE_LANDE_LIGNEUSE: 'lande', ZONE_VIGNE: 'vigne', ZONE_VERGER: 'vigne', ZONE_MARAIS: 'marais', ZONE_MARAIS_SALANT: 'marais' };
const HYD = { ZONE_MARAIS: 'marais', ZONE_D_ESTRAN: 'marais', SURFACE_D_EAU_TEMP: 'eau2' };
// Routes : [rang, largeur à l'écran aux zooms 9, 11, 13, 15] ; les plus grandes sont peintes en dernier
const ROUTES = [
  [/^AUTOROU/, 5, [2.6, 4, 5.4, 9]], [/^PRINCIPALE/, 4, [1.8, 3.2, 4.6, 8]], [/^REGIONALE/, 3, [0.9, 2.2, 3.6, 7]],
  [/^LOCALE/, 2, [0, 1.3, 2.6, 6]], [/^(NON_CLASSEE|BRETELLE)/, 1, [0, 0.8, 1.8, 5]], [/./, 0, [0, 0, 1, 2.4]],
];
const largeur = (L, z) => { const u = Math.min(2.999, Math.max(0, (z - 9) / 2)); const i = Math.floor(u); return L[i] + (L[i + 1] - L[i]) * (u - i); };

// Peint une tuile. c : dessin 2D ; px : côté de la tuile en pixels du dessin ; z : zoom de la carte ; r : pixels par
// pixel d'écran (netteté) ; [ox, oy] et zoomé : partie d'une tuile agrandie
export function peindre(c, T, px, z, r, P, { ox = 0, oy = 0, part = 1 } = {}) {
  // Tuile absente (hors de France, sans réseau) : une teinte neutre, ni terre ni mer
  c.fillStyle = T ? P.terre : P.vide;
  c.fillRect(0, 0, px, px);
  if (!T) return;
  const k = (px * part) / 4096;
  const forme = (objets) => {
    c.beginPath();
    for (const o of objets) T.trace(o.g, (x, y) => c.moveTo(x * k - ox, y * k - oy), (x, y) => c.lineTo(x * k - ox, y * k - oy), () => c.closePath());
  };
  const parTeinte = (nom, teinte) => {
    const L = T.couches[nom];
    if (!L) return;
    const g = new Map();
    for (const o of L.objets) { if (o.type !== 3) continue; const t = teinte(o.a.symbo || ''); if (!t) continue; if (!g.has(t)) g.set(t, []); g.get(t).push(o); }
    for (const [t, objets] of g) { forme(objets); c.fillStyle = P[t]; c.fill(); }
  };
  parTeinte('bati_zone_surf', () => 'bati');
  parTeinte('bati_zai', () => 'bati');
  parTeinte('ocs_vegetation_surf', (s) => VEG[s] || (/^ZONE_FORET/.test(s) ? 'bois' : null));
  parTeinte('ocs_nature_sol_surf', (s) => (/SABLE_HUMIDE/.test(s) ? 'estran' : /SABLE/.test(s) ? 'sable' : /ROCHER/.test(s) ? 'eau2' : null));
  parTeinte('hydro_surf', (s) => HYD[s] || 'eau');
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const eau = T.couches.hydro_reseau;
  if (eau) {
    const l = (s) => (/_LAR$/.test(s) ? 2.6 : /_MOY$/.test(s) ? 1.5 : /TEMP/.test(s) ? 0.6 : 0.9) * Math.max(0.6, Math.min(1.7, 0.6 + (z - 9) * 0.2)) * r;
    for (const f of ['TEMP', '', 'MOY', 'LAR']) {
      const objets = eau.objets.filter((o) => { const s = o.a.symbo || ''; return f === '' ? !/_(TEMP|MOY|LAR)$/.test(s) : s.endsWith(f); });
      if (!objets.length) continue;
      forme(objets);
      c.strokeStyle = P.eau;
      c.lineWidth = l(objets[0].a.symbo || '');
      c.stroke();
    }
  }
  if (z >= 14) parTeinte('bati_surf', () => 'maison');
  const fer = T.couches.ferre;
  if (fer && z >= 9) { forme(fer.objets.filter((o) => /^VF|^LGV|VOIE/.test(o.a.symbo || 'VF'))); c.strokeStyle = P.rail; c.lineWidth = (z >= 13 ? 1.6 : 1.1) * r; c.stroke(); }
  // Routes : un fin liseré, puis la chaussée, des chemins aux autoroutes
  const R = [[], [], [], [], [], []];
  for (const nom of ['routier_route', 'routier_liaison', 'routier_route_sup']) {
    const L = T.couches[nom];
    if (!L) continue;
    for (const o of L.objets) if (o.type === 2) { const q = ROUTES.find(([re]) => re.test(o.a.symbo || '')); R[q[1]].push(o); }
  }
  for (const passe of ['bord', 'route']) {
    for (const [, rang, L] of ROUTES.slice().reverse()) {
      const l = largeur(L, z);
      if (l < 0.5 || !R[rang].length || (passe === 'bord' && l < 1.6)) continue;
      forme(R[rang]);
      c.strokeStyle = P[passe];
      c.lineWidth = (passe === 'bord' ? l + 1.4 : l) * r;
      c.stroke();
    }
  }
}

// ------------------------------------------------------------------ noms
const FAIBLES = new Set('DE DU DES SUR SOUS EN ET AU AUX LÈS LES LA LE À'.split(' '));
// « LA ROCHELLE » → « La Rochelle » ; « F. Dom. de St-Trojan » → « Forêt de St-Trojan »
export function nomLieu(t) {
  let s = String(t || '').replace(/\s+/g, ' ').trim().replace(/^F\. ?Dom\. ?/, 'Forêt ').replace(/^Forêt Dom\. ?/, 'Forêt ').replace(/^F\. ?(?=de|du|d')/, 'Forêt ');
  if (/^[\p{Lu}\s'’.-]+$/u.test(s) && /\p{Lu}{3}/u.test(s)) {
    let i = 0;
    s = s.replace(/\p{Lu}+/gu, (m, o) => { const dernier = o > 0 ? s[o - 1] : ''; i += 1; return (i > 1 && (FAIBLES.has(m) || (m.length === 1 && /['’]/.test(s[o + 1] || '')) || (/['’]/.test(dernier) && /^(ÎLE)$/.test(m)))) ? m.toLowerCase() : m[0] + m.slice(1).toLowerCase(); });
  }
  return s;
}

// Un nom à écrire : { nom, x, y (dans la tuile, 0 à 1), genre, rang, angle } ; rang : 1 (grande ville) à 10 (lieu-dit)
const NUM = (s, d) => { const m = s.match(/_(\d+)/); return m ? Number(m[1]) : d; };
export function noms(T) {
  const out = [];
  if (!T) return out;
  const lireNoms = (couche, f) => {
    const L = T.couches[couche];
    if (!L) return;
    for (const o of L.objets) {
      const nom = nomLieu(o.a.texte);
      if (!nom || nom.length < 2) continue;
      const q = f(String(o.a.txt_typo || ''), String(o.a.symbo || ''));
      if (!q) continue;
      const P = [];
      T.trace(o.g, (x, y) => P.push([x / L.ext, y / L.ext]), (x, y) => P.push([x / L.ext, y / L.ext]), () => {});
      if (!P.length) continue;
      const m = P[Math.floor((P.length - 1) / 2)];
      const n = P[Math.min(P.length - 1, Math.floor((P.length - 1) / 2) + 1)];
      const milieu = P.length > 1 ? [(m[0] + n[0]) / 2, (m[1] + n[1]) / 2] : m;
      if (milieu[0] < 0 || milieu[0] >= 1 || milieu[1] < 0 || milieu[1] >= 1) continue; // dans la marge : la tuile voisine l'écrira
      let angle = 0;
      if (P.length > 1) {
        // Le long du cours d'eau, jamais tête en bas
        const a = P[Math.max(0, Math.floor(P.length * 0.25))];
        const b = P[Math.min(P.length - 1, Math.ceil(P.length * 0.75))];
        angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
        if (angle > 90) angle -= 180;
        if (angle < -90) angle += 180;
      }
      // « la Tremblade » est une ville : La Tremblade ; « la Seudre » reste une rivière
      out.push({ nom: q.genre === 'ville' ? nom[0].toUpperCase() + nom.slice(1) : nom, x: milieu[0], y: milieu[1], angle, ...q });
    }
  };
  lireNoms('toponyme_localite_ponc', (typo, symbo) => {
    if (/^BAT_COMMUNE/.test(typo)) return { genre: 'ville', rang: NUM(typo, 4) };
    if (typo === 'BAT_CHEF_LIEU_COM') return { genre: 'ville', rang: 6 };
    if (typo === 'BAT_HAMEAU') return { genre: 'ville', rang: 9 };
    if (/^commune/i.test(typo)) return { genre: 'ville', rang: Number((typo.match(/\d/) || [3])[0]) };
    if (/^TYPO_A_/.test(typo)) return { genre: 'ville', rang: /COMMUNE/.test(symbo) ? Math.min(4, NUM(typo, 4)) : NUM(typo, 8) + (symbo === 'N_A' ? 0 : 1) };
    return null;
  });
  lireNoms('toponyme_oro_ponc', (typo) => (/^(ORO_ILE|TYPO_G_[123])/.test(typo) ? { genre: 'cap', rang: 4 } : /^(ORO_CAP|TYPO_G)/.test(typo) ? { genre: 'cap', rang: 5 + (NUM(typo, 3) > 2 ? 1 : 0) } : null));
  const eau = (typo) => (/^OCEAN/.test(typo) ? { genre: 'eau', rang: 1 } : /^(TYPO_D_LIN_|HYD_SURF_|TYPO_D_|HYD_LIN_)/.test(typo) && NUM(typo, 9) <= 5 ? { genre: 'eau', rang: 2 + NUM(typo, 4) } : null);
  lireNoms('toponyme_hydro_lin', eau);
  lireNoms('toponyme_hydro_ponc', eau);
  const bois = (typo) => (/^OCS_FORET/.test(typo) ? { genre: 'bois', rang: 5 } : null);
  lireNoms('toponyme_ocs_ponc', bois);
  lireNoms('toponyme_ocs_lin', bois);
  return out;
}

// Tuile (et place dans la tuile) d'un point du globe
export function placeTuile(lat, lon, z) {
  const n = 2 ** z;
  const s = Math.sin((Math.min(85, Math.max(-85, lat)) * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}
export function pointGlobe(X, Y, z) {
  const n = 2 ** z;
  return [(Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / n))) * 180) / Math.PI, (X / n) * 360 - 180];
}
