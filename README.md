# RUIZ SKY

Météo dédiée au paramoteur : le vent du sol à 1 500 m, heure par heure, avec cinq modèles comparés (AROME HD, AROME, ARPEGE, ICON-EU, ECMWF), un verdict selon tes limites, les mesures réelles des balises et une carte des vents.

Application web autonome : pas de serveur, pas de compte. Le téléphone interroge directement les services de données. Les terrains, réglages et la dernière prévision de chaque lieu restent sur le téléphone.

## Installer sur iPhone

1. Ouvrir l'adresse de l'appli dans **Safari**.
2. Bouton **Partager** → **Sur l'écran d'accueil**.
3. Lancer RUIZ SKY depuis son icône : elle s'ouvre en plein écran et reste consultable sans réseau (dernière prévision gardée).

## Ce que fait l'appli

- **Prévision** : verdict heure par heure (au pire des cinq modèles et des scénarios d'ensemble ; jamais vert tant qu'une donnée essentielle manque : zones aériennes non chargées, rafales ou vent en l'air absents, heures du soleil inconnues, modèles tous en retard), créneaux dans tes limites avec, sous chaque jour sans créneau vert, la raison principale (« Rouge : brouillard, nuages bas »), tableaux du vent au sol et en altitude, ciel (avec un pictogramme par heure : soleil ou lune, nuages, brouillard, pluie, averse orageuse possible), fraîcheur des données, rappel de la check-list Prévol.
- **Thermiques** (estimés) : force et plafond heure par heure sous le verdict, plafond en pointillé dans le tableau Vent / Alti ; en paramoteur ce sont des turbulences, prises en compte dans le verdict selon ton niveau.
- **Windgram** : présentation calée sur Meteo-Parapente, pour comparer : de 0 à 4 000 m d'altitude, heure par heure, nuages, vent en flèches pleines de couleur avec sa vitesse (lignes plus serrées près du sol), thermiques estimés en jaune, sol, pluie, jour aéronautique bien marqué (nuit grisée) ; et l'émagramme de l'heure choisie (température, point de rosée, couches instables, plafond, vent). Un modèle à la fois, au choix.
- **Mesures réelles** : balises OpenWindMap / Pioupiou et METAR des aérodromes, comparées à la prévision ; si le vent mesuré près du terrain dépasse la prévision, la prévision du jour est majorée (jamais diminuée). Une mesure reçue reste affichée avec son âge, 90 min au plus : ni une source muette ni un serveur météo en panne à l'actualisation suivante ne l'effacent.
- **Satellite** : image Meteosat centrée sur le terrain.
- **Carte** : vent AROME du sol à 1 000 m, chargé tout seul pour la partie visible ; plus on zoome, plus il y a de points, jusqu'à la maille du modèle (2,5 km ; au sol et à 100 m, AROME HD à 1,5 km aux zooms serrés) ; plein écran ; petites flèches de la couleur du vent avec le vent moyen, chiffre orange ou rouge quand tes limites sont approchées ou dépassées (rafales comprises, détail au toucher), radar de pluie des 2 dernières heures, satellite, balises, zones aériennes, aérodromes, terrain et axe de décollage. Toucher un point donne les zones aériennes à cet endroit, son profil de vent et la prévision complète.
- **Navigation** (onglet « Nav ») : route tracée au doigt depuis le terrain, cap et vitesse sol de chaque branche au pire des modèles, temps, carburant, réserve, demi-tour possible, coucher du soleil, zones aériennes traversées, frôlées ou survolées de trop près, aérodromes et terrains de parachutage trop proches ; briefing à partager et fichier GPX ; routes enregistrées.
- **Prévol** (onglet « Prévol », avant « Vol ») : tout ce qu'il faut faire avant de voler, dans l'ordre, en 11 parties et 63 points détaillés : la décision météo la veille ou le matin (vent au sol et en altitude, thermiques, brise de mer, orages, visibilité, météo officielle), l'espace aérien et les papiers (carte OACI, NOTAM, activité militaire RTBA, aérodromes voisins et parachutage, hauteurs de survol, terrain autorisé, assurance), le pilote, la préparation du vol (route, carburant et réserve, fin du jour aéronautique, champs de secours, sac), l'observation sur le terrain, la visite du paramoteur moteur arrêté, la visite de l'aile, le parachute de secours et l'équipement, la mise en route et la chauffe, la préparation de l'aile et le check final avant de décoller. Rappel du jour en haut (terrain, verdict de l'heure, créneaux, jour aéronautique), boutons vers les onglets utiles et liens officiels. Cases gardées pour la journée sur le téléphone, remises à zéro le lendemain ; une partie finie se replie et la suivante s'ouvre.
- **Vol** (onglet « Vol ») : position GPS sur la carte, vitesse sol, hauteur, plafond aérien à l'endroit, distance et temps de retour au terrain au pire vent, carburant estimé, fin du jour aéronautique ; alarmes visuelles et sonores (zone interdite proche ou traversée, plancher ou plafond de zone trop proche, aérodrome ou parachutage proche, carburant, nuit, GPS perdu, zones non chargées) ; trace enregistrée et exportable en GPX.
- **Espace aérien** : au-dessus du terrain, jusqu'où l'espace est libre, ce qui demande de la prudence et ce qui est interdit pour toi (selon que tu as une radio et un transpondeur), et les zones basses à moins de 15 km. Un terrain dans une zone interdite ou sous un plafond trop bas fait passer le verdict au rouge.

- **Heures** : toujours l'heure de la montre au terrain, y compris les jours qui suivent un changement d'heure (le serveur météo ne le gère pas : l'appli corrige).
- **Mises à jour** : une nouvelle version se télécharge en entier à côté de celle qui tourne ; un bandeau propose de recharger (jamais pendant un vol), sinon elle prend la suite à la prochaine ouverture.
- **Présentation** : quatre thèmes (automatique, clair, sombre, « plein soleil »). La couleur ne sert qu'à dire quelque chose (vent, verdict, zones, heure en cours), et le verdict se lit aussi sans elle : créneaux en relief (vert haut, orange à mi-hauteur, rouge au ras du sol), symboles dans les tableaux. Chiffres et titres en B612, la police dessinée pour les écrans de bord d'Airbus. L'en-tête prend la teinte du ciel de l'heure (aube, jour, couchant, nuit).
- **Finitions** : fiabilité locale des prévisions par terrain (historique de 30 jours des comparaisons mesure / prévision), onglets de la barre du bas affichés au choix (Réglages › Affichage ; Prévision toujours, Vol toujours pendant un vol), aide intégrée.

## Avertissement

RUIZ SKY est une aide à la décision. Elle ne remplace ni le jugement du pilote sur place, ni la météo aéronautique officielle, ni les NOTAM. Une prévision peut se tromper. La carte n'utilise qu'un modèle (AROME) : le verdict du terrain reste la référence. L'appli signale qu'un aérodrome ou un terrain de parachutage est proche, pas s'il est en activité.

## Données

- Prévisions : Open-Meteo.com, licence CC BY 4.0, à partir des modèles de Météo-France (AROME, ARPEGE), du DWD (ICON-EU) et de l'ECMWF. Usage non commercial.
- Mesures : réseau OpenWindMap / Pioupiou. METAR : lus en direct par l'appli auprès de l'Iowa Environmental Mesonet (université d'État de l'Iowa), qui relaie le dernier relevé de chaque aérodrome français quelques minutes après son émission ; en secours, la copie d'aviationweather.gov préparée par la tâche automatique du dépôt (branche `data-obs`), que GitHub ne lance en pratique que quelques fois par jour. Par aérodrome, le relevé le plus récent est gardé, y compris d'une actualisation à la suivante.
- Satellite : EUMETSAT (EUMETView). Radar de pluie : RainViewer (images jusqu'au niveau de zoom 7, agrandies au-delà).
- Fonds de carte : IGN (Géoplateforme) et contributeurs OpenStreetMap. Affichage : Leaflet 1.9.4 (licence BSD, copie dans `vendor/leaflet`).
- Police des chiffres et des titres : B612 (Airbus, licence SIL Open Font 1.1, copie dans `vendor/b612`).
- Espaces aériens et aérodromes : OpenAIP (licence CC BY-NC 4.0, importés des publications officielles), préparés chaque jour par la tâche automatique du dépôt (branche `data-airspace`). La carte OACI et l'AIP du SIA font foi.

## Contrôles

Le détail de ce qu'il faut vérifier (relecture et rodage sur le terrain) est dans [VERIFICATION.md](VERIFICATION.md).

- `node --test tests/*.test.mjs` : tests des calculs (vent, interpolation, unités, heures et changement d'heure, jour aéronautique, tableaux, verdict, mesures, grille de la carte, espaces aériens, aérodromes, navigation, mode vol, fiabilité locale, thermiques, windgram et sondage, check-list Prévol, mise à jour de l'appli), 198 tests dont ceux de la relecture finale de sécurité (`tests/review.test.mjs`), une journée réelle rejouée (`tests/precision.test.mjs`), la présentation (`tests/forme.test.mjs` : la mise en forme ne change aucune valeur) et le peigne fin de la v1.7.1 (`tests/peigne.test.mjs`).
- `selftest.html` : autocontrôle en direct, compare chaque valeur affichée à la valeur brute de l'API.
