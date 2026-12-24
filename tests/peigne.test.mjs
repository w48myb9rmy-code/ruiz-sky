// Peigne fin (v1.7.1) : les petites anomalies corrigées ne doivent pas revenir
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { limitText } from '../js/airspace.js';
import { windFrom } from '../js/units.js';

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const HTML = lire('index.html');
const APP = lire('js/app.js');
const VOL = lire('js/flightui.js');
const CARTE = lire('js/map.js');

test('liens vers un autre site : toujours dans un nouvel onglet (un toucher par erreur ne quitte pas l’appli)', () => {
  const liens = [...HTML.matchAll(/<a\s[^>]*href="https?:\/\/[^"]+"[^>]*>/g)].map((m) => m[0]);
  assert.ok(liens.length >= 8, 'les liens de la page sont bien trouvés');
  for (const a of liens) {
    assert.match(a, /target="_blank"/, a);
    assert.match(a, /rel="noopener"/, a);
  }
  // crédits des fonds de carte et du radar, écrits par le code (Leaflet est cité au bas de la page et dans l'aide)
  const credits = [lire('js/config.js'), CARTE].flatMap((src) => [...src.matchAll(/<a href="https?:[^>]+>/g)].map((m) => m[0]));
  assert.ok(credits.length >= 4, 'IGN (plan et photo), OpenStreetMap, RainViewer');
  assert.match(HTML, /affichage <a href="https:\/\/leafletjs\.com\/"/);
  for (const a of credits) assert.match(a, /target="_blank" rel="noopener"/, a);
});

test('changer de terrain pendant un téléchargement : la prévision du nouveau terrain repart aussitôt', () => {
  const debut = APP.indexOf('async function refresh(');
  const corps = APP.slice(debut, APP.indexOf('\n}\n', debut));
  // à la fin de l'ancien téléchargement, la demande du nouveau lieu (écartée entre-temps) est relancée
  assert.match(corps, /finally \{[\s\S]*renderAll\(\);[\s\S]*if \(S\.loc && loc !== S\.loc\) refresh\(\);/);
  // pendant le téléchargement d'un lieu sans prévision gardée : la silhouette, pas « Pas de prévision à afficher »
  assert.match(corps, /renderStatus\(\);[\s\S]{0,200}renderWaiting\(!!\(S\.data && S\.data\.times\.length\)\);/);
  // et rien de l'ancien lieu n'est rangé dans l'affichage du nouveau
  assert.match(corps, /const kept = store\.saveForecast\(loc, [^\n]+, fetchedAt\);[\s\S]*?if \(loc !== S\.loc\) return;\s*S\.stationFc = stationFc;/);
  assert.match(corps, /if \(loc === S\.loc\) S\.lastError = /, 'une erreur de l’ancien lieu ne s’affiche pas sur le nouveau');
});

test('vol : la position refusée s’écrit sur la carte, avec sa raison ; la trace est gardée quand l’appli passe en arrière-plan', () => {
  assert.match(VOL, /F\.pos \? `<p class="l0">[^`]*Aucune alerte<\/span><\/p>` : F\.gpsError \? `<p class="l1">[^`]*<b>Pas de position<\/b> <span>\$\{esc\(F\.gpsError\)\}<\/span>/);
  assert.doesNotMatch(VOL, /Réglages › Safari › Position/, 'ce chemin n’existe plus depuis iOS 18');
  assert.match(VOL, /Réglages › Confidentialité et sécurité › Service de localisation/);
  assert.match(VOL, /visibilitychange[\s\S]{0,200}else saveCurrent\(\);/);
  assert.doesNotMatch(VOL, /fname = `vol-\$\{new Date\(f\.start\)\.toISOString\(\)/, 'nom du fichier GPX à l’heure du terrain, comme son titre');
});

test('manifeste : mêmes couleurs que l’en-tête, même description que la page', () => {
  const man = JSON.parse(lire('manifest.webmanifest'));
  const hdr = lire('css/app.css').match(/--hdr1: (#[0-9a-f]{6})/)[1];
  assert.equal(man.theme_color, hdr);
  assert.equal(man.background_color, hdr);
  assert.match(HTML, new RegExp(`<meta name="theme-color" content="${hdr}">`));
  assert.equal(HTML.match(/<meta name="description" content="([^"]+)">/)[1], man.description);
});

test('écritures d’aviation : niveau de vol à trois chiffres, vent du nord à 360°, vent nul « calme »', () => {
  assert.equal(limitText([95, 6, 2]), 'FL 095 (≈ 9 500 ft)');
  assert.equal(windFrom(0, 12, { deg: true }), 'du N (360°)');
  assert.equal(windFrom(0, 0, { deg: true }), 'calme');
  // le détail d'une case écrit la direction comme la carte : trois chiffres
  assert.doesNotMatch(APP, /\(\$\{Math\.round\((r\.)?dir\)\}°\)/);
});

test('page : image satellite avec une source dès le départ, titres et phrases sans coupure dans « au-dessus »', () => {
  assert.match(HTML, /<img id="satImg" src="data:image\/gif;base64,[^"]+" alt=/);
  assert.match(HTML, /<h2>L’espace aérien <span class="nb">au‑dessus<\/span> du terrain<\/h2>/);
  assert.doesNotMatch(HTML.slice(HTML.indexOf('<body>')).replace(/<[^>]*>/g, ''), /\bau-d(essus|elà|essous)/i, '« au‑dessus » ne se coupe pas en fin de ligne');
  assert.doesNotMatch(HTML, /&nbsp;/, 'une seule écriture de l’espace insécable dans la page');
});
