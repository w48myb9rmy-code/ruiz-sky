# RUIZ SKY

Météo dédiée au paramoteur : le vent du sol à 1 500 m, heure par heure, avec cinq modèles comparés (AROME HD, AROME, ARPEGE, ICON-EU, ECMWF).

Application web autonome : pas de serveur, pas de compte. Le téléphone interroge directement [Open-Meteo](https://open-meteo.com/). Les terrains, réglages et la dernière prévision de chaque lieu restent sur le téléphone.

## Installer sur iPhone

1. Ouvrir l'adresse de l'appli dans **Safari**.
2. Bouton **Partager** → **Sur l'écran d'accueil**.
3. Lancer RUIZ SKY depuis son icône : elle s'ouvre en plein écran et reste consultable sans réseau (dernière prévision gardée).

## Avertissement

RUIZ SKY est une aide à la décision. Elle ne remplace ni le jugement du pilote sur place, ni la météo aéronautique officielle, ni les NOTAM. Une prévision peut se tromper.

## Données

Prévisions : Open-Meteo.com, licence CC BY 4.0, à partir des modèles de Météo-France (AROME, ARPEGE), du DWD (ICON-EU) et de l'ECMWF. Usage non commercial.

## Contrôles

- `node --test tests/core.test.mjs` : tests des calculs (vent, interpolation, unités, jour aéronautique, tableaux).
- `selftest.html` : autocontrôle en direct, compare chaque valeur affichée à la valeur brute de l'API.
