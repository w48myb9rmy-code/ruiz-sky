// RUIZ SKY — configuration générale
// Toutes les hauteurs de vent sont "au-dessus du sol" (AGL).

export const APP_NAME = 'RUIZ SKY';
export const APP_VERSION = '0.3.0';

export const FORECAST_DAYS = 4;
export const API_FORECAST = 'https://api.open-meteo.com/v1/forecast';
export const API_GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
export const API_ENSEMBLE = 'https://ensemble-api.open-meteo.com/v1/ensemble';
export const apiMeta = (id) => `https://api.open-meteo.com/data/${id}/static/meta.json`;

// Variables "au sol" demandées au modèle principal de chaque colonne.
export const SURFACE_VARS = [
  'wind_gusts_10m', 'temperature_2m', 'dew_point_2m',
  'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'precipitation', 'cape', 'visibility',
];

// Modèles. On ne demande que les hauteurs que chaque modèle calcule vraiment
// (vérifié sur l'API le 28/11/2026) : aucune valeur n'est inventée.
//  - windHeights : vents près du sol (m) ; tempHeights : températures près du sol (m)
//  - pressure : niveaux de pression (hPa), convertis en hauteur sol avec le géopotentiel
//  - meta : identifiant du fichier "heure de calcul" d'Open-Meteo
export const MODELS = [
  {
    key: 'aromehd', label: 'AROME HD', org: 'Météo-France', res: '1,5 km',
    gust: "max de l'heure", gustShort: "max de l'heure",
    sources: [{ api: 'meteofrance_arome_france_hd', meta: 'meteofrance_arome_france_hd',
      windHeights: [10, 20, 50, 100], tempHeights: [], pressure: [] }],
  },
  {
    key: 'arome', label: 'AROME', org: 'Météo-France', res: '2,5 km',
    gust: "max de l'heure", gustShort: "max de l'heure",
    sources: [{ api: 'meteofrance_arome_france', meta: 'meteofrance_arome_france0025',
      windHeights: [10, 20, 50, 100, 150, 200], tempHeights: [20, 50, 100, 150, 200],
      pressure: [1000, 950, 925, 900, 850, 800, 700] }],
  },
  {
    key: 'arpege', label: 'ARPEGE', org: 'Météo-France', res: '11 km',
    gust: "max de l'heure", gustShort: "max de l'heure",
    sources: [{ api: 'meteofrance_arpege_europe', meta: 'meteofrance_arpege_europe',
      windHeights: [10, 20, 50, 100, 150, 200], tempHeights: [20, 50, 100, 150, 200],
      pressure: [1000, 950, 925, 900, 850, 800, 700] }],
  },
  {
    key: 'iconeu', label: 'ICON-EU', org: 'DWD (Allemagne)', res: '7 km',
    gust: "max de l'heure", gustShort: "max de l'heure",
    sources: [{ api: 'icon_eu', meta: 'dwd_icon_eu',
      windHeights: [10, 80, 120, 180], tempHeights: [80, 120, 180],
      pressure: [1000, 975, 950, 925, 900, 850, 800, 700] }],
  },
  {
    key: 'ecmwf', label: 'ECMWF', org: 'Centre européen', res: '9 km',
    gust: 'max sur 3 h', gustShort: 'max sur 3 h',
    sources: [
      { api: 'ecmwf_ifs', meta: 'ecmwf_ifs', windHeights: [10, 100], tempHeights: [], pressure: [] },
      // Altitude : même calcul ECMWF, diffusé sur une grille de 25 km.
      { api: 'ecmwf_ifs025', meta: 'ecmwf_ifs025', windHeights: [], tempHeights: [], pressure: [1000, 925, 850, 700] },
    ],
  },
];

// Prévisions d'ensemble : plusieurs scénarios du même modèle, pour estimer une probabilité
export const ENSEMBLES = [
  { key: 'iconeps', api: 'icon_eu_eps', label: 'ICON-EU', members: 40 },
  { key: 'ecmwfens', api: 'ecmwf_ifs025_ensemble', label: 'ECMWF', members: 51 },
];

export const MODEL_ORDER_FOR_PROFILE = ['arome', 'arpege', 'iconeu', 'ecmwf', 'aromehd'];

// Lignes du tableau Vent / Alti (hauteurs sol)
const ROWS_M = [10, 20, 50, 100, 150, 200, 300, 400, 500, 750, 1000, 1250, 1500];
const ROWS_FT = [100, 200, 300, 500, 700, 1000, 1500, 2000, 2500, 3000, 4000, 5000];
export const HEIGHT_ROWS = {
  m: ROWS_M.map((m) => ({ m, label: m === 10 ? 'Sol · 10 m' : `${m} m` })),
  ft: [{ m: 10, label: 'Sol · 33 ft' }, ...ROWS_FT.map((ft) => ({ m: ft * 0.3048, label: `${ft} ft` }))],
};

// Échelle de couleur du vent (km/h) : classes w0 à w8.
// Ce ne sont PAS des limites de vol : les limites personnelles arrivent au lot 2.
export const WIND_STEPS = [5, 10, 15, 20, 25, 30, 40, 50];
// Écarts signalés (km/h) : rafales − vent moyen, et écart de rafales entre modèles.
export const SPREAD_STEPS = [10, 15];

export const AERO_MARGIN_MIN = 30; // jour aéronautique : lever − 30 min / coucher + 30 min
export const STALE_HOURS = 6;      // au-delà, la prévision gardée est jugée trop ancienne
export const REFRESH_MIN = 30;     // actualisation automatique à l'ouverture

// ------------------------------------------------------------ lot 3
export const REPO = 'w48myb9rmy-code/ruiz-sky';

// Mesures réelles : balises OpenWindMap (en direct) et METAR (récupérés par la tâche automatique du dépôt)
export const OBS = {
  pioupiouUrl: 'https://api.pioupiou.fr/v1/live-with-meta/all',
  metarUrl: `https://raw.githubusercontent.com/${REPO}/data-obs/metar.json`,
  radiusKm: 60,        // stations affichées
  recalRadiusKm: 25,   // stations utilisées pour corriger la prévision
  liveRadiusKm: 15,    // station assez proche pour juger « maintenant »
  maxAgeMin: 90,       // mesure trop vieille au-delà
  liveMaxAgeMin: 45,
  ratioTrigger: 1.15,  // mesure > 115 % de la prévision la plus forte → majoration
  maxFactor: 1.6,
  minWind: 8,          // en dessous, on ne calcule pas de rapport (vent trop faible)
  minGust: 12,
};

// Images satellite Meteosat (EUMETSAT, service EUMETView)
export const SAT = {
  wms: 'https://view.eumetsat.int/geoserver/ows',
  layers: [
    { id: 'mtg_fd:rgb_geocolour', caps: 'mtg_fd/rgb_geocolour', label: 'Vue réelle', hint: 'Couleurs réelles le jour, infrarouge la nuit.' },
    { id: 'mtg_fd:rgb_fog', caps: 'mtg_fd/rgb_fog', label: 'Brouillard', hint: 'Composé qui fait ressortir le brouillard et les nuages bas, surtout la nuit.' },
    { id: 'mtg_fd:ir105_hrfi', caps: 'mtg_fd/ir105_hrfi', label: 'Infrarouge', hint: 'Nuages de jour comme de nuit : plus c’est blanc, plus le sommet du nuage est froid, donc haut.' },
  ],
  halfLat: 1.2,
  halfLon: 1.7,
  size: 640,
};
