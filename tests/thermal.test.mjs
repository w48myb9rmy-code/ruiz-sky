// Thermiques estimés : plafond (méthode de la bulle) et force (W*)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dryThermalTop, wStar, thermalClass, thermalAt, DRY_LAPSE, TRIGGER } from '../js/thermal.js';

// Profil « couche mélangée » : adiabatique sèche jusqu'à zi, puis inversion de +3 °C
function mixed(t2, zi) {
  const L = [{ h: 2, t: t2 }];
  for (const h of [100, 300, 500, 750, 1000, 1500, 2000, 3000]) {
    const t = h <= zi ? t2 - DRY_LAPSE * (h - 2) : t2 - DRY_LAPSE * (zi - 2) + 3 - 0.0065 * (h - zi);
    L.push({ h, t });
  }
  return L;
}

test('couche mélangée jusqu’à 1 000 m : plafond juste au-dessus, stoppé par l’inversion', () => {
  const r = dryThermalTop(mixed(20, 1000), 20);
  assert.ok(r && !r.capped);
  assert.ok(r.top > 1000 && r.top < 1500, `plafond ${Math.round(r.top)} m`);
});

test('matin avec inversion au sol : pas de thermique', () => {
  const L = [{ h: 2, t: 8 }, { h: 50, t: 10 }, { h: 100, t: 11 }, { h: 500, t: 9 }, { h: 1000, t: 6 }, { h: 1500, t: 3 }];
  const r = dryThermalTop(L, 8);
  assert.ok(r.top < 50, `plafond ${r.top}`);
  assert.equal(wStar(150, r.top, 8), 0);
});

test('profil trop court (un seul niveau) : pas d’estimation', () => {
  assert.equal(dryThermalTop([{ h: 2, t: 15 }], 15), null);
  assert.equal(dryThermalTop([{ h: 2, t: 15 }, { h: 100, t: 14 }, { h: 200, t: 13 }], 15), null);
});

test('air instable sur tout le profil : plafond au dernier niveau, signalé', () => {
  const L = [{ h: 2, t: 25 }, { h: 500, t: 18 }, { h: 1500, t: 6 }, { h: 3000, t: -12 }];
  const r = dryThermalTop(L, 25);
  assert.ok(r.capped);
  assert.equal(r.top, 3000);
});

test('W* : ordres de grandeur connus', () => {
  // été, plein soleil, 1 500 m de couche : thermiques forts (≈ 2 m/s)
  const ete = wStar(800, 1500, 25);
  assert.ok(ete > 1.8 && ete < 2.6, `été ${ete.toFixed(2)}`);
  // hiver, soleil bas, 400 m : faibles
  const hiver = wStar(250, 400, 6);
  assert.ok(hiver > 0.6 && hiver < 1.1, `hiver ${hiver.toFixed(2)}`);
  // nuit : rien
  assert.equal(wStar(0, 800, 12), 0);
  assert.equal(thermalClass(ete), 3);
  assert.equal(thermalClass(hiver), 1);
  assert.equal(thermalClass(0.2), 0);
  assert.equal(thermalClass(null), null);
});

test('cumulus : le plafond utile s’arrête à la base des nuages', () => {
  const md = { t2: [20], td2: [14], swr: [700], temps: [mixed(20, 1500)] };
  const r = thermalAt(md, 0);
  assert.equal(r.cu, 750); // 125 m par °C d'écart (6 °C)
  assert.equal(r.top, 750);
  assert.ok(r.w > 1 && r.cls >= 2);
});

test('sans rayonnement ou sans profil : pas d’estimation', () => {
  assert.equal(thermalAt({ t2: [20], td2: [10], swr: [null], temps: [mixed(20, 1000)] }, 0), null);
  assert.equal(thermalAt({ t2: [20], td2: [10], swr: [600], temps: [[{ h: 2, t: 20 }]] }, 0), null);
  assert.equal(TRIGGER > 0, true);
});
