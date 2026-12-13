// @ts-check
// === Couche API Temps Réel, Pont Web Worker, Géocodage Géoplateforme, Détours IGN & Historique 7/30j ===

import { parseBrandTsv, normalizeGouvRecords } from './normalizer.js';
import { computeNationalStats } from './engine.js';

const ECONOMIE_EXPORT_URL =
  'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json' +
  '?select=id,cp,pop,adresse,ville,geom,gazole_prix,gazole_maj,e10_prix,e10_maj,sp98_prix,sp98_maj,sp95_prix,sp95_maj,e85_prix,e85_maj,gplc_prix,gplc_maj,carburants_rupture_temporaire,horaires_automate_24_24,horaires,services_service';

const HISTORY_BASE_URL =
  'https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/prix-des-carburants-j-1/records';

const TRENDS_STORAGE_KEY = 'octane_price_trends_v1';

// === Timeout couvrant les en-têtes ET la lecture complète du corps (fix B5) ===
/**
 * @template T
 * @param {string} url
 * @param {(r: Response) => Promise<T>} reader
 * @param {{ signal?: AbortSignal, headers?: Record<string, string> }} [options]
 * @param {number} [timeoutMs]
 * @returns {Promise<T>}
 */
async function fetchReadWithTimeout(url, reader, options = {}, timeoutMs = 12000) {
  const extSignal = options.signal;
  if (extSignal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const ctrl = new AbortController();
  let timedOut = false;
  const onExtAbort = () => ctrl.abort();
  extSignal?.addEventListener('abort', onExtAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);

  try {
    const resp = await fetch(url, { headers: options.headers, signal: ctrl.signal });
    if (!resp.ok) {
      throw new Error(`Erreur serveur HTTP ${resp.status}`);
    }
    return await reader(resp);
  } catch (err) {
    if (timedOut) {
      throw new Error('Délai de connexion dépassé. Vérifiez votre réseau.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    extSignal?.removeEventListener('abort', onExtAbort);
  }
}

/**
 * @param {string} url
 * @param {{ signal?: AbortSignal, headers?: Record<string, string> }} [options]
 * @param {number} [timeoutMs]
 */
function fetchJson(url, options = {}, timeoutMs = 12000) {
  return fetchReadWithTimeout(url, (r) => r.json(), options, timeoutMs);
}

// === Pont Web Worker (O2) avec repli Thread Principal ===
/** @type {Worker | null} */
let dataWorker = null;
let workerFailed = false;
let workerMsgId = 0;
/** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void, timer: any }>} */
const workerPending = new Map();

function getDataWorker() {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (dataWorker) return dataWorker;
  try {
    dataWorker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    dataWorker.onmessage = (e) => {
      const { id, ok, payload, error } = e.data || {};
      const entry = workerPending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      workerPending.delete(id);
      if (ok) entry.resolve(payload);
      else entry.reject(new Error(error || 'Erreur Worker'));
    };
    dataWorker.onerror = () => {
      workerFailed = true;
      for (const [, entry] of workerPending) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Échec du Web Worker'));
      }
      workerPending.clear();
      dataWorker?.terminate();
      dataWorker = null;
    };
    return dataWorker;
  } catch (_) {
    workerFailed = true;
    return null;
  }
}

/**
 * @param {'LOAD_CACHE' | 'SYNC_LIVE'} type
 * @param {number} timeoutMs
 */
function callDataWorker(type, timeoutMs) {
  const w = getDataWorker();
  if (!w) return Promise.reject(new Error('No worker'));
  return new Promise((resolve, reject) => {
    const id = ++workerMsgId;
    const timer = setTimeout(() => {
      workerPending.delete(id);
      reject(new Error('Délai dépassé lors du traitement des stations.'));
    }, timeoutMs);
    workerPending.set(id, { resolve, reject, timer });
    w.postMessage({ id, type });
  });
}

export async function loadCachedStations() {
  try {
    return await callDataWorker('LOAD_CACHE', 6000);
  } catch (_) {
    return null;
  }
}

export async function fetchLiveStationsFromGouv() {
  if (!workerFailed && typeof Worker !== 'undefined') {
    return await callDataWorker('SYNC_LIVE', 32000);
  }
  // Repli sans Worker
  const [tsvTxt, records] = await Promise.all([
    fetchReadWithTimeout('./data/station_brands.tsv', (r) => r.text(), {}, 10000).catch(() => ''),
    fetchJson(ECONOMIE_EXPORT_URL, { headers: { Accept: 'application/json' } }, 28000)
  ]);
  const brandMap = parseBrandTsv(tsvTxt);
  const stations = normalizeGouvRecords(records, brandMap);
  const nationalStats = computeNationalStats(stations);
  return {
    stations,
    nationalStats,
    meta: {
      lastSyncMs: Date.now(),
      stationCount: stations.length,
      source: 'prix-carburants.gouv.fr (Flux instantané v2)'
    }
  };
}

// === Géocodage Géoplateforme IGN en priorité + Repli BAN + Cache LRU (O6 + O7) ===
/** @type {Map<string, any[]>} */
const geocodeCache = new Map();
const GEOCODE_CACHE_MAX = 64;

/**
 * @param {string} query
 * @param {number} [limit]
 * @param {AbortSignal} [signal]
 */
export async function searchAddresses(query, limit = 6, signal = undefined) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const cacheKey = `${limit}:${q.toLowerCase()}`;
  const cached = geocodeCache.get(cacheKey);
  if (cached) {
    // Rafraîchit l'ordre LRU
    geocodeCache.delete(cacheKey);
    geocodeCache.set(cacheKey, cached);
    return cached;
  }

  const enc = encodeURIComponent(q);
  // O6 : data.geopf.fr en premier, api-adresse.data.gouv.fr en repli
  const urls = [
    `https://data.geopf.fr/geocodage/search?q=${enc}&limit=${limit}`,
    `https://api-adresse.data.gouv.fr/search/?q=${enc}&limit=${limit}`
  ];

  for (const url of urls) {
    if (signal?.aborted) return [];
    try {
      const data = await fetchJson(url, { signal }, 5000);
      const seen = new Set();
      const list = (data.features || []).map((/** @type {any} */ f) => ({
        label: f.properties?.label || '',
        city: f.properties?.city || f.properties?.name || f.properties?.label || '',
        postcode: f.properties?.postcode || '',
        context: f.properties?.context || '',
        lat: f.geometry?.coordinates?.[1],
        lon: f.geometry?.coordinates?.[0]
      })).filter((/** @type {any} */ x) => {
        if (!x.label || !Number.isFinite(x.lat) || !Number.isFinite(x.lon)) return false;
        const dedupKey = `${x.label.toLowerCase()}|${x.context.toLowerCase()}`;
        if (seen.has(dedupKey)) return false;
        seen.add(dedupKey);
        return true;
      });

      if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
        const oldest = geocodeCache.keys().next().value;
        if (oldest !== undefined) geocodeCache.delete(oldest);
      }
      geocodeCache.set(cacheKey, list);
      return list;
    } catch (err) {
      // @ts-ignore
      if (signal?.aborted || err?.name === 'AbortError') return [];
    }
  }
  return [];
}

/**
 * @param {number} lat
 * @param {number} lon
 */
export async function reverseGeocode(lat, lon) {
  const lonStr = lon.toFixed(6);
  const latStr = lat.toFixed(6);
  const urls = [
    `https://data.geopf.fr/geocodage/reverse?lon=${lonStr}&lat=${latStr}`,
    `https://api-adresse.data.gouv.fr/reverse/?lon=${lonStr}&lat=${latStr}`
  ];
  for (const url of urls) {
    try {
      const data = await fetchJson(url, {}, 4500);
      const first = data.features?.[0]?.properties;
      if (first?.city || first?.label) return first.city || first.label;
    } catch (_) { /* try fallback */ }
  }
  return null;
}

// === Routage IGN Géoplateforme (+ Repli Valhalla/OSRM avec détection stricte B4) ===
/**
 * @param {string} originLabel
 * @param {{ lat: number, lon: number }} origin
 * @param {string} destLabel
 * @param {{ lat: number, lon: number }} dest
 * @param {boolean} [avoidHighways]
 * @param {AbortSignal} [signal]
 */
export async function computeRoadRoute(originLabel, origin, destLabel, dest, avoidHighways = false, signal = undefined) {
  if (Math.abs(origin.lat - dest.lat) < 0.0005 && Math.abs(origin.lon - dest.lon) < 0.0005) {
    throw new Error('Le départ et la destination sont identiques.');
  }

  const start = `${origin.lon.toFixed(6)},${origin.lat.toFixed(6)}`;
  const end = `${dest.lon.toFixed(6)},${dest.lat.toFixed(6)}`;

  const constraintParam = avoidHighways
    ? `&constraints=${encodeURIComponent('{"constraintType":"banned","key":"waytype","operator":"=","value":"autoroute"}')}`
    : '';

  // 1. Moteur principal IGN bdtopo-osrm (seul moteur respectant réellement waytype=autoroute — B4)
  const primaryIgnUrl =
    `https://data.geopf.fr/navigation/itineraire?resource=bdtopo-osrm` +
    `&start=${start}&end=${end}&profile=car&optimization=fastest` +
    `&getSteps=false&getBbox=false&geometryFormat=geojson${constraintParam}`;

  try {
    const dto = await fetchJson(primaryIgnUrl, { signal }, 12000);
    const coords = dto.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      const pts = coords.map((/** @type {number[]} */ c) => ({ lat: c[1], lon: c[0] }));
      const distKm = String(dto.distanceUnit || '').toLowerCase().startsWith('kilo') ? dto.distance : dto.distance / 1000;
      const durMin = Math.max(1, Math.round(String(dto.timeUnit || '').toLowerCase().startsWith('min') ? dto.duration : dto.duration / 60));
      return {
        originLabel,
        origin,
        destinationLabel: destLabel,
        destination: dest,
        totalDistanceKm: distKm,
        totalDurationMinutes: durMin,
        polyline: pts,
        avoidHighways,
        avoidHighwaysIgnored: false
      };
    }
  } catch (err) {
    // @ts-ignore
    if (signal?.aborted || err?.name === 'AbortError') throw err;
  }

  // 2. Repli IGN bdtopo-valhalla (attention B4 : ignore la contrainte autoroute, on avertit explicitement l'utilisateur)
  const valhallaUrl =
    `https://data.geopf.fr/navigation/itineraire?resource=bdtopo-valhalla` +
    `&start=${start}&end=${end}&profile=car&optimization=fastest` +
    `&getSteps=false&getBbox=false&geometryFormat=geojson`;

  try {
    const dto = await fetchJson(valhallaUrl, { signal }, 12000);
    const coords = dto.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      const pts = coords.map((/** @type {number[]} */ c) => ({ lat: c[1], lon: c[0] }));
      const distKm = String(dto.distanceUnit || '').toLowerCase().startsWith('kilo') ? dto.distance : dto.distance / 1000;
      const durMin = Math.max(1, Math.round(String(dto.timeUnit || '').toLowerCase().startsWith('min') ? dto.duration : dto.duration / 60));
      return {
        originLabel,
        origin,
        destinationLabel: destLabel,
        destination: dest,
        totalDistanceKm: distKm,
        totalDurationMinutes: durMin,
        polyline: pts,
        avoidHighways: false,
        avoidHighwaysIgnored: Boolean(avoidHighways)
      };
    }
  } catch (err) {
    // @ts-ignore
    if (signal?.aborted || err?.name === 'AbortError') throw err;
  }

  // 3. Dernier recours OSRM public
  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${start};${end}?overview=full&steps=false&geometries=geojson`;
  const dto2 = await fetchJson(osrmUrl, { signal }, 10000);
  const best = dto2.routes?.[0];
  if (!best) throw new Error('Aucun itinéraire routier trouvé entre ces deux points.');
  const pts2 = (best.geometry?.coordinates || []).map((/** @type {number[]} */ c) => ({ lat: c[1], lon: c[0] }));
  return {
    originLabel,
    origin,
    destinationLabel: destLabel,
    destination: dest,
    totalDistanceKm: best.distance / 1000,
    totalDurationMinutes: Math.max(1, Math.round(best.duration / 60)),
    polyline: pts2,
    avoidHighways: false,
    avoidHighwaysIgnored: Boolean(avoidHighways)
  };
}

// === A1 : Calcul du Détour Routier Réel via l'API IGN sur le Top 8 Candidats ===
/** @type {Map<string, { detourKm: number, detourMinutes: number }>} */
const realDetourCache = new Map();

/** @param {any} route */
export function getRouteSignature(route) {
  return `${route.origin.lat.toFixed(4)},${route.origin.lon.toFixed(4)}->${route.destination.lat.toFixed(4)},${route.destination.lon.toFixed(4)}:${route.avoidHighways ? 1 : 0}`;
}

/**
 * Interroge IGN `bdtopo-osrm` avec `intermediates=station` en format léger `polyline` pour mesurer le vrai détour (échangeurs compris).
 * @param {any} route
 * @param {any[]} candidateStations
 * @param {AbortSignal} [signal]
 * @returns {Promise<Map<number, { detourKm: number, detourMinutes: number }>>}
 */
export async function verifyRealRouteDetours(route, candidateStations, signal = undefined) {
  /** @type {Map<number, { detourKm: number, detourMinutes: number }>} */
  const out = new Map();
  if (!route || !Array.isArray(candidateStations) || candidateStations.length === 0) return out;

  const sig = getRouteSignature(route);
  const start = `${route.origin.lon.toFixed(6)},${route.origin.lat.toFixed(6)}`;
  const end = `${route.destination.lon.toFixed(6)},${route.destination.lat.toFixed(6)}`;
  const constraintParam = route.avoidHighways && !route.avoidHighwaysIgnored
    ? `&constraints=${encodeURIComponent('{"constraintType":"banned","key":"waytype","operator":"=","value":"autoroute"}')}`
    : '';

  const queue = [];
  for (const st of candidateStations) {
    const key = `${sig}:${st.id}`;
    const hit = realDetourCache.get(key);
    if (hit) {
      out.set(st.id, hit);
    } else {
      queue.push(st);
    }
  }

  // Exécution par lots de 4 requêtes parallèles
  const CONCURRENCY = 4;
  for (let i = 0; i < queue.length; i += CONCURRENCY) {
    if (signal?.aborted) break;
    const batch = queue.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async (st) => {
      if (signal?.aborted) return;
      const mid = `${st.lon.toFixed(6)},${st.lat.toFixed(6)}`;
      const url =
        `https://data.geopf.fr/navigation/itineraire?resource=bdtopo-osrm` +
        `&start=${start}&end=${end}&intermediates=${mid}&profile=car&optimization=fastest` +
        `&getSteps=false&getBbox=false&geometryFormat=polyline${constraintParam}`;
      try {
        const dto = await fetchJson(url, { signal }, 8000);
        if (typeof dto.distance === 'number' && typeof dto.duration === 'number') {
          const viaKm = String(dto.distanceUnit || '').toLowerCase().startsWith('kilo') ? dto.distance : dto.distance / 1000;
          const viaMin = String(dto.timeUnit || '').toLowerCase().startsWith('min') ? dto.duration : dto.duration / 60;
          const result = {
            detourKm: Math.max(0.1, viaKm - route.totalDistanceKm),
            detourMinutes: Math.max(1, Math.round(viaMin - route.totalDurationMinutes))
          };
          realDetourCache.set(`${sig}:${st.id}`, result);
          out.set(st.id, result);
        }
      } catch (_) {
        /* conserve l'estimation géométrique en cas d'échec isolé */
      }
    }));
  }

  return out;
}

// === A13 : Historique & Tendances 7 / 30 jours (National + Par Station) ===
/** @type {any | null} */
let memoryTrends = null;
/** @type {Map<number, Record<string, Array<{ day: string, price: number }>>>} */
const stationHistoryCache = new Map();

/**
 * Formate une date ISO `YYYY-MM-DD` à `daysAgo` jours avant maintenant.
 * @param {number} daysAgo
 */
function isoDateDaysAgo(daysAgo) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  return d.toISOString().slice(0, 10);
}

/**
 * Récupère l'évolution quotidienne nationale sur 30 jours pour les 6 carburants.
 */
export async function fetchNationalPriceTrends(force = false) {
  if (!force && memoryTrends) return memoryTrends;
  if (!force) {
    try {
      const raw = localStorage.getItem(TRENDS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.fetchedAt && (Date.now() - parsed.fetchedAt) < 4 * 3600000 && parsed.fuels) {
          memoryTrends = parsed;
          return parsed;
        }
      }
    } catch (_) { /* ignore */ }
  }

  const since = isoDateDaysAgo(31);
  const url =
    `${HISTORY_BASE_URL}?select=` +
    encodeURIComponent('avg(price_gazole) as gazole,avg(price_e10) as e10,avg(price_sp98) as sp98,avg(price_sp95) as sp95,avg(price_e85) as e85,avg(price_gplc) as gplc') +
    `&where=${encodeURIComponent(`update >= date'${since}'`)}` +
    `&group_by=${encodeURIComponent('range(update, 1 day) as day')}&limit=40`;

  const data = await fetchJson(url, {}, 9000);
  const rows = Array.isArray(data.results) ? data.results : [];
  if (!rows.length) return null;

  const fieldMap = {
    GAZOLE: 'gazole',
    E10: 'e10',
    SP98: 'sp98',
    SP95: 'sp95',
    E85: 'e85',
    GPLC: 'gplc'
  };

  /** @type {Record<string, any>} */
  const fuels = {};
  for (const [fuelId, col] of Object.entries(fieldMap)) {
    const series = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const val = Number(r[col]);
      const dayMatch = typeof r.day === 'string' ? r.day.match(/(\d{4}-\d{2}-\d{2})/) : null;
      if (Number.isFinite(val) && val > 0.3 && val < 4.5 && dayMatch) {
        series.push({ day: dayMatch[1], price: val });
      }
    }
    series.sort((a, b) => a.day.localeCompare(b.day));
    if (series.length >= 3) {
      const latest = series[series.length - 1].price;
      const idx7 = Math.max(0, series.length - 8);
      const ref7 = series[idx7].price;
      const ref30 = series[0].price;
      const delta7dCents = (latest - ref7) * 100;
      const delta30dCents = (latest - ref30) * 100;

      let trend = 'stable';
      let advice = 'Prix stables sur 7 jours';
      if (delta7dCents <= -1.2) {
        trend = 'down';
        advice = 'Tendance baissière cette semaine';
      } else if (delta7dCents >= 1.2) {
        trend = 'up';
        advice = 'Tendance haussière : faites le plein sans tarder';
      }

      fuels[fuelId] = {
        series,
        latest,
        delta7dCents,
        delta30dCents,
        trend,
        advice
      };
    }
  }

  const payload = { fetchedAt: Date.now(), fuels };
  memoryTrends = payload;
  try {
    localStorage.setItem(TRENDS_STORAGE_KEY, JSON.stringify(payload));
  } catch (_) { /* ignore */ }
  return payload;
}

/**
 * Récupère l'historique des 30 derniers jours pour une station précise (affiché dans la fiche détail).
 * @param {number} stationId
 */
export async function fetchStationPriceHistory(stationId) {
  const cached = stationHistoryCache.get(stationId);
  if (cached) return cached;

  const since = isoDateDaysAgo(31);
  const url =
    `${HISTORY_BASE_URL}?select=update,price_gazole,price_e10,price_sp98,price_sp95,price_e85,price_gplc` +
    `&where=${encodeURIComponent(`id="${stationId}" and update >= date'${since}'`)}` +
    `&order_by=${encodeURIComponent('update asc')}&limit=45`;

  const data = await fetchJson(url, {}, 7000);
  const rows = Array.isArray(data.results) ? data.results : [];
  const fieldMap = {
    GAZOLE: 'price_gazole',
    E10: 'price_e10',
    SP98: 'price_sp98',
    SP95: 'price_sp95',
    E85: 'price_e85',
    GPLC: 'price_gplc'
  };

  /** @type {Record<string, Array<{ day: string, price: number }>>} */
  const byFuel = {};
  for (const [fuelId, col] of Object.entries(fieldMap)) {
    /** @type {Map<string, number>} */
    const perDay = new Map();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const p = Number(r[col]);
      const day = typeof r.update === 'string' ? r.update.slice(0, 10) : '';
      if (day && Number.isFinite(p) && p > 0.3 && p < 4.5) {
        perDay.set(day, p);
      }
    }
    const pts = [...perDay.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([day, price]) => ({ day, price }));
    if (pts.length >= 2) byFuel[fuelId] = pts;
  }

  stationHistoryCache.set(stationId, byFuel);
  return byFuel;
}

// === Navigation GPS Multi-Plateforme & Partage Natif (B12, B13, A8) ===
export function isIosDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export const GPS_APPS = [
  { id: 'auto', label: 'Auto (Plans / Google Maps)' },
  { id: 'gmaps', label: 'Google Maps' },
  { id: 'waze', label: 'Waze' },
  { id: 'apple', label: 'Apple Plans' }
];

/**
 * @param {string} [pref]
 * @returns {'gmaps' | 'waze' | 'apple'}
 */
export function resolveGpsProvider(pref = 'auto') {
  if (pref === 'gmaps' || pref === 'waze' || pref === 'apple') return pref;
  return isIosDevice() ? 'apple' : 'gmaps';
}

/**
 * @param {string} [pref]
 */
export function gpsProviderLabel(pref = 'auto') {
  const p = resolveGpsProvider(pref);
  if (p === 'waze') return 'Waze';
  if (p === 'apple') return 'Plans';
  return 'Google Maps';
}

/**
 * Libellé honnête et explicite du bouton GPS en mode trajet (fix B12 / Q6) :
 * Google Maps ouvre le trajet complet A -> Station -> B ; Plans & Waze guident directement vers la station-étape.
 * @param {string} [pref]
 * @param {boolean} [isViaRoute]
 */
export function gpsActionLabel(pref = 'auto', isViaRoute = false) {
  const provider = resolveGpsProvider(pref);
  if (!isViaRoute) {
    if (provider === 'waze') return 'Y aller (Waze)';
    if (provider === 'apple') return 'Y aller (Plans)';
    return 'Y aller (Google Maps)';
  }
  if (provider === 'gmaps') return 'Trajet via cet arrêt (Maps)';
  if (provider === 'waze') return 'Guidage vers l’arrêt (Waze)';
  return 'Guidage vers l’arrêt (Plans)';
}

/**
 * @param {{ lat: number, lon: number, brand: string, city: string }} station
 * @param {string} [gpsPref]
 */
export function openNavigationToStation(station, gpsPref = 'auto') {
  const provider = resolveGpsProvider(gpsPref);
  const lat = station.lat.toFixed(6);
  const lon = station.lon.toFixed(6);
  const hasCityInBrand = station.city && station.brand.toLowerCase().includes(station.city.toLowerCase());
  const label = encodeURIComponent(hasCityInBrand ? station.brand : `${station.brand} (${station.city})`);

  let url;
  if (provider === 'waze') {
    url = `https://waze.com/ul?ll=${lat},${lon}&navigate=yes`;
  } else if (provider === 'apple') {
    url = `https://maps.apple.com/?daddr=${lat},${lon}&q=${label}&dirflg=d`;
  } else {
    url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * @param {{ origin: { lat: number, lon: number }, destination: { lat: number, lon: number } }} route
 * @param {{ lat: number, lon: number, brand: string, city: string }} station
 * @param {string} [gpsPref]
 */
export function openRouteViaStation(route, station, gpsPref = 'auto') {
  const provider = resolveGpsProvider(gpsPref);
  if (provider !== 'gmaps') {
    // Sur Apple Plans et Waze, pas de multi-étapes fiable par URL : guidage direct vers la station-étape (B12)
    openNavigationToStation(station, provider);
    return;
  }
  const o = `${route.origin.lat.toFixed(6)},${route.origin.lon.toFixed(6)}`;
  const s = `${station.lat.toFixed(6)},${station.lon.toFixed(6)}`;
  const d = `${route.destination.lat.toFixed(6)},${route.destination.lon.toFixed(6)}`;
  const url = `https://www.google.com/maps/dir/?api=1&origin=${o}&destination=${d}&waypoints=${s}&travelmode=driving`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * @param {any} station
 * @param {{ shortLabel: string }} fuelMeta
 * @param {{ price: number } | null} priceEntry
 */
export async function shareStationDeal(station, fuelMeta, priceEntry) {
  const priceTxt = priceEntry
    ? `${fuelMeta.shortLabel} à ${priceEntry.price.toFixed(3).replace('.', ',')} €/L`
    : 'Prix en direct';
  const mapUrl = isIosDevice()
    ? `https://maps.apple.com/?ll=${station.lat.toFixed(6)},${station.lon.toFixed(6)}`
    : `https://www.google.com/maps/search/?api=1&query=${station.lat.toFixed(6)},${station.lon.toFixed(6)}`;
  const text = `⛽ Bon plan Octane — ${station.brand}\n💶 ${priceTxt}\n📍 ${station.address ? station.address + ' • ' : ''}${station.cp} ${station.city}\n🧭 ${mapUrl}`;

  if (navigator.share) {
    try {
      await navigator.share({ title: `Octane — ${station.brand}`, text });
      return 'Partagé !';
    } catch (err) {
      // @ts-ignore
      if (err?.name === 'AbortError') return null;
    }
  }
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return 'Bon plan copié dans le presse-papiers !';
    } catch (_) { /* ignore */ }
  }
  return null;
}
