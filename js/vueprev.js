// RUIZ SKY — la page Prévision : elle réunit les données de l'heure choisie et les met à l'écran (v1.8.0)
import { MODELS } from './config.js';
import { $, isNum, esc, fr, frHtml, icon, fullDate, dayLabel, heureFr, whenLabel, muer, grandEcran, ecranCouche } from './util.js';
import { fmtSpeed, speedLabel, fmtHeight } from './units.js';
import { interpolateProfile, cloudBaseAt } from './wind.js';
import { minutesOf, minToHHMM } from './sun.js';
import { statsAt, slotWhy, slotSummary, VERDICT_NAME, VERDICT_ICON, buildSurfaceTable, buildProfileTable, buildSkyTable, buildColumns, sunLine, labelOf } from './ui.js';
import { LEVEL_NAMES } from './verdict.js';
import { css, ciel, encreSur, voiler } from './teintes.js';
import { sceneSvg, HAUTEURS } from './scene.js';
import { sceneJour } from './scenejour.js';
import { cadrage, ecran, peindreApercu } from './apercu.js';
import { mesureHtml } from './reperes.js';
import { relierRuban, glisser } from './ruban.js';
import { phraseVerdict, phraseSuivante, phraseVent, vitesse, jourCourt, cap } from './phrases.js';
import { mesuresHtml, joursHtml, ventGraphe, cinqHeures, cielBande, cielFaits, coupeAir, fraicheur, sigleZone, MARGE } from './prevision.js';
import { distanceKm } from './obs.js';
import { nomZone, hauteurZone } from './airspace.js';

const HT = (t) => Number(t.slice(11, 13));
const PHARE = { lat: 45.6963, lon: -1.2333 }; // la Coubre : dessiné quand le terrain est à moins de 25 km

// Lever et coucher en heures décimales ; hauteur du soleil à midi (degrés)
export function soleil(sun, lat, date) {
  if (!sun) return null;
  const lever = minutesOf(sun.sunrise) / 60;
  const coucher = minutesOf(sun.sunset) / 60;
  const n = Math.floor((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${date.slice(0, 4)}-01-01T00:00:00Z`)) / 864e5) + 1;
  const decl = 23.44 * Math.sin((2 * Math.PI * (284 + n)) / 365);
  return { lever, coucher, haut: Math.max(8, 90 - Math.abs(lat - decl)) };
}

export const largeur = () => document.documentElement.clientWidth || 390;
const thm = () => document.documentElement.dataset.theme;

// Petit nom d'un jour, dans la barre des jours : « Auj. », « Dim. 14 »
export const jourNom = (date, today) => (dayLabel(date, today) === 'Aujourd\'hui' ? 'Auj.' : cap(dayLabel(date, '2000-01-01')));

export function creerPrevision(ctx) {
  const { S } = ctx;
  const rubans = [];
  const angles = []; // orientation de chaque flèche du premier écran : elle tourne par le plus court chemin
  let suite = 0;

  // Vent le plus fort des modèles à une hauteur (majoré comme le verdict quand les balises mesurent plus que prévu)
  function ventA(t, hm, facteur) {
    let best = null;
    for (const m of MODELS) {
      const md = S.data.models[m.key];
      const k = md ? md.idx.get(t) : undefined;
      if (k == null) continue;
      const r = hm <= 10.5 ? (isNum(md.w10[k]) && isNum(md.d10[k]) ? { speed: md.w10[k], dir: md.d10[k] } : null) : interpolateProfile(md.levels[k], hm);
      if (r && (!best || r.speed > best.speed)) best = { speed: r.speed, dir: r.dir, m };
    }
    return best ? { ...best, speed: best.speed * facteur } : null;
  }

  // Planchers d'espace aérien visibles dans la coupe : le premier interdit, et le premier où il faut faire attention
  function plafonds(max = S.settings.height === 'ft' ? 1066 : 1000) {
    const an = S.airAn;
    if (!an || an.blocked.length) return [];
    const L = [];
    const add = (x, non) => {
      const m = (x.floor - an.groundFt) * 0.3048;
      if (m < 60 || m > max || L.some((q) => Math.abs(q.m - m) < 45)) return;
      const des = `dès ${hauteurZone(m, S.settings.height)}`;
      L.push({ m, non, texte: fr(`${nomZone(x.z.n)} ${des} sol`), court: fr(`${sigleZone(x.z, 10)} ${des}`) });
    };
    if (an.ceiling) add(an.ceiling, true);
    const autre = an.here.find((x) => x.acc.level < 2 && (!an.ceiling || x.floor < an.ceiling.floor));
    if (autre) add(autre, false);
    return L;
  }

  // Teintes du ciel à l'heure choisie, éteintes quand le modèle choisi le voit couvert
  const couvert = (v) => { const k = v.md ? v.md.idx.get(v.t) : null; const q = (a) => (k != null && v.md[a] && isNum(v.md[a][k]) ? v.md[a][k] : 0); return Math.max(q('clow'), q('cmid'), q('chigh') / 2); };
  const teintes = (v) => { const C = ciel(v.h + 0.2, { lever: v.soleil && v.soleil.lever, coucher: v.soleil && v.soleil.coucher, theme: thm() }); return thm() === 'sun' ? C : voiler(C, couvert(v)); };

  // ------------------------------------------------------------ premier écran
  function hero(v) {
    const el = $('#hero');
    const unit = S.settings.speed;
    const L = S.profile.limits;
    const sol = v.soleil;
    const couche = ecranCouche();
    const grand = couche || grandEcran(); // la journée entière
    const C = teintes(v);
    if (!grand) {
      document.documentElement.style.setProperty('--sur', encreSur(C[1]));
      ctx.barre(css(C[0]));
    }
    $('#hHeure').textContent = `${v.h}\u00a0h`;
    const sun = v.sun;
    const now = ctx.maintenant();
    const enCours = !v.maintenant && ctx.jours().some((d, i) => d.date === now.slice(0, 10) && ctx.heures(i).some((t) => t.slice(0, 13) === now.slice(0, 13)));
    $('#hDate').innerHTML = `<b>${esc(fullDate(v.date))}</b>${sun ? `<span>soleil ${fr(heureFr(sun.sunrise.slice(11, 16)))} à ${fr(heureFr(sun.sunset.slice(11, 16)))}</span>` : ''}`
      + (v.maintenant ? '<span>maintenant</span>' : enCours ? '<button type="button" class="maint">revenir à maintenant</button>' : '');
    const r = v.r;
    const b = $('#hVerdict');
    b.className = `pilule v${r.level}`;
    b.innerHTML = `${icon(VERDICT_ICON[r.level])}${esc(VERDICT_NAME[r.level])}`;
    b.setAttribute('aria-label', `${VERDICT_NAME[r.level]} : voir toutes les raisons`);
    b.dataset.x = `v|${v.t}`;
    const ph = phraseVerdict(r, L, unit);
    const apres = v.suivant ? phraseSuivante(r, v.suivant, HT(v.tSuivant)) : '';
    const maj = v.facteur > 1 && !(r.reasons || []).some((x) => x.level === r.level && x.tag === 'recal') ? ` Prévision relevée de ${Math.round((v.facteur - 1) * 100)} % d'après les balises.` : '';
    const p = $('#hPhrase');
    p.dataset.x = `v|${v.t}`;
    p.innerHTML = `${frHtml(esc(ph.texte + (apres ? ` ${apres}` : '') + maj))}${ph.reste ? ` <i>Et ${ph.reste} autre${ph.reste > 1 ? 's' : ''} raison${ph.reste > 1 ? 's' : ''}</i>` : ''}`;

    const uH = S.settings.height === 'ft' ? 'ft' : 'm';
    const nv = HAUTEURS[uH].map((hm) => {
      const x = ventA(v.t, hm, v.facteur);
      if (!x) return null;
      const lim = hm <= 10.5 ? L.wind : hm >= 50 && hm <= 305 ? L.aloft : null;
      return { kmh: x.speed, dir: x.dir, texte: fr(lim ? vitesse(x.speed, unit, lim) : fmtSpeed(x.speed, unit)), fort: lim != null && x.speed > lim };
    });
    const W = el.clientWidth || largeur();
    const H = el.clientHeight || 480;
    const titres = el.querySelector('.htitres');
    $('#hLigne').hidden = !grand;
    if (grand) { journeeEntiere(v, { W, H, bas: titres.offsetTop + titres.offsetHeight, uH, nv, L, couche }); return; }
    // Le ciel libre commence sous les titres ; une longue phrase le raccourcit, sans jamais serrer les hauteurs
    const bas = titres.offsetTop + titres.offsetHeight;
    const haut = Math.min(H - 226, Math.max(bas + 4, H - 270));
    const md = v.md;
    const k = md ? md.idx.get(v.t) : null;
    const w = r.worst || {};
    const temps = k == null ? {} : { bas: md.clow[k], base: (cloudBaseAt(md, k) || {}).base, pluie: w.precip ? w.precip.val : 0, brume: (r.reasons || []).some((x) => x.level === 2 && (x.tag === 'fog' || x.tag === 'vis')), couvert: couvert(v) };
    const sc = sceneSvg({
      W, H, haut, C, unite: uH, niveaux: nv, limite: L.aloft, sol: nv[0] ? { kmh: nv[0].kmh, dir: nv[0].dir } : {},
      soleil: sol ? { t: (v.h - sol.lever) / (sol.coucher - sol.lever), haut: sol.haut } : null,
      plafonds: plafonds(), ciel: temps, phare: !!S.loc && distanceKm(S.loc, PHARE) < 25,
    });
    $('#hCiel').innerHTML = sc.svg;
    $('#hPlafonds').innerHTML = sc.plafonds;
    const n = $('#hNiveaux');
    muer(n, sc.niveaux);
    n.querySelectorAll('.nv').forEach((x, i) => {
      const g = x.querySelector('g');
      if (!g || !nv[i]) return;
      const a = nv[i].dir + 180;
      angles[i] = angles[i] == null ? a : angles[i] + ((((a - angles[i]) % 360) + 540) % 360) - 180;
      g.style.transform = `rotate(${Math.round(angles[i])}deg)`;
    });
    n.style.setProperty('--nh', `${Math.round(haut - 6)}px`);
    n.style.left = '';
    n.classList.add('pret');
    n.dataset.x = `n|${v.t}`;
    // L'aile : en vol quand c'est bon, plus bas quand c'est limite, au sol sinon (verdict inconnu compris)
    const a = $('#hAile');
    const libre = sc.Y[0] - sc.Y[6];
    const e = Math.min(1, libre / 200);
    a.style.left = '';
    $('#hPilote').style.left = '';
    a.style.top = `${Math.round(sc.Y[6] + (r.level === 0 ? 0.26 : 0.46) * libre)}px`;
    a.style.opacity = r.level >= 2 ? 0 : 1;
    a.style.scale = `${(sc.sens < 0 ? 1 : -1) * e} ${e}`;
    $('#hPilote').style.opacity = r.level >= 2 ? 1 : 0;
  }

  // Grand écran : la journée entière, du lever au coucher ; l'heure choisie y est un trait que l'on déplace
  const zones = new Map();
  let jourLu = { cle: '' };
  function journeeEntiere(v, { W, H, bas, uH, nv, L, couche }) {
    const sol = v.soleil;
    const md = v.md;
    const cle = `${S.fetchedAt}|${v.times[0]}|${v.times.length}|${uH}|${S.settings.model}|${v.facteurDe(v.times[v.times.length - 1])}|${ctx.maintenant().slice(0, 13)}`;
    if (jourLu.cle !== cle) {
      jourLu = {
        cle,
        J: v.times.map((t, i) => {
          const k = md ? md.idx.get(t) : null;
          const r = S.verdicts.get(t);
          return {
            h: HT(t), passe: v.etats[i].passe,
            vents: HAUTEURS[uH].map((hm) => { const x = ventA(t, hm, v.facteurDe(t)); return x ? { kmh: x.speed, dir: x.dir } : null; }),
            bas: k == null ? null : md.clow[k], base: k == null ? null : (cloudBaseAt(md, k) || {}).base, pluie: r && r.worst && r.worst.precip ? r.worst.precip.val : 0,
          };
        }),
      };
    }
    const rb = $('#ruban').getBoundingClientRect();
    const o = $('#hero').getBoundingClientRect();
    const x0 = rb.width ? rb.left - o.left : MARGE;
    const sc = sceneJour({
      J: jourLu.J, sel: v.i, W, H, haut: couche ? bas + 2 : Math.min(H - 250, Math.max(bas + 14, H - 640)), sol: couche ? 44 : 62, larg: couche ? 122 : 136, bordGauche: couche ? x0 - 14 : 0, bordDroit: couche && rb.width ? W - x0 - rb.width - 14 : 0, x0, x1: rb.width ? x0 + rb.width : W - MARGE, unite: uH, limite: L.aloft, limiteTexte: `${fmtSpeed(L.aloft, S.settings.speed)}`,
      textes: nv.map((q) => (q ? { texte: q.texte, fort: q.fort } : null)), lever: sol && sol.lever, coucher: sol && sol.coucher, theme: thm(), plafonds: plafonds(), memo: zones, cle,
    });
    document.documentElement.style.setProperty('--sur', sc.encre);
    ctx.barre(sc.zenith);
    $('#hCiel').innerHTML = sc.svg;
    $('#hPlafonds').innerHTML = sc.etiquettes;
    const n = $('#hNiveaux');
    muer(n, sc.niveaux);
    n.style.setProperty('--nh', '0px');
    n.style.left = `${Math.round(sc.gauche ? sc.x - (couche ? 122 : 136) : sc.x + 8)}px`;
    n.classList.toggle('adroite', !sc.gauche);
    n.classList.add('pret');
    n.dataset.x = `n|${v.t}`;
    const lg = $('#hLigne');
    lg.style.left = `${Math.round(sc.x * 10) / 10}px`;
    lg.style.top = `${Math.round(sc.yh - 24)}px`;
    // L'aile, de l'autre côté du trait : en vol quand c'est bon, plus bas quand c'est limite ; sinon, le pilote reste au sol
    const lv = v.r.level;
    const a = $('#hAile');
    const libre = sc.Y[0] - sc.Y[6];
    const e = Math.min(1.12, libre / 210);
    a.style.left = `${Math.round(sc.aile.x)}px`;
    a.style.top = `${Math.round(sc.Y[6] + (lv === 0 ? 0.24 : 0.42) * libre)}px`;
    a.style.opacity = lv >= 2 ? 0 : 1;
    const sud = jourLu.J[v.i].vents[0];
    a.style.scale = `${(sud && isNum(sud.dir) && Math.sin((sud.dir * Math.PI) / 180) >= 0 ? 1 : -1) * e} ${e}`;
    const p = $('#hPilote');
    p.style.left = `${Math.round(sc.x + (sc.x + 90 < W ? 42 : -82))}px`;
    p.style.opacity = lv >= 2 ? 1 : 0;
  }

  // Sous la journée, la carte en petit : le terrain, la route préparée, les mesures proches
  const memes = (a, b) => a.length === b.length && a.every((p, i) => Math.abs(p.lat - b[i].lat) < 1e-4 && Math.abs(p.lon - b[i].lon) < 1e-4);
  let apCle = '';
  function apercu() {
    const el = $('#apercu');
    el.hidden = !grandEcran();
    if (el.hidden) return;
    const W = Math.round(el.clientWidth);
    const H = Math.round(el.clientHeight);
    if (W < 60 || H < 60) return;
    const nav = S.nav || {};
    const pts = nav.points || [];
    const route = pts.length ? [S.loc, ...pts, ...(nav.loop ? [S.loc] : [])] : null;
    const f = cadrage(route || [S.loc], W, H, { cotes: 44, haut: 44, bas: route ? 78 : 44, zmax: route ? 12 : 10.6 });
    const pal = ctx.palette();
    const cle = `${W}x${H}|${pal}|${f.zm.toFixed(2)}|${f.cx.toFixed(5)}|${f.cy.toFixed(5)}`;
    if (cle !== apCle) { apCle = cle; peindreApercu($('#apFond'), f, W, H, pal).then((k) => { if (!k) apCle = ''; }); }
    const XY = (p) => ecran(f, p, W, H).map((x) => Math.round(x * 10) / 10);
    const [cx, cy] = XY(S.loc);
    const d = route ? `M${route.map((p) => XY(p).join(' ')).join('L')}` : '';
    // Trois mesures au plus, à leur place, sans se couvrir ni cacher le terrain
    const pris = [[cx - 26, cy - 46, cx + 26, cy + 10], [W - 250, H - 66, W, H]];
    const sta = ((S.obs && S.obs.compared) || []).filter((s) => {
      const [x, y] = XY(s);
      const b = [x - 32, y - 14, x + 32, y + 14];
      if (b[0] < 4 || b[1] < 4 || b[2] > W - 4 || b[3] > H - 4 || pris.length > 4 || pris.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) return false;
      pris.push(b);
      return true;
    }).map((s) => { const [x, y] = XY(s); return `<div class="apsta" style="left:${x}px;top:${y}px">${mesureHtml(s, S.settings.speed, S.profile.limits.aloft)}</div>`; }).join('');
    $('#apTraits').innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${d ? `<path d="${d}" fill="none" stroke="#fff" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#FF6B17" stroke-width="4.2" stroke-linejoin="round" stroke-linecap="round"/>` : ''}<g transform="translate(${cx} ${cy}) scale(1.7) translate(-12 -22)"><path d="M12 1.9a7.2 7.2 0 0 0-7.2 7.2c0 5.3 7.2 13.1 7.2 13.1s7.2-7.8 7.2-13.1A7.2 7.2 0 0 0 12 1.9Z" fill="#FF6B17" stroke="#fff" stroke-width="1.3"/><circle cx="12" cy="9.1" r="2.6" fill="#fff"/></g></svg>${sta}`;
    const versNav = route && ctx.onglet('nav');
    const b = $('#apAller');
    b.hidden = !versNav && !ctx.onglet('map');
    b.dataset.go = versNav ? 'nav' : 'map';
    const nom = route ? ((S.navs || []).find((r) => !!r.loop === !!nav.loop && memes(r.points || [], pts)) || { name: 'Ma route' }).name : '';
    const km = route ? route.slice(1).reduce((s, p, i) => s + distanceKm(route[i], p), 0) : 0;
    b.innerHTML = frHtml(`${icon(versNav ? 'i-route' : 'i-map')}<span>${versNav ? `${esc(nom)}, ${Math.round(km)} km` : 'Ouvrir la carte'}</span>`);
  }

  function mesures(v) {
    const L = S.profile.limits;
    const w = v.r.worst || {};
    const val = (x) => (x && isNum(x.val) ? x.val : null);
    const terr = ctx.terrain();
    const axe = !terr ? { kmh: null, note: 'axe à renseigner', aller: 'axe' } : { kmh: terr.anyDir ? 0 : val(w.cross), x: `m|c|${v.t}`, note: terr.anyDir ? 'toutes directions' : '' };
    muer($('#mesures'), frHtml(mesuresHtml([
      { nom: 'Vent', kmh: val(w.w), limite: L.wind, x: `m|w|${v.t}` },
      { nom: 'Rafales', kmh: val(w.g), limite: L.gust, x: `m|g|${v.t}` },
      { nom: 'De travers', limite: L.cross, ...axe },
    ], S.settings.speed)));
  }

  function suivi(v) {
    $('#suiviH').textContent = `${v.h}\u00a0h`;
    const b = $('#suiviV');
    b.className = `pilule v${v.r.level}`;
    b.innerHTML = `${icon(VERDICT_ICON[v.r.level])}${esc(VERDICT_NAME[v.r.level])}`;
    const C = teintes(v).map(css);
    const W = largeur();
    $('#suiviCiel').innerHTML = `<svg width="${W}" height="130" viewBox="0 0 390 130" preserveAspectRatio="none"><rect width="390" height="130" fill="${C[0]}"/><path d="M0 76c60 -9 130 8 200 1s120 -6 190 -2V130H0Z" fill="${C[1]}"/><path d="M0 104c70 8 130 -6 200 0s120 6 190 -1V130H0Z" fill="${C[2]}"/></svg>`;
  }

  // ------------------------------------------------------------ rubans et jours (communs aux autres onglets)
  function lier(el) { rubans.push(relierRuban(el, (i) => { const L = ctx.heures(S.day); if (L[i]) ctx.choisir(L[i]); })); }
  // Sur grand écran, on parcourt aussi la journée dans le ciel
  function lierJournee(el) {
    glisser(el, (x) => {
      const n = ctx.heures(S.day).length;
      const b = $('#ruban').getBoundingClientRect();
      return n && (grandEcran() || ecranCouche()) ? Math.min(n - 1, Math.max(0, Math.floor(((x - b.left) / Math.max(1, b.width)) * n))) : -1;
    }, () => ctx.heures(S.day).indexOf(S.t), (i) => ctx.choisir(ctx.heures(S.day)[i]));
  }
  // Les courbes du vent et la bande du ciel suivent le doigt, comme le ruban
  function lierCourbe(el) {
    glisser(el, (x) => {
      const n = ctx.heures(S.day).length;
      const b = el.getBoundingClientRect();
      return n ? Math.min(n - 1, Math.max(0, Math.floor(((x - b.left - MARGE) / Math.max(1, b.width - 2 * MARGE)) * n))) : -1;
    }, () => ctx.heures(S.day).indexOf(S.t), (i) => ctx.choisir(ctx.heures(S.day)[i]));
  }
  function rubansMaj(v) { for (const maj of rubans) maj({ etats: v.etats, sel: v.i }); }
  const niveau = (t) => { const r = S.verdicts && S.verdicts.get(t); return r ? r.level : null; };
  function joursMaj(v) {
    const now = ctx.maintenant();
    const today = now.slice(0, 10);
    const L = ctx.jours().map((day, i) => {
      const s = jourCourt(day);
      return { nom: jourNom(day.date, today), etats: ctx.heures(i).map((t) => ({ level: niveau(t), passe: t.slice(0, 13) < now.slice(0, 13) })), texte: fr(s.texte), cls: s.cls };
    });
    const html = joursHtml(L, S.day);
    document.querySelectorAll('.jours').forEach((e) => muer(e, html));
    const day = ctx.jours()[S.day];
    const why = slotWhy(day, today, now);
    const t = why.length ? why.map((w) => `<b>${esc(w.label)}</b> : ${esc(w.text)}.`).join(' ') : day && day.slots ? `${esc(slotSummary(day.slots).text)}.` : day && day.evals.length ? 'Le jour aéronautique est fini.' : '';
    $('#jourTxt').innerHTML = frHtml(`${t}${v.win ? ` Jour aéronautique de ${heureFr(minToHHMM(v.win.start))} à ${heureFr(minToHHMM(v.win.end))}.` : ''}`);
  }

  // ------------------------------------------------------------ la suite
  // Une ligne par heure du ruban : le plus fort et le plus faible des modèles, et la direction du plus fort
  function heuresDuVent(times) {
    return times.map((t) => {
      let dir = null;
      let fort = -1;
      for (const m of MODELS) {
        const md = S.data.models[m.key];
        const k = md ? md.idx.get(t) : undefined;
        if (k != null && isNum(md.w10[k]) && isNum(md.d10[k]) && md.w10[k] > fort) { fort = md.w10[k]; dir = md.d10[k]; }
      }
      return { t, ...statsAt(S.data, t), dir };
    });
  }
  const largeurSec = () => { const e = $('#secVent'); return Math.round((e && e.clientWidth ? e.clientWidth : largeur() - 40) + 40); };

  function vent(v) {
    const L = S.profile.limits;
    const unit = S.settings.speed;
    const H = heuresDuVent(v.times);
    $('#ventTxt').textContent = fr(phraseVent(v.h, H[v.i], unit));
    $('#ventGraphe').innerHTML = ventGraphe({ H, sel: v.i, lim: L, unit, W: largeurSec() });
    $('#ventTable').innerHTML = frHtml(cinqHeures({ d: S.data, H, sel: v.i, lim: L, unit, limite: L.aloft }));
    const p = v.r.proba;
    // Scénarios non reçus cette fois, gardés d'un téléchargement précédent : on dit de quand
    const sc = p ? `${p.n} scénarios ${p.label}${p.at ? ` (reçus ${whenLabel(p.at, Date.now(), S.data.timezone, S.data.utcOffset)})` : ''}` : '';
    $('#ventSc').textContent = fr(!p ? `Pas de scénarios d'ensemble à ${v.h} h.` : p.p <= 0 ? `Aucun des ${sc} ne dépasse tes limites à ${v.h} h.` : `${Math.round(p.p * 100)} % des ${sc} dépassent tes limites à ${v.h} h.`);
    const hd = v.r.heading;
    const terr = ctx.terrain();
    const pr = S.profile;
    const piste = !terr ? 'axe de décollage à renseigner' : terr.anyDir ? 'terrain toutes directions' : `axe ${ctx.pad3(terr.axis)}°\u00a0/\u00a0${ctx.pad3(terr.axis + 180)}°`;
    $('#ventProfil').innerHTML = `${frHtml(esc(`${hd ? `Décollage face au vent : cap ${ctx.pad3(hd.deg)}°, vent de face ≈ ${fmtSpeed(Math.max(0, hd.head), unit)} ${speedLabel(unit)}. ` : ''}Jugé pour toi : ${LEVEL_NAMES[pr.level].toLowerCase()}, ${pr.launch === 'pied' ? 'à pied' : 'en chariot'}${pr.custom ? ', limites perso' : ''}, ${piste}.`))} <button type="button" class="linkbtn" data-aller="${terr ? 'profil' : 'axe'}">Modifier</button>`;
  }

  function cielSec(v) {
    const md = v.md;
    const box = $('#secCiel');
    box.hidden = !md;
    if (!md) return;
    const sol = v.soleil;
    $('#cielBande').innerHTML = cielBande({ md, times: v.times, sel: v.i, W: largeurSec(), lever: sol && sol.lever, coucher: sol && sol.coucher, theme: thm() });
    const k = md.idx.get(v.t);
    const hu = S.settings.height;
    const t2 = k == null ? null : md.t2[k];
    const base = k == null ? null : (cloudBaseAt(md, k) || {}).base;
    const pl = v.r.worst && v.r.worst.precip ? v.r.worst.precip.val : null;
    $('#cielTxt').textContent = fr(k == null || !isNum(t2) ? `${labelOf(S.settings.model)} ne va pas jusqu'à ${v.h} h ce jour-là.`
      : `À ${v.h} h, ${Math.round(t2)} °C, ${isNum(base) ? (base > 3000 ? `base des nuages à plus de ${hu === 'ft' ? '9 800 ft' : '3 000 m'}` : `base des nuages vers ${fmtHeight(base, hu)}`) : 'base des nuages inconnue'}, ${!isNum(pl) ? 'pluie inconnue' : pl >= 0.1 ? 'pluie prévue' : pl > 0 ? 'bruine possible' : 'pas de pluie'}.`);
    $('#cielFaits').innerHTML = frHtml(cielFaits({ d: S.data, t: v.t, md, r: v.r, lim: S.profile.limits, hu }));
    $('#cielSrc').textContent = fr(`Nuages, température et inversion : ${labelOf(S.settings.model)}. Le reste : le moins favorable des modèles, comme le verdict.`);
  }

  function coupe(v) {
    const sol = v.soleil;
    const C = ciel(sol ? Math.min(Math.max(v.h, sol.lever + 2), sol.coucher - 3) : 12, { lever: sol && sol.lever, coucher: sol && sol.coucher, theme: thm() });
    $('#airCoupe').innerHTML = S.airAn && !$('#airBlock').hidden ? frHtml(coupeAir({ an: S.airAn, W: largeurSec(), C, nom: S.loc.name, unite: S.settings.height, croisiere: S.machine && S.machine.cruiseM ? S.machine.cruiseM : 300 })) : '';
  }

  // Tableaux complets : dessinés seulement quand leur volet est ouvert
  function tableaux(v) {
    const d = S.data;
    const lim = S.profile.limits.aloft;
    const cols = buildColumns(d, d.dates[S.day], S.settings, ctx.maintenant());
    $('#sunLine').innerHTML = frHtml(sunLine(cols));
    const garde = ctx.garderCase(() => {
      if ($('#toutSol').open) $('#surfaceTable').innerHTML = frHtml(buildSurfaceTable(d, cols, S.settings, { verdicts: S.verdicts, profileLabel: LEVEL_NAMES[S.profile.level], limite: lim }));
      if ($('#toutAlti').open) {
        $('#profileTable').innerHTML = frHtml(buildProfileTable(d, cols, S.settings, S.settings.model, lim));
        $('#skyTable').innerHTML = frHtml(buildSkyTable(d, cols, S.settings, S.settings.model));
      }
    });
    ctx.bords(v, !garde);
  }

  function frais() {
    const f = fraicheur({ d: S.data, meta: S.meta, fetchedAt: S.fetchedAt, vieux: ctx.vieux() });
    $('#fraisTitre').textContent = fr(f.titre);
    $('#fraisTxt').textContent = fr(f.texte);
  }

  // Tout ce qui dépend de l'heure ; pendant que le doigt glisse en haut de page, le bas suit un peu après
  function heure(v, vite = false) {
    mesures(v);
    rubansMaj(v);
    apercu();
    hero(v); // en dernier : la coupe du ciel prend la place que les autres lui laissent
    suivi(v);
    clearTimeout(suite);
    const reste = () => { vent(v); cielSec(v); coupe(v); ctx.bords(v); };
    if (vite && window.scrollY < 40) suite = setTimeout(reste, 140);
    else reste();
  }

  function tout(v) {
    joursMaj(v);
    heure(v);
    tableaux(v);
    frais();
  }

  return { ventA, tout, heure, hero, suivi, joursMaj, rubansMaj, tableaux, lier, lierCourbe, lierJournee, plafonds, nomJour: jourNom };
}
