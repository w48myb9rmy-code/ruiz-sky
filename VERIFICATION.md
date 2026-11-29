# RUIZ SKY — cahier de vérification

Ce cahier sert à relire l'appli (revue finale) et à la roder sur le terrain avant de lui faire confiance. RUIZ SKY est une aide à la décision : la manche à air, le ciel, le moniteur, la météo aéronautique officielle, la carte OACI du SIA et les NOTAM (SOFIA-Briefing) restent la référence.

État : les 8 lots sont livrés (v1.0.0 ; v1.0.1 = esthétique épurée et mode sombre retravaillé ; v1.0.2-1.0.3 = carte allégée : flèches fines de la couleur du vent avec leurs chiffres, chiffres orange ou rouges près ou au-delà des limites ; v1.0.4 = nouveau logo, un paramotoriste ; v1.0.5 = demandes à Open-Meteo en file d'attente (3 à la fois) avec nouvel essai si le serveur est saturé ; v1.1.0 = thermiques estimés ; v1.2.0 = onglet Windgram, avec le sondage, présenté comme sur les sites de vol libre pour comparer ; v1.2.1 = windgram plus grand, vitesse du vent écrite à côté de chaque flèche ; v1.3.0 = vents de la carte chargés tout seuls, plus de points en zoomant ; v1.3.1 = carte en plein écran ; v1.3.2 = flèches de la carte plus petites, un seul chiffre, pour laisser lire les noms des villes ; v1.3.3 = jour aéronautique mieux marqué dans le windgram ; v1.3.4 = plus de zoom au double toucher ; v1.4.0 = windgram calé sur Meteo-Parapente, pictogrammes du ciel, bulles de la carte faciles à refermer, tâches automatiques protégées ; v1.4.1 = quota du serveur météo gratuit : la prévision d'abord, la carte se limite, limites lues et expliquées). Reste à faire : la relecture finale (section 6) et le rodage sur le terrain (section 3).

## 1. Comment vérifier

| Contrôle | Où | Ce qu'il prouve |
|---|---|---|
| Tests des calculs | `node --test tests/*.test.mjs` | Interpolation du vent, unités, jour aéronautique, verdict, mesures, grille de la carte, espaces aériens, navigation, mode vol, fiabilité locale, thermiques, windgram et sondage, quota du serveur météo (121 tests) |
| Simulation iPhone | `tools/uitest.cjs` (hors dépôt, Playwright, réponses simulées) | Parcours complet à l'écran : prévision, verdict, mesures, satellite, windgram et émagramme, carte et ses bulles, zones, navigation, vol simulé, aide, plein soleil, réglages, hors ligne, limite du jour du serveur météo (38 étapes, en clair et en sombre) |
| Autocontrôle en direct | `selftest.html` sur le site publié | Chaque valeur affichée comparée à la valeur brute des API (≈ 30 000 contrôles), grille de la carte, fichier des zones aériennes, lecture d'Arvert et de La Rochelle |

## 2. Points critiques à relire, lot par lot

### Lot 1 — vent du sol à 1 500 m (`js/meteo.js`, `js/wind.js`, `js/ui.js`)
- Chaque modèle n'est interrogé que sur les hauteurs qu'il calcule vraiment (`MODELS` dans `js/config.js`) ; aucune valeur n'est inventée.
- Interpolation verticale sur les composantes u/v (jamais sur les directions) ; aucune extrapolation hors des niveaux calculés.
- Niveaux de pression : hauteur sol = géopotentiel − altitude du terrain ; un niveau à moins de 25 m au-dessus des niveaux « sol » est ignoré.
- Rafales : jamais affichées sous le vent moyen ; ECMWF = maximum sur 3 h (signalé).
- Heures en heure locale du terrain ; jour aéronautique = lever − 30 min / coucher + 30 min.

### Lot 2 — verdict (`js/verdict.js`)
- Chaque critère est jugé sur le modèle le plus défavorable ; orange dès 80 % d'une limite.
- Un seul modèle disponible → au mieux orange ; prévision de plus de 6 h → « ? ».
- Écart de rafales entre modèles ≥ 10 km/h → orange ; scénarios d'ensemble ≥ 20 % → orange, ≥ 50 % → rouge.
- Nuit aéronautique → rouge. Vent de travers calculé depuis l'axe du terrain ; sans axe, le pire cas est supposé.
- Préréglage débutant : vent 15, rafales 20, écart 8, travers 5, en l'air 25, cisaillement 12 km/h ; base 500 m ; visibilité 5 km ; CAPE 100 / 300 J/kg. **À valider avec le moniteur.**

### Lot 3 — mesures réelles (`js/obs.js`)
- Les mesures ne servent qu'à **majorer** la prévision (jamais à la baisser) : station à moins de 25 km, mesure de moins de 90 min, plus de 15 % au-dessus du modèle le plus fort → prévisions du jour majorées (plafond + 60 %) et verdict au moins orange.
- Mesure à moins de 15 km et de moins de 45 min → jugée directement pour l'heure en cours et la suivante.
- METAR convertis des nœuds en km/h (× 1,852).

### Lot 4 — carte (`js/grid.js`, `js/map.js`), revu en v1.3.0
- Chaque flèche est un point de la maille du modèle : rien n'est calculé entre deux points. Les points sont demandés aux coordonnées exactes de la maille (multiples de 0,025° pour AROME, de 0,01° pour AROME HD) ; l'autocontrôle vérifie sur la vraie API qu'ils tombent bien sur leur maille, sans doublon.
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
- **Zones gardées** : tout sauf FIR, secteurs d'information de vol (SIV), routes ; zones dont le plancher est sous le FL 115. Polygones simplifiés à ≈ 20 m.
- **Accès pour un pilote sans radio ni transpondeur** (`access()`) :
  - interdit : P ; R, TRA, TSA, zones temporaires (considérées actives faute de pouvoir vérifier leur activité) ; zones d'activité sportive (parachutage, voltige, vol libre) ; parcs et réserves (volume interdit) ; TMZ ; RMZ ; classes A, B, C, D ;
  - prudence : classe E (accessible en vol à vue sans radio, minima météo plus stricts), zones dangereuses (D), secteurs de vol à voile, zones sans classe ;
  - libre : classes F et G.
  - Avec radio (réglage) : RMZ et classes B, C, D passent en « prudence » (autorisation nécessaire) ; la classe A reste interdite.
- **Altitudes** : sol = altitude du terrain ; niveaux de vol convertis avec la pression au niveau de la mer **la plus basse** prévue sur 24 h (sinon 993 hPa), 27 ft par hPa — prudent : plus la pression est basse, plus le plancher est bas.
- **Effet sur le verdict** (toutes les heures) : terrain dans une zone interdite dès le sol → rouge ; plafond interdit à moins de 500 ft au-dessus du terrain → rouge ; à moins de 1 000 ft → orange.
- **Lecture d'Arvert (données du 28/11/2026, à comparer à la carte OACI)** : espace libre jusqu'à 2 000 ft ; au-dessus TMA LA ROCHELLE 3, classe E, jusqu'au FL 115 (accessible sans radio en vol à vue) ; pas de zone interdite au-dessus du terrain sous le FL 115 ; à moins de 15 km : RMZ ROCHEFORT (sol → 2 000 ft, ≈ 14 km au NNE, interdite sans radio) et LF-D18A4 ATLANTIQUE BREST (sol → FL 95, ≈ 13 km à l'OSO, zone dangereuse au large).
- Aérodromes (OpenAIP) affichés sur la carte avec leurs fréquences et l'activité de parachutage (ex. Royan-Médis).

### Lot 6 — préparation de navigation (`js/nav.js`, `js/navmap.js`)
- La route part du terrain et y revient si « Retour au terrain » est activé ; chaque toucher sur la carte ajoute un point.
- Triangle des vitesses : vent décomposé en composantes de face et de travers ; correction de dérive = asin(travers / vitesse air) ; vitesse sol = vitesse air × cos(correction) − vent de face. Travers plus fort que la vitesse air, ou vitesse sol sous 12 km/h → rouge.
- Vent de chaque branche : au milieu de la branche, à l'heure estimée de passage, à la hauteur de croisière ; **le pire** des cinq modèles du terrain et du point AROME de la carte le plus proche, s'il est chargé à moins de 3 km (vitesse sol la plus faible).
- Vent en l'air au-delà de la limite du pilote → rouge ; à 80 % → orange.
- Carburant : consommation × temps ; réserve (30 min par défaut) entamée à l'arrivée → rouge ; carburant insuffisant → rouge.
- Demi-tour : après chaque point, le retour direct au départ (avec le vent) doit garder la réserve, sinon rouge (« point de non-retour dépassé »).
- Arrivée après le coucher du soleil → orange ; après la fin du jour aéronautique → rouge ; verdict météo du terrain pendant les heures du vol repris (orange / rouge).
- Espaces aériens à l'altitude de croisière (terrain + hauteur de croisière) : traversée d'une zone interdite pour le pilote → rouge ; zone en prudence → orange ; plancher interdit à moins de 300 ft au-dessus → orange ; passage à moins de 500 m d'une zone interdite → orange. Échantillonnage tous les 200 m.
- Valeurs de la machine par défaut (40 km/h, 4 L/h, 12 L, réserve 30 min, croisière 300 m) **à remplacer par les vraies valeurs mesurées en vol**.

### Lot 7 — mode vol (`js/flight.js`, `js/flightui.js`)
- GPS du téléphone (haute précision) ; vitesse sol et route lissées ; valeurs aberrantes (plus de 250 km/h) ignorées.
- Altitude : altitude GPS **calée sur l'altitude du terrain** au démarrage si l'on décolle à moins de 1,5 km du terrain (moyenne des dernières positions au sol) ; hauteur = altitude − altitude du terrain de départ (terrain supposé plat).
- Alertes d'espace aérien (zones interdites pour le pilote, à son altitude) : dans une zone → alarme ; bord à moins de 300 m → alarme ; à moins de 1 km → avertissement ; plancher interdit à moins de 200 ft au-dessus → avertissement. Zones examinées dans un rayon de 6 km, rafraîchies tous les 2 km ou chaque minute.
- Retour au terrain : temps et carburant au pire vent connu ; carburant estimé = réservoir − consommation × temps de vol ; réserve entamée au retour → alarme ; marge inférieure à la moitié de la réserve → avertissement ; vent trop fort pour revenir → alarme.
- Fin du jour aéronautique (coucher + 30 min) moins le temps de retour : moins de 20 min → avertissement, dépassée → alarme.
- GPS perdu depuis 10 s → alarme ; précision au-delà de 50 m → avertissement.
- Son : trois bips aigus à chaque alarme (répétés toutes les 10 s), un bip pour un avertissement ; débloqué par le bouton « Démarrer le vol ». Pas de vibration sur iPhone (non prise en charge par Safari).
- Écran maintenu allumé pendant le vol quand le téléphone le permet ; **un iPhone coupe le GPS des applis web écran verrouillé ou appli en arrière-plan** : l'écran doit rester allumé et l'appli au premier plan.
- Trace enregistrée (un point tous les 8 m ou 5 s), sauvegardée toutes les 30 s ; un vol interrompu est récupéré au redémarrage ; 10 derniers vols gardés, exportables en GPX.

### Lot 8 — finitions (`js/obs.js`, `css/app.css`, `index.html`)
- Fiabilité locale : chaque comparaison mesure / prévision la plus forte (stations à moins de 25 km) est gardée 30 jours par terrain ; à partir de 5 comparaisons, l'appli affiche combien de fois la mesure a dépassé la prévision de plus de 15 % et l'écart médian ; au-delà de 30 % de dépassements, elle conseille de garder de la marge. **C'est une information : elle ne modifie pas le verdict** (seule la majoration du jour, lot 3, le fait).
- Thème « plein soleil » (contraste maximal), aide intégrée, zones dangereuses signalées en vol, zones de classe G retirées de la liste des zones proches.

### Thermiques estimés, v1.1.0 (`js/thermal.js`, `js/verdict.js`, `js/ui.js`)
- Aucun modèle d'Open-Meteo ne fournit la force des thermiques ni la hauteur de couche limite pour AROME et ARPEGE : l'appli les **estime** pour chaque modèle.
- Plafond : bulle partie du sol à la température à 2 m + 0,5 °C, refroidie de 9,8 °C/km ; arrêt où elle devient plus froide que le profil du modèle, ou à la base des cumulus (125 m par °C d'écart T − Td) si elle est plus basse. AROME HD n'a pas de profil de température : pas d'estimation pour lui.
- Force : W* = (g / T × flux × plafond)^(1/3), flux = 25 % du rayonnement solaire reçu au sol / 1 206 J/(m³·K). Classes : moins de 0,6 m/s calmes, 0,6 faibles, 1,2 modérés, 2,0 forts.
- Verdict (pire modèle) : débutant prudence dès 1,2 m/s, rouge dès 2,0 ; confirmé 1,8 / 2,8 ; expérimenté 2,5 / 3,5 ; modifiables dans « Mes limites ». **Seuils à valider avec le moniteur.**
- Affichage : ligne « Thermiques » sous le verdict (le plus fort des modèles), ligne du modèle et plafond en pointillé dans le tableau Vent / Alti, détail au toucher.
- Points à relire : la part de 25 % (surestime sur sol humide et près de la mer, sous-estime sur sol très sec), la surchauffe de 0,5 °C, l'interpolation linéaire entre niveaux espacés de 200 à 500 m.

### Windgram et émagramme, v1.2.0, calés sur Meteo-Parapente en v1.4.0 (`js/windgram.js`, `js/app.js`)
- But : la même présentation que les sites de vol libre (Meteo-Parapente, RASP), pour comparer d'un coup d'œil. **Un seul modèle à la fois ; rien ici ne change le verdict**, qui reste dans Prévision au pire des cinq modèles.
- Windgram : altitude au-dessus de la mer de 0 à 4 000 m (ou 2 000 m), une colonne par heure affichée dans Prévision. Nuages hauts, moyens et bas en haut ; flèches de vent (là où va l'air) : ligne « sol » (vent à 10 m) puis lignes à leur vraie altitude, de plus en plus espacées en montant comme les niveaux des modèles sur Meteo-Parapente (80, 132, 189, 252 m sol… : 20 lignes jusqu'à 2 000 m, dont 7 sous 500 m sol), jamais à moins de 13 px l'une de l'autre (jusqu'à 4 000 m, les lignes basses sont donc éclaircies) ; le vent de chaque ligne est interpolé entre les niveaux calculés, comme dans Prévision. Chaque flèche a sa vitesse écrite à côté dans l'unité choisie. Présentation relevée sur une capture de Meteo-Parapente (v1.4.0) : flèches pleines cerclées de sombre, fines et turquoise sous 11 km/h, puis couleur continue vert (11-20 km/h), jaune (≈ 24-28), orange (≈ 32-38), rouge-orangé (≈ 40), rouge (50), violet (≥ 70) ; trait fin entre deux heures, axe 500 / 1 000 / 1 500 m (1 000 m d'écart jusqu'à 4 000 m), heures écrites « 10h », heure choisie en gras et plus grande, colonne choisie à peine teintée. Thermiques en jaune du sol au plafond (le haut du jaune), **mêmes valeurs que la ligne Thermiques de Prévision**, jaune plus soutenu vers le premier tiers de la hauteur (simple dégradé : là où les thermiques sont en général les plus forts, pas un calcul niveau par niveau) ; nuages en altitude en gris ; sol du modèle en gris ; pluie de l'heure en bas ; heure choisie en gras, heure actuelle en orange. Jour aéronautique mis en avant (v1.3.3) : ses heures sur une pastille ambrée, un trait ambré à chaque bord (entre la dernière heure de nuit et la première de jour, et l'inverse), nuit aéronautique grisée ; mêmes heures de nuit que dans Prévision. Hachures au-dessus du dernier niveau calculé. Graphique de 500 px de haut et heures d'au moins 34 px : quand la journée ne tient pas dans l'écran, le graphique défile sur le côté (toujours un nombre entier d'heures visibles) et l'axe des altitudes reste fixe.
- Émagramme (appelé « sondage » avant la v1.4.0) de l'heure choisie : altitude linéaire en mètres, isothermes inclinées de 6,5 °C par km, température en trait épais (rouge si la couche se refroidit plus vite que 9,8 °C/km, vert si elle est entre l'adiabatique humide et la sèche, sinon noir), couches instables surlignées en jaune, point de rosée en bleu, plafond des thermiques en pointillé, vent à droite.
- Données : le vent et la température viennent de la prévision déjà téléchargée (aucune valeur modifiée). Pour le modèle affiché, l'appli demande en plus à Open-Meteo l'humidité, les nuages, la température et le géopotentiel de chaque niveau de pression, et le vent à 750, 650 et 600 hPa (AROME, ARPEGE) ou 600 hPa (ICON-EU, ECMWF), pour monter jusqu'à 4 200 m. Si le serveur refuse, l'appli réessaie sans les niveaux ajoutés, puis sans les nuages ; si tout échoue, le windgram s'affiche avec la prévision seule et le dit. Ce complément est gardé sur le téléphone (un seul lieu) et n'est utilisé que s'il a été téléchargé avec ou après la prévision affichée. AROME HD ne calcule rien au-dessus de 100 m : il n'est pas proposé.
- Calculs à relire : point de rosée par la formule de Magnus (17,62 ; 243,12 °C) ; pression standard pour l'adiabatique humide ; un niveau de pression sous le sol du modèle est ignoré ; le vent entre deux niveaux est interpolé sur ses composantes, comme dans Prévision.

## 3. Rodage sur le terrain (à faire avec le moniteur)

1. Sur 10 sessions au moins, noter le verdict de l'appli et la réalité (vol fait ou non, conditions ressenties, mesure de la manche à air). Aucune décision fondée sur l'appli seule pendant ce rodage.
2. Comparer les zones listées autour d'Arvert à la carte OACI 1/500 000 en vigueur et à ce que dit le moniteur (RMZ Rochefort, TMA La Rochelle, zones de Royan-Médis et du Médoc, réserves naturelles).
3. Faire valider les limites du profil débutant par le moniteur, et les ajuster dans Réglages.
4. Vérifier sur place l'heure de l'image satellite, la balise la plus proche et l'heure du radar.
5. Mesurer en vol la vitesse air de croisière et la consommation réelles, les saisir dans « Ma machine », puis comparer le temps prévu et le temps réel sur un circuit connu.
6. Thermiques : sur plusieurs journées ensoleillées, noter l'heure où l'air devient turbulent et l'heure où il se calme, la hauteur des cumulus s'il y en a, et comparer à la ligne « Thermiques » ; ajuster les seuils avec le moniteur.
7. Windgram : sur les mêmes journées, comparer au windgram de Meteo-Parapente au même terrain et à la même heure (direction et force du vent par altitude, plafond du jaune, nuages). Des écarts sont normaux (autres modèles, thermiques estimés de façon plus simple) ; noter quand ils sont grands et lequel des deux avait raison sur le terrain.
8. Mode vol : d'abord au sol puis en voiture, vérifier la vitesse, la hauteur et les alertes (approcher à pied le bord d'une zone simulée n'est pas possible : vérifier au moins l'alerte « GPS perdu » en coupant la localisation). En vol, comparer la hauteur affichée à l'altimètre ; garder l'écran allumé (batterie externe conseillée).

## 4. Limites connues

- Pas de NOTAM ni de zones temporaires créées par NOTAM ; activité du réseau militaire très basse altitude non connue de l'appli : SOFIA-Briefing avant chaque vol.
- Les horaires d'activité des zones ne sont pas fournis par la source : toute zone réglementée est considérée active.
- Les zones de sensibilité (oiseaux, réserves sans arrêté de survol) peuvent manquer : la carte OACI fait foi.
- La carte des vents n'utilise qu'un modèle ; les tableaux et le verdict en utilisent cinq.
- Les prévisions viennent d'Open-Meteo (gratuit, non commercial) : en cas de panne, l'appli garde la dernière prévision et le signale.
- Mode vol : pas de relief connu (la hauteur suppose un terrain plat), pas d'alerte écran verrouillé, altitude GPS moins précise qu'un altimètre.

## 5. Questions pour la revue finale

- Les règles d'accès par classe d'espace (classe E sans radio, ATZ, TIZ/TIA) sont-elles correctes pour un ULM classe 1 en France ?
- Les seuils « plafond < 500 ft → rouge, < 1 000 ft → orange » sont-ils adaptés ?
- Faut-il durcir le préréglage débutant (vent moyen, rafales, écart) ?

## 6. Relecture finale (à copier pour Fable)

> Tu es relecteur de sécurité pour RUIZ SKY (dépôt github.com/w48myb9rmy-code/ruiz-sky), une appli web de météo et d'aide au vol pour un pilote de paramoteur débutant (décollage à pied ou au chariot, sans radio aviation ni transpondeur, base ULM d'Arvert en Charente-Maritime). Lis d'abord VERIFICATION.md. Relis ensuite en priorité js/verdict.js, js/wind.js, js/meteo.js, js/obs.js, js/airspace.js, js/nav.js et js/flight.js, puis js/app.js, js/map.js, js/navmap.js et js/flightui.js. Cherche tout ce qui pourrait afficher une situation plus favorable que la réalité (verdict vert à tort, plafond aérien trop haut, zone interdite non signalée, alerte manquante en vol) : erreurs d'unités (km/h, nœuds, m/s, m, ft, niveaux de vol, hPa), d'heures (UTC ou heure locale, changement d'heure), de direction du vent (convention « d'où il vient »), d'interpolation verticale, de conversion des niveaux de vol, de géométrie (point dans un polygone, distances), et les cas limites (données manquantes, un seul modèle, pas de réseau, GPS imprécis). Vérifie aussi les règles d'accès aux espaces aériens pour un ULM classe 1 en France (classe E sans radio, RMZ, TMZ, zones R et D, ATZ, TIZ/TIA). Lance `node --test tests/*.test.mjs`. Rends une liste classée en « bloquant », « important » et « mineur », avec pour chaque point le fichier, la ligne, un scénario concret qui montre le problème et la correction proposée.
