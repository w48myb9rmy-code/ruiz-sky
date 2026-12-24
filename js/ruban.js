// RUIZ SKY — le ruban des heures : le verdict de chaque heure en relief, à faire glisser (v1.8.0)
// Vert haut, orange à mi-hauteur, rouge au ras du sol : la journée se lit sans les couleurs.
// Le même ruban sert dans Prévision, Windgram, Carte et Nav ; l'heure choisie est commune à tous.
import { esc } from './util.js';

const HT = (t) => Number(t.slice(11, 13));
export const NOMS = ['dans tes limites', 'limite', 'hors de tes limites', 'impossible de conclure'];

// Un repère toutes les 1, 2 ou 3 heures, selon la place ; les autres (mi) ne s'écrivent que sur grand écran
export function reperes(times) {
  const n = times.length;
  const pas = n > 13 ? 3 : n > 8 ? 2 : 1;
  return times.map((t, i) => ({ i, h: HT(t), mi: HT(t) % pas !== 0 }));
}

// Barres d'une suite d'heures. etats : [{ t, level, passe }]
export function barres(etats) {
  return etats.map((e) => `<i class="n${e.level == null ? 'x' : e.level}${e.passe ? ' passe' : ''}"></i>`).join('');
}

// Contenu d'un ruban. o : { etats: [{ t, level, passe }], sel (rang), nom (étiquette) }
export function rubanHtml(o) {
  const n = o.etats.length;
  const rep = reperes(o.etats.map((e) => e.t));
  const e = o.etats[o.sel];
  return `<div class="rb" aria-hidden="true">${barres(o.etats)}</div>`
    + `<div class="rt" aria-hidden="true">${rep.map((r) => `<span${r.mi ? ' class="mi"' : ''} style="left:${Math.round(((r.i + 0.5) / n) * 1e4) / 100}%">${r.h}</span>`).join('')}</div>`
    + `<input type="range" min="0" max="${Math.max(0, n - 1)}" step="1" value="${Math.max(0, o.sel)}" aria-label="${esc(o.nom || 'Heure affichée')}"${e ? ` aria-valuetext="${HT(e.t)} h, ${NOMS[e.level] || 'verdict inconnu'}"` : ''}>`
    + '<span class="rc" aria-hidden="true"></span>';
}

// Geste commun à tout ce qui se lit heure par heure : toucher ou faire glisser à l'horizontale choisit l'heure ;
// un geste vertical fait défiler la page.
//  rangA(x) : rang de l'heure à cette abscisse (-1 : aucune) ; actuel() : rang choisi ; choisir(rang)
export function glisser(el, rangA, actuel, choisir) {
  let d = null;
  const aller = (x) => { const i = rangA(x); if (i >= 0 && i !== actuel()) choisir(i); };
  const prendre = (e) => { try { el.setPointerCapture(e.pointerId); } catch (x) { /* rien */ } };
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, glisse: e.pointerType === 'mouse' };
    if (d.glisse) { prendre(e); aller(e.clientX); }
  });
  el.addEventListener('pointermove', (e) => {
    if (!d || d.id !== e.pointerId) return;
    // Au doigt : un geste franchement horizontal prend la main, un geste vertical la laisse à la page
    if (!d.glisse) {
      const dx = Math.abs(e.clientX - d.x);
      if (dx < 5 || dx < Math.abs(e.clientY - d.y)) return;
      d.glisse = true;
      prendre(e);
    }
    aller(e.clientX);
  });
  const fin = (e, touche) => {
    const q = d;
    if (!q || q.id !== e.pointerId) return;
    d = null;
    if (touche && !q.glisse && Math.abs(e.clientX - q.x) < 8 && Math.abs(e.clientY - q.y) < 8) aller(e.clientX);
  };
  el.addEventListener('pointerup', (e) => fin(e, true));
  el.addEventListener('pointercancel', (e) => fin(e, false));
}

// Ruban vivant : met à jour le même élément (le doigt qui glisse n'est jamais interrompu)
//  el : l'élément ; choisir(rang) : appelé quand l'heure change
export function relierRuban(el, choisir) {
  const st = { cle: '', n: 0, sel: -1 };
  glisser(el, (x) => {
    const b = el.getBoundingClientRect();
    return st.n ? Math.min(st.n - 1, Math.max(0, Math.floor(((x - b.left) / Math.max(1, b.width)) * st.n))) : -1;
  }, () => st.sel, choisir);
  // Clavier et lecteur d'écran : la glissière, invisible, garde le focus
  el.addEventListener('input', (e) => { const i = Number(e.target.value); if (Number.isFinite(i) && i !== st.sel) choisir(i); });
  return (o) => {
    const cle = o.etats.map((e) => `${e.t}${e.level}${e.passe ? 'p' : ''}`).join();
    el.hidden = !o.etats.length;
    if (cle !== st.cle) {
      st.cle = cle;
      const garde = el.contains(document.activeElement);
      el.innerHTML = rubanHtml(o);
      if (garde) el.querySelector('input').focus({ preventScroll: true });
    }
    st.n = o.etats.length;
    st.sel = o.sel;
    el.style.setProperty('--n', String(Math.max(1, st.n)));
    el.style.setProperty('--i', String(Math.max(0, o.sel)));
    const r = el.querySelector('input');
    const e = o.etats[o.sel];
    if (r) { r.value = String(Math.max(0, o.sel)); if (e) r.setAttribute('aria-valuetext', `${HT(e.t)} h, ${NOMS[e.level] || 'verdict inconnu'}`); }
  };
}
