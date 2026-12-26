// RUIZ SKY — l'écran Windgram : la journée au-dessus du terrain, l'air étage par étage, la vitesse sol (v1.8.0)
import { $, isNum, esc, fr, frHtml, fmtDec, dayLabel, muer, ecranCouche } from './util.js';
import { fmtSpeed, speedLabel, cardinal, windDeg, fmtHeight } from './units.js';
import { interpolateProfile, findInversion, cloudBaseAt } from './wind.js';
import { thermalAt, TH_NAMES } from './thermal.js';
import { WG_MODELS, profileAt, freezingLevel, stability } from './windgram.js';
import { labelOf, modelByKey } from './ui.js';
import { TONS, ton, FAMILLES, famille, dard, ventDe, seuils, encreSur, ciel, css, mix } from './teintes.js';
import { PORTEES, porteeDe, nomHauteur, journee, sceneWg, heureSous, hauteurSous, airSvg } from './wgscene.js';

const HT = (t) => Number(t.slice(11, 13));
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

export function creerWindgram(ctx) {
  const { S } = ctx;
  let rang = 3; // hauteur lue (0 : le sol)
  let sc = null; // dernière scène dessinée
  let grand = null; // scène du plein écran
  let angle = 0;
  const memo = new Map();

  const unite = () => (S.settings.height === 'ft' ? 'ft' : 'm');
  const portee = () => porteeDe(S.settings.wgPortee);
  const hauteurs = () => PORTEES[unite()][portee()];
  const modele = () => ctx.modele();
  const jourDe = (v, mk) => journee({ md: S.data.models[mk], ext: ctx.ext(mk), times: v.times, zs: hauteurs(), niveau: (t) => { const r = S.verdicts.get(t); return r ? r.level : null; }, passe: (t) => t.slice(0, 13) < ctx.maintenant().slice(0, 13) });

  // Écran large et bas (téléphone couché) ou ordinateur : chaque heure a sa flèche et son chiffre
  const enLarge = (W) => W >= 700;
  // Ordonnées des dix lignes, du sol (y0) au plus haut (yh) : les neuf hauteurs à écart égal, le sol un peu plus près de
  // la première (au moins « mini » px), davantage quand l'écran est haut
  const lignesY = (y0, yh, mini) => { const yb = y0 - Math.min(64, Math.max(mini, ((y0 - yh) / 9) * 0.8)); return [y0, ...Array.from({ length: 9 }, (_, r) => yb - ((yb - yh) / 8) * r)]; };

  function options(v, mk, J) {
    return {
      J, zs: hauteurs(), sel: v.i, rang, limite: S.profile.limits.aloft, unit: S.settings.speed, unite: unite(), theme: ctx.palette(),
      lever: v.soleil && v.soleil.lever, coucher: v.soleil && v.soleil.coucher, plafonds: ctx.P.plafonds(4000), memo, cle: `${mk}|${v.date}|${portee()}|${S.fetchedAt}|${ctx.frais(mk) ? 1 : 0}|${v.times.length}`,
      resume: `${labelOf(mk)}, vent au-dessus de ${S.loc.name}, ${dayLabel(v.date, ctx.maintenant().slice(0, 10))}, de ${HT(v.times[0])} h à ${HT(v.times[v.times.length - 1])} h, du sol à ${nomHauteur(hauteurs()[9], unite(), true)}`,
    };
  }

  function poser(v, mk) {
    const el = $('#wgHero');
    const J = jourDe(v, mk);
    const W = el.clientWidth || 390;
    const couche = ecranCouche();
    const H = Math.max(couche ? 290 : 430, el.clientHeight || 582);
    const T = el.querySelector('.wgtitres');
    const bas = T.offsetTop + T.offsetHeight;
    const L = couche || enLarge(W);
    const yh = bas + (couche ? 30 : L ? 40 : 49);
    // Téléphone couché : rien sous l'encoche ni sous les coins arrondis
    const st = getComputedStyle(T);
    const [mg, md] = couche ? [parseFloat(st.paddingLeft) - 14, parseFloat(st.paddingRight) - 14] : [0, 0];
    const x0 = mg + (L ? 74 : 20) - (couche ? 14 : 0);
    const x1 = W - md - (L ? 26 : 20) + (couche ? 10 : 0);
    // Sous le dessin, le ruban garde l'alignement de ses colonnes
    $('#rubanW').style.marginLeft = L ? `${x0}px` : '';
    $('#rubanW').style.marginRight = L ? `${W - x1}px` : '';
    sc = sceneWg({ ...options(v, mk, J), W, H, YS: couche ? lignesY(H - 29, yh, 23) : lignesY(H - 35, yh, 31), bord: H - (couche ? 17 : 6), x0, x1, axe: L ? x0 - 12 : 31, nues: bas + (couche ? 3 : L ? 11 : 8), titres: bas - 5, heures: couche, marge: md });
    $('#wgCiel').innerHTML = sc.svg;
    $('#wgChiffres').innerHTML = sc.chiffres + sc.axe + frHtml(sc.etiquettes);
    muer($('#wgRegle'), sc.regle);
    const t = $('#wgTrait');
    t.hidden = sc.large || sc.vide;
    t.style.left = `${Math.round(sc.xsel * 10) / 10}px`;
    t.style.top = `${Math.round(yh - 17)}px`;
    document.documentElement.style.setProperty('--sur', S.settings.theme === 'sun' ? '#0C1D33' : '#FFFFFF');
    const soleil = { lever: v.soleil && v.soleil.lever, coucher: v.soleil && v.soleil.coucher };
    const C = ciel(v.h, soleil)[0];
    ctx.barre(css(ctx.palette() === 'nuit' ? mix(C, [11, 22, 38], 0.5) : C));
    lu(v, mk, J);
    if (sc.vide) $('#wgChiffres').innerHTML = `<p class="wgvide">${esc(fr(`${labelOf(mk)} ne prévoit pas ce jour-là : choisis un autre modèle.`))}</p>`;
    return J;
  }

  // La valeur lue : force, famille, hauteur, direction, et ce qu'en disent les autres modèles
  function lu(v, mk, J) {
    const u = S.settings.speed;
    const lim = S.profile.limits.aloft;
    const z = hauteurs()[rang];
    const w = J[v.i] && J[v.i].vents[rang];
    const c = w ? ton(w.v, lim) : null;
    $('#wgV').textContent = w ? fmtSpeed(w.v, u) : '—';
    $('#wgU').textContent = speedLabel(u);
    const f = $('#wgF');
    f.hidden = !w;
    if (w) { f.textContent = FAMILLES[famille(c)]; f.style.background = TONS[c][0]; f.style.color = encreSur(hex(TONS[c][0])); }
    $('#wgOu').textContent = fr(`${z < 5 ? 'au sol' : `à ${nomHauteur(z, unite(), true)}`}, à ${v.h} h`);
    $('#wgD').textContent = !w ? 'pas de donnée' : $('#wgHero').clientWidth < 350 && w.v >= 1 ? `vent ${cardinal(w.d)}` : ventDe(w.d, w.v);
    const L = WG_MODELS.map((k) => { const md = S.data.models[k]; const q = md ? md.idx.get(v.t) : null; if (q == null) return null; if (z < 5) return md.w10[q]; const r = interpolateProfile(profileAt(md, ctx.ext(k), q).wind, z); return r ? r.speed : null; }).filter(isNum);
    const lo = Math.min(...L);
    const hi = Math.max(...L);
    $('#wgE').textContent = !L.length ? '' : L.length === 1 ? 'un seul modèle' : fmtSpeed(lo, u) === fmtSpeed(hi, u) ? 'modèles d’accord' : `modèles : ${fmtSpeed(lo, u)} à ${fmtSpeed(hi, u)}`;
    const b = $('#wgB');
    if (w && w.v >= 1) {
      const a = w.d + 180;
      angle += ((((a - angle) % 360) + 540) % 360) - 180;
      muer(b, `<svg viewBox="-33 -33 66 66" aria-hidden="true"><circle r="32" fill="#fff"/><path d="M0 -30V-26M30 0H26M0 30V26M-30 0H-26" stroke="#0C1D33" stroke-width="2" stroke-linecap="round" opacity=".45"/><g style="transform:rotate(${Math.round(angle)}deg)"><path d="${dard(0, 0, 30 + Math.min(w.v, 20) * 0.3, 180, 2.15)}" fill="${TONS[c][0]}" stroke="${TONS[c][1]}" stroke-width="1.7" stroke-linejoin="round"/></g></svg>`);
    } else b.innerHTML = '<svg viewBox="-33 -33 66 66" aria-hidden="true"><circle r="32" fill="#fff"/><path d="M0 -30V-26M30 0H26M0 30V26M-30 0H-26" stroke="#0C1D33" stroke-width="2" stroke-linecap="round" opacity=".45"/><circle r="6" fill="none" stroke="#51627A" stroke-width="2.4"/></svg>';
    const g = $('#wgRang');
    g.value = String(rang);
    g.setAttribute('aria-valuetext', `${nomHauteur(z, unite(), true)}, ${w ? `${fmtSpeed(w.v, u)} ${speedLabel(u)}` : 'pas de donnée'}`);
    $('#wgLu').dataset.x = `w|${v.t}`;
  }

  // ------------------------------------------------------------ la suite
  function suite(v, mk) {
    const md = S.data.models[mk];
    const k = md.idx.get(v.t);
    const u = S.settings.speed;
    const lim = S.profile.limits.aloft;
    const hu = unite();
    const top = hauteurs()[9];
    const box = $('#airDessin');
    const ok = k != null;
    const pr = ok ? profileAt(md, ctx.ext(mk), k) : null;
    const th = ok ? thermalAt(md, k) : null;
    const therm = th && th.cls ? th : null;
    const inv = pr && pr.temp.length > 1 ? findInversion(pr.temp) : null;
    const base = ok ? (cloudBaseAt(md, k) || {}).base : null;
    const zs = hauteurs();
    const vents = !pr ? [] : [1, 3, 5, 6, 7, 8, 9].map((b) => { const r = interpolateProfile(pr.wind, zs[b]); return r ? { z: zs[b], v: r.speed, d: r.dir } : null; }).filter(Boolean);
    const W = Math.round(box.parentElement.clientWidth + 40);
    const dessin = pr ? airSvg({ profils: v.times.map((t) => { const q = md.idx.get(t); return q == null ? null : profileAt(md, ctx.ext(mk), q); }), i: v.i, W, top, unite: hu, theme: ctx.palette(), therm, inversion: inv, vents, limite: lim, unit: u }) : null;
    box.innerHTML = dessin || '';
    box.hidden = !dessin;
    const H = (z) => fmtHeight(z, hu);
    const F = [];
    const fait = (c, t, d) => F.push(`<li style="--c:${c}"><b>${esc(t)}</b><span>${esc(d)}</span></li>`);
    if (pr) {
      if (inv) fait('#6B57A5', `Inversion ${inv.base <= 2 ? 'du sol' : `de ${H(inv.base)}`} à ${H(inv.top)}`, `Il fait ${fmtDec(inv.delta, inv.delta < 10 ? 1 : 0)} °C de plus en haut de cette couche. Elle bloque l'air en dessous : le vent forcit souvent dès qu'on la traverse.`);
      else fait('#8FA6BD', `Pas d'inversion sous ${hu === 'ft' ? '3 300 ft' : '1 000 m'}`, 'L\'air se refroidit régulièrement en montant.');
      if (therm) fait('#E0A800', `Thermiques ${TH_NAMES[therm.cls]}, ${fmtDec(therm.w, 1)} m/s`, `${therm.cls < 2 ? 'Quelques remous' : 'L\'air est brassé'} du sol ${therm.capped ? 'à plus de' : 'jusqu\'à'} ${H(therm.top)}${therm.cu != null ? ', arrêté là par les cumulus' : ''}.${therm.cls > 1 ? ' Attends-toi à être secoué.' : ''}`);
      else fait('#8FA6BD', th ? 'Pas de thermiques notables' : 'Thermiques : pas d\'estimation à cette heure', th ? 'L\'air ne monte pas tout seul à cette heure.' : 'Le profil de température du modèle est incomplet.');
      const seg = stability(pr.temp, pr.elev).filter((q) => q.kind !== 'stable' && q.h1 - q.h0 > 20 && q.h0 < top);
      const abs = seg.filter((q) => q.kind === 'abs');
      const cond = seg.filter((q) => q.kind === 'cond');
      const etendue = (L) => `${L[0].h0 <= 2 ? 'du sol' : `de ${H(L[0].h0)}`} à ${H(Math.min(top, L[L.length - 1].h1))}`;
      if (abs.length) fait('#C7352B', `Air franchement instable ${etendue(abs)}`, 'Il se refroidit plus vite que l\'air qui monte : une bulle chaude accélère en montant.');
      else if (cond.length) fait('#2F9E5B', `Instable seulement si l'air est saturé, ${etendue(cond)}`, 'Tant qu\'il n\'y a pas de nuage à cette hauteur, l\'air reste calme.');
      else fait('#2F9E5B', 'Air stable sur toute la hauteur', 'Rien ne le pousse à monter.');
      if (isNum(base)) fait('#7FA9C4', base > 3000 ? `Base des nuages à plus de ${hu === 'ft' ? '9 800 ft' : '3 000 m'}` : `Base des nuages vers ${H(base)}`, isNum(md.clow[k]) ? `${Math.round(md.clow[k])} % du ciel pris par les nuages bas.` : 'Estimée d\'après l\'humidité de l\'air.');
      const fz = freezingLevel(pr.temp);
      if (fz != null) fait('#2F6FA8', fz <= 2 ? 'Gel dès le sol' : `0 °C vers ${H(pr.elev + fz)} d'altitude`, `Au sol, il fait ${Math.round(md.t2[k])} °C.`);
    }
    $('#airFaits').innerHTML = frHtml(F.join(''));
    $('#airPh').textContent = fr(!pr ? `Pas de donnée à ${v.h} h pour ${labelOf(mk)}.` : `À ${v.h} h, ${therm ? (md.clow[k] > 70 ? 'l\'air est brassé sous un ciel couvert.' : 'le soleil chauffe le sol et l\'air se met à monter.') : inv && inv.base <= 2 ? 'l\'air est calme et stable : le froid de la nuit reste collé au sol.' : 'l\'air est stable, sans rien qui le fasse monter.'}`);

    // Vitesse sol : vitesse air de sa machine, vent de face ou dans le dos
    const tas = S.machine.tas;
    const lignes = pr ? [7, 6, 5, 3, 2, 1].map((b) => { const r = interpolateProfile(pr.wind, zs[b]); return r ? { b, z: zs[b], v: r.speed } : null; }).filter(Boolean) : [];
    const max = Math.max(tas * 2, ...lignes.map((q) => tas + q.v));
    const barre = (x) => Math.max(1.5, (x / max) * 100);
    $('#vitesses').innerHTML = !lignes.length ? '' : `<div class="vt0" aria-hidden="true"><span></span><span>face au vent</span><span>vent dans le dos</span></div>${lignes.map((q) => {
      const f = tas - q.v;
      const c = TONS[ton(q.v, lim)];
      return `<div class="vt1${q.b === rang ? ' lu' : ''}" role="img" aria-label="${esc(`À ${nomHauteur(q.z, hu, true)} : ${f > 0.5 ? `${fmtSpeed(f, u)} ${speedLabel(u)} face au vent` : 'tu recules face au vent'}, ${fmtSpeed(tas + q.v, u)} vent dans le dos`)}"><span>${esc(nomHauteur(q.z, hu, true))}</span>`
        + `<span class="vf${f <= 10 ? ' peu' : ''}"><b>${f > 0.5 ? esc(fmtSpeed(f, u)) : 'tu recules'}</b><i style="width:${barre(Math.max(0, f)) * 1.7}%;background:${c[0]}"></i></span><span class="vd"><i style="width:${barre(tas + q.v) * 0.84}%;background:${c[0]}"></i><b>${esc(fmtSpeed(tas + q.v, u))}</b></span></div>`;
    }).join('')}`;
    const q3 = lignes.find((q) => q.b === 3) || lignes[0];
    $('#vitPh').innerHTML = q3 ? `${frHtml(esc(`À ${nomHauteur(q3.z, hu, true)} et à ${v.h} h, ${tas - q3.v > 0.5 ? `${fmtSpeed(tas - q3.v, u)} ${speedLabel(u)} face au vent` : 'tu recules face au vent'}, ${fmtSpeed(tas + q3.v, u)} avec le vent dans le dos. Calculé pour ta vitesse air de ${fmtSpeed(tas, u)} ${speedLabel(u)}.`))} <button type="button" class="linkbtn" data-aller="machine">Modifier</button>` : 'Pas de vent en altitude à cette heure pour ce modèle.';
  }

  function legende() {
    const u = S.settings.speed;
    const s = seuils(S.profile.limits.aloft);
    const v = (x) => fmtSpeed(x, u);
    const ex = [[s[0] * 0.75, `moins de ${v(s[1])}`], [(s[1] + s[2]) / 2 + 1, `de ${v(s[1])} à ${v(s[3])}`], [(s[3] + s[4]) / 2, `de ${v(s[3])} à ${v(s[4])}`], [(s[5] + s[6]) / 2, `de ${v(s[4])} à ${v(s[6])}`], [(s[6] + s[7]) / 2, `de ${v(s[6])} à ${v(s[7])}`], [s[7] * 1.15, `${v(s[7])} et plus`]];
    $('#wgFamilles').innerHTML = ex.map(([x, t], f) => { const c = TONS[ton(x, S.profile.limits.aloft)]; return `<div><span class="fam"><svg width="46" height="46" viewBox="-23 -23 46 46" aria-hidden="true"><path d="${dard(0, 0, Math.min(45, 8 + f * 7), 270, 1.72)}" fill="${c[0]}" stroke="${c[1]}" stroke-width="1.6" stroke-linejoin="round"/></svg></span><b>${esc(FAMILLES[f])}</b><small>${esc(t)}</small></div>`; }).join('');
    $('#wgLimite').textContent = fr(`${v(S.profile.limits.aloft)} ${speedLabel(u)}`);
  }

  // ------------------------------------------------------------ plein écran (téléphone tourné)
  function plein(ouvrir) {
    const el = $('#wgPlein');
    if (ouvrir === el.hidden) { el.hidden = !ouvrir; document.body.classList.toggle('wgplein', ouvrir); }
    if (!ouvrir) { grand = null; const b = $('#wgGrand'); if (b && el.contains(document.activeElement)) b.focus(); return; }
    dessinerPlein(ctx.vue());
    el.querySelector('button').focus({ preventScroll: true });
  }
  function dessinerPlein(v) {
    const mk = modele();
    if (!mk || $('#wgPlein').hidden) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tourne = vh > vw; // téléphone droit : l'écran est dessiné couché
    const W = tourne ? vh : vw;
    const H = tourne ? vw : vh;
    const cadre = $('#wgCadre');
    cadre.classList.toggle('tourne', tourne);
    cadre.style.width = `${W}px`;
    cadre.style.height = `${H}px`;
    // L'encoche et la barre d'accueil gardent leur place, de part et d'autre
    const cs = getComputedStyle(cadre);
    const g = Math.max(8, parseFloat(cs.getPropertyValue(tourne ? '--ah' : '--ag')) || 0);
    const d = Math.max(8, parseFloat(cs.getPropertyValue(tourne ? '--ab' : '--ad')) || 0);
    const J = jourDe(v, mk);
    const HS = H - 52; // sous l'herbe : le ruban et les heures
    const yh = 86;
    grand = sceneWg({ ...options(v, mk, J), W, H: HS, YS: lignesY(HS - 38, yh, 24), bord: HS - 12, x0: g + 52, x1: W - d - 14, axe: g + 46, nues: 56, titres: 44 });
    $('#wgpCiel').innerHTML = grand.svg + grand.chiffres + grand.axe + frHtml(grand.etiquettes) + (grand.vide ? `<p class="wgvide">${esc(fr(`${labelOf(mk)} ne prévoit pas ce jour-là : choisis un autre modèle.`))}</p>` : '');
    muer($('#wgpRegle'), grand.regle);
    const BL = [21, 13, 5];
    $('#wgpHeures').innerHTML = J.map((q, i) => `<span class="n${q.level == null ? 'x' : q.level}${q.passe ? ' passe' : ''}${i === v.i ? ' on' : ''}" style="left:${Math.round((grand.XS[i] - grand.ecart / 2 + 1.5) * 10) / 10}px;width:${Math.round((grand.ecart - 3) * 10) / 10}px"><i style="height:${BL[q.level] || 8}px"></i>${q.h}</span>`).join('');
    const bar = $('#wgpBarre');
    bar.style.paddingLeft = `${g}px`;
    bar.style.paddingRight = `${d}px`;
    const w = J[v.i].vents[rang];
    $('#wgpV').innerHTML = `<b>${w ? esc(fmtSpeed(w.v, S.settings.speed)) : '—'}</b> <span>${esc(speedLabel(S.settings.speed))}</span>`;
    const today = ctx.maintenant().slice(0, 10);
    $('#wgpJours').innerHTML = S.data.dates.map((q, i) => `<button type="button" data-day="${i}" aria-pressed="${i === S.day}">${esc(ctx.P.nomJour(q.date, today))}</button>`).join('');
  }

  // ------------------------------------------------------------ gestes
  // Un toucher choisit l'heure et la hauteur ; un glissement horizontal suit l'heure ; un geste vertical fait défiler la
  // page (libre : pas de page dessous, le doigt choisit tout)
  function gestes(el, scene, place, libre) {
    let d = null;
    const lire = (e, tout) => {
      const s = scene();
      if (!s) return;
      const [x, y] = place(e);
      const L = ctx.heures(S.day);
      const r = tout ? hauteurSous(y, s) : rang;
      const t = L[heureSous(x, s)];
      if (r !== rang) { rang = r; if (t === S.t) heure(ctx.vue()); }
      if (t && t !== S.t) ctx.choisir(t);
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.closest('button, input')) return;
      d = { id: e.pointerId, x: e.clientX, y: e.clientY, pris: libre || e.pointerType === 'mouse' };
      if (d.pris) { try { el.setPointerCapture(e.pointerId); } catch (x) { /* rien */ } lire(e, true); }
    });
    el.addEventListener('pointermove', (e) => {
      if (!d || d.id !== e.pointerId) return;
      if (!d.pris) {
        const dx = Math.abs(e.clientX - d.x);
        if (dx < 6 || dx < Math.abs(e.clientY - d.y)) return;
        d.pris = true;
        try { el.setPointerCapture(e.pointerId); } catch (x) { /* rien */ }
      }
      lire(e, libre || e.pointerType === 'mouse');
    });
    el.addEventListener('pointerup', (e) => {
      const q = d;
      d = null;
      if (q && q.id === e.pointerId && !q.pris && Math.abs(e.clientX - q.x) < 8 && Math.abs(e.clientY - q.y) < 8) lire(e, true);
    });
    el.addEventListener('pointercancel', () => { d = null; });
  }

  function monter(q) { const r = Math.min(9, Math.max(0, q)); if (r !== rang) { rang = r; heure(ctx.vue()); } }

  function changerPortee() {
    const z = hauteurs()[rang];
    ctx.regler({ wgPortee: portee() === 1500 ? 4000 : 1500 });
    rang = hauteurs().reduce((b, q, i) => (Math.abs(q - z) < Math.abs(hauteurs()[b] - z) ? i : b), 0);
    tout(ctx.vue());
  }
  function choisirModele(e) {
    const b = e.target.closest('button[data-model]');
    if (!b || b.disabled) return;
    ctx.regler({ wgModel: b.dataset.model });
    ctx.cacher();
    tout(ctx.vue());
  }

  function lier() {
    const hero = $('#wgHero');
    ctx.P.lier($('#rubanW'));
    gestes(hero, () => sc, (e) => { const b = hero.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }, false);
    const cadre = $('#wgCadre');
    gestes($('#wgpZone'), () => grand, (e) => { const b = cadre.getBoundingClientRect(); return cadre.classList.contains('tourne') ? [e.clientY - b.top, b.right - e.clientX] : [e.clientX - b.left, e.clientY - b.top]; }, true);
    $('#wgRang').addEventListener('input', (e) => monter(Number(e.target.value)));
    for (const s of ['#wgModels', '#wgpModels']) $(s).addEventListener('click', choisirModele);
    for (const s of ['#wgHaut', '#wgpHaut']) $(s).addEventListener('click', changerPortee);
    $('#wgGrand').addEventListener('click', () => plein(true));
    $('#wgpFermer').addEventListener('click', () => plein(false));
    $('#wgpJours').addEventListener('click', (e) => { const b = e.target.closest('button[data-day]'); if (b) ctx.choisirJour(Number(b.dataset.day)); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#wgPlein').hidden) plein(false); });
    window.addEventListener('resize', () => { if (!$('#wgPlein').hidden && S.data) dessinerPlein(ctx.vue()); });
  }

  // ------------------------------------------------------------ affichage
  function statut(mk = modele()) {
    let t = '';
    if (!mk) t = '';
    else if (ctx.frais(mk)) {
      const mode = S.wg.raw[mk].mode;
      const la = unite() === 'ft' ? '9 800 ft' : '3 000 m';
      if (mode === 'lite') t = `Le vent au-dessus de ${la} n’est pas disponible pour ce modèle.`;
      else if (mode === 'min') t = `Les nuages en altitude et le vent au-dessus de ${la} ne sont pas disponibles pour ce modèle.`;
    } else if (S.wg.loading[mk]) t = `Téléchargement de l’humidité, des nuages et du vent jusqu’à ${unite() === 'ft' ? '13 000 ft' : '4 000 m'}…`;
    else if (S.wg.err[mk]) t = `Humidité et nuages en altitude indisponibles (${S.wg.err[mk].msg}) : le reste vient de la prévision.`;
    else if (!navigator.onLine) t = 'Hors ligne : humidité et nuages en altitude indisponibles ; le reste vient de la prévision gardée.';
    const el = $('#wgStatus');
    const avant = el.hidden;
    el.textContent = fr(t);
    el.hidden = !t;
    // La ligne d'état apparaît (téléchargement lancé) : le dessin se resserre d'autant
    if (sc && avant !== el.hidden && S.view === 'windgram' && el.offsetParent) poser(ctx.vue(), mk);
  }

  function commandes(mk) {
    const d = S.data;
    const L = WG_MODELS.map((k) => `<button type="button" data-model="${k}" aria-pressed="${k === mk}"${d.models[k] ? '' : ' disabled'}>${esc(labelOf(k)).replace('-EU', '<span class="eu">-EU</span>')}</button>`).join('');
    $('#wgModels').innerHTML = L;
    $('#wgpModels').innerHTML = L;
    const t = nomHauteur(hauteurs()[9], unite(), true);
    for (const s of ['#wgHaut', '#wgpHaut']) { const b = $(s); b.querySelector('span').textContent = t; b.setAttribute('aria-label', `Du sol à ${t} : changer la hauteur du graphique`); }
  }

  function tout(v) {
    const mk = modele();
    ctx.P.joursMaj(v);
    ctx.P.rubansMaj(v);
    ctx.P.suivi(v);
    const m = mk && modelByKey(mk);
    $('#wgHero').classList.toggle('sans', !mk);
    if (!mk) { $('#wgNote').textContent = 'Aucun modèle ne donne le vent en altitude pour l’instant.'; $('#wgChiffres').innerHTML = '<p class="wgvide">Aucun modèle ne donne le vent en altitude pour l’instant.</p>'; statut(null); return; }
    commandes(mk);
    statut(mk); // d'abord : la ligne d'état prend sa place, le dessin remplit le reste
    poser(v, mk);
    suite(v, mk);
    legende();
    $('#wgNote').textContent = fr(`${m.label}, ${m.org}, maille ${m.res}${mk === 'ecmwf' ? ' (25 km en altitude)' : ''}, sol du modèle à ${Math.round(S.data.models[mk].elevation)} m${ctx.garde(mk) ? `, ${ctx.garde(mk)}` : ''}. Un seul modèle à la fois : ton verdict reste dans Prévision, au pire des cinq.`);
    dessinerPlein(v);
    ctx.assurer(mk);
  }

  function heure(v, jour = false) {
    if (jour) { tout(v); return; }
    const mk = modele();
    if (!mk) return;
    ctx.P.rubansMaj(v);
    ctx.P.suivi(v);
    poser(v, mk);
    suite(v, mk);
    dessinerPlein(v);
  }

  // Détail de la valeur lue : les quatre modèles à cette hauteur, et ce qui l'entoure
  function detail(t) {
    const mk = modele();
    const d = S.data;
    if (!mk) return null;
    const u = S.settings.speed;
    const hu = unite();
    const z = hauteurs()[rang];
    const md = d.models[mk];
    const k = md.idx.get(t);
    const lignes = WG_MODELS.map((m) => {
      const x = d.models[m];
      const q = x ? x.idx.get(t) : null;
      if (q == null) return '';
      const r = z < 5 ? (isNum(x.w10[q]) ? { speed: x.w10[q], dir: x.d10[q] } : null) : interpolateProfile(profileAt(x, ctx.ext(m), q).wind, z);
      return `<tr><td>${esc(labelOf(m))}</td><td>${!r ? '—' : r.speed < 1 ? 'calme' : `${fmtSpeed(r.speed, u)} <i>du ${cardinal(r.dir)} (${windDeg(r.dir)}°)</i>`}</td></tr>`;
    }).join('');
    const S2 = [];
    if (k != null) {
      const pr = profileAt(md, ctx.ext(mk), k);
      const r = z < 5 ? null : interpolateProfile(pr.wind, z);
      const lv = (h) => (hu === 'ft' ? `${Math.round(h / 0.3048)} ft` : `${Math.round(h)} m`);
      if (r && !r.exact) S2.push(`${labelOf(mk)} : valeur interpolée entre ${lv(r.below.h)} et ${lv(r.above.h)} sol, les deux niveaux calculés les plus proches.`);
      const pc = (x) => (isNum(x) ? `${Math.round(x)} %` : '—');
      S2.push(`Nuages bas ${pc(md.clow[k])}, moyens ${pc(md.cmid[k])}, hauts ${pc(md.chigh[k])}. Pluie ${isNum(md.precip[k]) ? `${fmtDec(md.precip[k], 1)} mm sur l'heure` : 'inconnue'}.`);
      if (z < 5 && isNum(md.gust[k])) S2.push(`Rafales au sol : ${fmtSpeed(Math.max(md.gust[k], md.w10[k] || 0), u)} ${speedLabel(u)}.`);
    }
    return `<b>Vent ${z < 5 ? 'au sol (10 m)' : `à ${nomHauteur(z, hu, true)} du sol`}</b> · ${esc(dayLabel(t.slice(0, 10), ctx.maintenant().slice(0, 10)))} à ${HT(t)} h<table>${lignes}</table><small>${S2.map(esc).join(' ')}</small>`;
  }

  return { tout, heure, statut, lier, detail, plein };
}
