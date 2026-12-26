# RUIZ SKY — cahier de vérification

Ce cahier sert à relire l'appli (revue finale) et à la roder sur le terrain avant de lui faire confiance. RUIZ SKY est une aide à la décision : la manche à air, le ciel, le moniteur, la météo aéronautique officielle, la carte OACI du SIA et les NOTAM (SOFIA-Briefing) restent la référence.

État : les 8 lots sont livrés (v1.0.0 ; v1.0.1 = esthétique épurée et mode sombre retravaillé ; v1.0.2-1.0.3 = carte allégée : flèches fines de la couleur du vent avec leurs chiffres, chiffres orange ou rouges près ou au-delà des limites ; v1.0.4 = nouveau logo, un paramotoriste ; v1.0.5 = demandes à Open-Meteo en file d'attente (3 à la fois) avec nouvel essai si le serveur est saturé ; v1.1.0 = thermiques estimés ; v1.2.0 = onglet Windgram, avec le sondage, présenté comme sur les sites de vol libre pour comparer ; v1.2.1 = windgram plus grand, vitesse du vent écrite à côté de chaque flèche ; v1.3.0 = vents de la carte chargés tout seuls, plus de points en zoomant ; v1.3.1 = carte en plein écran ; v1.3.2 = flèches de la carte plus petites, un seul chiffre, pour laisser lire les noms des villes ; v1.3.3 = jour aéronautique mieux marqué dans le windgram ; v1.3.4 = plus de zoom au double toucher ; v1.4.0 = windgram calé sur Meteo-Parapente, pictogrammes du ciel, bulles de la carte faciles à refermer, tâches automatiques protégées ; v1.4.1 = quota du serveur météo gratuit : la prévision d'abord, la carte se limite, limites lues et expliquées ; v1.5.0 = onglet Prévol, la check-list détaillée de tout ce qu'il faut faire avant de voler ; v1.5.1 = onglets affichés au choix dans les réglages ; **v1.6.0 = relecture finale de sécurité faite** : 2 défauts bloquants, 14 importants et 16 mineurs corrigés, chacun avec son test, résultat en section 7 ; **v1.6.1 = verdict plus précis et plus lisible**, après un jour rouge qui paraissait bon : raison écrite sous chaque jour, base des nuages lue sur l'humidité en altitude, écart de rafales et brouillard revus, section 8 ; **v1.6.2 = carte : chaque flèche montre sa propre maille**, défaut trouvé par l'autocontrôle en ligne, section 9 ; **v1.7.0 = présentation refaite de bout en bout**, sans toucher aux calculs, au verdict ni aux textes de sécurité, section 10 ; v1.7.1 = peigne fin, section 11 ; v1.7.2 = une mesure reçue n'est plus perdue, section 12 ; **v1.8.0 = nouveau dessin d'après la maquette validée par Quentin**, calculs inchangés, section 13 ; v1.8.1 = retouches de la carte vues avec les vraies données, section 14 ; v1.8.2 = bouton « Apprendre », section 15). Reste à faire : le rodage sur le terrain avec le moniteur (section 3).

## 1. Comment vérifier

| Contrôle | Où | Ce qu'il prouve |
|---|---|---|
| Tests des calculs | `node --test tests/*.test.mjs` | Interpolation du vent, unités, jour aéronautique, verdict, mesures, grille de la carte, espaces aériens, navigation, mode vol, fiabilité locale, thermiques, windgram et sondage, quota du serveur météo, check-list Prévol, un test par défaut corrigé à la relecture finale (`tests/review.test.mjs`), les règles de la v1.6.1 avec une journée réelle rejouée (`tests/precision.test.mjs`), la présentation (`tests/forme.test.mjs`, `tests/vues.test.mjs`) et le peigne fin (`tests/peigne.test.mjs`) : 228 tests |
| Simulation iPhone | `tools/uitest.cjs` (hors dépôt, Playwright, réponses simulées) | Parcours complet à l'écran : prévision, verdict, mesures, satellite, windgram et émagramme, carte et ses bulles, zones, navigation, vol simulé, check-list Prévol, onglets affichés, aide, plein soleil, réglages, hors ligne, limite du jour du serveur météo, zones aériennes indisponibles (pas de vert, le mode vol le dit), appli laissée ouverte une heure, raison écrite sous chaque jour sans créneau vert et humidité en altitude téléchargée, maille exacte demandée par la carte et par elle seule (42 étapes, en clair et en sombre) |
| Mise à jour de l'appli | `tools/swtest.cjs` (hors dépôt, Playwright) | Passage de la v1.5.1 à la version suivante puis à une autre : la page et son code viennent toujours de la même version, le bandeau « Recharger » fait le passage, l'autocontrôle n'est pas touché |
| Autocontrôle en direct | `selftest.html` sur le site publié | Chaque valeur affichée comparée à la valeur brute des API (≈ 30 000 contrôles), grille de la carte, fichier des zones aériennes, lecture d'Arvert et de La Rochelle |

## 2. Points critiques à relire, lot par lot

### Lot 1 — vent du sol à 1 500 m (`js/meteo.js`, `js/wind.js`, `js/ui.js`)
- Chaque modèle n'est interrogé que sur les hauteurs qu'il calcule vraiment (`MODELS` dans `js/config.js`) ; aucune valeur n'est inventée.
- Interpolation verticale sur les composantes u/v (jamais sur les directions) ; aucune extrapolation hors des niveaux calculés.
- Niveaux de pression : hauteur sol = géopotentiel − altitude du terrain ; un niveau à moins de 25 m au-dessus des niveaux « sol » est ignoré.
- Rafales : jamais affichées sous le vent moyen ; ECMWF = maximum sur 3 h (signalé).
- Heures en heure locale du terrain ; jour aéronautique = lever − 30 min / coucher + 30 min.
- **Changement d'heure (v1.6.0)** : Open-Meteo écrit toutes les heures d'une réponse avec le décalage horaire du moment de la demande (`utc_offset_seconds`), sans tenir compte d'un passage à l'heure d'été ou d'hiver dans la période. L'appli calcule donc l'instant réel de chaque heure reçue (heure écrite − ce décalage) et la remet à l'heure de la montre du lieu (`wallTimes` dans `js/util.js`) : tableaux, verdict, scénarios d'ensemble, carte, windgram, lever et coucher du soleil. Les autres jours, rien ne change. L'heure doublée du retour à l'heure d'hiver (2 h, en pleine nuit) n'apparaît qu'une fois.

### Lot 2 — verdict (`js/verdict.js`)
- Chaque critère est jugé sur le modèle le plus défavorable ; orange dès 80 % d'une limite.
- Un seul modèle disponible → au mieux orange ; prévision de plus de 6 h → « ? ».
- Écart de rafales entre modèles ≥ 10 km/h → orange ; scénarios d'ensemble ≥ 20 % → orange, ≥ 50 % → rouge.
- Nuit aéronautique → rouge. Vent de travers calculé depuis l'axe du terrain ; sans axe, le pire cas est supposé (rafales, ou vent moyen si les rafales manquent).
- **Jamais de vert sur une donnée absente (v1.6.0)** → orange : zones aériennes non chargées ou vieilles de plus de 35 jours ; lever et coucher du soleil inconnus pour le jour ; rafales absentes de tous les modèles ; vent en l'air (50 à 300 m) absent de tous les modèles ; tous les modèles en retard sur leur rythme de calcul (au moins deux d'heure de calcul connue).
- Vent en l'air : le plus fort des valeurs interpolées à 50, 100, 150, 200 et 300 m **et** des niveaux calculés par le modèle dans cette tranche (entre deux niveaux dont le vent tourne, l'interpolation donne moins que chacun d'eux).
- « Maintenant » (Prévol, mesures) : le pire de l'heure en cours et de l'heure pleine suivante quand elle est encore de jour ; les rafales et la pluie d'une heure sont celles de l'heure écoulée. Un créneau d'une seule heure est écrit « vers 14 h ».
- Appli laissée ouverte : toutes les minutes, l'heure « maintenant », les créneaux et l'ancienneté sont revus ; une prévision de plus de 30 min est redemandée. Le détail d'une case qu'on est en train de lire reste ouvert (et à jour) quand les tableaux sont redessinés en arrière-plan.
- Préréglage débutant : vent 15, rafales 20, écart 8, travers 5, en l'air 25, cisaillement 12 km/h ; base 500 m ; visibilité 5 km ; CAPE 100 / 300 J/kg. **À valider avec le moniteur.**
- **Écart rafales − vent moyen (v1.6.1)** : au-delà de la limite, rouge seulement si les rafales du même modèle atteignent 80 % de la limite de rafales ; sinon orange, écrit « mais rafales faibles ». Raison : 6 km/h de vent et 15 de rafales (écart 9) étaient rouges, alors que 12 km/h et 19 de rafales (écart 7), plus forts, sont orange. Jamais vert quand la limite d'écart est dépassée.
- **Brouillard (v1.6.1)** : rouge si un modèle, n'importe lequel, a un écart température − point de rosée ≤ 1 °C **et** un vent ≤ 10 km/h. Avant, seul le modèle le plus saturé était regardé avec son vent : s'il était venté, un autre modèle saturé et sans vent passait. Écart ≤ 2 °C → orange « air très humide ».
- **Base des nuages (v1.6.1)** : jugée seulement pour un modèle qui annonce des nuages bas sur au moins un quart du ciel (rouge sous le minimum si la moitié du ciel ou plus, orange sinon ; orange jusqu'à 1,5 fois le minimum par ciel couvert). Sans nuage annoncé, pas de plafond à juger : l'air très humide et le brouillard restent signalés à part.
  - Estimation de base : 125 m par degré d'écart au sol (`condensationHeight`), juste quand l'air est brassé jusqu'au nuage.
  - Humidité en altitude (`fetchHumidity`, `cloudBase` dans `js/wind.js`) : l'humidité des niveaux de pression de 1000 à 850 hPa de chaque modèle est téléchargée à part (une demande légère par modèle, non bloquante ; AROME HD reprend le profil d'AROME). L'estimation depuis le sol n'est remplacée que si : l'air n'est pas saturé au sol (écart > 1 °C) ; le premier niveau, situé à la hauteur de cette base ou en dessous (à 100 m près), est nettement plus sec que l'air du sol monté jusque-là (sa propre base de condensation est au moins 200 m plus haut) ; et un niveau saturé (≥ 94 %) existe plus haut. La base retenue est alors celle de cette couche, sans dépasser le niveau saturé ; un niveau humide en dessous garde sa propre base possible (nuage mince caché entre deux niveaux). Dans tous les autres cas, et si le téléchargement échoue, l'estimation depuis le sol — la plus basse — est gardée.
- **Pourquoi (v1.6.1, `dayWhy`, `slotWhy`)** : chaque raison porte sa famille (vent, rafales, brouillard, nuages bas…). Sous chaque jour sans créneau vert, pour les heures du jour aéronautique qui restent, les trois familles qui touchent le plus d'heures sont écrites, par couleur. Les raisons orange d'une heure rouge ne comptent pas dans la ligne rouge. Même chose dans Prévol sous le verdict de l'heure.

### Lot 3 — mesures réelles (`js/obs.js`)
- Les mesures ne servent qu'à **majorer** la prévision (jamais à la baisser) : station à moins de 25 km, mesure de moins de 90 min, plus de 15 % au-dessus du modèle le plus fort → prévisions du jour majorées (plafond + 60 %) et verdict au moins orange.
- Mesure à moins de 15 km et de moins de 45 min → jugée directement pour l'heure en cours et la suivante ; s'il y en a plusieurs, **la plus forte** (v1.6.0 : une balise abritée tout près ne masque plus une balise exposée un peu plus loin).
- METAR convertis des nœuds en km/h (× 1,852).

### Lot 4 — carte (`js/grid.js`, `js/map.js`), revu en v1.3.0
- Chaque flèche est un point de la maille du modèle : rien n'est calculé entre deux points. Les points sont demandés aux coordonnées exactes de la maille (multiples de 0,025° pour AROME, de 0,01° pour AROME HD), avec le réglage « maille la plus proche » (`cell_selection=nearest`, v1.6.2) : sans lui, le serveur remplace une maille de mer proche de la côte par la maille de terre voisine. L'autocontrôle vérifie sur la vraie API que chaque point tombe bien sur sa maille, sans doublon ; c'est lui qui a trouvé ce défaut (section 9).
- Densité : à chaque zoom, le plus petit pas (1, 2, 4… mailles) qui laisse au moins 56 px entre deux flèches côte à côte et 40 px l'une au-dessus de l'autre. Au sol et à 100 m, quand AROME est déjà à sa maille et que ses points sont à plus de 112 px, la carte passe sur AROME HD (vent calculé jusqu'à 100 m seulement ; au-delà de son échéance, retour sur AROME). En dessous du zoom 8, pas de vents. La maille et l'écart des points sont écrits sous la carte.
- Chargement automatique : quand la carte ne bouge plus (0,45 s), les points manquants de la vue et d'une marge de 8 % sont demandés par lots de 80 au plus, du centre vers les bords ; un point déjà chargé sert à tous les zooms et n'est redemandé qu'après 30 min. Le niveau du vent est le même calcul que les tableaux (mêmes niveaux de pression ; à 10, 100 et 200 m, valeurs exactes ; un test le vérifie).
- Quotas du serveur gratuit d'Open-Meteo (600 appels par minute, 5 000 par heure, 10 000 par jour depuis une même connexion ; une demande compte un appel par lieu et par tranche de 10 variables, soit 2,2 par point AROME et 1 par point AROME HD). Depuis la v1.4.1 (`js/quota.js`), **toutes** les demandes de l'appli sont comptées sur le téléphone (24 h glissantes ; prévisions d'ensemble comptées prudemment, chaque membre comme une variable) : une actualisation complète de la prévision pèse environ 70 appels. La prévision, le windgram et les balises passent toujours ; la carte ne se sert que si elle reste sous 400 par minute, 2 000 par heure et 4 500 par jour pour elle seule, **et** si l'appli entière reste sous 520 / 4 200 / 8 500 : sinon elle attend son tour et l'écrit (« courte pause »). Un point de la carte de moins de 2 h n'est pas redemandé (AROME : nouvelle prévision toutes les 3 h).
- Refus du serveur, lu dans sa réponse : « Minutely… » → la prévision patiente une minute puis réessaie une fois ; « Hourly… » ou « Daily… » → plus aucune demande pendant 30 min (ni la carte ni la prévision), bandeau « Limite du jour (ou horaire) du serveur météo gratuit atteinte… Nouvel essai automatique vers HH h MM », la dernière prévision gardée reste affichée ; la carte écrit « Vents de la carte en pause… la prévision passe d'abord ». Une demande réussie lève la limite. Simple « Too many concurrent requests » : nouvel essai après 1,5 puis 4 puis 9 s, comme avant. Les fichiers statiques (heure de calcul des modèles) et la recherche de lieux ne sont ni comptés ni bloqués.
- Hors ligne : les 250 points frais les plus proches du terrain sont gardés sur le téléphone (12 h au plus) ; 1 200 points au plus en mémoire.
- La carte suit sa vraie taille (le panneau du bas change de hauteur), pour ne pas charger de points cachés.
- Bulles d'informations (v1.4.0) : au plus la moitié de la hauteur de la carte environ (déroulantes au-delà), bouton × rond de 40 px. Bulle ouverte : un toucher sur la carte la referme, sans en ouvrir une autre ni ajouter de point de navigation (un second toucher dans les 0,45 s qui suivent l'ouverture, comme un double toucher, la laisse ouverte). En se refermant (×, toucher, Échap), la carte revient là où elle était si la bulle l'avait décalée, sauf si on l'a déplacée ou zoomée entre-temps. Les fermetures décidées par l'appli (autre heure, autre hauteur, autre terrain) ne déplacent pas la carte.
- Zoom (v1.3.4) : à deux doigts ou avec les boutons + et − seulement. Un double toucher ne zoome ni la carte ni la page (boutons d'heure, windgram, tableaux), pour qu'on puisse toucher vite deux fois sans que l'écran grossisse ; le zoom à deux doigts de la page reste possible.
- Plein écran (v1.3.1) : en-tête, onglets, légende et texte du modèle masqués ; restent les couches, les hauteurs, les boutons, le jour, l'heure, l'état du terrain et l'alerte « mesuré au-dessus de la prévision ». La carte ne bouge pas pendant le passage. Interdit en mode vol (le panneau de vol reste toujours visible). Sur Android et ordinateur, les barres du navigateur sont aussi masquées ; Échap ou le geste retour en sortent.
- Marqueurs discrets (v1.3.2) : petite flèche fine de la couleur du vent (18 px, 22 px en plein soleil) et un seul chiffre, le vent moyen, pour laisser lire le fond de carte et les noms des villes. Le chiffre passe en orange / rouge quand le point approche ou dépasse les limites du pilote (sol : vent moyen **et rafales** ; en l'air : limite « vent en l'air ») ; la valeur des rafales est dans la bulle au toucher. Balises et METAR gardent leurs deux chiffres (vent mesuré et rafale).
- La majoration par les mesures n'est pas appliquée à la carte : un avertissement s'affiche quand elle est active.
- Radar RainViewer : images limitées au niveau de zoom 7 (≈ 1 km), agrandies au-delà.

### Lot 5 — espaces aériens (`js/airspace.js`, `js/airui.js`, `tools/fetch-airspace.mjs`)
- **Source** : OpenAIP (export quotidien pour la France, importé des publications officielles ; licence CC BY-NC 4.0), préparé chaque jour (les deux tâches automatiques, zones et METAR, se réactivent l'une l'autre chaque jour par l'API depuis la v1.4.0, pour que GitHub ne les coupe pas après 60 jours sans activité du dépôt) par la tâche automatique du dépôt (branche `data-airspace`). Le fichier officiel du SIA (XML AIRAC) n'est téléchargeable qu'avec un compte sur la boutique du SIA : il n'est pas utilisable par une appli autonome.
- **Zones gardées** : tout sauf FIR, secteurs d'information de vol (SIV), routes ; zones dont le plancher est sous le FL 115. Polygones simplifiés à ≈ 20 m. Depuis la v1.6.0 : zones en plusieurs morceaux gardées en entier ; zone sans limite lisible gardée avec l'hypothèse prudente (du sol à illimité) ; itinéraires d'entraînement militaire (type 16) gardés ; ce qui est écarté est compté dans `status.json` (branche `data-airspace`). **Garde-fou** : si la source est tronquée (moins de 1 000 zones, 300 R, 40 P, 50 CTR ou 150 TMA ; moins de 1 000 aérodromes ou de 30 terrains de parachutage), rien n'est publié et le fichier de la veille reste en place.
- **Accès pour un pilote sans radio ni transpondeur** (`access()`) :
  - interdit : P ; R, TRA, TSA, zones temporaires (considérées actives faute de pouvoir vérifier leur activité) ; zones d'activité sportive (parachutage, voltige, vol libre) ; parcs et réserves (volume interdit) ; TMZ ; RMZ ; classes A, B, C, D ;
  - prudence : classe E (accessible en vol à vue sans radio, minima météo plus stricts), zones dangereuses (D), secteurs de vol à voile, zones sans classe ;
  - libre : classes F et G.
  - Avec radio (réglage) : RMZ et classes B, C, D passent en « prudence » (autorisation nécessaire) ; la classe A reste interdite.
  - Zone de contrôle d'aérodrome (CTR, CTR militaire) dont la classe manque dans les données : interdite sans radio (v1.6.0 ; « prudence » avant).
- **Altitudes** : sol = altitude du terrain ; niveaux de vol convertis avec la pression au niveau de la mer **la plus basse** prévue sur 24 h (sinon 993 hPa), 27 ft par hPa — prudent : plus la pression est basse, plus le plancher est bas. Le **plafond** d'une zone donné en niveau de vol n'est jamais converti avec moins que la pression standard (v1.6.0) : sinon l'appli croirait qu'on passe au-dessus d'une zone alors qu'on est encore dedans.
- **Effet sur le verdict** (toutes les heures) : terrain dans une zone interdite dès le sol → rouge ; plafond interdit à moins de 500 ft au-dessus du terrain → rouge ; à moins de 1 000 ft → orange.
- **Lecture d'Arvert (données du 28/11/2026, à comparer à la carte OACI)** : espace libre jusqu'à 2 000 ft ; au-dessus TMA LA ROCHELLE 3, classe E, jusqu'au FL 115 (accessible sans radio en vol à vue) ; pas de zone interdite au-dessus du terrain sous le FL 115 ; à moins de 15 km : RMZ ROCHEFORT (sol → 2 000 ft, ≈ 14 km au NNE, interdite sans radio) et LF-D18A4 ATLANTIQUE BREST (sol → FL 95, ≈ 13 km à l'OSO, zone dangereuse au large).
- Aérodromes (OpenAIP) affichés sur la carte avec leurs fréquences et l'activité de parachutage (ex. Royan-Médis).
- **Aérodromes à tenir à l'écart (v1.6.0, `airportsNear`)** : tous sauf les hélistations, les terrains fermés et le terrain de départ (à moins de 1,5 km). Trop près = moins de 2,5 km d'un aérodrome en dessous de 600 m de hauteur (circuit de piste), moins de 4 km d'un terrain avec parachutage à toute hauteur. Autour d'Arvert : Marennes (LFJI) à 10 km, Royan-Médis (LFCY, parachutage) à 17 km, Rochefort (LFDN, parachutage) à 20 km. L'appli ne sait pas si le terrain est en activité. **Rayons à valider avec le moniteur.**

### Lot 6 — préparation de navigation (`js/nav.js`, `js/navmap.js`)
- La route part du terrain et y revient si « Retour au terrain » est activé ; chaque toucher sur la carte ajoute un point.
- Triangle des vitesses : vent décomposé en composantes de face et de travers ; correction de dérive = asin(travers / vitesse air) ; vitesse sol = vitesse air × cos(correction) − vent de face. Travers plus fort que la vitesse air, ou vitesse sol sous 12 km/h → rouge.
- Vent de chaque branche : au milieu de la branche, à l'heure estimée de passage **et à l'heure pleine suivante** (v1.6.0), à la hauteur de croisière ; **le pire** des cinq modèles du terrain et du point AROME de la carte le plus proche, s'il est chargé à moins de 3 km (vitesse sol la plus faible).
- Vent en l'air au-delà de la limite du pilote → rouge ; à 80 % → orange. Jugé sur le vent **le plus fort** annoncé, quel que soit son sens (v1.6.0 : avant, sur celui qui ralentissait le plus la branche, et un fort vent de dos passait).
- Carburant : consommation × temps ; réserve (30 min par défaut) entamée à l'arrivée → rouge ; carburant insuffisant → rouge.
- Demi-tour : après chaque point, le retour direct au départ (avec le vent) doit garder la réserve, sinon rouge (« point de non-retour dépassé »).
- Arrivée après le coucher du soleil → orange ; après la fin du jour aéronautique → rouge ; départ avant son début → rouge. Verdict météo du terrain repris (orange / rouge) pour chaque heure touchée par le vol **et l'heure pleine qui suit l'arrivée** (sauf si elle tombe dans la nuit) ; une heure sans verdict (prévision trop ancienne ou trop lointaine) → orange (v1.6.0).
- Espaces aériens à l'altitude de croisière (terrain + hauteur de croisière) : traversée d'une zone interdite pour le pilote → rouge ; zone en prudence → orange ; plancher interdit à moins de 300 ft au-dessus, **ou plafond à moins de 300 ft en dessous** (v1.6.0) → orange ; passage à moins de 500 m d'une zone interdite, à son altitude ou à moins de 300 ft de ses limites → orange. Échantillonnage tous les 200 m.
- Aérodromes et parachutage trop proches de la route (voir lot 5) → orange. Zones aériennes ou aérodromes non chargés → orange : la route n'est jamais « sans alerte » sans eux (v1.6.0).
- Valeurs de la machine par défaut (40 km/h, 4 L/h, 12 L, réserve 30 min, croisière 300 m) **à remplacer par les vraies valeurs mesurées en vol**.

### Lot 7 — mode vol (`js/flight.js`, `js/flightui.js`)
- GPS du téléphone (haute précision) ; vitesse sol et route lissées ; valeurs aberrantes (plus de 250 km/h) ignorées.
- Altitude : altitude GPS **calée sur l'altitude du terrain** au démarrage si l'on décolle à moins de 1,5 km du terrain (moyenne des dernières positions au sol, celles dont la précision verticale annoncée dépasse 25 m étant écartées ; si aucune ne convient, l'altitude n'est pas calée et l'appli l'écrit) ; hauteur = altitude − altitude du terrain de départ (terrain supposé plat).
- Alertes d'espace aérien (zones interdites pour le pilote, à son altitude) : dans une zone → alarme ; bord à moins de 300 m → alarme ; à moins de 1 km → avertissement ; plancher interdit à moins de 200 ft au-dessus → avertissement ; **plafond d'une zone interdite à moins de 200 ft en dessous → avertissement « ne descends pas »**, et alertes de bord aussi dans cette marge (v1.6.0). Zones examinées dans un rayon de 6 km, rafraîchies tous les 2 km ou chaque minute.
- **Zones aériennes non chargées (v1.6.0)** : avertissement permanent « aucune alerte d'espace aérien » et case du plafond « ? non vérifié » (avant : « libre sous FL 115 »). Aérodromes non chargés : avertissement de même.
- **Sans altitude GPS (v1.6.0)** : les alertes de zone sont calculées pour la hauteur de croisière réglée au-dessus du terrain, et l'appli le dit (avant : aucune alerte d'espace aérien).
- Aérodromes et parachutage trop proches (voir lot 5) → avertissement, avec distance et direction ; examinés dans un rayon de 8 km.
- Retour au terrain : temps et carburant au pire vent connu ; carburant estimé = réservoir − consommation × temps de vol ; réserve entamée au retour → alarme ; marge inférieure à la moitié de la réserve → avertissement ; vent trop fort pour revenir → alarme.
- Fin du jour aéronautique (coucher + 30 min) moins le temps de retour : moins de 20 min → avertissement, dépassée → alarme ; aussi sans terrain de retour connu ; heure du coucher inconnue (prévision trop ancienne) → avertissement (v1.6.0). Vent de l'heure en cours et de la suivante pour le retour ; « vent inconnu » écrit quand la prévision n'en donne pas.
- GPS perdu depuis 10 s → alarme ; précision au-delà de 50 m → avertissement.
- Son : trois bips aigus à chaque alarme (répétés toutes les 10 s), un bip pour un avertissement ; **chaque alerte nouvelle sonne**, même si une autre du même niveau est déjà affichée (v1.6.0 ; une alerte qui disparaît et revient dans la minute ne resonne pas) ; débloqué par le bouton « Démarrer le vol ». Pas de vibration sur iPhone (non prise en charge par Safari).
- Écran maintenu allumé pendant le vol quand le téléphone le permet ; **un iPhone coupe le GPS des applis web écran verrouillé ou appli en arrière-plan** : l'écran doit rester allumé et l'appli au premier plan.
- Trace enregistrée (un point tous les 8 m ou 5 s), sauvegardée toutes les 30 s ; un vol interrompu est récupéré au redémarrage ; 10 derniers vols gardés, exportables en GPX.

### Lot 8 — finitions (`js/obs.js`, `css/app.css`, `index.html`)
- Fiabilité locale : chaque comparaison mesure / prévision la plus forte (stations à moins de 25 km) est gardée 30 jours par terrain ; à partir de 5 comparaisons, l'appli affiche combien de fois la mesure a dépassé la prévision de plus de 15 % et l'écart médian ; au-delà de 30 % de dépassements, elle conseille de garder de la marge. **C'est une information : elle ne modifie pas le verdict** (seule la majoration du jour, lot 3, le fait).
- Thème « plein soleil » (contraste maximal), aide intégrée, zones dangereuses signalées en vol, zones de classe G retirées de la liste des zones proches.
- **Mise à jour de l'appli (v1.6.0, `sw.js`, `registerSW` dans `js/app.js`)** : la page et tout son code viennent de la copie gardée avec la même version (avant : page prise sur le réseau, code pris dans la copie gardée, d'où un mélange possible de deux versions à la première ouverture après une mise à jour). Une nouvelle version se télécharge en entier, puis attend : le bandeau « Nouvelle version prête · Recharger » la met en service, sinon elle prend la suite à la prochaine ouverture. Jamais de rechargement pendant un vol. Exception pour ce passage-ci : une appli encore en v1.5 ne sait pas demander la mise en service, la v1.6.0 la prend donc d'elle-même et l'ancienne page affiche son bandeau « Recharger ».

### Thermiques estimés, v1.1.0 (`js/thermal.js`, `js/verdict.js`, `js/ui.js`)
- Aucun modèle d'Open-Meteo ne fournit la force des thermiques ni la hauteur de couche limite pour AROME et ARPEGE : l'appli les **estime** pour chaque modèle.
- Plafond : bulle partie du sol à la température à 2 m + 0,5 °C, refroidie de 9,8 °C/km ; arrêt où elle devient plus froide que le profil du modèle, ou à la base des cumulus (125 m par °C d'écart T − Td) si elle est plus basse. AROME HD n'a pas de profil de température : pas d'estimation pour lui.
- Force : W* = (g / T × flux × plafond)^(1/3), flux = 25 % du rayonnement solaire reçu au sol / 1 206 J/(m³·K). Classes : moins de 0,6 m/s calmes, 0,6 faibles, 1,2 modérés, 2,0 forts.
- Verdict (pire modèle) : débutant prudence dès 1,2 m/s, rouge dès 2,0 ; confirmé 1,8 / 2,8 ; expérimenté 2,5 / 3,5 ; modifiables dans « Mes limites ». **Seuils à valider avec le moniteur.**
- Affichage : ligne « Thermiques » sous le verdict (le plus fort des modèles), ligne du modèle et plafond en pointillé dans le tableau Vent / Alti, détail au toucher.
- Points à relire : la part de 25 % (surestime sur sol humide et près de la mer, sous-estime sur sol très sec), la surchauffe de 0,5 °C, l'interpolation linéaire entre niveaux espacés de 200 à 500 m.

### Windgram et émagramme, v1.2.0, calés sur Meteo-Parapente en v1.4.0 (`js/windgram.js`, `js/app.js`)
- But : la même présentation que les sites de vol libre (Meteo-Parapente, RASP), pour comparer d'un coup d'œil. **Un seul modèle à la fois ; rien ici ne change le verdict**, qui reste dans Prévision au pire des cinq modèles.
- Windgram : altitude au-dessus de la mer de 0 à 4 000 m (ou 2 000 m), une colonne par heure affichée dans Prévision. Nuages hauts, moyens et bas en haut ; flèches de vent (là où va l'air) : ligne « sol » (vent à 10 m) puis lignes à leur vraie altitude, de plus en plus espacées en montant comme les niveaux des modèles sur Meteo-Parapente (80, 132, 189, 252 m sol… : 20 lignes jusqu'à 2 000 m, dont 7 sous 500 m sol), jamais à moins de 13 px l'une de l'autre (jusqu'à 4 000 m, les lignes basses sont donc éclaircies) ; le vent de chaque ligne est interpolé entre les niveaux calculés, comme dans Prévision. Chaque flèche a sa vitesse écrite à côté dans l'unité choisie. Présentation relevée sur une capture de Meteo-Parapente (v1.4.0) : flèches pleines cerclées de sombre, fines et turquoise sous 11 km/h, puis couleur continue vert (11-20 km/h), jaune (≈ 24-28), orange (≈ 32-38), rouge-orangé (≈ 40), rouge (50), violet (≥ 70) ; trait fin entre deux heures, axe 500 / 1 000 / 1 500 m (1 000 m d'écart jusqu'à 4 000 m), heures écrites « 10h », heure choisie en gras et plus grande, colonne choisie à peine teintée. Thermiques en jaune du sol au plafond (le haut du jaune), **mêmes valeurs que la ligne Thermiques de Prévision**, jaune plus soutenu vers le premier tiers de la hauteur (simple dégradé : là où les thermiques sont en général les plus forts, pas un calcul niveau par niveau) ; nuages en altitude en gris ; sol du modèle en gris ; pluie de l'heure en bas ; heure choisie en gras, heure actuelle en orange. Jour aéronautique mis en avant (v1.3.3) : ses heures sur une pastille ambrée, un trait ambré à chaque bord (entre la dernière heure de nuit et la première de jour, et l'inverse), nuit aéronautique grisée ; mêmes heures de nuit que dans Prévision. Hachures au-dessus du dernier niveau calculé. Graphique de 500 px de haut et heures d'au moins 36 px : quand la journée ne tient pas dans l'écran, le graphique défile sur le côté (toujours un nombre entier d'heures visibles) et l'axe des altitudes reste fixe.
- Émagramme (appelé « sondage » avant la v1.4.0) de l'heure choisie : altitude linéaire en mètres, isothermes inclinées de 6,5 °C par km, température en trait épais (rouge si la couche se refroidit plus vite que 9,8 °C/km, vert si elle est entre l'adiabatique humide et la sèche, sinon noir), couches instables surlignées en jaune, point de rosée en bleu, plafond des thermiques en pointillé, vent à droite.
- Données : le vent et la température viennent de la prévision déjà téléchargée (aucune valeur modifiée). Pour le modèle affiché, l'appli demande en plus à Open-Meteo l'humidité, les nuages, la température et le géopotentiel de chaque niveau de pression, et le vent à 750, 650 et 600 hPa (AROME, ARPEGE) ou 600 hPa (ICON-EU, ECMWF), pour monter jusqu'à 4 200 m. Si le serveur refuse, l'appli réessaie sans les niveaux ajoutés, puis sans les nuages ; si tout échoue, le windgram s'affiche avec la prévision seule et le dit. Ce complément est gardé sur le téléphone (un seul lieu) et n'est utilisé que s'il a été téléchargé avec ou après la prévision affichée. AROME HD ne calcule rien au-dessus de 100 m : il n'est pas proposé.
- Calculs à relire : point de rosée par la formule de Magnus (17,62 ; 243,12 °C) ; pression standard pour l'adiabatique humide ; un niveau de pression sous le sol du modèle est ignoré ; le vent entre deux niveaux est interpolé sur ses composantes, comme dans Prévision.

### Prévol, v1.5.0 (`js/prevol.js`, `js/app.js`)
- But : un onglet « Prévol », placé avant « Vol », qui liste dans l'ordre tout ce qu'il faut faire avant de voler : 11 parties, 63 points (62 avant la v1.6.0), chacun avec un titre court et un détail. **Rien ici ne change le verdict ni ne décide à la place du pilote** ; le texte rappelle que la formation, la notice du matériel et le moniteur priment.
- Contenu à relire avec le moniteur : décision météo (vent au sol, rafales et écart, vent en altitude et cisaillement, thermiques, brise de mer, orages, visibilité, météo aéronautique officielle) ; espace aérien et papiers (carte OACI de l'année, NOTAM sur SOFIA-Briefing, activité RTBA publiée la veille à partir de 17 h sur les cartes AZBA du SIA et par le serveur vocal militaire, aérodromes voisins et terrains de parachutage (ajouté en v1.6.0), hauteurs minimales de survol des règles de l'air et de l'arrêté du 10 octobre 1957, terrain (plate-forme permanente autorisée par arrêté du préfet ; plate-forme occasionnelle : accord de celui qui a la jouissance du terrain et déclaration préalable au maire ; pas en agglomération — texte précisé en v1.6.0), licence ou accord du moniteur, carte d'identification et fiche liée à la voile, déclaration d'aptitude au vol, assurance responsabilité civile) ; pilote (forme du jour, vol à son niveau, prévenir quelqu'un) ; préparation (route dans Nav, carburant plus 30 min de réserve, posé avant la fin du jour aéronautique, champs de secours, sac) ; terrain (vent réel 10 à 15 min, ciel, turbulence derrière les obstacles, piste, panne au décollage, public) ; visite du paramoteur moteur arrêté (châssis, cage et filet, hélice, moteur, échappement, essence, accélérateur et coupe-circuit, démarrage, sellette, mousquetons) ; aile (tissu, suspentes, maillons, élévateurs et trims, freins) ; secours et équipement (pliage du parachute de secours selon sa notice, souvent tous les 6 à 12 mois, casque, couteau, mode Vol) ; mise en route et chauffe (à l'écart, gâchette au ralenti et pouce sur le coupe-circuit au démarrage, chauffe, essai de puissance **selon la méthode de l'école, jamais plein gaz machine posée au sol et tenue à la main** — réécrit en v1.6.0 —, coupe-circuit, au moindre doute on coupe) ; aile prête ; check final à voix haute (moi, machine, aile, air et ciel, personne dans l'axe, plan en tête, un seul doute : on ne décolle pas).
- Sources vérifiées pour les points réglementaires : mémo sécurité du pilote ULM de la FFPLUM (documents à emporter, nuit aéronautique, vol de nuit interdit en ULM), SIA (AZBA), réponses ministérielles publiées par l'Assemblée nationale (règles de l'air et autorisation préfectorale des plateformes de paramoteur), arrêté du 13 mars 1986 (plates-formes permanentes et occasionnelles des ULM), site du ministère (fiche d'identification du paramoteur liée à la voile).
- En haut : rappel du jour tiré de l'appli (terrain, verdict de l'heure en cours, créneaux restants du jour, jour aéronautique et temps restant), boutons vers Prévision, Carte et Nav ; chaque point peut ouvrir l'onglet utile ou un site officiel (dans un nouvel onglet).
- Cases cochées gardées sur le téléphone pour la journée (date du terrain), remises à zéro le lendemain ; « Tout décocher » demande deux touchers. Une partie finie se replie en vert et la suivante à faire s'ouvre en haut de l'écran. La carte « Check-list avant décollage » de Prévision affiche le compteur du jour et ouvre Prévol. L'ancienne check-list de six points de Prévision est retirée (son enregistrement est effacé).
- Chaque page (Prévision, Windgram, Prévol) garde sa position, aussi après un passage par Carte, Nav ou Vol ; un nouveau terrain les remet en haut.
- Onglets affichés (v1.5.1, Réglages › Affichage) : une case par onglet. Décoché, l'onglet quitte la barre du bas et les boutons qui y mènent disparaissent aussi (boutons de Prévol, « Voir les zones sur la carte », carte « Check-list avant décollage » de Prévision, qui ne garde alors que les liens officiels). Prévision reste toujours affichée ; s'il ne reste qu'elle, la barre disparaît. Pendant un vol en cours, l'onglet Vol reste affiché même décoché (on ne peut pas perdre le panneau de vol) ; il disparaît à la fin du vol, sans quitter le panneau (export GPX). Décocher l'onglet ouvert ramène à Prévision. Rien n'est effacé ; le choix est gardé dans les réglages du téléphone.

## 3. Rodage sur le terrain (à faire avec le moniteur)

1. Sur 10 sessions au moins, noter le verdict de l'appli et la réalité (vol fait ou non, conditions ressenties, mesure de la manche à air). Aucune décision fondée sur l'appli seule pendant ce rodage.
2. Comparer les zones listées autour d'Arvert à la carte OACI 1/500 000 en vigueur et à ce que dit le moniteur (RMZ Rochefort, TMA La Rochelle, zones de Royan-Médis et du Médoc, réserves naturelles).
3. Faire valider les limites du profil débutant par le moniteur, et les ajuster dans Réglages.
4. Vérifier sur place l'heure de l'image satellite, la balise la plus proche et l'heure du radar.
5. Mesurer en vol la vitesse air de croisière et la consommation réelles, les saisir dans « Ma machine », puis comparer le temps prévu et le temps réel sur un circuit connu.
6. Thermiques : sur plusieurs journées ensoleillées, noter l'heure où l'air devient turbulent et l'heure où il se calme, la hauteur des cumulus s'il y en a, et comparer à la ligne « Thermiques » ; ajuster les seuils avec le moniteur.
7. Windgram : sur les mêmes journées, comparer au windgram de Meteo-Parapente au même terrain et à la même heure (direction et force du vent par altitude, plafond du jaune, nuages). Des écarts sont normaux (autres modèles, thermiques estimés de façon plus simple) ; noter quand ils sont grands et lequel des deux avait raison sur le terrain.
8. Mode vol : d'abord au sol puis en voiture, vérifier la vitesse, la hauteur et les alertes (approcher à pied le bord d'une zone simulée n'est pas possible : vérifier au moins l'alerte « GPS perdu » en coupant la localisation). En vol, comparer la hauteur affichée à l'altimètre ; garder l'écran allumé (batterie externe conseillée).
9. Prévol : parcourir la check-list avec le moniteur avant les premiers vols ; noter ce qu'il ajoute, retire ou met dans un autre ordre (méthode de chauffe et d'essai de puissance, check final de son école, consignes du terrain d'Arvert) pour l'intégrer.
10. Aérodromes : demander au moniteur à quelle distance il veut qu'on reste de Marennes, de Royan-Médis et de Rochefort (circuits de piste, parachutage, jours d'activité) et comparer aux rayons de l'appli (2,5 km sous 600 m ; 4 km autour d'un terrain de parachutage).
11. Balises : devant la manche à air, vérifier que la flèche de la balise la plus proche indique bien d'où vient le vent (le verdict n'utilise que la force mesurée, pas la direction).
12. Au prochain changement d'heure (dernier dimanche de mars et d'octobre) : la veille, comparer les heures de lever et de coucher du soleil affichées pour le lendemain à une éphéméride.
13. Jours gris : comparer la « base nuages » du tableau Ciel et air à ce qu'on voit (ou aux METAR de La Rochelle et de Cognac), et noter les jours où l'appli est rouge pour « nuages bas » alors que le plafond est haut, ou l'inverse.
14. Jours de brouillard annoncé par un seul modèle (le détail du verdict nomme le modèle) : noter ce qu'il s'est réellement passé au terrain, pour juger avec le moniteur si la règle « au pire des modèles » doit rester telle quelle pour le brouillard.

## 4. Limites connues

- Pas de NOTAM ni de zones temporaires créées par NOTAM ; activité du réseau militaire très basse altitude non connue de l'appli : SOFIA-Briefing avant chaque vol.
- Les horaires d'activité des zones ne sont pas fournis par la source : toute zone réglementée est considérée active.
- Les zones de sensibilité (oiseaux, réserves sans arrêté de survol) peuvent manquer : la carte OACI fait foi.
- La carte des vents n'utilise qu'un modèle ; les tableaux et le verdict en utilisent cinq.
- Les prévisions viennent d'Open-Meteo (gratuit, non commercial) : en cas de panne, l'appli garde la dernière prévision et le signale.
- Mode vol : pas de relief connu (la hauteur suppose un terrain plat, et les limites de zone données en hauteur sol sont comptées depuis l'altitude du terrain de départ), pas d'alerte écran verrouillé, altitude GPS moins précise qu'un altimètre. Sur Android, l'altitude du GPS peut être comptée depuis l'ellipsoïde (une cinquantaine de mètres d'écart en France) : seul le calage au départ, près du terrain, la corrige.
- Aérodromes : l'appli signale la proximité, pas l'activité (circuit en cours, largage de parachutistes) ; ses rayons sont des repères, pas une règle. Un aérodrome n'a pas toujours de zone à lui dans les données.
- Un modèle « en retard » reste utilisé dans le verdict, comme une prévision à plus longue échéance ; seul le cas où tous le sont empêche le vert.
- En montagne, la hauteur des niveaux de pression est comptée depuis l'altitude réelle du lieu, pas depuis le relief lissé du modèle : le vent « à 300 m sol » peut y être celui d'une autre hauteur. Sans effet en plaine (Arvert).
- Base des nuages : c'est une estimation. L'humidité en altitude n'est connue que tous les 200 à 450 m (niveaux de pression) : un nuage mince entre deux niveaux secs peut échapper ; c'est pourquoi l'estimation depuis le sol n'est abandonnée que dans un cas précis (lot 2). ECMWF n'a que trois niveaux sous 1 500 m.
- Brouillard et nuages bas : le verdict prend le pire des cinq modèles. Un seul modèle qui garde le brouillard suffit à mettre l'heure au rouge, même si les quatre autres dégagent (4 décembre 2026 à Arvert : AROME seul jusqu'à 14 h). C'est voulu : une fausse alerte plutôt qu'un faux feu vert.
- Le fichier des zones ne dit rien des volumes de moins de 20 m de large (simplification des contours) ; les marges d'alerte (300 m, 1 km) couvrent cet écart.
- Terrain en bord de mer : la prévision du terrain est celle d'une maille de terre (choix du serveur, à la bonne altitude). Quand le vent vient de la mer, le bord de l'eau est souvent plus venté que cette prévision ; la carte, elle, montre la maille exacte de chaque flèche, mer comprise (v1.6.2).

## 5. Questions pour la revue finale (réponses de la relecture, v1.6.0)

Réponses courtes ; le détail est en section 7. Elles ne remplacent pas l'avis du moniteur.

- **Règles d'accès par classe** : confirmées. Classe E : accessible en vol à vue sans radio ni autorisation, avec les minima de vol à vue (5 km de visibilité, 1 500 m des nuages horizontalement et 300 m verticalement) → « prudence ». RMZ interdite sans radio, TMZ sans transpondeur, classes A à D et CTR sans radio (classe A toujours). Zones R considérées actives, zones D en « prudence ». ATZ, TIZ et TIA : traitées « radio obligatoire » ; le fichier français du 28/11/2026 n'en contient aucune.
- **Seuils de plafond** (500 ft → rouge, 1 000 ft → orange) : gardés. 500 ft est la hauteur minimale de survol hors agglomération : un plafond interdit plus bas ne laisse aucune tranche où voler.
- **Préréglage débutant** : gardé tel quel (15 km/h de vent, 20 de rafales, 8 d'écart) ; il est déjà du côté prudent des usages d'école. À faire valider par le moniteur, qui connaît l'élève et le terrain.
- **Check-list Prévol** : trois corrections de fond (essai de puissance, démarrage, règle du terrain) et un point ajouté (aérodromes et parachutage). À parcourir avec le moniteur (rodage, point 9).

Questions d'origine :

- Les règles d'accès par classe d'espace (classe E sans radio, ATZ, TIZ/TIA) sont-elles correctes pour un ULM classe 1 en France ?
- Les seuils « plafond < 500 ft → rouge, < 1 000 ft → orange » sont-ils adaptés ?
- Faut-il durcir le préréglage débutant (vent moyen, rafales, écart) ?
- La check-list Prévol est-elle juste et complète pour un débutant en paramoteur (ordre des parties, hauteurs de survol, papiers, pliage du secours, méthode de chauffe) ?

## 6. Relecture finale (à copier pour Fable)

> Tu es relecteur de sécurité pour RUIZ SKY (dépôt github.com/w48myb9rmy-code/ruiz-sky), une appli web de météo et d'aide au vol pour un pilote de paramoteur débutant (décollage à pied ou au chariot, sans radio aviation ni transpondeur, base ULM d'Arvert en Charente-Maritime). Lis d'abord VERIFICATION.md. Relis ensuite en priorité js/verdict.js, js/wind.js, js/meteo.js, js/obs.js, js/airspace.js, js/nav.js et js/flight.js, puis js/app.js, js/map.js, js/navmap.js et js/flightui.js. Relis aussi le texte de js/prevol.js (check-list avant vol) : rien d'inexact, d'incomplet sur un point de sécurité ou de dangereux pour un débutant. Cherche tout ce qui pourrait afficher une situation plus favorable que la réalité (verdict vert à tort, plafond aérien trop haut, zone interdite non signalée, alerte manquante en vol) : erreurs d'unités (km/h, nœuds, m/s, m, ft, niveaux de vol, hPa), d'heures (UTC ou heure locale, changement d'heure), de direction du vent (convention « d'où il vient »), d'interpolation verticale, de conversion des niveaux de vol, de géométrie (point dans un polygone, distances), et les cas limites (données manquantes, un seul modèle, pas de réseau, GPS imprécis). Vérifie aussi les règles d'accès aux espaces aériens pour un ULM classe 1 en France (classe E sans radio, RMZ, TMZ, zones R et D, ATZ, TIZ/TIA). Lance `node --test tests/*.test.mjs`. Rends une liste classée en « bloquant », « important » et « mineur », avec pour chaque point le fichier, la ligne, un scénario concret qui montre le problème et la correction proposée.

## 7. Résultat de la relecture finale (v1.6.0, 2 décembre 2026)

Relecture faite avec la consigne de la section 6, sur la v1.5.1 : tous les fichiers de calcul, l'interface, le service de mise à jour, l'outil d'import des zones et le texte de Prévol. Les numéros de ligne sont ceux de la v1.5.1 (`git show da33812:fichier`). Chaque point est corrigé dans la v1.6.0 et couvert par un test (`tests/review.test.mjs`, 24 tests ; simulation iPhone ; test de mise à jour). `node --test tests/*.test.mjs` : 152 tests, tous réussis.

### Bloquant (2)

| # | Où | Ce qui pouvait arriver | Correction |
|---|---|---|---|
| B1 | `js/app.js:205` | Fichier des zones aériennes pas encore téléchargé (première ouverture, réseau coupé vers GitHub, panne de la tâche d'import) : aucune raison « espace aérien » n'était ajoutée et le verdict pouvait être **vert sans que l'espace aérien ait été regardé**. Un terrain sous une zone interdite basse paraissait libre. | Tant que les zones ne sont pas là, toutes les heures sont au mieux orange (« Zones aériennes non chargées : espace aérien non vérifié »). Orange aussi si le fichier a plus de 35 jours. |
| B2 | `js/flightui.js:116` et `:197` | Mode vol sans zones chargées : la case du plafond affichait « libre · sous FL 115 » et la liste « Aucune alerte ». En volant vers la RMZ de Rochefort, rien n'aurait sonné. | Avertissement permanent « Zones aériennes non chargées : aucune alerte d'espace aérien. Carte OACI en main. » ; case du plafond « ? · non vérifié ». |

### Important (14)

| # | Où | Ce qui pouvait arriver | Correction |
|---|---|---|---|
| I1 | `js/meteo.js:147` et `:261` (puis `:110`, `js/grid.js:142`, `js/windgram.js:187`) | **Changement d'heure.** Open-Meteo écrit toutes les heures d'une réponse avec le décalage du moment de la demande. Prévision regardée le samedi 24 octobre 2026 : pour le dimanche 25 et les jours suivants, chaque colonne montrait le temps d'une heure plus tôt et le coucher du soleil était affiché 18 h 52 au lieu de 17 h 52 ; le créneau de 19 h paraissait de jour alors que le jour aéronautique finit à 18 h 22. Fin mars, décalage inverse. | Chaque heure reçue est remise à l'heure de la montre à partir de son instant réel (`wallTimes`, `wallTime`, `wallToMs` dans `js/util.js`) ; lever et coucher gardés avec leur instant exact ; nav et vol s'en servent (`sunInstants`). |
| I2 | `js/nav.js:95`, `js/flight.js:81`, `js/airspace.js:62` | **Juste au-dessus d'une zone interdite : silence.** RMZ de Rochefort (sol → 2 000 ft) survolée à 2 100 ft : ni la nav ni le mode vol ne disaient rien, alors qu'une altitude GPS se trompe de 100 ft et qu'une descente de 30 m fait entrer dans la zone. De plus, un plafond donné en niveau de vol était converti avec la pression la plus basse prévue (choix prudent pour un plancher) : par 993 hPa il était placé 550 ft trop bas, et l'appli croyait passer au-dessus. | Nav : plafond à moins de 300 ft en dessous → « à revoir », et la zone est aussi « frôlée » dans cette marge. Vol : à moins de 200 ft → avertissement « ne descends pas », alertes de bord comprises. Plafonds en niveau de vol jamais convertis sous la pression standard (`topAmslFt`). |
| I3 | `js/nav.js:163` | Limite « vent en l'air » comparée au vent **qui ralentit le plus** la branche. Branche vent de dos : AROME 18 km/h, ICON 32 km/h ; le calcul retenait 18 (vitesse sol la plus faible) et les 32 km/h, au-delà de la limite de 25, passaient sans alerte. | La limite se juge sur le vent le plus fort annoncé, quel que soit son sens. |
| I4 | `js/app.js:1518` | **Appli laissée ouverte** (téléphone sur son support de 12 h 40 à 14 h 10) : « maintenant » restait à 12 h, les créneaux passés restaient proposés, la prévision n'était pas redemandée et le seuil « trop ancienne » ne se déclenchait pas tant que l'écran ne changeait pas. | Horloge toutes les minutes : nouvel affichage quand l'heure ou l'ancienneté change, nouvelle demande au-delà de 30 min. |
| I5 | `js/app.js:1305`, `js/nav.js:212`, `js/map.js:159` | L'instant présent est entre deux heures de prévision, et les rafales d'une heure sont celles de l'heure écoulée. À 12 h 50, « Maintenant (12 h) » restait vert alors que 13 h était rouge ; une nav de 12 h 50 à 13 h 40 et le retour en vol prenaient le vent de 12 h. | « Maintenant » = le pire de l'heure en cours et de la suivante (`nowLevel`) ; nav : heures du vol et heure pleine qui suit l'arrivée ; vents de nav et de retour : heure en cours et suivante. |
| I6 | `js/flightui.js:157` | En vol, le son ne partait que si le niveau d'alerte **montait**. « GPS imprécis » déjà affiché, puis « RMZ ROCHEFORT à 950 m » : même niveau, pas de bip. | Chaque alerte nouvelle sonne (une alerte qui revient dans la minute ne resonne pas) ; l'alarme reste répétée toutes les 10 s. |
| I7 | `js/flight.js:121` | Pas d'alerte de fin du jour sans terrain de retour connu, ni quand l'heure du coucher manque (prévision vieille de plusieurs jours). | Alerte de nuit dans tous les cas ; heure inconnue → avertissement « surveille le coucher du soleil ». |
| I8 | `js/flightui.js:137` à `:140` | Sans altitude GPS (premières secondes, téléphone qui n'en donne pas) : aucune alerte d'espace aérien, même pour une zone qui commence au sol. | Alertes calculées à la hauteur de croisière réglée au-dessus du terrain, et l'appli le dit. |
| I9 | `sw.js:49` et `:70` | **Mise à jour.** La page venait du réseau (nouvelle) et le code de la copie gardée (ancien) : à la première ouverture après une mise à jour, deux versions se mélangeaient, et l'appli pouvait rester bloquée. Une nouvelle version prenait aussi la main sous une page ouverte, vol en cours compris. | Page et code toujours de la même version ; la nouvelle version attend le bandeau « Recharger » ou la prochaine ouverture ; jamais pendant un vol (voir lot 8). |
| I10 | (absent) `js/nav.js`, `js/flight.js` | **Aérodromes et parachutage.** Un aérodrome n'a pas toujours de zone à lui dans les données : une route à la verticale de Royan-Médis (parachutage) à 300 m donnait « Aucune alerte », et rien ne sonnait en vol. | Nav : « à revoir » à moins de 2,5 km d'un aérodrome sous 600 m, ou de 4 km d'un terrain de parachutage. Vol : avertissement avec distance et direction. Point ajouté à Prévol. Rayons à valider avec le moniteur. |
| I11 | `js/prevol.js:116` | Prévol, essai de puissance : « Monte progressivement à plein régime en tenant fermement la machine ». Un débutant peut le lire comme plein gaz machine posée au sol et tenue à la main : la poussée et le couple la font basculer, cause connue d'accidents d'hélice. | Texte réécrit (méthode de l'école, le plus souvent sur le dos ; jamais plein gaz machine posée et tenue à la main) ; au démarrage : gâchette au ralenti, pouce sur le coupe-circuit. |
| I12 | `js/airspace.js:190`, `tools/fetch-airspace.mjs:83` | Zones écartées sans rien dire : limite absente ou illisible → zone ignorée par l'analyse ; zone en plusieurs morceaux → non importée ; source vide ou tronquée un matin → toutes les zones interdites effacées chez tous les pilotes. | Limite illisible : zone gardée du sol à illimité (`zoneBand`) ; tous les morceaux gardés ; garde-fou à l'import (rien n'est publié si la source est incomplète) ; ce qui est écarté est compté dans `status.json`. |
| I13 | `js/verdict.js:77` | Vent en l'air lu seulement à 50, 100, 150, 200 et 300 m, par interpolation. Modèle : 20 km/h du nord à 100 m, 30 km/h de l'est à 250 m ; l'interpolation ne dépasse pas 24 km/h (le vent tourne entre les deux niveaux) → orange au lieu de rouge, voire vert. | Les niveaux calculés par le modèle entre 50 et 300 m comptent aussi. |
| I14 | `js/navmap.js:144`, `js/nav.js` | Nav sans zones chargées : « ✓ Aucune alerte : … zones aériennes connues sont compatibles ». | Zones non chargées → « à revoir » ; de même pour les aérodromes. |

### Mineur (16)

| # | Où | Ce qui pouvait arriver | Correction |
|---|---|---|---|
| M1 | `js/nav.js:212` | Heure du vol sans verdict (prévision trop ancienne ou trop lointaine) ignorée. | « Pas de verdict météo du terrain pour une partie du vol » → à revoir. |
| M2 | `js/obs.js:179` | Mesure en direct : la station la plus proche seulement ; une balise abritée à 2 km masquait une balise exposée à 10 km. | La plus forte à moins de 15 km. |
| M3 | `js/verdict.js:226` | Axe de décollage non renseigné et rafales absentes : pas de mise en garde sur le travers. | Le vent moyen sert de repère. |
| M4 | `js/verdict.js:156`, `js/sun.js` | Lever et coucher du soleil absents pour un jour : toutes ses heures comptées « de jour ». | Orange « jour aéronautique non vérifié ». |
| M5 | `js/airspace.js:122` | CTR dont la classe manque dans les données : « prudence ». | Interdite sans radio. Aucune dans le fichier actuel. |
| M6 | `js/navmap.js:65` | Nav sans pression prévue : niveaux de vol convertis à la pression standard. | Valeur prudente (993 hPa), comme ailleurs. |
| M7 | `js/flightui.js:110` | Altitude calée au départ avec des positions de précision verticale médiocre : toute la suite du vol décalée. | Positions à plus de 25 m d'incertitude écartées ; sinon pas de calage, et l'appli l'écrit. |
| M8 | `js/ui.js:180` | Créneau d'une seule heure écrit « 14 h », lu comme « de 14 h à 15 h ». | « vers 14 h ». |
| M9 | `js/prevol.js:38` | Règle du terrain incomplète (« autorisé par la préfecture, même s'il ne sert que de temps en temps »). | Plate-forme permanente (arrêté du préfet) ou occasionnelle (accord de celui qui a la jouissance du terrain, déclaration préalable au maire) ; numéro du serveur vocal militaire ajouté au point RTBA. |
| M10 | `js/app.js:205` | Zones aériennes très anciennes : simple mention sous la liste. | Orange au-delà de 35 jours. |
| M11 | `js/flight.js:94` | Retour au terrain calculé sans vent quand la prévision n'en donne pas, sans le dire. | « vent inconnu » écrit avec le temps de retour (dessous depuis la v1.7.0). |
| M12 | `js/verdict.js:218` et `:220` | Rafales ou vent en l'air absents de tous les modèles : critère non jugé, vert possible. | Orange « prévision incomplète ». |
| M13 | `js/ui.js:360` | Tous les modèles « en retard » : seulement affiché sous les tableaux. | Orange si tous le sont (au moins deux d'heure de calcul connue). |
| M14 | `tools/fetch-airspace.mjs:149` | Import des aérodromes en échec : la branche publiée étant réécrite en entier, le fichier des aérodromes disparaissait. | Le fichier de la veille est republié ; garde-fou comme pour les zones. |
| M15 | `tools/fetch-airspace.mjs:14` | Itinéraires d'entraînement militaire (type 16) non gardés ; type 31 mal nommé. | Gardés et considérés actifs ; libellé corrigé. |
| M16 | (absent) | Aérodromes non chargés : nav et vol n'en disaient rien. | Nav « à revoir », vol : avertissement. |

### Ce qui a été vérifié et trouvé juste

- Unités : vent demandé en km/h à Open-Meteo, METAR convertis des nœuds (× 1,852), balises en km/h, pieds et mètres (0,3048), 27 ft par hPa.
- Direction du vent : partout « d'où il vient » ; composantes u/v et retour cohérents (`toUV`, `fromUV`) ; triangle des vitesses de la nav ; flèches « là où va l'air » sur la carte et le windgram.
- Interpolation verticale sur les composantes, sans extrapolation ; niveaux de pression sous le sol ou trop près des niveaux « sol » ignorés.
- Géométrie : point dans un polygone (règle pair-impair, trous et morceaux séparés), distance au bord, échantillonnage des branches tous les 200 m.
- Règles d'accès (section 5) et lecture d'Arvert sur les vraies données (1 509 zones, 1 504 aérodromes) : inchangée — libre jusqu'à 2 000 ft, TMA La Rochelle 3 en classe E au-dessus, RMZ de Rochefort à 14 km au NNE, zone D 18 A4 au large.
- Import du 2 décembre 2026 avec l'outil corrigé (`status.json`, branche `data-airspace`) : 1 730 zones dans la source, 1 509 gardées. Écartées : 5 FIR, 1 route aérienne, 106 secteurs d'information de vol et 109 zones dont le plancher est au FL 115 ou au-dessus. Aucune limite absente, aucune zone en plusieurs morceaux, aucun itinéraire d'entraînement militaire de type 16 (le réseau très basse altitude français est publié en zones R, gardées). 1 504 aérodromes, dont 81 avec parachutage.

### Ce qui reste hors de portée de l'appli

NOTAM et activité réelle des zones ; activité des aérodromes et des largages ; relief ; brise de mer et effets locaux ; ce qui se passe écran verrouillé. Les rayons autour des aérodromes, le préréglage débutant, les seuils de thermiques et le texte de Prévol sont à valider avec le moniteur (section 3).

## 8. Après la relecture : v1.6.1, verdict plus précis et plus lisible (4 décembre 2026)

Point de départ : un vendredi d'anticyclone, sans vent, où tout paraissait bon au sol et où l'appli était rouge sans dire pourquoi autrement qu'en touchant une case. Vérifié sur l'appli en ligne avec les données du jour pour Arvert, puis rejoué dans `tests/precision.test.mjs` (« journée réelle du 4 décembre 2026 »).

Ce que disaient les modèles ce jour-là, de 8 h à 17 h : vent de 4 à 11 km/h, rafales de 6 à 17 km/h ; air saturé au sol le matin (température = point de rosée) sous une forte inversion (3 à 8 °C au sol, 10 °C à 260 m, 60 à 70 % d'humidité à ce niveau). AROME et AROME HD gardaient 100 % de nuages bas jusqu'à 13 h ; ECMWF annonçait 300 m de visibilité à 8 h–9 h puis 22 km à midi ; ARPEGE et ICON-EU dégageaient dès 10 h. Mesuré à 9 h 30 : La Rochelle 6 °C / 6 °C, brouillard à Cognac, Poitiers et Bergerac.

| Heures | v1.6.0 | v1.6.1 | Pourquoi |
|---|---|---|---|
| 8 h–14 h | rouge | rouge | Brouillard probable (air saturé, vent faible), base des nuages vers 0 à 100 m sous ciel bas couvert, visibilité ECMWF de 0,3 à 1 km jusqu'à 10 h. Justifié. |
| 9 h | brouillard non signalé | brouillard signalé (ARPEGE) | AROME HD, le plus saturé, avait 11 km/h de vent ; trois autres modèles étaient saturés sans vent et n'étaient pas regardés. Défaut corrigé (l'heure était rouge de toute façon). |
| 15 h–16 h | rouge | orange | Seul rouge : écart rafales − vent moyen de 9 puis 8,2 km/h (ECMWF, limite 8) avec 15 km/h de rafales. Désormais orange « mais rafales faibles ». |
| 15 h–17 h | orange « base des nuages vers 200 m » | pas de raison « base » | Un cinquième du ciel en nuages bas, aucun dans trois modèles : pas de plafond à juger. L'air très humide reste orange. |

Ce qui change, et dans quel sens :
- **Plus lisible** : la raison principale est écrite sous chaque jour sans créneau vert, et sous le verdict de l'heure dans Prévol.
- **Plus sévère** : brouillard jugé modèle par modèle.
- **Moins sévère, sans jamais donner de vert à la place d'une limite dépassée** : écart de rafales avec rafales faibles → orange ; base des nuages jugée seulement s'il y a des nuages bas, et lue sur l'humidité en altitude quand elle montre que la couche humide du sol n'est pas celle des nuages.
- **Inchangé** : les limites du profil ; le rouge dès qu'un seul modèle annonce brouillard, pluie, vent ou rafales hors limites.

À valider avec le moniteur : la règle de l'écart de rafales (seuil de 80 %), le quart de ciel à partir duquel la base des nuages compte, et le maintien du « pire des modèles » pour le brouillard (rodage, points 13 et 14).

## 9. Trouvé par l'autocontrôle en ligne : v1.6.2, la carte montre la maille exacte (4 décembre 2026)

En vérifiant la v1.6.1 sur le site publié, l'autocontrôle (`selftest.html`) a signalé deux échecs dans la partie « Carte », sans rapport avec la v1.6.1 : devant Royan, 8 des 36 points demandés à AROME HD revenaient d'une maille voisine (1,1 km plus loin), et 7 mailles étaient servies deux fois.

Cause : sans réglage, Open-Meteo choisit pour chaque point « une maille de terre à la bonne altitude ». C'est le bon choix pour un terrain ; pour une flèche dessinée sur la mer à moins d'une maille de la côte, cela donnait le vent de la maille de terre voisine. Mesuré le 4 décembre sur 45 h de prévision : la maille de mer avait en moyenne 2,3 à 3 km/h de vent en plus (jusqu'à 4,8), et jusqu'à 5,1 km/h de rafales en plus. La carte sous-estimait donc un peu le vent sur l'eau, juste devant la côte. AROME à 2,5 km n'était pas touché sur les points contrôlés.

Correction : la carte demande la maille la plus proche de chaque point (`cell_selection=nearest`) ; contrôlé sur la vraie API, les 36 points reviennent chacun de leur maille. Les vents de la carte gardés sur le téléphone avant la correction sont effacés (nouveau fichier de garde).

Ce qui ne change pas, et pourquoi : la prévision du terrain (tableaux, verdict, windgram, humidité en altitude, scénarios) garde le choix du serveur, pour juger la température, l'humidité et le brouillard d'un terrain et non ceux de la mer voisine. Contrôlé le même jour pour Arvert (bourg) et pour la rive de la Seudre au nord d'Arvert : AROME HD, AROME, ARPEGE, ICON-EU et ECMWF (9 km) rendent la même maille avec les deux réglages ; seule la grille à 25 km d'ECMWF, qui ne sert qu'au vent en altitude, choisit la maille de terre à l'est plutôt que la maille de mer à l'ouest (elles sont à la même distance). Un test vérifie que toutes les demandes du terrain visent la même maille, et que seule la carte demande la maille exacte.

Limite à connaître (ajoutée en section 4) : sur un terrain en bord de mer, le vent prévu est celui d'une maille de terre ; avec un vent venant de la mer, le bord de l'eau est souvent plus venté que la prévision.

## 10. Présentation refaite : v1.7.0 (23 décembre 2026)

Demande : améliorer l'esthétique jusqu'à la plus petite finition. **Aucun calcul, aucune donnée, aucune règle de verdict, aucun texte de sécurité n'a changé** : seuls la mise en page, les couleurs, les dessins et la typographie bougent.

### Comment c'est vérifié

- La v1.6.2 et la v1.7.0 ont été ouvertes côte à côte sur les mêmes données simulées, et tout ce qui est écrit à l'écran a été relevé puis comparé : tableaux et couleur de chaque case, détail de chaque case touchée, créneaux, espace aérien, mesures, fraîcheur, windgram et émagramme, vents et bulles de la carte, navigation à chaque heure de départ, check-list Prévol. Quatre situations (été le matin ; été à midi en nœuds et en pieds, pilote équipé radio et transpondeur ; hiver ; terrain toutes directions en m/s) : environ 34 000 éléments, aucun écart de valeur ni de texte (hors ordre d'affichage et ponctuation cités plus bas).
- 182 tests, dont 10 nouveaux sur la présentation : la typographie ne change aucun chiffre, les couleurs du thème sombre sont les mêmes en automatique et au choix, chaque dessin demandé existe, les polices sont gardées hors ligne.
- Contrastes relevés sur chaque écran et dans les trois thèmes ; recouvrements entre éléments de la carte mesurés sur treize tailles d'appareil ; écrans de 360 à 440 px, téléphone couché, tablette, ordinateur ; rendu contrôlé dans Chrome et dans WebKit (le moteur de Safari) ; passage v1.6.2 → v1.7.0 par le bandeau « Recharger », puis ouverture sans réseau.

### Défauts d'affichage corrigés au passage

| Défaut (v1.6.2) | Correction |
|---|---|
| Émagramme recouvert par un rectangle noir (cadre sans style), « 4000 m » coupé à gauche | Cadre au trait fin, courbes visibles, place pour l'altitude |
| Nav : les boutons de la carte passaient sur les couches et les hauteurs | Carte basse : « mon terrain » et le fond de carte passent dans le coin gauche, le milieu reste libre pour la route |
| Bulle de la carte recouverte par les boutons (Nav, Vol, petits téléphones), ou passée sous l'encoche téléphone couché | Carte basse : couches et boutons s'effacent tant que la bulle est ouverte ; les alertes de vol, elles, restent toujours visibles |
| Vol : l'alerte cachait la flèche de position ; « impossible » coupé par « … » | Couches masquées en vol, alertes en haut, position suivie centrée dans la place qu'elles laissent, boutons sur une rangée en bas ; une valeur longue se réduit au lieu d'être coupée |
| Tableaux : colonne coupée au bord, « 13 » pouvait se lire « 1 » | Défilement calé sur les colonnes, bord droit estompé tant qu'il reste des heures |
| Toucher un jour cachait le titre du tableau sous l'en-tête | Le bloc s'arrête sous la barre des jours |
| Écran vide pendant le chargement ou sans prévision ; éclair clair à l'ouverture en thème sombre | Silhouette de la page, bouton « Réessayer », thème posé avant le premier affichage |
| Plein soleil : onglets coupés, bouton « En vol » illisible | Tailles et couleurs revues |
| Lignes coupées avant « : », « Samedi 13 Juin », caractères affichés en emoji sur iPhone | Espaces insécables, minuscules, dessins à la place des caractères |

### Ce qui change de place ou de forme

- Créneaux : les heures sont alignées d'un jour à l'autre, avec une échelle ; la hauteur double la couleur.
- Les explications des blocs se déplient avec le bouton « i ».
- Carte : le verdict du terrain passe avant la phrase sur le modèle ; la légende se déplie ; la glissière des heures montre le verdict de chaque heure (celui du terrain choisi, cinq modèles, pas celui de la carte).
- Nav : distance, durée, carburant et arrivée en quatre chiffres. Vol : « vent inconnu » s'écrit sous le temps de retour.
- Prévol : un point coché se replie sur son titre (le décocher rend le détail).

Retour à la v1.6.2 : remettre les branches `main` et `gh-pages` sur le commit `e12f02a`, avec un numéro de version plus grand dans `sw.js` et `js/config.js` pour que les téléphones la prennent.

## 11. Peigne fin : v1.7.1 (23 décembre 2026)

Demande : passer l'appli au peigne fin et corriger la moindre anomalie. Tout le code a été relu fichier par fichier ; chaque écran a été ouvert dans six situations (écrans de 360 à 820 px, trois thèmes, km/h, nœuds et m/s, mètres et pieds), puis dans les cas limites : sans terrain, noms très longs, serveur météo en panne, limite du jour atteinte, zones indisponibles, vent nul, position refusée, changement de terrain pendant un téléchargement.

**Aucune règle de calcul n'a changé** : vent, verdict, thermiques, espace aérien, navigation et alertes de vol donnent les mêmes valeurs qu'en v1.7.0 sur les mêmes données. Ce qui change : d'où viennent les METAR, quelques écritures, et quatre comportements fautifs.

### METAR : lus en direct

- Constat : la tâche automatique du dépôt, demandée toutes les 20 min, n'est lancée par GitHub que 5 ou 6 fois par jour. Les METAR de l'appli avaient donc souvent plusieurs heures et n'étaient plus affichés (une mesure de plus de 90 min est écartée).
- Correction : l'appli lit les METAR directement auprès de l'Iowa Environmental Mesonet (université d'État de l'Iowa), qui relaie le dernier relevé de chaque aérodrome français quelques minutes après son émission. Le fichier de la tâche automatique reste lu en secours ; par aérodrome, le relevé le plus récent des deux est gardé.
- Garde-fous : un relevé n'est gardé que si le texte du METAR porte le même aérodrome, la même heure et le même vent que les valeurs chiffrées (sinon il est écarté, jamais affiché faux). La lecture en direct attend 6 s au plus ; après un échec qui a fait attendre (service muet ou très lent) elle est mise en pause 10 min, pour qu'une panne de ce service ne retarde pas chaque affichage. La règle d'usage des mesures (majoration de la prévision, jamais de baisse ; stations à moins de 25 km) est inchangée.
- À vérifier sur le terrain : dans « Mesures en direct », l'âge du METAR le plus proche doit rester sous 40 min environ en journée.

### Comportements corrigés

| Anomalie (v1.7.0) | Correction |
|---|---|
| Changer de terrain pendant un téléchargement laissait le nouveau terrain sans prévision (« Pas de prévision à afficher », sans raison écrite), jusqu'à 5 min | La prévision du nouveau terrain part dès la fin du téléchargement en cours ; rien de l'ancien terrain n'est mélangé au nouveau |
| Terrain jamais consulté : « Pas de prévision à afficher — Réessayer » pendant son téléchargement | La silhouette de la page, comme à l'ouverture |
| « Pas de réseau. » affiché alors que seul le serveur météo ne répondait pas | Trois cas distingués : téléphone hors ligne (« Pas de réseau. »), plus rien ne répond alors que le téléphone se dit en ligne (« Pas de réseau, ou réseau trop faible. »), serveur météo seul en panne, les mesures étant arrivées (« Serveur météo injoignable (pas de réponse). ») ; le nouvel essai automatique est annoncé quand il a bien lieu |
| Vol, position refusée : « Recherche de la position… » sans fin, la raison en bas du panneau ; chemin de réglage périmé | La raison s'écrit en haut de la carte, avec le chemin donné par Apple (Réglages › Confidentialité et sécurité › Service de localisation) |
| Vol : trace gardée toutes les 30 s seulement | Gardée aussi dès que l'appli passe en arrière-plan |
| Un lien touché par erreur (crédits de la carte, pied de page, SOFIA) pouvait, selon l'appareil, remplacer l'appli par le site ouvert | Tous les liens vers un autre site s'ouvrent à part |

### Écritures corrigées

| Avant | Après |
|---|---|
| Vent nul écrit « du N » (liste des mesures, bulle d'une balise, hauteurs d'un point, branche de navigation) | « calme » ; un vent du nord s'écrit 360°, comme dans un METAR |
| Direction à un ou deux chiffres dans le détail d'une case : « (49°) » | Trois chiffres, comme sur la carte : « (049°) » |
| Niveau de vol « FL 65 » | « FL 065 », comme sur les cartes |
| Deux façons d'écrire un âge : « il y a 1 h 12 » et « il y a 1 h » | Une seule, partout (mesures, carte, satellite, radar) |
| Axe écrit « 040°/220° », « 040° / 220° » ou « axe 040° » selon l'écran | « 040° / 220° » partout ; la bulle d'un terrain favori dit aussi « toutes directions » ou « axe non renseigné » |
| Réglage en pieds : base des nuages « >3000 » dans une ligne en pieds, plafond « 1500 ft » sans espace, niveaux interpolés en mètres | « >9800 », « 1 500 ft », niveaux en pieds |
| Sol gelé : « 0 °C vers 0 m d'altitude » | « Gel dès le sol. » |
| « Base des nuages estimée ≈ plus de 3000 m sol » | « Base des nuages estimée à plus de 3 000 m sol » |
| Carte, serveur saturé : « … (nouvel essai automatique dans une minute) : nouvel essai dans une minute. » | Dit une seule fois |
| Coordonnées « 45,62, -1,03 » refusées ; « 45.62, » compris comme « 45.62, 0 » | Acceptées ; une saisie incomplète n'invente plus de longitude |
| Fichier GPX d'un vol nommé à l'heure UTC (le titre était à l'heure du terrain) | Heure du terrain |
| Titre « Espace aérien au-dessus du terrain » coupé après « au- » sur un petit écran | Ne se coupe plus dans le mot |
| Zones aériennes indisponibles : le titre « Zones basses à moins de 15 km » restait au-dessus d'une liste vide | Le titre ne s'affiche qu'avec sa liste |
| Note des mesures « balises indisponibles, METAR indisponibles », sans majuscule ni point | Écrite comme une phrase |

### Comment c'est vérifié

- 196 tests (14 nouveaux : lecture et recoupement des METAR, pause après une panne, connexion ou serveur en cause, vent écrit en mots, âge d'une mesure, coordonnées tapées, et `tests/peigne.test.mjs` pour que ces anomalies ne reviennent pas).
- La v1.7.0 et la v1.7.1 ont été ouvertes côte à côte sur les mêmes données simulées, et tout ce qui est écrit à l'écran a été comparé dans quatre situations (environ 32 000 éléments) : les seuls écarts sont les écritures du tableau ci-dessus et l'âge des METAR.
- Contrôles automatiques du code, de la page et de la feuille de style ; orthographe de tous les textes ; chaque écran passé au crible (valeurs manquantes, typographie, boutons sans nom, textes coupés ou qui débordent) ; plusieurs centaines de touchers au hasard par situation, sans erreur.
- Cas des METAR rejoués : les deux sources répondent, fichier ancien, fichier absent, lecture en direct en panne, lente, ou les deux en panne.
- Passage v1.7.0 → v1.7.1 par le bandeau « Recharger », puis ouverture sans réseau ; rendu contrôlé dans Chrome et dans WebKit (le moteur de Safari).

### Laissé tel quel, en connaissance de cause

- Les raisons du verdict et les limites du profil restent écrites en km/h quel que soit le réglage d'unité : ce sont les unités dans lesquelles les limites sont saisies, et l'unité est toujours écrite.
- Les heures à la minute s'écrivent « 18 h 12 » dans Nav (à côté de la glissière « départ 8 h ») et « 16:50 » pour le soleil et l'heure des données : chaque écran est cohérent avec lui-même.

Retour à la v1.7.0 : remettre les branches `main` et `gh-pages` sur le commit `6b53667`, avec un numéro de version plus grand dans `sw.js` et `js/config.js` pour que les téléphones la prennent.

## 12. Trouvé en contrôlant la version publiée : v1.7.2, une mesure reçue n'est plus perdue (23 décembre 2026)

Constat fait sur le site publié, juste après la mise en ligne de la v1.7.1, depuis une connexion à laquelle le serveur météo gratuit refusait ses réponses (limite du jour) : « Mesures en direct » disait « Pas de mesure disponible pour l'instant » alors que balises et METAR venaient d'être reçus. En remontant le fil, trois défauts de la même famille ; les deux premiers existaient depuis l'arrivée des mesures, le troisième venait de la v1.7.1.

| Situation | Avant | v1.7.2 |
|---|---|---|
| Le serveur météo ne répond pas (panne, limite atteinte) alors que balises et METAR répondent | Les mesures reçues étaient jetées : l'écran gardait celles du dernier téléchargement réussi, puis plus aucune au bout de 90 min. Un vent fort mesuré à ce moment-là n'était ni affiché ni compté | Elles s'affichent et jugent l'heure en cours. Elles sont comparées à la prévision gardée tant que celle-ci couvre leur heure ; sinon l'appli écrit « Mesures proches reçues, sans prévision de la même heure à leur comparer » |
| Une source de mesures ne répond pas à une actualisation, ou répond vide | Tout ce qu'elle avait dit disparaissait. Rejoué au banc : une balise à 34 km/h relevée dix minutes plus tôt s'effaçait, et l'heure en cours repassait du rouge au vert | Ses dernières mesures restent affichées avec leur âge, jusqu'à 90 min (45 min pour juger l'heure en cours, comme avant). La note dit « Balises non actualisées » ou « METAR non actualisés » |
| METAR : lecture en direct en panne ou en pause à une actualisation, fichier de secours vieux de plusieurs heures (v1.7.1) | Les relevés lus en direct quelques minutes plus tôt étaient remplacés par ceux du fichier, trop vieux pour être affichés | Par aérodrome, le relevé le plus récent reste, d'une actualisation à la suivante |

Retouches liées : « Pas de station assez proche (25 km) » n'est plus écrit quand une station est proche mais sans prévision à comparer ; un relevé METAR daté de plus de 10 min dans le futur est écarté (il serait passé devant les vrais relevés de l'aérodrome) ; les remarques sous la liste s'écrivent une phrase chacune.

**Aucune règle de calcul n'a changé** : seuils du verdict, rayons de 15, 25 et 60 km, âges de 45 et 90 min, majoration plafonnée à 60 %, jamais de baisse de la prévision. Seul change le jeu de mesures retenu : désormais toujours le plus récent reçu de chaque source. Quand tout répond, tout ce que l'appli calcule et écrit est identique à la v1.7.1 ; seule l'aide « Comment lire les tableaux » gagne une phrase sur l'âge des mesures.

### Lecture en direct des METAR : contrôle sur le vrai service

Le 23 décembre 2026 à 19 h 14 UTC, le service a été interrogé avec l'adresse du site de l'appli comme origine. Réponse reçue, avec les en-têtes « access-control-allow-origin: * » (un navigateur a le droit de la lire depuis l'appli) et « cache-control: public, max-age=120 » (elle est gardée 2 min). Les lignes réelles du service (aérodrome, heure, vent, texte du METAR) ont la forme attendue par l'appli.

### Comment c'est vérifié

- 198 tests (2 nouveaux : mesures gardées d'une actualisation à la suivante, phrase de résumé des mesures ; 1 complété : relevé daté du futur).
- Banc d'essai, mêmes scénarios rejoués sur la v1.7.1 puis sur la v1.7.2 : serveur météo en panne 20 min puis 1 h 40 après un téléchargement réussi, limite du jour atteinte, vent fort mesuré pendant la panne, plus rien ne répond ; balises muettes à la deuxième actualisation (avec et sans mesure forte), lecture en direct des METAR en panne avec fichier ancien, fichier et lecture en direct en panne, toutes les sources muettes 10 min puis 2 h après.
- Quand tout répond : v1.7.1 et v1.7.2 ouvertes côte à côte sur les mêmes données simulées, tout ce qui est écrit à l'écran comparé dans quatre situations (32 135 éléments), aucune différence.
- Chaque écran repassé au crible dans six situations et dans les cas limites, sans nouveau constat ; touchers au hasard dans quatre situations, sans erreur ; contrôles automatiques du code inchangés.
- Passage v1.7.1 → v1.7.2 par le bandeau « Recharger », puis ouverture sans réseau.

Retour à la v1.7.1 : remettre les branches `main` et `gh-pages` sur le commit `71e7cf0`, avec un numéro de version plus grand dans `sw.js` et `js/config.js` pour que les téléphones la prennent.

## 13. Nouveau dessin : v1.8.0 (24 décembre 2026)

Demande : appliquer à l'appli toute la maquette validée par Quentin (« C'est très bien »), avec son Windgram retravaillé (flèches en couleur, chiffre à côté de chaque flèche). **Aucun calcul, aucune donnée, aucune règle de verdict n'a changé.**

### Ce qui est garanti, et comment c'est vérifié

- `verdict.js`, `meteo.js`, `wind.js`, `thermal.js`, `obs.js`, `grid.js`, `quota.js`, `net.js`, `flight.js`, `store.js` et `airdata.js` sont **identiques, au caractère près, à la v1.7.2**. Dans `nav.js` et `airspace.js`, seule l'écriture des noms change (« TMA La Rochelle 3 » au lieu de « TMA LA ROCHELLE 3 ») ; dans `windgram.js`, seul le dessin est parti (vers `wgscene.js`), la physique est la même.
- v1.7.2 et v1.8.0 ouvertes côte à côte sur les mêmes données simulées, dans quatre situations (été le matin ; été à midi en nœuds et en pieds, pilote confirmé en chariot avec radio et transpondeur ; hiver en m/s, 24 heures affichées ; soir) : les trois tableaux de chaque jour et de chaque modèle, le détail de chaque case touchée, les mesures, l'espace aérien, les créneaux et leurs raisons, le briefing et le fichier GPX de la route à chaque heure de départ, les 63 points de Prévol. Environ 40 700 éléments, **aucun écart de valeur**. Écarts de texte, tous voulus : heures écrites « 8 h 40 » partout (certaines s'écrivaient « 08:40 »), noms en minuscules lisibles, quatre renvois de Prévol vers les nouveaux noms d'écran. Le vent « AROME, carte » d'une branche peut varier de 1 km/h : il vient du point de la carte chargé le plus proche, donc du cadrage, comme avant.
- 226 tests. Les nouveaux (`tests/vues.test.mjs`, `tests/windgram.test.mjs`) vérifient que les dessins montrent les données et rien d'autre : vent de chaque flèche égal à l'interpolation du modèle, flèche dans le bon sens, hachures là où le modèle n'a pas de donnée, zone « au-delà de ta limite » seulement si le vent la dépasse, zones et aérodromes au bon kilomètre sur la coupe d'une route, planchers arrondis vers le bas, étiquettes qui ne couvrent aucun chiffre, encre lisible sur le ciel à toute heure, tout ce que l'appli charge gardé hors ligne.
- À l'écran : 320 à 430 px, téléphone couché, tablette, ordinateur de 1000 à 1920 px ; trois thèmes ; matin, midi, soir, nuit, hiver ; contrastes mesurés sur les pixels réels derrière chaque texte ; 1 800 gestes au hasard sans erreur ; clavier ; pannes du serveur météo, des balises, du fond de carte, limite du jour, hors ligne ; passage v1.7.2 → v1.8.0 par le bandeau « Recharger », puis ouverture sans réseau ; rendu contrôlé dans Chrome et dans WebKit (le moteur de Safari), de jour, de nuit et téléphone couché, sans aucune erreur. Pas encore essayée sur un vrai iPhone.
- Fond de carte : lecture, dessin et noms essayés le 24 décembre 2026 sur le vrai service de l'IGN, depuis l'adresse du site, du zoom 7 au zoom 13 autour d'Arvert.

### Ce qui se lit autrement

| Écran | Règle à connaître |
|---|---|
| Heure choisie | Une seule, commune à Prévision, Windgram, Carte et Nav (Vol reste à maintenant). Elle part de l'heure en cours ; « revenir à maintenant » est écrit dès qu'on s'en éloigne |
| Ruban des heures | Heures du jour aéronautique (ou les 24 h, au choix dans Réglages). Vert haut, orange à mi-hauteur, rouge au ras du sol, gris : impossible de conclure |
| Vent à chaque hauteur (Prévision) | Le plus fort des cinq modèles, comme le verdict ; en rouge au-delà de la limite, seulement là où le verdict la juge (au sol, et de 50 à 300 m) |
| Couleurs du vent | Neuf teintes calées sur la limite « vent en l'air » du pilote : jaune dès 80 %, orange au-dessus (pas à égalité), comme le verdict. Les mêmes sur le Windgram, la carte, les tableaux |
| Windgram | Un seul modèle, comme avant. Hauteurs au-dessus du sol, plus au-dessus de la mer |
| Planchers d'espace aérien sur les dessins | Arrondis vers le bas (plafonds vers le haut) : jamais plus de place annoncée qu'il n'y en a. Une zone de classe E, ouverte sans radio, est bleue ; sa règle reste écrite dans son détail |
| Prévol | Un point à la fois, dans l'ordre ; « C'est vérifié » coche et passe au suivant (deux touchers rapprochés n'en cochent qu'un) ; la liste complète reste dessous |
| Vol | « Glisser pour terminer le vol » remplace le bouton |

### Défauts trouvés en vérifiant

| Défaut | Correction |
|---|---|
| Noms écrits avec une expression que Safari 16.3 et plus ancien refusent : l'appli n'aurait pas démarré sur ces iPhone | Réécrite ; un test l'interdit |
| « Réduire les animations » activé : la hauteur d'un bandeau était mesurée trop tôt, le titre passait dessous (déjà présent en v1.7.2, invisible alors) | Transitions coupées net dans ce mode |
| Bandeau qui arrive après l'affichage : le ciel gardait son ancienne hauteur | Il se redessine |
| Accueil, attente et « Pas de prévision » : texte blanc sur ciel blanc en plein soleil, ou sombre sur ciel de nuit | L'encre suit la teinte du ciel ; à l'accueil, il fait toujours jour |
| Photo aérienne et satellite : noms et chiffres sombres sur image sombre | Encre claire et halo sombre sur ces fonds, dans tous les thèmes |
| Carte dézoomée : pastilles des balises sous l'étiquette du terrain ou sur le rond d'un aérodrome (METAR), noms d'aérodromes les uns sur les autres | La pastille se décale juste assez et sa pointe montre l'endroit ; un nom d'aérodrome passe à gauche de son rond, ou s'efface si aucun côté n'est libre (jamais un parachutage) ; le nom de l'océan glisse entre deux rangées de flèches |
| Autocontrôle en ligne (`selftest.html`) : il appelait encore l'ancien dessin du Windgram et ne démarrait plus | Rebranché sur le nouveau, et renforcé : chaque flèche du Windgram y est comparée au vent du modèle ; un test vérifie désormais que tout ce qu'un fichier importe existe |

Retour à la v1.7.2 : remettre les branches `main` et `gh-pages` sur le commit `7527a2a`, avec un numéro de version plus grand dans `sw.js` et `js/config.js` pour que les téléphones la prennent.

## 14. Retouches vues avec les vraies données : v1.8.1 (24 décembre 2026)

La v1.8.0 a été mise en ligne avec l'accord de Quentin, puis contrôlée sur le site publié, avec la météo, les balises, l'espace aérien et la carte de l'IGN du moment (Royan, taille d'un téléphone et d'un ordinateur, clair et sombre, tous les onglets, radar et satellite). Autocontrôle en ligne : **82 300 contrôles, tout est conforme**, chaque flèche du Windgram comprise. Aucune erreur. Les vraies données ont montré des défauts d'affichage que les données simulées cachaient ; aucun ne touche une valeur, un calcul ou le verdict.

| Défaut | Correction |
|---|---|
| Un nom de ville écrit par-dessus les chiffres du vent (« St-Georges-de-Didonne ») | Plus de places essayées autour du point ; un nom ne s'éloigne que si son point se voit ; une grande ville peut couvrir une seule flèche, qui s'efface |
| L'IGN donne parfois le même point à la commune et à un hameau : « Petit Nieulle » à la place de « Nieulle-sur-Seudre » | La commune seule |
| « la Tremblade », « le Verdon-sur-Mer » aux petits zooms | Majuscule aux noms de villes (les rivières gardent « la Seudre ») |
| Pastille d'une balise posée sur un nom ou sur un chiffre après un zoom : sa place était mesurée pendant qu'elle glissait | Elle se pose d'un coup, avant les noms |
| Nom d'un aérodrome sous le repère du terrain | Il peut aussi s'écrire au-dessous ou au-dessus de son rond |
| « m » (unité des hauteurs) posé sur la carte, mêlé aux symboles | Écrit dans la barre des hauteurs |
| Windgram sur grand écran, vent au-delà de la limite dès la première heure : un trait vertical barrait les hauteurs | La zone va jusqu'au bord de l'écran |
| À l'ouverture sur une heure rouge, l'aile paraissait un instant avant de laisser la place au pilote au sol | Elle attend le verdict |
| Distances du radar des mesures (10, 25, 50 km) sous une balise à l'est | Écrites le long du rayon le plus libre |
| « lever 08:43 · coucher 17:25 » au-dessus des tableaux | « lever 8 h 43, coucher 17 h 25 », comme partout |

228 tests (trois de plus). Retour à la v1.8.0 : commit `8cb85af`, avec un numéro de version plus grand dans `sw.js` et `js/config.js`.

### Contrôle de la v1.8.1 en ligne (24 décembre 2026, 22 h 55), et suite prête pour la prochaine version

Autocontrôle en ligne : 81 400 contrôles, tout est conforme. Carte de Royan à trois échelles, Windgram et Prévision sur le site publié, avec les données du soir : les retouches sont en place, aucune erreur.

Une pastille couvrait encore un nom et un chiffre en dézoomant, mais seulement dans le navigateur d'essai, qui n'affiche qu'une image par seconde : sa place était mesurée pendant que la carte glissait encore. À vitesse normale (22 vues) et sur un appareil six fois plus lent (11 vues) : aucun recouvrement. Corrigé quand même pour la prochaine version : chaque repère compte à sa place d'arrivée. Sur grand écran, les traits des nuages élevés s'écartent aussi un peu du titre du Windgram. En ligne avec la v1.8.2.

## 15. Bouton « Apprendre » : v1.8.2 (26 décembre 2026)

Demandé par Quentin le 26 décembre 2026 : un bouton qui ouvre son appli « Paramoteur en vidéos ». Aucun calcul, aucune valeur et aucun texte de sécurité ne changent.

- **En bas de Prévision** : une partie « Apprendre », avec une image de l'aile au-dessus de la plage, tirée des vidéos, et le nom de l'appli. Sur un ordinateur, elle se range à côté de « Tout est à jour ».
- **Windgram**, sous les repères des couleurs : « Le voir expliqué en vidéo » (vidéos 3.9 et 3.10).
- **Réglages** et **Aide** : le même lien.

L'appli de vidéos est publique ; elle s'ouvre dans le navigateur, sans fermer RUIZ SKY, et demande du réseau. L'image (30 Ko) est gardée hors ligne avec le reste.

Comprend aussi la suite de la section 14 : repères comptés à leur place d'arrivée, traits des nuages écartés du titre du Windgram.

Vérifié sur le banc : clair, sombre et plein soleil, téléphones de 340 et 393 points, téléphone couché, tablette, ordinateur ; les quatre liens ouvrent la même adresse. 229 tests (un de plus). Retour à la v1.8.1 : commit `6791269`, avec un numéro de version plus grand dans `sw.js` et `js/config.js`.

### Contrôle de la v1.8.2 en ligne (26 décembre 2026, 22 h 10)

Autocontrôle en ligne : 80 960 contrôles, tout est conforme. La partie « Apprendre », son image et ses quatre liens sont en place ; l'appli de vidéos s'ouvre et annonce 79 vidéos.

## 16. Date de la prévision affichée quand le serveur météo ne répond pas : v1.8.3 (26 décembre 2026)

Vu sur le site publié, pendant une panne passagère du serveur météo : une prévision du jeudi 24 à 22 h 58, relue le samedi 26 à 22 h 07, était dite « téléchargée hier » en bas de Prévision, alors que le bandeau du haut donnait la bonne date. L'appli la refusait déjà (« Prévision trop ancienne », « Impossible de conclure ») : aucun verdict n'était faux.

Cause : tout jour différent d'aujourd'hui s'écrivait « hier ». Corrigé : l'heure seule pour aujourd'hui, « hier » pour la veille, et le jour avec sa date au-delà (« le jeu. 24 à 22 h 58 »), comme dans le bandeau. Vérifié sur le banc à 20 h, 47 h et 12 jours. 230 tests (un de plus). Retour à la v1.8.2 : commit `193c854`, avec un numéro de version plus grand dans `sw.js` et `js/config.js`.

### Contrôle de la v1.8.3 en ligne (26 décembre 2026, 22 h 37)

Les 65 fichiers publiés sont identiques à ceux du dépôt. La phrase corrigée, calculée avec le module publié, donne « téléchargés le jeu. 24 à 22 h 58 » pour le cas observé.

## 17. Modèle qui n'arrive pas : v1.8.4 (26 décembre 2026)

Vu sur le site publié : le serveur météo a refusé ECMWF pendant une minute (code 503). L'appli l'avait reçu une minute plus tôt ; elle l'a effacé et n'a montré que quatre modèles. Elle le disait (« Manque : ECMWF »), mais le verdict suit le modèle le plus sévère : sans lui, il pouvait se détendre.

| Avant | Maintenant |
|---|---|
| Serveur débordé (codes 502 à 504) : le modèle était abandonné au premier refus | Deux nouveaux essais, 1,5 s puis 4 s après ; l'écran attend 7 s au plus |
| Un modèle non reçu disparaissait du verdict | Sa dernière version reçue reste, 6 h au plus (la limite que l'appli applique déjà à une prévision entière), avec son heure de réception et l'heure de calcul de cette version |
| Même chose pour les scénarios d'ensemble, et pour la prévision aux stations, qui sert à majorer d'après les balises | Même règle |
| Le modèle manquant n'était redemandé que 30 min plus tard | Redemandé après 5 min, puis 10, puis 20 ; dès la première minute si on revient sur l'appli ; jamais pendant une limite du serveur, ni pour un modèle qui ne couvre pas le lieu |
| Le modèle choisi dans « Vent à chaque hauteur » était remplacé, et oublié, dès qu'il manquait | Remplacé à l'écran seulement ; il revient avec ses données |
| « The service is overloaded » s'affichait en anglais ; le Windgram pouvait dire que le modèle ne donne pas ces niveaux | « serveur Open-Meteo saturé, réessaie dans une minute » |
| De retour sur l'appli après plusieurs heures, l'heure et le verdict d'avant restaient affichés pendant le téléchargement, sous un bandeau « trop ancienne pour décider » | L'heure et le verdict (« Impossible de conclure » au-delà de 6 h) changent tout de suite |

Ce que voit le pilote : en bas de Prévision, « ECMWF n'est pas arrivé : l'appli garde sa version reçue à 13 h 25 », ou « …, mais sa version reçue à 13 h 25 est toujours la plus récente » quand le serveur n'a pas de calcul plus récent. Un bandeau le redit en haut si la version a plus de 45 min et qu'un calcul plus récent existe, ou peut exister. L'heure de réception est aussi dans la liste des heures de calcul, sous le nom du modèle, dans le Windgram et à côté des scénarios.

Garder un modèle de plus ne peut pas rendre le verdict moins sévère sur le vent, les rafales, la pluie ou les nuages : chaque critère prend la valeur la moins favorable. Deux mises en garde seulement peuvent s'effacer, comme si le modèle était arrivé : « un seul modèle disponible » et « vent quasi nul ». L'humidité d'un AROME dépassé ne sert pas à relever la base des nuages d'AROME HD.

Vérifié :
- 243 tests, dont 13 nouveaux (`tests/garde.test.mjs`).
- Tout arrive normalement : aucun écart avec la v1.8.3 sur 40 757 textes et valeurs relevés à l'écran (quatre moments, trois unités de vent, deux profils).
- Pannes simulées dans l'appli : un modèle, deux, les scénarios seuls, réponses vides, tout en panne, limite du serveur, premier lancement, autre lieu, passage de minuit, hors ligne, version de plus de 6 h, retour du réseau. 1 040 gestes au hasard avec plus de quatre demandes sur dix refusées ou vides : aucune erreur de l'appli.
- Moteur de Safari ; écrans de 320 à 1440 points, clair, sombre et plein soleil ; mise à jour depuis la v1.8.3, puis ouverture sans réseau ; autocontrôle sur les données simulées, 81 328 contrôles conformes.

Retour à la v1.8.3 : commit `456f864`, avec un numéro de version plus grand dans `sw.js` et `js/config.js`.
