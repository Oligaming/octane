// @ts-check
// === Store d'État Global, Validation Stricte localStorage & Thème Unique « asphalte » ===

import {
  FUEL_BY_ID,
  PRESET_ROUTES,
  buildStationSpatialIndex,
  findNearbyStations,
  optimizeForRoute
} from './engine.js';
import { SERVICE_FILTER_BY_ID } from './services.js';

import { LIMITS, validPoint } from './config.js';
import { cleanAlerts, compareWatches, createWatch } from './alerts.js';
export { APP_VERSION } from './config.js';
export const THEME_NAME = 'asphalte';
export const SETTINGS_KEY = 'octane_pwa_settings_v1';

const VALID_GPS_APPS = new Set(['auto', 'gmaps', 'waze', 'apple']);
const VALID_AGES = new Set([3, 7, 15, 30]);

/**
 * @param {unknown} val
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 */
function clampNum(val, min, max, fallback) {
  if (val == null || val === '') return fallback;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function loadSettings() {
  const defaults = {
    primaryFuel: 'E10',
    secondaryFuel: /** @type {string | null} */ (null),
    defaultMaxDetourKm: 3.0,
    defaultExtraKm: 10,
    defaultExtraMinutes: 15,
    places: /** @type {any[]} */ ([]),
    startPlace: '',
    watches: /** @type {any[]} */ ([]),
    notifications: /** @type {any[]} */ ([]),
    unread: 0,
    nearbyRadiusKm: 15,
    tankFillLiters: 45,
    consumptionL100: 6.2,
    avoidHighwayStations: false,
    only24h: false,
    maxPriceAgeDays: 7,
    theme: THEME_NAME,
    gpsApp: 'auto',
    favorites: /** @type {number[]} */ ([]),
    savedRoutes: /** @type {any[]} */ ([])
  };

  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return defaults;

    const primaryFuel = typeof p.primaryFuel === 'string' && Object.hasOwn(FUEL_BY_ID, p.primaryFuel)
      ? p.primaryFuel
      : defaults.primaryFuel;

    const secondaryFuel =
      typeof p.secondaryFuel === 'string' && Object.hasOwn(FUEL_BY_ID, p.secondaryFuel) && p.secondaryFuel !== primaryFuel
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
        validPoint(r.origin) && validPoint(r.destination) &&
        !PRESET_ROUTES.some(preset => preset.id === r.id)
      );
      savedRoutes = validRoutes;
    }
    const places = Array.isArray(p.places) ? p.places.filter(place => validPoint(place) &&
      typeof place.id === 'string' && typeof place.name === 'string' && typeof place.label === 'string') : [];
    const notifications = Array.isArray(p.notifications) ? p.notifications.filter(n => n && Number.isSafeInteger(n.id) && n.id > 0 && Number.isFinite(n.at) &&
      Number.isFinite(n.price) && Object.hasOwn(FUEL_BY_ID, n.fuel) && typeof n.name === 'string' &&
      (!n.drop || Number.isFinite(n.previous))).slice(0, 60) : [];
    return {
      primaryFuel,
      secondaryFuel,
      defaultExtraKm: clampNum(p.defaultExtraKm, ...LIMITS.distance, defaults.defaultExtraKm),
      defaultExtraMinutes: Math.round(clampNum(p.defaultExtraMinutes, ...LIMITS.minutes, defaults.defaultExtraMinutes)),
      places, startPlace: places.some(pnt => pnt.id === p.startPlace) ? p.startPlace : '',
      watches: cleanAlerts(p.watches), notifications, unread: Math.floor(clampNum(p.unread, 0, notifications.length, 0)),
      defaultMaxDetourKm: clampNum(p.defaultMaxDetourKm, ...LIMITS.lateral, defaults.defaultMaxDetourKm),
      nearbyRadiusKm: Math.round(clampNum(p.nearbyRadiusKm, ...LIMITS.radius, defaults.nearbyRadiusKm)),
      tankFillLiters: Math.round(clampNum(p.tankFillLiters, ...LIMITS.tank, defaults.tankFillLiters)),
      consumptionL100: Math.round(clampNum(p.consumptionL100, ...LIMITS.consumption, defaults.consumptionL100) * 10) / 10,
      avoidHighwayStations: Boolean(p.avoidHighwayStations),
      only24h: Boolean(p.only24h),
      maxPriceAgeDays,
      theme: THEME_NAME,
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
    state.storageError = false;
  } catch { state.storageError = true; }
}

const initialSettings = loadSettings();
const initialPlace = initialSettings.places.find(p => p.id === initialSettings.startPlace);

export const state = {
  tab: 'around',
  settings: initialSettings,
  stations: /** @type {any[]} */ ([]),
  stationById: /** @type {Map<number, any>} */ (new Map()),
  spatialIndex: /** @type {ReturnType<typeof buildStationSpatialIndex> | null} */ (null),
  nationalStats: /** @type {Record<string, any>} */ ({}),
  priceTrends: /** @type {any | null} */ (null),
  syncMeta: /** @type {{ lastSyncMs: number, stationCount: number, source: string, cacheFailed?: boolean, durationMs?: number, decodedBytes?: number } | null} */ (null),
  initialLoadPending: true,
  isSyncing: false,
  syncError: /** @type {string | null} */ (null),
  swUpdateReg: /** @type {ServiceWorkerRegistration | null} */ (null),

  // Around
  centerLabel: initialPlace?.name || 'Paris',
  center: initialPlace ? { lat: initialPlace.lat, lon: initialPlace.lon } : { lat: 48.8566, lon: 2.3522 },
  centerAddress: initialPlace?.label || 'Paris',
  locationSeq: 0,
  storageError: false,
  bannerDismissed: false,
  nearbyExcluded: {},
  filtersExpanded: false,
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
  routeExtraKm: initialSettings.defaultExtraKm,
  routeExtraMinutes: initialSettings.defaultExtraMinutes,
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
  const previous = state.stationById;
  state.stationById = map;
  for (const id of state.realDetoursMap.keys()) {
    const before = previous.get(id);
    const after = map.get(id);
    if (!after || after.lat !== before?.lat || after.lon !== before?.lon) state.realDetoursMap.delete(id);
  }
  if (state.detailStation) state.detailStation = map.get(state.detailStation.id) || null;
  if (state.mapFocusedStation) state.mapFocusedStation = map.get(state.mapFocusedStation.id) || null;
  state.spatialIndex = buildStationSpatialIndex(stations);
}

export function setCenter(point, label, address = label, gps = false) {
  state.locationSeq++;
  state.locatingGpsTarget = null;
  state.mapFocusedStation = null;
  state.mapMovedCenter = null;
  state.mapRouteMode = false;
  state.center = { lat: point.lat, lon: point.lon };
  state.centerLabel = label;
  state.centerAddress = address;
  state.usingGps = gps;
  state.cityQuery = '';
  state.nearbyDisplayLimit = 40;
  recomputeNearby();
}

export function watchStation(st, fuel) {
  const watches = state.settings.watches.filter(w => w.id !== st.id || w.fuel !== fuel);
  if (watches.length === state.settings.watches.length) watches.push(createWatch(st, fuel));
  updateSettings({ watches });
}

export function checkAlerts(now = Date.now()) {
  const s = state.settings;
  const { next, events, changed } = compareWatches(s.watches, state.stationById, now);
  if (changed) updateSettings({ watches: next, notifications: [...events, ...s.notifications].slice(0, 60),
    unread: Math.min(60, s.unread + events.length) });
  return events;
}

export function recomputeNearby() {
  state.nearbyExcluded = {};
  if (!state.stations.length) {
    state.nearbyMatches = [];
    return;
  }
  const serviceMask = state.nearbyServiceId ? (SERVICE_FILTER_BY_ID[state.nearbyServiceId] || 0) : 0;
  state.nearbyMatches = findNearbyStations(state.stations, {
    excluded: state.nearbyExcluded,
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

let onCandidates = () => {};
export function onRouteCandidatesChanged(callback) { onCandidates = callback; }
/** @param {boolean | 'ifChanged'} [verify] */
export function recomputeRoute(verify = true) {
  if (!state.activeRoute || !state.activeSampled || state.routeInputsDirty) {
    state.routeOptimization = null;
    return;
  }
  const previous = state.routeOptimization;
  state.routeOptimization = optimizeForRoute(state.stations, {
    route: state.activeRoute,
    sampled: state.activeSampled,
    fuelId: state.settings.primaryFuel,
    maxDetourKm: state.routeMaxDetourKm,
    maxExtraKm: state.routeExtraKm,
    maxExtraMinutes: state.routeExtraMinutes,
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
  const current = state.routeOptimization;
  if (verify === true || (verify === 'ifChanged' && (
    previous?.bestByNet?.station.id !== current.bestByNet?.station.id ||
    previous?.candidates.length !== current.candidates.length ||
    current.candidates.some((it,i) => previous.candidates[i].station.id !== it.station.id)
  ))) onCandidates();
}

export function applyTheme() {
  document.documentElement.setAttribute('data-theme', THEME_NAME);
  const meta = document.getElementById('metaThemeColor');
  if (meta) meta.setAttribute('content', '#0B0F14');
  return THEME_NAME;
}

const NEARBY_KEYS = new Set([
  'primaryFuel', 'nearbyRadiusKm', 'tankFillLiters', 'consumptionL100',
  'maxPriceAgeDays', 'avoidHighwayStations', 'only24h'
]);

const ROUTE_KEYS = new Set([
  'primaryFuel', 'tankFillLiters', 'consumptionL100',
  'maxPriceAgeDays', 'defaultMaxDetourKm', 'defaultExtraKm', 'defaultExtraMinutes', 'avoidHighwayStations', 'only24h'
]);

/**
 * @param {Partial<typeof state.settings>} patch
 * @param {() => void} [onUpdated]
 */
export function updateSettings(patch, onUpdated) {
  const changedKeys = Object.keys(patch).filter((k) => {
    // @ts-ignore
    return state.settings[k] !== patch[k];
  });
  if (!changedKeys.length) return;

  state.settings = { ...state.settings, ...patch, theme: THEME_NAME };
  saveSettings(state.settings);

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

  if (changedKeys.includes('defaultExtraKm')) state.routeExtraKm = state.settings.defaultExtraKm;
  if (changedKeys.includes('defaultExtraMinutes')) state.routeExtraMinutes = state.settings.defaultExtraMinutes;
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
