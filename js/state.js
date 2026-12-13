// @ts-check
// === Store d'État Global, Validation Stricte localStorage (B21) & Recalcul Sélectif (O11 + O13) ===

import {
  FUEL_BY_ID,
  PRESET_ROUTES,
  buildStationSpatialIndex,
  findNearbyStations,
  optimizeForRoute
} from './engine.js';
import { SERVICE_FILTER_BY_ID } from './services.js';

export const SETTINGS_KEY = 'octane_pwa_settings_v1';

const VALID_THEMES = new Set(['dark', 'light', 'system']);
const VALID_GPS_APPS = new Set(['auto', 'gmaps', 'waze', 'apple']);
const VALID_AGES = new Set([3, 7, 15, 30]);

/**
 * @param {unknown} val
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 */
function clampNum(val, min, max, fallback) {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Charge et valide chaque champ de `localStorage` pour éviter tout crash sur réglages corrompus (fix B21).
 */
export function loadSettings() {
  const defaults = {
    primaryFuel: 'E10',
    secondaryFuel: /** @type {string | null} */ (null),
    defaultMaxDetourKm: 3.0,
    nearbyRadiusKm: 15,
    tankFillLiters: 45,
    consumptionL100: 6.2,
    avoidHighwayStations: false,
    only24h: false,
    maxPriceAgeDays: 7,
    theme: 'dark',
    gpsApp: 'auto',
    favorites: /** @type {number[]} */ ([]),
    savedRoutes: [...PRESET_ROUTES]
  };

  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return defaults;

    const primaryFuel = typeof p.primaryFuel === 'string' && FUEL_BY_ID[p.primaryFuel]
      ? p.primaryFuel
      : defaults.primaryFuel;

    const secondaryFuel =
      typeof p.secondaryFuel === 'string' && FUEL_BY_ID[p.secondaryFuel] && p.secondaryFuel !== primaryFuel
        ? p.secondaryFuel
        : null;

    const ageCandidate = Number(p.maxPriceAgeDays);
    const maxPriceAgeDays = VALID_AGES.has(ageCandidate) ? ageCandidate : defaults.maxPriceAgeDays;

    const favorites = Array.isArray(p.favorites)
      ? [...new Set(p.favorites.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
      : [];

    let savedRoutes = defaults.savedRoutes;
    if (Array.isArray(p.savedRoutes) && p.savedRoutes.length > 0) {
      const validRoutes = p.savedRoutes.filter((/** @type {any} */ r) =>
        r &&
        typeof r.id === 'string' &&
        typeof r.name === 'string' &&
        typeof r.originLabel === 'string' &&
        typeof r.destinationLabel === 'string' &&
        Number.isFinite(r.origin?.lat) &&
        Number.isFinite(r.origin?.lon) &&
        Number.isFinite(r.destination?.lat) &&
        Number.isFinite(r.destination?.lon)
      );
      if (validRoutes.length > 0) savedRoutes = validRoutes.slice(0, 16);
    }

    return {
      primaryFuel,
      secondaryFuel,
      defaultMaxDetourKm: clampNum(p.defaultMaxDetourKm, 0.5, 25, defaults.defaultMaxDetourKm),
      nearbyRadiusKm: Math.round(clampNum(p.nearbyRadiusKm, 2, 60, defaults.nearbyRadiusKm)),
      tankFillLiters: Math.round(clampNum(p.tankFillLiters, 10, 120, defaults.tankFillLiters)),
      consumptionL100: Math.round(clampNum(p.consumptionL100, 2.5, 25, defaults.consumptionL100) * 10) / 10,
      avoidHighwayStations: Boolean(p.avoidHighwayStations),
      only24h: Boolean(p.only24h),
      maxPriceAgeDays,
      theme: VALID_THEMES.has(p.theme) ? p.theme : defaults.theme,
      gpsApp: VALID_GPS_APPS.has(p.gpsApp) ? p.gpsApp : defaults.gpsApp,
      favorites,
      savedRoutes
    };
  } catch (_) {
    return defaults;
  }
}

/** @param {ReturnType<typeof loadSettings>} s */
export function saveSettings(s) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch (_) { /* ignore */ }
}

const initialSettings = loadSettings();

export const state = {
  tab: 'around',
  settings: initialSettings,
  stations: /** @type {any[]} */ ([]),
  stationById: /** @type {Map<number, any>} */ (new Map()),
  spatialIndex: /** @type {ReturnType<typeof buildStationSpatialIndex> | null} */ (null),
  nationalStats: /** @type {Record<string, any>} */ ({}),
  priceTrends: /** @type {any | null} */ (null),
  syncMeta: /** @type {{ lastSyncMs: number, stationCount: number, source: string } | null} */ (null),
  initialLoadPending: true,
  isSyncing: false,
  syncError: /** @type {string | null} */ (null),
  swUpdateReg: /** @type {ServiceWorkerRegistration | null} */ (null),

  // Around (B10 : initialisé depuis les préférences globales, modifiable librement ensuite)
  centerLabel: 'Paris',
  center: { lat: 48.8566, lon: 2.3522 },
  usingGps: false,
  locatingGpsTarget: /** @type {'around' | 'origin' | null} */ (null),
  cityQuery: '',
  nearbySort: 'SMART_SCORE',
  nearbyOnly24h: initialSettings.only24h,
  nearbyOnlyOpenNow: false,
  nearbyExcludeHighways: initialSettings.avoidHighwayStations,
  nearbyFavOnly: false,
  nearbyServiceId: /** @type {string | null} */ (null),
  nearbyDisplayLimit: 40,
  nearbyMatches: /** @type {any[]} */ ([]),

  // Route
  originText: 'Paris',
  originPoint: /** @type {{ lat: number, lon: number } | null} */ ({ lat: 48.8566, lon: 2.3522 }),
  destText: 'Lyon',
  destPoint: /** @type {{ lat: number, lon: number } | null} */ ({ lat: 45.7640, lon: 4.8357 }),
  routeMaxDetourKm: initialSettings.defaultMaxDetourKm,
  routeAvoidHighwaysItinerary: false,
  routeAvoidHighwayStations: initialSettings.avoidHighwayStations,
  routeOnly24h: initialSettings.only24h,
  routeOnlyOpenNow: false,
  routeLimitAutonomy: false,
  routeAutonomyKm: 350,
  routeSort: 'BEST_NET',
  routeDisplayLimit: 40,
  computingRoute: false,
  verifyingRealDetours: false,
  routeInputsDirty: false,
  routeError: /** @type {string | null} */ (null),
  activeRoute: /** @type {any | null} */ (null),
  activeSampled: /** @type {any | null} */ (null),
  realDetoursMap: /** @type {Map<number, { detourKm: number, detourMinutes: number }>} */ (new Map()),
  routeOptimization: /** @type {any | null} */ (null),

  // Map & Detail
  mapRouteMode: false,
  mapFocusedStation: /** @type {any | null} */ (null),
  mapMovedCenter: /** @type {{ lat: number, lon: number } | null} */ (null),
  detailStation: /** @type {any | null} */ (null),
  detailSimLiters: initialSettings.tankFillLiters,
  deferredInstallPrompt: /** @type {any | null} */ (null)
};

/**
 * Met à jour la base de stations en mémoire + Map O(1) (O13) + Index spatial (O14).
 * @param {any[]} stations
 * @param {Record<string, any>} nationalStats
 * @param {{ lastSyncMs: number, stationCount: number, source: string }} meta
 */
export function setStationsDataset(stations, nationalStats, meta) {
  state.stations = stations;
  state.nationalStats = nationalStats;
  state.syncMeta = meta;
  const map = new Map();
  for (let i = 0; i < stations.length; i++) {
    map.set(stations[i].id, stations[i]);
  }
  state.stationById = map;
  state.spatialIndex = buildStationSpatialIndex(stations);
}

export function recomputeNearby() {
  if (!state.stations.length) {
    state.nearbyMatches = [];
    return;
  }
  const serviceMask = state.nearbyServiceId ? (SERVICE_FILTER_BY_ID[state.nearbyServiceId] || 0) : 0;
  state.nearbyMatches = findNearbyStations(state.stations, {
    center: state.center,
    radiusKm: state.settings.nearbyRadiusKm,
    fuelId: state.settings.primaryFuel,
    tankLiters: state.settings.tankFillLiters,
    consumption: state.settings.consumptionL100,
    only24h: state.nearbyOnly24h,
    onlyOpenNow: state.nearbyOnlyOpenNow,
    excludeHighways: state.nearbyExcludeHighways,
    favoritesOnly: state.nearbyFavOnly,
    favoriteIds: new Set(state.settings.favorites),
    serviceMask,
    maxPriceAgeDays: state.settings.maxPriceAgeDays,
    sortOrder: state.nearbySort,
    spatialIndex: state.spatialIndex
  });
}

export function recomputeRoute() {
  if (!state.activeRoute || !state.activeSampled || !state.stations.length) {
    state.routeOptimization = null;
    return;
  }
  state.routeOptimization = optimizeForRoute(state.stations, {
    route: state.activeRoute,
    sampled: state.activeSampled,
    fuelId: state.settings.primaryFuel,
    maxDetourKm: state.routeMaxDetourKm,
    tankLiters: state.settings.tankFillLiters,
    consumption: state.settings.consumptionL100,
    avoidHighwayStations: state.routeAvoidHighwayStations,
    only24h: state.routeOnly24h,
    onlyOpenNow: state.routeOnlyOpenNow,
    maxPriceAgeDays: state.settings.maxPriceAgeDays,
    maxReachableKm: state.routeLimitAutonomy ? state.routeAutonomyKm : null,
    sortOrder: state.routeSort,
    spatialIndex: state.spatialIndex,
    realDetours: state.realDetoursMap
  });
}

export function applyTheme() {
  const pref = state.settings.theme;
  const isDark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const themeName = isDark ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', themeName);
  const meta = document.getElementById('metaThemeColor');
  if (meta) meta.setAttribute('content', isDark ? '#0B0F14' : '#F3F6FA');
  return themeName;
}

const NEARBY_KEYS = new Set([
  'primaryFuel', 'nearbyRadiusKm', 'tankFillLiters', 'consumptionL100',
  'maxPriceAgeDays', 'avoidHighwayStations', 'only24h'
]);

const ROUTE_KEYS = new Set([
  'primaryFuel', 'tankFillLiters', 'consumptionL100',
  'maxPriceAgeDays', 'defaultMaxDetourKm', 'avoidHighwayStations', 'only24h'
]);

/**
 * Met à jour les paramètres en ne recalculant QUE ce qui est impacté (fix O11).
 * @param {Partial<typeof state.settings>} patch
 * @param {() => void} [onUpdated]
 */
export function updateSettings(patch, onUpdated) {
  const changedKeys = Object.keys(patch).filter((k) => {
    // @ts-ignore
    return state.settings[k] !== patch[k];
  });
  if (!changedKeys.length) return;

  state.settings = { ...state.settings, ...patch };
  saveSettings(state.settings);

  if (changedKeys.includes('theme')) {
    applyTheme();
  }
  if (changedKeys.includes('avoidHighwayStations') && typeof patch.avoidHighwayStations === 'boolean') {
    state.nearbyExcludeHighways = patch.avoidHighwayStations;
    state.routeAvoidHighwayStations = patch.avoidHighwayStations;
  }
  if (changedKeys.includes('only24h') && typeof patch.only24h === 'boolean') {
    state.nearbyOnly24h = patch.only24h;
    state.routeOnly24h = patch.only24h;
  }
  if (changedKeys.includes('defaultMaxDetourKm') && typeof patch.defaultMaxDetourKm === 'number') {
    state.routeMaxDetourKm = patch.defaultMaxDetourKm;
  }

  const needsNearby = changedKeys.some((k) => NEARBY_KEYS.has(k)) ||
    (changedKeys.includes('favorites') && state.nearbyFavOnly);
  const needsRoute = changedKeys.some((k) => ROUTE_KEYS.has(k));

  if (needsNearby) recomputeNearby();
  if (needsRoute) recomputeRoute();

  if (onUpdated) onUpdated();
}

/**
 * @param {number} stationId
 * @param {() => void} [onUpdated]
 */
export function toggleFavorite(stationId, onUpdated) {
  const set = new Set(state.settings.favorites);
  if (set.has(stationId)) set.delete(stationId);
  else set.add(stationId);
  updateSettings({ favorites: [...set] }, onUpdated);
}
