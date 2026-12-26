// RUIZ SKY — configuration générale
// Toutes les hauteurs de vent sont "au-dessus du sol" (AGL).

export const APP_NAME = 'RUIZ SKY';
export const APP_VERSION = '1.8.4';

export const FORECAST_DAYS = 4;
export const API_FORECAST = 'https://api.open-meteo.com/v1/forecast';
export const API_GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
export const API_ENSEMBLE = 'https://ensemble-api.open-meteo.com/v1/ensemble';
export const apiMeta = (id) => `https://api.open-meteo.com/data/${id}/static/meta.json`;

// Variables "au sol" demandées au modèle principal de chaque colonne.
export const SURFACE_VARS = [
  'wind_gusts_10m', 'temperature_2m', 'dew_point_2m',
  'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'precipitation', 'cape', 'visibility', 'pressure_msl', 'shortwave_radiation',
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
export const FRESH_MIN = 45;       // au-delà, « Prévision à actualiser »
export const REFRESH_MIN = 30;     // actualisation automatique à l'ouverture

// ------------------------------------------------------------ lot 3
export const REPO = 'w48myb9rmy-code/ruiz-sky';

// Mesures réelles : balises OpenWindMap (en direct) et METAR (en direct, avec en secours le fichier
// préparé par la tâche automatique du dépôt : voir js/obs.js)
export const OBS = {
  pioupiouUrl: 'https://api.pioupiou.fr/v1/live-with-meta/all',
  metarUrl: `https://raw.githubusercontent.com/${REPO}/data-obs/metar.json`,
  // Aucun autre paramètre ici : le service refuse toute demande qui en ajoute (anti-contournement de son cache)
  metarLiveUrl: 'https://mesonet.agron.iastate.edu/api/1/currents.json?network=FR__ASOS',
  metarLiveTimeoutMs: 6000,       // au-delà, on se passe de la lecture en direct pour cette fois
  metarLiveSlowMs: 3000,          // un échec après une telle attente met la lecture en direct en pause…
  metarLivePauseMs: 10 * 60000,   // … 10 min : l'affichage n'attend pas pour rien à chaque actualisation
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

// ------------------------------------------------------------ lot 4 : carte
// Vents de la carte : chaque flèche est un point de la maille du modèle (aucune valeur entre deux points).
// Deux mailles du même modèle Météo-France (vérifiées sur l'API, comme les autres modèles) :
//  - AROME 2,5 km (maille de 0,025°) : toutes les hauteurs de la carte ;
//  - AROME HD 1,5 km (maille de 0,01°) : vent jusqu'à 100 m seulement, pour les zooms serrés.
// Les points de la partie visible se chargent seuls, par lots, sous une part des quotas gratuits
// d'Open-Meteo (600 appels par minute, 5 000 par heure ; un point coûte un appel par tranche de
// 10 variables).
export const MAP = {
  lattices: {
    arome: {
      key: 'arome', api: 'meteofrance_arome_france', meta: 'meteofrance_arome_france0025', label: 'AROME 2,5 km', cell: 0.025,
      // Hauteurs de la carte exactes (10, 100, 200 m) ; au-dessus, mêmes niveaux de pression que les tableaux
      windHeights: [10, 100, 200], pressure: [1000, 950, 925, 900, 850], maxH: Infinity,
    },
    aromehd: {
      key: 'aromehd', api: 'meteofrance_arome_france_hd', meta: 'meteofrance_arome_france_hd', label: 'AROME HD 1,5 km', cell: 0.01,
      windHeights: [10, 20, 50, 100], pressure: [], maxH: 100,
    },
  },
  extra: ['wind_gusts_10m'], // rafales au sol (limites du pilote) ; la pluie est sur le radar
  field: {
    minPx: 56,        // écart minimal entre deux flèches côte à côte (la flèche et ses chiffres)
    minPxY: 40,       // et l'une au-dessus de l'autre (une flèche est moins haute que large)
    minZoom: 8,       // plus large : pas de vents (la France entière ferait trop de points)
    margin: 0.08,     // marge chargée autour de l'écran, pour suivre un petit déplacement
    maxBatch: 80,     // points par demande au plus
    maxView: 400,     // points d'une vue au plus (sinon on espace davantage)
    freshMin: 120,    // un point de moins de 2 h n'est pas redemandé (AROME : nouvelle prévision toutes les 3 h)
    keep: 1200,       // points gardés en mémoire
    store: 250,       // points gardés sur le téléphone pour le hors ligne
    hours: 54,        // heures de prévision demandées (AROME s'arrête vers +51 h)
    waitMs: 450,      // délai après le dernier geste avant de charger
    retryMs: 60000,   // après une erreur, nouvel essai automatique
  },
  zoom: 11,
  timeoutMs: 45000,
  heights: {
    m: [{ m: 10, label: 'Sol' }, { m: 100, label: '100 m' }, { m: 200, label: '200 m' }, { m: 300, label: '300 m' }, { m: 500, label: '500 m' }, { m: 1000, label: '1 000 m' }],
    ft: [{ m: 10, label: 'Sol' }, { m: 91.44, label: '300 ft' }, { m: 213.36, label: '700 ft' }, { m: 304.8, label: '1 000 ft' }, { m: 457.2, label: '1 500 ft' }, { m: 914.4, label: '3 000 ft' }],
  },
  tiles: {
    plan: {
      label: 'Plan IGN',
      url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
      attribution: '© <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a>',
      maxNativeZoom: 18,
    },
    photo: {
      label: 'Photo IGN',
      url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
      attribution: '© <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a>',
      maxNativeZoom: 19,
    },
    osm: {
      label: 'OpenStreetMap',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">contributeurs OpenStreetMap</a>',
      maxNativeZoom: 19,
    },
  },
  // Radar de pluie (RainViewer) : 2 dernières heures, une image toutes les 10 min.
  // Le service gratuit ne fournit les images que jusqu'au niveau de zoom 7 (≈ 1 km par point) :
  // elles sont agrandies au-delà.
  radarApi: 'https://api.rainviewer.com/public/weather-maps.json',
  radarColor: 2,
};

// ------------------------------------------------------------ lot 5 : espaces aériens
// Zones et aérodromes de France (OpenAIP, importés des publications officielles), préparés chaque
// jour par la tâche automatique du dépôt (branche data-airspace). La carte OACI du SIA fait foi.
export const AIR = {
  zonesUrl: `https://raw.githubusercontent.com/${REPO}/data-airspace/airspace.json`,
  airportsUrl: `https://raw.githubusercontent.com/${REPO}/data-airspace/airports.json`,
  refreshHours: 12,   // nouvelle tentative de téléchargement au-delà
  staleDays: 7,       // au-delà, les données sont signalées comme anciennes
  oldDays: 35,        // au-delà, le verdict passe à l'orange (les cartes changent tous les 28 jours)
  radiusKm: 15,       // zones proches listées sous le terrain
  mapFloorFt: 5000,   // carte : zones dont le plancher est plus bas (zones hors de portée masquées)
  qnhFallback: 993,   // pression prudente (hPa) si la prévision n'en donne pas
  sofia: 'https://sofia-briefing.aviation-civile.gouv.fr/',
};
