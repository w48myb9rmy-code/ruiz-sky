// RUIZ SKY — onglet Prévol : tout ce qu'il faut faire avant de voler en paramoteur, dans l'ordre.
// Un point à la fois, sur sa carte ; l'aile se gonfle d'un caisson à chaque point vérifié. Dessous, la liste complète.
// Chaque point a un identifiant stable (les cases cochées sont gardées pour la journée sous ces clés).
// go : onglet de l'appli à ouvrir ; href : lien officiel (vérifié). Le texte reste général : la notice
// du matériel, la formation et le moniteur priment.
import { esc, icon } from './util.js';
import { DESSUS, BORD, SUSPENTES } from './caissons.js';

const L = {
  meteo: { href: 'https://aviation.meteo.fr/', label: 'Météo aéronautique officielle', court: 'Météo officielle' },
  sofia: { href: 'https://sofia-briefing.aviation-civile.gouv.fr/', label: 'NOTAM : SOFIA-Briefing', court: 'SOFIA-Briefing' },
  sia: { href: 'https://www.sia.aviation-civile.gouv.fr/', label: 'SIA (cartes AZBA, carte OACI)', court: 'Cartes du SIA' },
  memo: { href: 'https://ffplum.fr/images/pdf/MEMO_BD.pdf', label: 'Mémo sécurité du pilote ULM (FFPLUM)', court: 'Mémo FFPLUM' },
};

export const PREVOL = [
  {
    id: 'decide', title: 'La veille ou le matin : faut-il y aller ?',
    intro: 'À faire chez toi, avant de partir. La plupart des mauvaises journées se repèrent ici.',
    items: [
      { id: 'situation', t: 'Situation météo générale et tendance', d: 'Front, dépression ou anticyclone ? Une perturbation qui arrive, une dégradation dans la journée ou un changement de masse d\'air, c\'est souvent là que les conditions tournent. Lis la tendance sur plusieurs jours.', go: 'forecast', links: ['meteo'] },
      { id: 'verdict', t: 'Créneaux et verdict de ton terrain', d: 'Le verdict compare chaque heure à tes limites, au pire des cinq modèles. Ne retiens que les heures vertes ; une heure orange se décide sur place, avec ton moniteur. Des modèles en désaccord veulent dire une prévision incertaine : prudence.', go: 'forecast' },
      { id: 'vent-sol', t: 'Vent au sol : moyen, rafales, écart', d: 'Vent moyen et rafales dans tes limites (Réglages › Mon profil). L\'écart entre les rafales et le vent moyen dit si l\'air est agité : plus il est grand, plus le décollage à pied est difficile. Regarde aussi les heures suivantes : un vent qui forcit juste après ton décollage compte autant que celui du moment.', go: 'forecast' },
      { id: 'vent-alti', t: 'Vent en altitude et cisaillement', d: 'Vent à 300, 500 et 1 000 m (Prévision, Windgram). Un vent qui forcit vite ou tourne fort avec la hauteur secoue l\'aile. Un vent fort en altitude réduit ta vitesse sol face au vent : le retour peut devenir impossible. Pars de préférence face au vent, pour rentrer vent arrière.', go: 'windgram' },
      { id: 'thermiques', t: 'Thermiques et turbulence', d: 'Par beau temps, le soleil chauffe le sol et l\'air devient agité de la fin de matinée au milieu d\'après-midi (la bosse jaune du Windgram). En paramoteur, surtout en débutant, préfère le début de matinée et la fin de journée, quand l\'air est calme.', go: 'forecast' },
      { id: 'brise', t: 'Brise de mer, près de la côte', d: 'Par beau temps, la terre chauffe plus vite que la mer : en fin de matinée et l\'après-midi, un vent venu de la mer peut se lever et forcir en quelques dizaines de minutes, même après un matin calme. Suis le vent au sol heure par heure, en force et en direction.', go: 'forecast' },
      { id: 'orages', t: 'Nuages, pluie, orages', d: 'Pas de vol sous la pluie ni à l\'approche d\'une averse : une aile mouillée vole mal. Cumulus qui grossissent vite, nuages en tours, pictogramme « averse orageuse possible » ou CAPE élevée (Prévision, « Le ciel ») : risque d\'orage, avec des rafales violentes jusqu\'à plusieurs kilomètres du nuage. On reste au sol.', go: 'forecast' },
      { id: 'visi', t: 'Visibilité et plafond', d: 'Brume, brouillard (fréquent le matin près des marais et des estuaires), nuages bas : il faut voir loin, rester en vue du sol et loin des nuages. Regarde la visibilité et la base des nuages, et les METAR des aérodromes voisins.', go: 'forecast' },
      { id: 'officiel', t: 'Croise avec la météo aéronautique officielle', d: 'TEMSI (temps significatif), WINTEM (vents en altitude), METAR et TAF des aérodromes proches. Si les sources ne disent pas la même chose, retiens la plus défavorable.', links: ['meteo'] },
    ],
  },
  {
    id: 'air', title: 'Espace aérien et autorisations',
    intro: 'Où as-tu le droit de voler aujourd\'hui, et avec quels papiers ?',
    items: [
      { id: 'carte', t: 'Situe ton vol sur la carte aéronautique de l\'année', d: 'La carte OACI au 1/500 000 en vigueur fait foi. Repère autour de ton terrain et de ta route les CTR, TMA, zones R (réglementées), P (interdites), D (dangereuses) et RMZ (radio obligatoire : interdite sans radio), avec leurs planchers et plafonds. L\'onglet Carte et la rubrique Espace aérien t\'aident, sans remplacer la carte officielle.', go: 'map', links: ['sia'] },
      { id: 'notam', t: 'NOTAM et zones temporaires', d: 'Manifestations, travaux, exercices, terrains fermés, zones créées pour quelques heures : ils ne figurent sur aucune carte. Consulte SOFIA-Briefing pour ta zone et ton heure de vol.', links: ['sofia'] },
      { id: 'rtba', t: 'Activité militaire à très basse altitude (RTBA)', d: 'Des avions de chasse s\'entraînent très bas et très vite dans les zones du réseau RTBA ; pendant leur activité, il faut les contourner. L\'activité est publiée par NOTAM et sur les cartes AZBA du SIA, la veille à partir de 17 h, et par le serveur vocal de la circulation aérienne militaire (0 800 24 54 66). Vérifie si ta zone est concernée.', links: ['sia', 'sofia'] },
      { id: 'aerodromes', t: 'Aérodromes voisins et parachutage', d: 'Sans radio, reste à l\'écart des aérodromes et de leur circuit de piste : des avions et des ULM y tournent à basse hauteur, sans te voir venir. Ne passe jamais près d\'un terrain où l\'on saute en parachute (mention PARA sur la carte de l\'appli, symbole de parachute sur la carte OACI) : les largages se font de plusieurs milliers de mètres et les parachutistes descendent vite. Repère ces terrains autour de toi avant de partir ; l\'onglet Nav te prévient si ta route passe trop près.', go: 'map' },
      { id: 'survol', t: 'Hauteurs minimales de survol', d: 'Hors décollage et atterrissage, les règles de l\'air imposent de rester à au moins 150 m (500 ft) du sol, et bien plus haut au-dessus des agglomérations et des rassemblements de personnes ou d\'animaux (plages, stades, fêtes…) : 500, 1 000 ou 1 500 m selon leur taille. Les agglomérations sont dessinées sur la carte OACI. En été, une plage fréquentée est un rassemblement. Fais-toi confirmer ces règles par ton moniteur.' },
      { id: 'terrain', t: 'Terrain autorisé, propriétaire d\'accord', d: 'Un terrain qui sert de base à un paramoteur est une plate-forme permanente : il doit être autorisé par arrêté du préfet, quelle que soit sa fréquence d\'utilisation. Un terrain utilisé seulement à l\'occasion demande l\'accord de celui qui en a la jouissance et une déclaration préalable au maire de la commune. Jamais dans une agglomération. Respecte les consignes du terrain : horaires, voisinage, bruit, axes. En cas de doute, demande à ton moniteur ou à ton club.' },
      { id: 'papiers', t: 'Papiers en règle', d: 'Ta licence de pilote (ou, en formation, l\'accord de ton moniteur pour ce vol) ; la carte d\'identification de l\'ULM avec sa fiche d\'identification et une déclaration d\'aptitude au vol valide (pour un paramoteur, l\'identification est liée à la voile) ; la carte de ta route. L\'assurance responsabilité civile est obligatoire pour tout vol : emporte l\'attestation.', links: ['memo'] },
    ],
  },
  {
    id: 'pilote', title: 'Toi',
    intro: 'Le pilote fait partie de la check-list.',
    items: [
      { id: 'forme', t: 'Ta forme du jour', d: 'Fatigue, maladie, stress, médicaments, alcool, faim ou soif diminuent tes réflexes et ton jugement. Les pilotes le résument par « I\'M SAFE » : maladie, médicaments, stress, alcool, fatigue, alimentation. Au moindre doute, tu ne voles pas.' },
      { id: 'niveau', t: 'Un vol à ton niveau', d: 'Débutant : vols courts, près du terrain, en air calme, moniteur prévenu ou présent. Une seule nouveauté à la fois : pas de nouveau terrain, de nouveau matériel ou de vent plus fort le même jour que des conditions limites.' },
      { id: 'prevenir', t: 'Préviens quelqu\'un', d: 'Dis à quelqu\'un où tu voles, ton itinéraire, ton heure de retour prévue et qui appeler si tu ne donnes pas de nouvelles. Garde ton téléphone chargé, sur toi.' },
    ],
  },
  {
    id: 'plan', title: 'Préparer le vol',
    intro: 'Le vol se prépare au sol, carte et machine en tête.',
    items: [
      { id: 'route', t: 'Trace ton vol', d: 'Dans l\'onglet Nav : route, cap, vitesse sol au pire vent, temps, carburant et zones traversées. Pars de préférence face au vent. Garde toujours un champ posable à portée de plané.', go: 'nav' },
      { id: 'carburant', t: 'Carburant : le vol, plus une réserve', d: 'Calcule la consommation du vol (Réglages › Ma machine), ajoute au moins 30 min de réserve et vérifie le niveau à l\'œil. Mélange deux-temps au dosage de la notice du moteur, essence fraîche et filtrée.', go: 'nav' },
      { id: 'heure', t: 'Posé avant la fin du jour aéronautique', d: 'Le vol de nuit est interdit en ULM. Prévois d\'être posé avec de la marge avant la fin du jour aéronautique (coucher du soleil + 30 min) : la lumière baisse vite et les champs deviennent difficiles à juger.' },
      { id: 'secours-sol', t: 'Champs de secours repérés', d: 'Sur ta route et autour du terrain : des champs dégagés, sans lignes électriques ni clôtures. Moteur arrêté, ton paramoteur devient un planeur : il faut toujours savoir où te poser.', go: 'map' },
      { id: 'sac', t: 'Ton sac est prêt', d: 'Casque, gants, chaussures montantes, vêtements chauds (il fait plus froid en l\'air et le vent refroidit), lunettes, couteau à suspentes, téléphone chargé et batterie externe, eau, trousse de secours, outils, bougie de rechange, carburant.' },
    ],
  },
  {
    id: 'site', title: 'Sur le terrain : observer avant de déballer',
    intro: 'Le vent réel décide, pas la prévision.',
    items: [
      { id: 'vent-reel', t: 'Observe le vent 10 à 15 minutes', d: 'Manche à air, arbres, herbe, eau : force, direction, régularité. Compare avec la prévision et les balises voisines (Prévision, « Les mesures autour de toi »). Rafales ou vent qui tourne : on attend, ou on remballe.', go: 'forecast' },
      { id: 'ciel', t: 'Regarde le ciel', d: 'Nuages qui grossissent, voile qui s\'épaissit, nuages bas, brume : le ciel change souvent plus vite que la prévision.' },
      { id: 'obstacles', t: 'Turbulence derrière les obstacles', d: 'Haies, bois, bâtiments et reliefs créent des remous sous le vent, loin derrière eux (plusieurs fois leur hauteur). Décolle et pose loin de leur sillage.' },
      { id: 'piste', t: 'Inspecte la zone de décollage', d: 'Longueur suffisante, sol sans trou, cailloux, herbe haute, boue ni flaque, pente douce, axe face au vent ; rien en bout de piste, surtout pas de ligne électrique, ni arbre ni clôture.' },
      { id: 'panne', t: 'Prévois la panne au décollage', d: 'Si le moteur s\'arrête juste après le décollage, tu te poses droit devant, sans demi-tour près du sol. Repère ce champ avant de t\'équiper.' },
      { id: 'public', t: 'Gens et animaux à distance', d: 'Personne derrière ni à côté de l\'hélice, ni dans l\'axe de décollage ; enfants et chiens à l\'écart. Ne survole pas bas les troupeaux : ils s\'affolent.' },
    ],
  },
  {
    id: 'machine', title: 'Visite du paramoteur, moteur arrêté',
    intro: 'Moteur froid et coupé. Le moindre défaut se voit mieux au calme qu\'en l\'air.',
    items: [
      { id: 'chassis', t: 'Châssis, cage et filet', d: 'Aucune fissure, soudure ou tube abîmé ; vis et goupilles en place ; cage bien montée et verrouillée ; filet tendu, intact et bien fixé, pour qu\'aucune suspente ni main n\'atteigne l\'hélice.' },
      { id: 'helice', t: 'Hélice', d: 'Ni éclat, ni fissure, ni délaminage, ni impact, même petit : une hélice abîmée peut casser à plein régime. Boulons serrés et freinés, aucun jeu. En cas de doute, tu ne voles pas.' },
      { id: 'moteur', t: 'Moteur et fixations', d: 'Silentblocs et supports en bon état, rien de desserré ; bougie et antiparasite bien enfoncés ; pas de fuite d\'huile ou d\'essence ; courroie ou réducteur en bon état et réglés selon la notice.' },
      { id: 'echappement', t: 'Échappement', d: 'Ressorts et fixations en place, aucune fissure : une pièce qui se détache peut toucher l\'hélice.' },
      { id: 'essence', t: 'Circuit d\'essence', d: 'Durites souples, sans fissure ni fuite ; filtre propre ; réservoir bien fixé, bouchon fermé, mise à l\'air libre dégagée ; niveau vérifié.' },
      { id: 'gaz', t: 'Accélérateur et coupe-circuit', d: 'La gâchette revient seule au ralenti, la gaine coulisse sans point dur, la poignée est bien fixée ; le coupe-circuit est à portée de pouce (tu le testeras moteur tournant).' },
      { id: 'demarrage', t: 'Démarrage', d: 'Lanceur : corde non effilochée, retour franc. Démarreur électrique : batterie chargée, câbles serrés.' },
      { id: 'sellette', t: 'Sellette et points d\'accroche', d: 'Sangles, coutures et boucles sans usure ; barres de liaison et points d\'accroche en bon état ; réglages faits (ventrale, cuissardes, cale-pieds).' },
      { id: 'mousquetons', t: 'Mousquetons', d: 'Fermés et verrouillés, sans fissure ni déformation, et dans leur durée de vie (notice).' },
    ],
  },
  {
    id: 'aile', title: 'Visite de l\'aile',
    intro: 'Aile étalée, à l\'abri du vent.',
    items: [
      { id: 'tissu', t: 'Tissu et caissons', d: 'Extrados, intrados, nervures : pas de déchirure, de trou ni de couture défaite. Aile sèche : une aile mouillée vole mal.' },
      { id: 'suspentes', t: 'Suspentes', d: 'Ni coupure, ni gaine usée, ni nœud, ni boucle autour d\'une autre ; aucune suspente sous l\'aile ou accrochée. Une suspente abîmée, c\'est pas de vol.' },
      { id: 'maillons', t: 'Maillons rapides', d: 'Tous fermés et serrés à fond, bagues ou joints en place.' },
      { id: 'elevateurs', t: 'Élévateurs, trims, accélérateur', d: 'Élévateurs sans vrille et du bon côté ; trims en position de décollage (notice de l\'aile), identiques à droite et à gauche ; barreau d\'accélérateur relié et libre.' },
      { id: 'freins', t: 'Freins', d: 'Commandes libres jusqu\'au bord de fuite, longueur bien réglée (trop courtes, l\'aile freine toute seule), nœuds des poignées serrés, poulies qui tournent.' },
    ],
  },
  {
    id: 'secours', title: 'Parachute de secours et équipement',
    intro: 'Ce qui te protège si quelque chose tourne mal.',
    items: [
      { id: 'parachute', t: 'Parachute de secours', d: 'Pliage à jour selon sa notice (souvent tous les 6 à 12 mois, et tout de suite s\'il a été mouillé ou exposé à de fortes chaleurs) ; poignée bien en place et accessible ; aiguilles de fermeture en place ; élévateurs du secours reliés à la sellette, sans vrille.' },
      { id: 'casque', t: 'Casque et protections', d: 'Casque attaché, protection des oreilles, gants, chaussures montantes qui tiennent la cheville, vêtements couvrants et chauds, lunettes ou visière.' },
      { id: 'couteau', t: 'Couteau à suspentes et téléphone', d: 'Couteau à suspentes que tu peux saisir d\'une main ; téléphone chargé, rangé fermé sur toi.' },
      { id: 'mode-vol', t: 'RUIZ SKY en mode Vol', d: 'Onglet Vol ouvert avant de décoller : position GPS précise, alertes de zone et de carburant actives, écran allumé (batterie externe conseillée). Écran verrouillé, l\'iPhone coupe le GPS d\'une appli web.', go: 'vol' },
    ],
  },
  {
    id: 'chauffe', title: 'Mise en route et chauffe',
    intro: 'Toujours à l\'écart, toujours en sécurité, selon la méthode apprise avec ton moniteur.',
    items: [
      { id: 'place', t: 'Démarrage à l\'écart, en sécurité', d: 'Paramoteur bien stable et fermement tenu, comme ton moniteur te l\'a appris ; hélice dégagée, sol sans gravillons ni herbe sèche à aspirer ; personne derrière ni à côté de l\'hélice ; jamais toi-même dans le plan de l\'hélice. Avant de lancer : gâchette au ralenti et libre, pouce sur le coupe-circuit. Si le moteur part en régime au démarrage, coupe aussitôt : beaucoup d\'accidents d\'hélice arrivent à ce moment-là.' },
      { id: 'chauffer', t: 'Chauffe le moteur', d: 'Le temps prévu par sa notice ; ralenti stable, sans à-coups.' },
      { id: 'puissance', t: 'Essai de puissance', d: 'Selon la méthode de ton école : le plus souvent paramoteur sur le dos, sellette fermée, bien campé sur tes jambes, personne derrière. Jamais plein gaz avec une machine posée au sol et simplement tenue à la main : la poussée et le couple peuvent la faire basculer ou te tirer vers l\'hélice. Monte progressivement : le moteur doit tenir les tours sans broutage ni vibration anormale, puis revenir au ralenti dès que tu lâches la gâchette.' },
      { id: 'coupe', t: 'Teste le coupe-circuit', d: 'Au ralenti, actionne-le : le moteur doit s\'arrêter aussitôt. Puis redémarre.' },
      { id: 'doute-moteur', t: 'Au moindre doute, on coupe', d: 'Bruit inhabituel, vibration, fuite, odeur d\'essence, régime qui chute : on arrête et on cherche. Un moteur douteux au sol est un moteur qui lâche en l\'air.' },
    ],
  },
  {
    id: 'deco', title: 'Préparer l\'aile au décollage',
    intro: 'Dernière préparation, moteur coupé.',
    items: [
      { id: 'etaler', t: 'Aile étalée face au vent', d: 'En arc de cercle face au vent, bord d\'attaque ouvert, à l\'abri des rafales le temps de t\'équiper.' },
      { id: 'demeler', t: 'Suspentes démêlées', d: 'Rangs séparés, rien sous l\'aile, rien autour de la cage ni de tes pieds ; freins libres jusqu\'au bord de fuite.' },
      { id: 'connexion', t: 'Aile reliée à la sellette', d: 'Élévateurs sans vrille et du bon côté, mousquetons fermés et verrouillés ; poignées de frein dans les bonnes mains ; trims en position de décollage.' },
    ],
  },
  {
    id: 'final', title: 'Check final, juste avant de décoller',
    intro: 'À voix haute, dans cet ordre, chaque fois.',
    items: [
      { id: 'f-moi', t: 'Moi', d: 'Casque attaché ; sellette fermée, ventrale ET cuissardes (un oubli classique, et parfois mortel) ; mousquetons verrouillés ; poignée du secours accessible ; couteau à portée.' },
      { id: 'f-machine', t: 'Machine', d: 'Moteur chaud et régulier, carburant suffisant, coupe-circuit sous le pouce, gaz au ralenti, hélice et cage dégagées.' },
      { id: 'f-aile', t: 'Aile', d: 'Étalée, bord d\'attaque ouvert, suspentes et freins libres, élévateurs droits, trims en position de décollage.' },
      { id: 'f-air', t: 'Air et ciel', d: 'Vent dans l\'axe et dans tes limites, pas de rafale en cours ; regarde le ciel pour le trafic (ULM, avions, hélicoptères, parapentes).' },
      { id: 'f-sol', t: 'Personne dans l\'axe ni derrière l\'hélice', d: 'Zone de décollage et bout de piste dégagés.' },
      { id: 'f-plan', t: 'Plan en tête', d: 'Où tu vas, combien de temps, ton heure de retour, ton champ en cas de panne juste après le décollage.' },
      { id: 'f-doute', t: 'Un seul doute : on ne décolle pas', d: 'Rien ne t\'oblige à voler aujourd\'hui. Remballer est toujours une bonne décision.' },
    ],
  },
];

export const PREVOL_TOTAL = PREVOL.reduce((n, s) => n + s.items.length, 0);
const ALL_IDS = new Set(PREVOL.flatMap((s) => s.items.map((it) => `${s.id}.${it.id}`)));

// Cases cochées du jour : { date, done: { 'section.point': true } } ; un autre jour → tout décoché
export function prevolState(saved, today) {
  if (!saved || saved.date !== today || typeof saved.done !== 'object' || !saved.done) return { date: today, done: {} };
  const done = {};
  for (const [k, v] of Object.entries(saved.done)) if (v === true && ALL_IDS.has(k)) done[k] = true;
  return { date: today, done };
}

export function prevolProgress(state) {
  const sections = PREVOL.map((s) => {
    const n = s.items.filter((it) => state.done[`${s.id}.${it.id}`]).length;
    return { id: s.id, done: n, total: s.items.length };
  });
  const done = sections.reduce((a, s) => a + s.done, 0);
  return { done, total: PREVOL_TOTAL, sections };
}

const TAB_LABEL = { forecast: 'Prévision', windgram: 'Windgram', map: 'Carte', nav: 'Nav', vol: 'Vol' };
const TAB_ICON = { forecast: 'i-sock', windgram: 'i-wgram', map: 'i-map', nav: 'i-route', prevol: 'i-prevol', vol: 'i-wing' };

// Point à montrer sur la carte : le premier non coché de la partie choisie, sinon de la première partie à finir après elle
export function prevolPoint(state, sec = null) {
  const reste = (s) => s.items.find((it) => !state.done[`${s.id}.${it.id}`]);
  const n = Math.max(0, PREVOL.findIndex((s) => s.id === sec));
  for (let k = 0; k < PREVOL.length; k++) {
    const s = PREVOL[(n + k) % PREVOL.length];
    const it = reste(s);
    if (it) return { s, it, key: `${s.id}.${it.id}`, rang: s.items.indexOf(it) + 1 };
  }
  return null; // tout est vérifié
}

// Les premières phrases d'une explication, entières (au moins une idée complète) ; le reste se déplie
export function debut(texte, n = 160) {
  let out = '';
  for (const p of texte.match(/[^.!?…]*(?:[.!?…]+(?!\s|$)[^.!?…]*)*(?:[.!?…]+|$)/g).map((x) => x.trim()).filter(Boolean)) {
    if (out.length > 60 && out.length + p.length > n) break;
    out += (out ? ' ' : '') + p;
  }
  return [out, texte.slice(out.length).trim()];
}

const actions = (it, shown, court = false) => {
  const L1 = [];
  if (it.go && shown(it.go)) L1.push(`<button type="button" class="pvlien" data-go="${it.go}">${icon(TAB_ICON[it.go])}Ouvrir ${TAB_LABEL[it.go]}</button>`);
  for (const l of it.links || []) L1.push(`<a class="pvlien" href="${L[l].href}" target="_blank" rel="noopener"${court ? ` aria-label="${esc(L[l].label)}"` : ''}>${esc(court ? L[l].court : L[l].label)}${icon('i-link')}</a>`);
  return L1.length ? `<p class="pvliens">${L1.join('')}</p>` : '';
};

// L'aile : caissons gonflés (orange), ceux de la partie en cours (plus clairs), le prochain (il respire), les autres
export function aileHtml(n, partie, neuf) {
  const d = (T, a, b) => T.slice(a, b).join('') || 'M0 0';
  const fin = Math.min(63, n + partie);
  return `<svg class="pvaile" viewBox="0 0 350 232" role="img" aria-label="Ton aile se gonfle : ${n} caissons sur 63">`
    + `<path class="sus" d="${SUSPENTES}"/><g class="vide"><path class="t" d="${d(DESSUS, fin, 63)}"/><path class="b" d="${d(BORD, fin, 63)}"/></g>`
    + `<g class="ici"><path class="t" d="${d(DESSUS, n, fin)}"/><path class="b" d="${d(BORD, n, fin)}"/></g>`
    + `<g class="plein"><path class="t" d="${d(DESSUS, 0, n)}"/><path class="b" d="${d(BORD, 0, n)}"/></g>`
    + (neuf && n ? `<path class="neuf" d="${DESSUS[n - 1]}${BORD[n - 1]}"/>` : '')
    + (n < 63 ? `<path class="souffle" d="${DESSUS[n]}${BORD[n]}"/>` : '')
    + '<path class="main" d="M164.5 210v22M184.5 210v22"/><image class="pvpilote" href="img/pilote.svg" x="124" y="221" width="68.2" height="76"/></svg>';
}

// Page Prévol. today : { place, verdict: { level, name, when, why, court }, slots: { cls, text }, ja: 'HH:MM → HH:MM', jaLeft }
// (chaque clé est facultative). opts.views : onglets affichés dans la barre du bas (par défaut tous) ; pas de bouton vers un
// onglet masqué. opts.sec : partie choisie ; opts.open : partie dépliée dans la liste (aucune par défaut) ;
// opts.suite : explication dépliée ; opts.neuf : un caisson vient de se gonfler.
export function renderPrevol(state, today = {}, opts = {}) {
  const pr = prevolProgress(state);
  const views = opts.views || Object.keys(TAB_LABEL);
  const shown = (v) => v === 'forecast' || views.includes(v);
  const left = pr.total - pr.done;
  const pt = prevolPoint(state, opts.sec);
  const out = [];
  const k = pt ? PREVOL.indexOf(pt.s) : -1;
  const v = today.verdict;
  out.push('<div class="hero pvhero"><div class="ciel" id="pvCiel" aria-hidden="true"></div>'
    + `<div class="pvtitres"><h1 id="pvCount">${pr.done}</h1><div><b>point${pr.done > 1 ? 's' : ''} sur ${pr.total}</b><span>${left ? `encore ${left} avant de décoller` : 'aile gonflée'}</span>`
    + `${v ? `<button type="button" class="pilule v${v.level}" data-go="forecast">${icon(['v-ok', 'v-care', 'v-no', 'v-unk'][v.level])}${esc(v.court || v.name)}</button>` : ''}</div></div>`
    + aileHtml(pr.done, pt ? pr.sections[k].total - pr.sections[k].done : 0, opts.neuf));
  if (pt) {
    const [a, b] = debut(pt.it.d);
    out.push(`<section class="pvcarte" aria-labelledby="pvT"><p class="pvou"><span>${esc(pt.s.title)}</span><span>${pt.rang} sur ${pt.s.items.length}</span></p>`
      + `<h2 id="pvT">${esc(pt.it.t)}</h2><p class="pvd">${esc(opts.suite ? pt.it.d : a)}${b && !opts.suite ? ' <button type="button" class="linkbtn" data-pv="suite">Lire la suite</button>' : ''}</p>`
      + actions(pt.it, shown, true)
      + `<div class="pvagir"><button type="button" class="btn" data-pv="retour" aria-label="Décocher le dernier point vérifié"${pr.done ? '' : ' disabled'}>${icon('i-undo')}</button>`
      + `<button type="button" class="btn primary" data-pv="fait" data-key="${esc(pt.key)}" aria-describedby="pvT">${icon('v-ok')}C’est vérifié</button></div></section>`);
  } else {
    out.push('<section class="pvcarte" aria-labelledby="pvT"><p class="pvou"><span>Check final</span></p><h2 id="pvT">Un seul doute : on ne décolle pas</h2>'
      + '<p class="pvd">Tout est vérifié. Le dernier mot te revient, sur le terrain, manche à air devant toi.</p>'
      + `<div class="pvagir"><button type="button" class="btn" data-pv="retour" aria-label="Décocher le dernier point vérifié">${icon('i-undo')}</button>${shown('vol') ? `<button type="button" class="btn primary" data-go="vol">${icon('i-wing')}Passer en vol</button>` : ''}</div></section>`);
  }
  out.push('</div><div class="suite pvsuite">');

  PREVOL.forEach((s, i) => {
    const sp = pr.sections[i];
    const full = sp.done === sp.total;
    const ici = i === k;
    const items = s.items.map((it) => {
      const key = `${s.id}.${it.id}`;
      const on = !!state.done[key];
      return `<li class="pvitem${on ? ' on' : ''}"><label><input type="checkbox" data-pv="${esc(key)}"${on ? ' checked' : ''}><span class="pvt">${esc(it.t)}</span></label>`
        + `<p class="pvd">${esc(it.d)}</p>${actions(it, shown)}</li>`;
    }).join('');
    const cases = s.items.map((it) => `<i class="${state.done[`${s.id}.${it.id}`] ? 'f' : pt && pt.it === it ? 'p' : ''}"></i>`).join('');
    out.push(`<details class="pvsec${full ? ' full' : ''}${ici ? ' ici' : ''}" data-sec="${s.id}"${s.id === opts.open ? ' open' : ''}>`
      + `<summary><span class="pvn">${full ? icon('v-ok') : i + 1}</span><span class="pvst"><span>${esc(s.title)}</span><span class="pvcases" aria-hidden="true">${cases}</span></span><span class="pvc">${sp.done} / ${sp.total}</span></summary>`
      + `<p class="pvintro">${esc(s.intro)}</p><ul class="pvlist">${items}</ul></details>`);
  });

  // Ce que l'appli sait déjà pour aujourd'hui
  const rows = [];
  const row = (t, d) => rows.push(`<div><dt>${esc(t)}</dt><dd>${d}</dd></div>`);
  if (today.place) row('Terrain', esc(today.place));
  if (v) row(v.when, `${esc(v.name)}${v.why ? `<small>${esc(v.why)}</small>` : ''}`);
  if (today.slots) row('Créneaux', esc(today.slots.text));
  if (today.ja) row('Jour aéronautique', `${esc(today.ja)}${today.jaLeft ? `<small>${esc(today.jaLeft)}</small>` : ''}`);
  out.push(`<section class="sec pvtoday"><h2>Aujourd’hui</h2>${rows.length ? `<dl class="faits">${rows.join('')}</dl>` : '<p class="dit">Choisis un terrain pour voir ici son verdict et son jour aéronautique.</p>'}`
    + `<p class="pvliens">${['forecast', 'map', 'nav'].filter(shown).map((q) => `<button type="button" class="pvlien" data-go="${q}">${icon(TAB_ICON[q])}${TAB_LABEL[q]}</button>`).join('')}</p></section>`);
  out.push(`<section class="sec pvend"><p class="dit"><b>${left ? `Encore ${left} point${left > 1 ? 's' : ''} à vérifier.` : 'Tout est vérifié. Bon vol !'}</b> ${left ? 'Tant qu\'un point n\'est pas vérifié, on ne décolle pas.' : 'Et si un doute apparaît d\'ici le décollage, on remballe.'}</p>`
    + `<button type="button" class="btn wide" data-pv="reset"${pr.done ? '' : ' disabled'}>Tout décocher</button>`
    + `<p class="fine">Les cases restent cochées pour la journée et repartent à zéro le lendemain. Cette liste ne remplace ni ta formation, ni la notice de ton matériel, ni ton moniteur. Pour aller plus loin : <a href="${L.memo.href}" target="_blank" rel="noopener">${esc(L.memo.label)}</a>.</p></section></div>`);
  return out.join('');
}
