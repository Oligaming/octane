// @ts-check
// === Moteur Géodésique, Indexation Spatiale, Optimiseur Trajet & Statistiques — OCTANE PWA ===

import { evaluateOpenStatus, getParisDayAndMinutes } from './hours.js';
import { encodeServicesMask } from './services.js';

export const FUEL_TYPES = [
  { id: 'GAZOLE', shortLabel: 'Gazole', displayName: 'Gazole (Diesel)', euCode: 'B7', shape: 'square', color: '#F5B700', group: 'Diesel' },
  { id: 'E10', shortLabel: 'SP95-E10', displayName: 'Sans Plomb 95-E10', euCode: 'E10', shape: 'circle', color: '#10B981', group: 'Essence' },
  { id: 'SP98', shortLabel: 'SP98', displayName: 'Sans Plomb 98', euCode: 'E5', shape: 'circle', color: '#059669', group: 'Essence' },
  { id: 'SP95', shortLabel: 'SP95', displayName: 'Sans Plomb 95', euCode: 'E5', shape: 'circle', color: '#34D399', group: 'Essence' },
  { id: 'E85', shortLabel: 'E85', displayName: 'Superéthanol E85', euCode: 'E85', shape: 'circle', color: '#3B82F6', group: 'FlexFuel' },
  { id: 'GPLC', shortLabel: 'GPLc', displayName: 'GPL Carburant', euCode: 'LPG', shape: 'diamond', color: '#F97316', group: 'Bicarburation' }
];

/** @type {Record<string, typeof FUEL_TYPES[number]>} */
export const FUEL_BY_ID = Object.fromEntries(FUEL_TYPES.map((f) => [f.id, f]));

export const QUICK_CITIES = [
  { name: 'Paris', lat: 48.8566, lon: 2.3522 },
  { name: 'Lyon', lat: 45.7640, lon: 4.8357 },
  { name: 'Marseille', lat: 43.2965, lon: 5.3698 },
  { name: 'Toulouse', lat: 43.6047, lon: 1.4442 },
  { name: 'Bordeaux', lat: 44.8378, lon: -0.5792 },
  { name: 'Lille', lat: 50.6292, lon: 3.0573 },
  { name: 'Nantes', lat: 47.2184, lon: -1.5536 },
  { name: 'Strasbourg', lat: 48.5734, lon: 7.7521 },
  { name: 'Nice', lat: 43.7102, lon: 7.2620 },
  { name: 'Rennes', lat: 48.1173, lon: -1.6778 }
];

export const PRESET_ROUTES = [
  { id: 'preset_paris_lyon', name: 'Paris → Lyon', originLabel: 'Paris', origin: { lat: 48.8566, lon: 2.3522 }, destinationLabel: 'Lyon', destination: { lat: 45.7640, lon: 4.8357 } },
  { id: 'preset_lyon_marseille', name: 'Lyon → Marseille', originLabel: 'Lyon', origin: { lat: 45.7640, lon: 4.8357 }, destinationLabel: 'Marseille', destination: { lat: 43.2965, lon: 5.3698 } },
  { id: 'preset_bordeaux_toulouse', name: 'Bordeaux → Toulouse', originLabel: 'Bordeaux', origin: { lat: 44.8378, lon: -0.5792 }, destinationLabel: 'Toulouse', destination: { lat: 43.6047, lon: 1.4442 } },
  { id: 'preset_lille_rennes', name: 'Lille → Rennes', originLabel: 'Lille', origin: { lat: 50.6292, lon: 3.0573 }, destinationLabel: 'Rennes', destination: { lat: 48.1173, lon: -1.6778 } }
];

/**
 * @param {string} [brand]
 * @returns {string}
 */
export function brandColor(brand = '') {
  const n = brand.toLowerCase().trim();
  if (n.includes('total') || n.includes('elan')) return '#EF4444';
  if (n.includes('leclerc')) return '#2563EB';
  if (n.includes('intermarch') || n.includes('netto') || n.includes('match')) return '#DC2626';
  if (n.includes('carrefour')) return '#1D4ED8';
  if (n === 'u' || n.includes('super u') || n.includes('hyper u') || n.includes('u express') || n.includes('station u') || n.includes('syst')) return '#0891B2';
  if (n.includes('auchan')) return '#E11D48';
  if (n.includes('esso')) return '#EA580C';
  if (n.includes('shell') || n.includes('eni')) return '#D97706';
  if (n.includes('avia')) return '#B91C1C';
  if (n === 'bp' || n.startsWith('bp ') || n.includes('dats')) return '#16A34A';
  if (n.includes('vito')) return '#0284C7';
  if (n.includes('fulli')) return '#F97316';
  if (n.includes('cora') || n.includes('casino') || n.includes('colruyt') || n.includes('dyneff')) return '#7C3AED';
  return '#64748B';
}

/**
 * @param {string} [brand]
 * @returns {string}
 */
export function brandInitials(brand = '') {
  if (brand === 'TotalEnergies') return 'TE';
  if (brand === 'Intermarché') return 'IM';
  const parts = brand.split(/[\s./-]+/).filter(Boolean);
  if (!parts.length) return 'ST';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

// === Formatters ===
export const Formatters = {
  /** @param {number} price */
  splitTotem(price) {
    const milli = Math.max(0, Math.round(price * 1000));
    const euros = Math.floor(milli / 1000);
    const cents = Math.floor((milli % 1000) / 10).toString().padStart(2, '0');
    const tenth = (milli % 10).toString();
    return { major: `${euros},${cents}`, tenth };
  },
  /** @param {number} price */
  pricePerLiter(price) {
    return `${price.toFixed(3).replace('.', ',')} €/L`;
  },
  /** @param {number} eur */
  currency(eur) {
    return `${eur.toFixed(2).replace('.', ',')} €`;
  },
  /**
   * Formate une économie sans jamais afficher "−0,00 €" (fix B22).
   * @param {number} eur
   */
  savings(eur) {
    if (!Number.isFinite(eur) || eur < 0.005) return '0,00 €';
    return `−${eur.toFixed(2).replace('.', ',')} €`;
  },
  /** @param {number} km */
  distanceKm(km) {
    if (km < 0.05) return '< 50 m';
    if (km < 1) return `${Math.max(50, Math.round(km * 1000))} m`;
    if (km < 10) return `${km.toFixed(1).replace('.', ',')} km`;
    return `${Math.round(km)} km`;
  },
  /** @param {number} mins */
  durationMin(mins) {
    if (mins <= 0) return '< 1 min';
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h}h` : `${h}h ${m.toString().padStart(2, '0')}`;
  },
  /**
   * @param {number} tsMs
   * @param {number} [now]
   */
  freshness(tsMs, now = Date.now()) {
    if (!tsMs || tsMs <= 0) return 'Date NC';
    const diff = Math.max(0, now - tsMs);
    const mins = Math.floor(diff / 60000);
    const hrs = Math.floor(mins / 60);
    const days = Math.floor(hrs / 24);
    if (mins < 5) return "À l'instant";
    if (mins < 60) return `Il y a ${mins} min`;
    if (hrs < 24) return `Il y a ${hrs}h`;
    if (days === 1) return 'Hier';
    if (days < 30) return `Il y a ${days} j`;
    return 'Ancien (>30j)';
  },
  /**
   * Niveau d'alerte fraîcheur (A10) : 'fresh' (<=3j), 'aging' (3-7j, orange), 'stale' (>7j ou inconnu, rouge).
   * @param {number} tsMs
   * @param {number} [now]
   * @returns {'fresh' | 'aging' | 'stale'}
   */
  freshnessTier(tsMs, now = Date.now()) {
    if (!tsMs || tsMs <= 0) return 'stale';
    const days = Math.max(0, now - tsMs) / 86400000;
    if (days > 7) return 'stale';
    if (days > 3) return 'aging';
    return 'fresh';
  }
};

// === Geodesic Math & Spatial Grid (O14) ===
const EARTH_R = 6371.0088;
const KM_PER_DEG_LAT = 111.195;
const DEG2RAD = Math.PI / 180;
export const ROAD_WINDING = 1.28;
const DETOUR_SPEED_KMH = 45;
const GRID_CELL_DEG = 0.20; // ~22 km

/**
 * Encode une paire d'indices de cellule `(row, col)` en clé numérique unique.
 * @param {number} row
 * @param {number} col
 */
function cellKey(row, col) {
  return (row + 2000) * 8192 + (col + 2000);
}

/**
 * @param {{ lat: number, lon: number }} a
 * @param {{ lat: number, lon: number }} b
 */
export function haversineKm(a, b) {
  const dLat = (b.lat - a.lat) * DEG2RAD;
  const dLon = (b.lon - a.lon) * DEG2RAD;
  const lat1 = a.lat * DEG2RAD;
  const lat2 = b.lat * DEG2RAD;
  const sLat = Math.sin(dLat * 0.5);
  const sLon = Math.sin(dLon * 0.5);
  const h = sLat * sLat + Math.cos(lat1) * Math.cos(lat2) * sLon * sLon;
  return 2 * EARTH_R * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

/**
 * Construit une grille spatiale de stations (O14) pour éviter de parcourir toute la France sur les trajets diagonaux.
 * @param {any[]} stations
 * @param {number} [cellDeg]
 */
export function buildStationSpatialIndex(stations, cellDeg = GRID_CELL_DEG) {
  /** @type {Map<number, any[]>} */
  const cells = new Map();
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const r = Math.floor(st.lat / cellDeg);
    const c = Math.floor(st.lon / cellDeg);
    const k = cellKey(r, c);
    let bucket = cells.get(k);
    if (!bucket) {
      bucket = [];
      cells.set(k, bucket);
    }
    bucket.push(st);
  }
  return { cellDeg, cells };
}

/**
 * Échantillonne une polyligne routière et indexe ses segments dans une grille spatiale 2D (O14).
 * @param {Array<{ lat: number, lon: number }>} rawPoints
 * @param {number} [minStepKm]
 * @param {number} [maxStepKm]
 */
export function preparePolyline(rawPoints, minStepKm = 0.25, maxStepKm = 3.0) {
  /** @type {Map<number, number[]>} */
  const segGrid = new Map();
  if (!rawPoints || rawPoints.length === 0) {
    return { points: [], cumKm: [], totalKm: 0, segGrid, cellDeg: GRID_CELL_DEG };
  }
  if (rawPoints.length === 1) {
    return { points: [rawPoints[0]], cumKm: [0], totalKm: 0, segGrid, cellDeg: GRID_CELL_DEG };
  }

  const points = [rawPoints[0]];
  const cumKm = [0];
  let last = rawPoints[0];
  let total = 0;

  for (let i = 1; i < rawPoints.length; i++) {
    const cand = rawPoints[i];
    const seg = haversineKm(last, cand);
    const isLast = i === rawPoints.length - 1;
    if (seg >= minStepKm || isLast) {
      if (seg > maxStepKm) {
        const splits = Math.floor(seg / maxStepKm) + 1;
        const sub = seg / splits;
        for (let s = 1; s < splits; s++) {
          const f = s / splits;
          total += sub;
          points.push({ lat: last.lat + f * (cand.lat - last.lat), lon: last.lon + f * (cand.lon - last.lon) });
          cumKm.push(total);
        }
        total += sub;
      } else {
        total += seg;
      }
      points.push(cand);
      cumKm.push(total);
      last = cand;
    }
  }

  // Indexation spatiale de chaque segment [i, i+1]
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const rMin = Math.floor(Math.min(a.lat, b.lat) / GRID_CELL_DEG);
    const rMax = Math.floor(Math.max(a.lat, b.lat) / GRID_CELL_DEG);
    const cMin = Math.floor(Math.min(a.lon, b.lon) / GRID_CELL_DEG);
    const cMax = Math.floor(Math.max(a.lon, b.lon) / GRID_CELL_DEG);
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        const k = cellKey(r, c);
        let list = segGrid.get(k);
        if (!list) {
          list = [];
          segGrid.set(k, list);
        }
        list.push(i);
      }
    }
  }

  return { points, cumKm, totalKm: total, segGrid, cellDeg: GRID_CELL_DEG };
}

/**
 * @param {Array<{ lat: number, lon: number }>} points
 * @param {number} marginKm
 */
function polylineBbox(points, marginKm) {
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
  }
  const latD = (marginKm / KM_PER_DEG_LAT) + 0.01;
  const cosLat = Math.max(0.25, Math.cos(((minLat + maxLat) * 0.5) * DEG2RAD));
  const lonD = (marginKm / (KM_PER_DEG_LAT * cosLat)) + 0.015;
  return { minLat: minLat - latD, maxLat: maxLat + latD, minLon: minLon - lonD, maxLon: maxLon + lonD };
}

/**
 * Projette une station sur les seuls segments voisins de la polyligne grâce à `sampled.segGrid`.
 * @param {{ lat: number, lon: number }} point
 * @param {ReturnType<typeof preparePolyline>} sampled
 * @param {number} maxLateralKm
 */
function projectOntoPolylineWithin(point, sampled, maxLateralKm) {
  const pts = sampled.points;
  if (pts.length < 2) return null;
  const cosLat = Math.max(0.25, Math.cos(point.lat * DEG2RAD));
  const kmPerDegLon = KM_PER_DEG_LAT * cosLat;

  const latPad = (maxLateralKm / KM_PER_DEG_LAT) + 0.005;
  const lonPad = (maxLateralKm / kmPerDegLon) + 0.008;

  let bestDist = maxLateralKm + 1e-6;
  let bestAlong = 0;
  let bestClosest = null;

  /** @param {number} i */
  const testSegment = (i) => {
    const a = pts[i];
    const b = pts[i + 1];

    const latM = (bestDist / KM_PER_DEG_LAT) + 0.002;
    if (point.lat < Math.min(a.lat, b.lat) - latM || point.lat > Math.max(a.lat, b.lat) + latM) return;

    const lonM = (bestDist / kmPerDegLon) + 0.003;
    if (point.lon < Math.min(a.lon, b.lon) - lonM || point.lon > Math.max(a.lon, b.lon) + lonM) return;

    const vx = (b.lon - a.lon) * kmPerDegLon;
    const vy = (b.lat - a.lat) * KM_PER_DEG_LAT;
    const wx = (point.lon - a.lon) * kmPerDegLon;
    const wy = (point.lat - a.lat) * KM_PER_DEG_LAT;

    const lenSq = vx * vx + vy * vy;
    const t = lenSq <= 1e-12 ? 0 : Math.min(1, Math.max(0, (wx * vx + wy * vy) / lenSq));
    const projLat = a.lat + t * (b.lat - a.lat);
    const projLon = a.lon + t * (b.lon - a.lon);
    const dx = (point.lon - projLon) * kmPerDegLon;
    const dy = (point.lat - projLat) * KM_PER_DEG_LAT;
    const approx = Math.sqrt(dx * dx + dy * dy);

    if (approx <= bestDist + 0.05) {
      const closest = { lat: projLat, lon: projLon };
      const exact = haversineKm(point, closest);
      if (exact < bestDist && exact <= maxLateralKm) {
        bestDist = exact;
        bestAlong = sampled.cumKm[i] + t * (sampled.cumKm[i + 1] - sampled.cumKm[i]);
        bestClosest = closest;
      }
    }
  };

  if (sampled.segGrid && sampled.segGrid.size > 0) {
    const cellDeg = sampled.cellDeg || GRID_CELL_DEG;
    const rMin = Math.floor((point.lat - latPad) / cellDeg);
    const rMax = Math.floor((point.lat + latPad) / cellDeg);
    const cMin = Math.floor((point.lon - lonPad) / cellDeg);
    const cMax = Math.floor((point.lon + lonPad) / cellDeg);

    // Si une seule cellule couvre la requête (cas fréquent), aucune déduplication nécessaire
    if (rMin === rMax && cMin === cMax) {
      const segs = sampled.segGrid.get(cellKey(rMin, cMin));
      if (!segs) return null;
      for (let k = 0; k < segs.length; k++) testSegment(segs[k]);
    } else {
      const seen = new Set();
      for (let r = rMin; r <= rMax; r++) {
        for (let c = cMin; c <= cMax; c++) {
          const segs = sampled.segGrid.get(cellKey(r, c));
          if (!segs) continue;
          for (let k = 0; k < segs.length; k++) {
            const idx = segs[k];
            if (!seen.has(idx)) {
              seen.add(idx);
              testSegment(idx);
            }
          }
        }
      }
    }
  } else {
    for (let i = 0; i < pts.length - 1; i++) testSegment(i);
  }

  return bestClosest ? { lateralKm: bestDist, alongKm: bestAlong, closest: bestClosest } : null;
}

/**
 * Vérifie la fraîcheur d'un relevé. Si `maxAgeDays < 30`, exclut les relevés sans date (`tsMs <= 0`).
 * @param {number} tsMs
 * @param {number} maxAgeDays
 * @param {number} now
 */
export function isFreshEnough(tsMs, maxAgeDays, now = Date.now()) {
  if (maxAgeDays >= 30) return true;
  if (!tsMs || tsMs <= 0) return false;
  const ageMs = now - tsMs;
  if (ageMs < -86400000) return false;
  return ageMs <= maxAgeDays * 86400000;
}

/**
 * @param {any} station
 * @param {string} fuelId
 * @returns {{ price: number, ts: number } | null}
 */
export function getAvailablePrice(station, fuelId) {
  if (station.shortages && station.shortages.includes(fuelId)) return null;
  return station.prices?.[fuelId] || null;
}

/**
 * Vérifie si une station possède au moins un des services demandés (compatible bitmask O1 ou tableau brut).
 * @param {any} st
 * @param {number} [serviceMask]
 * @param {string | null} [serviceKeyword]
 */
function matchesServiceFilter(st, serviceMask, serviceKeyword) {
  if (serviceMask) {
    const stMask = typeof st.servicesMask === 'number'
      ? st.servicesMask
      : encodeServicesMask(st.services);
    return (stMask & serviceMask) !== 0;
  }
  if (serviceKeyword) {
    return Array.isArray(st.services) && st.services.some((/** @type {string} */ s) => s.toLowerCase().includes(serviceKeyword));
  }
  return true;
}

/**
 * Recherche les stations dans un rayon autour d'un point central.
 * @param {any[]} allStations
 * @param {any} opts
 */
export function findNearbyStations(allStations, opts) {
  const {
    center, radiusKm, fuelId, tankLiters, consumption,
    only24h, onlyOpenNow, excludeHighways, favoritesOnly, favoriteIds,
    serviceMask, serviceKeyword, maxPriceAgeDays, sortOrder,
    spatialIndex, now = Date.now(), parisTime
  } = opts;

  const r = Math.min(80, Math.max(1, radiusKm));
  const latD = (r / KM_PER_DEG_LAT) + 0.01;
  const cosLat = Math.max(0.25, Math.cos(center.lat * DEG2RAD));
  const lonD = (r / (KM_PER_DEG_LAT * cosLat)) + 0.015;
  const currentParisTime = onlyOpenNow ? (parisTime || getParisDayAndMinutes(new Date(now))) : undefined;

  const prelim = [];

  /** @param {any} st */
  const considerStation = (st) => {
    if (st.lat < center.lat - latD || st.lat > center.lat + latD || st.lon < center.lon - lonD || st.lon > center.lon + lonD) return;
    if (favoritesOnly && !favoriteIds?.has(st.id)) return;
    if (only24h && !st.is24h) return;
    if (excludeHighways && st.isHighway) return;
    if (!matchesServiceFilter(st, serviceMask, serviceKeyword)) return;
    if (onlyOpenNow && !evaluateOpenStatus(st, currentParisTime).isOpenFuel) return;

    const entry = getAvailablePrice(st, fuelId);
    if (!entry || !isFreshEnough(entry.ts, maxPriceAgeDays, now)) return;

    const dist = haversineKm(center, st);
    if (dist <= r) prelim.push({ station: st, entry, dist });
  };

  if (spatialIndex && spatialIndex.cells) {
    const cd = spatialIndex.cellDeg;
    const rMin = Math.floor((center.lat - latD) / cd);
    const rMax = Math.floor((center.lat + latD) / cd);
    const cMin = Math.floor((center.lon - lonD) / cd);
    const cMax = Math.floor((center.lon + lonD) / cd);
    for (let row = rMin; row <= rMax; row++) {
      for (let col = cMin; col <= cMax; col++) {
        const bucket = spatialIndex.cells.get(cellKey(row, col));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) considerStation(bucket[i]);
      }
    }
  } else {
    for (let i = 0; i < allStations.length; i++) considerStation(allStations[i]);
  }

  if (!prelim.length) return [];
  let sum = 0;
  for (let i = 0; i < prelim.length; i++) sum += prelim[i].entry.price;
  const localAvg = sum / prelim.length;

  const matches = prelim.map(({ station, entry, dist }) => {
    const fullTankCost = entry.price * tankLiters;
    const smartScore = fullTankCost + ((dist * 2 * ROAD_WINDING) / 100) * consumption * entry.price + dist * 0.08;
    return {
      station,
      entry,
      distanceKm: dist,
      fullTankCost,
      deltaVsLocalAvg: entry.price - localAvg,
      smartScore
    };
  });

  if (sortOrder === 'LOWEST_PRICE') {
    matches.sort((a, b) => a.entry.price - b.entry.price || a.distanceKm - b.distanceKm);
  } else if (sortOrder === 'CLOSEST') {
    matches.sort((a, b) => a.distanceKm - b.distanceKm || a.entry.price - b.entry.price);
  } else if (sortOrder === 'FRESHEST') {
    matches.sort((a, b) => b.entry.ts - a.entry.ts || a.entry.price - b.entry.price);
  } else {
    matches.sort((a, b) => a.smartScore - b.smartScore);
  }
  return matches;
}

/**
 * Optimise le meilleur arrêt carburant le long d'un itinéraire routier.
 * Supporte l'index spatial (O14), le calcul linéaire des minimums (O15), les horaires (A2)
 * et l'injection des détours routiers réels vérifiés par l'API IGN (A1).
 *
 * @param {any[]} allStations
 * @param {any} opts
 */
export function optimizeForRoute(allStations, opts) {
  const {
    route, sampled, fuelId, maxDetourKm, tankLiters, consumption,
    avoidHighwayStations, only24h, onlyOpenNow, maxPriceAgeDays, maxReachableKm, sortOrder,
    spatialIndex, realDetours, now = Date.now(), parisTime
  } = opts;

  const clampedDetour = Math.min(30, Math.max(0.2, maxDetourKm));
  const bbox = polylineBbox(sampled.points, clampedDetour);
  const totalRouteKm = Math.max(0.1, route.totalDistanceKm || sampled.totalKm || 0.1);
  // Facteur d'alignement distance corde échantillonnée -> distance routière réelle (fix B22)
  const chordToRoadScale = sampled.totalKm > 0.05 && route.totalDistanceKm > 0.05
    ? route.totalDistanceKm / sampled.totalKm
    : 1;
  const currentParisTime = onlyOpenNow ? (parisTime || getParisDayAndMinutes(new Date(now))) : undefined;
  const maxAllowedRealRoundTripKm = Math.max(clampedDetour * 2 * ROAD_WINDING * 1.45, clampedDetour * 2 + 3.0);

  const raw = [];
  const visitedStationIds = new Set();

  /** @param {any} st */
  const considerStation = (st) => {
    if (visitedStationIds.has(st.id)) return;
    visitedStationIds.add(st.id);

    if (st.lat < bbox.minLat || st.lat > bbox.maxLat || st.lon < bbox.minLon || st.lon > bbox.maxLon) return;
    if (avoidHighwayStations && st.isHighway) return;
    if (only24h && !st.is24h) return;
    if (onlyOpenNow && !evaluateOpenStatus(st, currentParisTime).isOpenFuel) return;

    const entry = getAvailablePrice(st, fuelId);
    if (!entry || !isFreshEnough(entry.ts, maxPriceAgeDays, now)) return;

    const proj = projectOntoPolylineWithin(st, sampled, clampedDetour);
    if (!proj) return;

    const alongRoadKm = Math.min(totalRouteKm, proj.alongKm * chordToRoadScale);

    const onActiveHighwayArea = st.isHighway && !route.avoidHighways && proj.lateralKm <= 0.40;
    let roundTripKm = onActiveHighwayArea ? 0.2 : 2 * proj.lateralKm * ROAD_WINDING;
    let detourMins = onActiveHighwayArea ? 1 : Math.max(1, Math.round((roundTripKm / DETOUR_SPEED_KMH) * 60));
    let detourVerified = false;
    let exceedsRealDetour = false;

    const verified = realDetours?.get(st.id);
    if (verified && Number.isFinite(verified.detourKm)) {
      roundTripKm = Math.max(0.1, verified.detourKm);
      detourMins = Math.max(1, verified.detourMinutes);
      detourVerified = true;
      if (!onActiveHighwayArea && roundTripKm > maxAllowedRealRoundTripKm) {
        exceedsRealDetour = true;
      }
    }

    if (maxReachableKm && maxReachableKm > 0) {
      if (alongRoadKm + roundTripKm * 0.5 > maxReachableKm) return;
    }

    raw.push({
      station: st,
      entry,
      lateralKm: proj.lateralKm,
      alongKm: alongRoadKm,
      roundTripKm,
      detourMins,
      detourVerified,
      exceedsRealDetour
    });
  };

  // O14 : Si l'index spatial des stations et la grille de segments sont présents, on n'interroge que le corridor !
  if (spatialIndex && spatialIndex.cells && sampled.segGrid && sampled.segGrid.size > 0 && Math.abs(spatialIndex.cellDeg - sampled.cellDeg) < 1e-6) {
    const cd = spatialIndex.cellDeg;
    const cellRadiusLat = Math.ceil((clampedDetour / KM_PER_DEG_LAT) / cd);
    const cosMid = Math.max(0.25, Math.cos(((bbox.minLat + bbox.maxLat) * 0.5) * DEG2RAD));
    const cellRadiusLon = Math.ceil((clampedDetour / (KM_PER_DEG_LAT * cosMid)) / cd);
    const candidateCellKeys = new Set();

    for (const key of sampled.segGrid.keys()) {
      const shifted = key - 2000 * 8192 - 2000;
      const baseRow = Math.floor((key / 8192)) - 2000;
      const baseCol = (key % 8192) - 2000;
      void shifted;
      for (let dr = -cellRadiusLat; dr <= cellRadiusLat; dr++) {
        for (let dc = -cellRadiusLon; dc <= cellRadiusLon; dc++) {
          candidateCellKeys.add(cellKey(baseRow + dr, baseCol + dc));
        }
      }
    }
    for (const cKey of candidateCellKeys) {
      const bucket = spatialIndex.cells.get(cKey);
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) considerStation(bucket[i]);
    }
  } else {
    for (let i = 0; i < allStations.length; i++) considerStation(allStations[i]);
  }

  const tripLiters = (totalRouteKm / 100) * consumption;
  if (!raw.length) {
    return {
      route,
      fuelId,
      maxDetourKm: clampedDetour,
      bestByPrice: null,
      bestByNet: null,
      trappedCheapStation: null,
      stations: [],
      avgPrice: 0,
      maxPrice: 0,
      minPrice: 0,
      tripLiters,
      tripCostBest: 0,
      hasVerifiedDetours: false
    };
  }

  let sum = 0, minP = Infinity, maxP = -Infinity;
  let hasVerifiedDetours = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    const p = c.entry.price;
    sum += p;
    if (p < minP) minP = p;
    if (p > maxP) maxP = p;
    if (c.detourVerified) hasVerifiedDetours = true;
  }
  const avgPrice = sum / raw.length;
  const avgFill = avgPrice * tankLiters;
  const maxFill = maxP * tankLiters;

  let bestByPrice = null;
  let bestByNet = null;
  let trappedCheapStation = null;

  const enriched = raw.map((c) => {
    const p = c.entry.price;
    const fillCost = p * tankLiters;
    const detourCost = (c.roundTripKm / 100) * consumption * p;
    const netCost = fillCost + detourCost;
    const item = {
      station: c.station,
      entry: c.entry,
      distanceFromRouteKm: c.lateralKm,
      roundTripDetourKm: c.roundTripKm,
      detourMinutes: c.detourMins,
      detourVerified: c.detourVerified,
      exceedsRealDetour: c.exceedsRealDetour,
      alongKm: c.alongKm,
      progress: Math.min(1, Math.max(0, c.alongKm / totalRouteKm)),
      fillCost,
      detourCost,
      netCost,
      netSavingsAvg: avgFill - netCost,
      netSavingsMax: maxFill - netCost
    };

    // O15 : Recherche linéaire O(n) de bestByPrice et bestByNet (hors pièges d'échangeur hors tolérance)
    if (!item.exceedsRealDetour) {
      if (
        !bestByPrice ||
        item.entry.price < bestByPrice.entry.price ||
        (item.entry.price === bestByPrice.entry.price && item.roundTripDetourKm < bestByPrice.roundTripDetourKm)
      ) {
        bestByPrice = item;
      }
      if (
        !bestByNet ||
        item.netCost < bestByNet.netCost ||
        (item.netCost === bestByNet.netCost && item.roundTripDetourKm < bestByNet.roundTripDetourKm)
      ) {
        bestByNet = item;
      }
    } else if (!trappedCheapStation || item.entry.price < trappedCheapStation.entry.price) {
      trappedCheapStation = item;
    }

    return item;
  });

  // Repli si tous les candidats dépassaient la tolérance après vérification routière
  if (!bestByNet) {
    for (let i = 0; i < enriched.length; i++) {
      const it = enriched[i];
      if (!bestByNet || it.netCost < bestByNet.netCost) bestByNet = it;
      if (!bestByPrice || it.entry.price < bestByPrice.entry.price) bestByPrice = it;
    }
  }

  const sorted = [...enriched];
  if (sortOrder === 'LOWEST_PRICE') {
    sorted.sort((a, b) => a.entry.price - b.entry.price || a.roundTripDetourKm - b.roundTripDetourKm);
  } else if (sortOrder === 'ALONG_ROUTE') {
    sorted.sort((a, b) => a.alongKm - b.alongKm);
  } else if (sortOrder === 'MIN_DETOUR') {
    sorted.sort((a, b) => a.roundTripDetourKm - b.roundTripDetourKm || a.entry.price - b.entry.price);
  } else {
    sorted.sort((a, b) => Number(a.exceedsRealDetour) - Number(b.exceedsRealDetour) || a.netCost - b.netCost || a.roundTripDetourKm - b.roundTripDetourKm);
  }

  const winner = bestByNet || bestByPrice;
  return {
    route,
    fuelId,
    maxDetourKm: clampedDetour,
    bestByPrice,
    bestByNet,
    trappedCheapStation: (trappedCheapStation && winner && trappedCheapStation.entry.price < winner.entry.price)
      ? trappedCheapStation
      : null,
    stations: sorted,
    avgPrice,
    maxPrice: maxP,
    minPrice: minP,
    tripLiters,
    tripCostBest: tripLiters * (winner ? winner.entry.price : avgPrice),
    hasVerifiedDetours
  };
}

/**
 * Sélectionne les N meilleurs candidats du corridor dont le détour routier réel mérite d'être vérifié via l'API IGN (A1).
 * @param {ReturnType<typeof optimizeForRoute>} opt
 * @param {number} [maxCandidates]
 */
export function pickCandidatesForRealDetour(opt, maxCandidates = 8) {
  if (!opt || !opt.stations || !opt.stations.length) return [];
  // Trie par coût net estimé croissant pour tester en priorité les meilleures opportunités
  const byPotential = [...opt.stations]
    .filter((s) => !(s.station.isHighway && !opt.route.avoidHighways && s.distanceFromRouteKm <= 0.35))
    .sort((a, b) => a.netCost - b.netCost);
  return byPotential.slice(0, maxCandidates).map((s) => s.station);
}

/**
 * Calcule les moyennes nationales et le surcoût autoroutier par carburant.
 * @param {any[]} stations
 */
export function computeNationalStats(stations) {
  /** @type {Record<string, any>} */
  const stats = {};
  if (!stations || !stations.length) return stats;
  for (let fIdx = 0; fIdx < FUEL_TYPES.length; fIdx++) {
    const f = FUEL_TYPES[fIdx];
    let sum = 0, count = 0, roadSum = 0, roadCnt = 0, hwySum = 0, hwyCnt = 0;
    let minP = Infinity, cheapestLabel = '';
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const e = getAvailablePrice(st, f.id);
      if (!e || e.price < 0.35 || e.price > 4.5) continue;
      sum += e.price;
      count++;
      if (st.isHighway) { hwySum += e.price; hwyCnt++; }
      else { roadSum += e.price; roadCnt++; }
      if (e.price < minP) {
        minP = e.price;
        const hasCity = st.city && String(st.brand || '').toLowerCase().includes(String(st.city).toLowerCase());
        cheapestLabel = hasCity || !st.city ? st.brand : `${st.brand} (${st.city})`;
      }
    }
    if (count > 0) {
      const avg = sum / count;
      const roadAvg = roadCnt > 0 ? roadSum / roadCnt : avg;
      const hwyAvg = hwyCnt > 0 ? hwySum / hwyCnt : avg;
      stats[f.id] = {
        fuelId: f.id,
        count,
        avg,
        roadAvg,
        hwyAvg,
        hwySurchargeCents: Math.max(0, (hwyAvg - roadAvg) * 100),
        cheapestPrice: minP,
        cheapestLabel
      };
    }
  }
  return stats;
}

/**
 * @param {number} oneWayKm
 * @param {number} tankLiters
 * @param {number} consumption
 * @param {number} refPrice
 */
export function analyzeDetourBreakEven(oneWayKm, tankLiters, consumption, refPrice) {
  const roundTripKm = Math.max(0, oneWayKm) * 2 * ROAD_WINDING;
  const burnedL = (roundTripKm / 100) * Math.max(1, consumption);
  const extraCost = burnedL * Math.max(0.5, refPrice);
  const breakEvenCents = (extraCost / Math.max(5, tankLiters)) * 100;
  return { oneWayKm, roundTripKm, burnedL, extraCost, breakEvenCents };
}
