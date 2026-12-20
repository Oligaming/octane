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
    if (!Number.isFinite(eur) || Math.abs(eur) < 0.005) return '0,00 €';
    return `${eur < 0 ? 'Surcoût' : 'Économie'} ${Formatters.currency(Math.abs(eur))}`;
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
    if (tsMs > now + 5 * 60000) return 'Date incohérente';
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
    if (!tsMs || tsMs <= 0 || tsMs > now + 5 * 60000) return 'stale';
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
  const cosLat = Math.max(0.25, Math.cos(Math.max(Math.abs(minLat), Math.abs(maxLat)) * DEG2RAD));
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
  if (tsMs > now + 5 * 60000) return false;
  if (maxAgeDays >= 30) return true;
  if (!tsMs || tsMs <= 0) return false;
  const ageMs = now - tsMs;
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
    const dist = haversineKm(center, st);
    if (dist > r) return;
    const entry = getAvailablePrice(st, fuelId);
    const reason = favoritesOnly && !favoriteIds?.has(st.id) ? 'favorite'
      : only24h && !st.is24h ? 'automate' : excludeHighways && st.isHighway ? 'highway'
      : !matchesServiceFilter(st, serviceMask, serviceKeyword) ? 'service'
      : onlyOpenNow && !evaluateOpenStatus(st, currentParisTime).isOpenFuel ? 'closed'
      : !entry ? 'price' : !isFreshEnough(entry.ts, maxPriceAgeDays, now) ? 'age' : null;
    if (reason) {
      if (opts.excluded) opts.excluded[reason] = (opts.excluded[reason] || 0) + 1;
      return;
    }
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
    const travelCost = ((dist * 2 * ROAD_WINDING) / 100) * consumption * entry.price;
    const penalty = dist * 0.08;
    const smartScore = fullTankCost + travelCost + penalty;
    return {
      station,
      entry,
      distanceKm: dist,
      fullTankCost,
      deltaVsLocalAvg: entry.price - localAvg,
      smartScore, travelCost, penalty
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
  const maxKm = opts.maxExtraKm ?? clampedDetour * 2 * ROAD_WINDING;
  const maxMinutes = opts.maxExtraMinutes ?? Infinity;
  const excluded = { highway: 0, automate: 0, closed: 0, price: 0, age: 0, autonomy: 0, km: 0, minutes: 0 };

  const raw = [];
  const visitedStationIds = new Set();

  /** @param {any} st */
  const considerStation = (st) => {
    if (visitedStationIds.has(st.id)) return;
    visitedStationIds.add(st.id);

    if (st.lat < bbox.minLat || st.lat > bbox.maxLat || st.lon < bbox.minLon || st.lon > bbox.maxLon) return;
    const proj = projectOntoPolylineWithin(st, sampled, clampedDetour);
    if (!proj) return;
    if (avoidHighwayStations && st.isHighway) { excluded.highway++; return; }
    if (only24h && !st.is24h) { excluded.automate++; return; }
    if (onlyOpenNow && !evaluateOpenStatus(st, currentParisTime).isOpenFuel) { excluded.closed++; return; }

    const entry = getAvailablePrice(st, fuelId);
    if (!entry) { excluded.price++; return; }
    if (!isFreshEnough(entry.ts, maxPriceAgeDays, now)) { excluded.age++; return; }

    const verified = realDetours?.get(st.id);
    const detourVerified = Number.isFinite(verified?.detourKm) && Number.isFinite(verified?.detourMinutes);
    const roundTripKm = detourVerified ? Math.max(0, verified.detourKm) : 2 * proj.lateralKm * ROAD_WINDING;
    const detourMins = detourVerified ? Math.max(0, verified.detourMinutes) : roundTripKm / DETOUR_SPEED_KMH * 60;
    const reachVerified = detourVerified && Number.isFinite(verified.toStationKm);
    const alongKm = reachVerified ? verified.toStationKm
      : Math.min(totalRouteKm, proj.alongKm * chordToRoadScale) + roundTripKm / 2;
    const reason = maxReachableKm && alongKm > maxReachableKm ? 'autonomy'
      : roundTripKm > maxKm ? 'km' : detourMins > maxMinutes ? 'minutes' : null;
    if (reason) excluded[reason]++;
    const fillCost = entry.price * tankLiters;
    const detourCost = roundTripKm / 100 * consumption * entry.price;
    raw.push({
      station: st, entry, distanceFromRouteKm: proj.lateralKm, alongKm, reachVerified,
      progress: Math.max(0, Math.min(1, alongKm / totalRouteKm)),
      roundTripDetourKm: roundTripKm, detourMinutes: Math.ceil(detourMins),
      detourVerified, exceedsRealDetour: Boolean(reason), reason,
      fillCost, detourCost, netCost: fillCost + detourCost
    });
  };

  // O14 : Si l'index spatial des stations et la grille de segments sont présents, on n'interroge que le corridor !
  if (spatialIndex && spatialIndex.cells && sampled.segGrid && sampled.segGrid.size > 0 && Math.abs(spatialIndex.cellDeg - sampled.cellDeg) < 1e-6) {
    const cd = spatialIndex.cellDeg;
    const cellRadiusLat = Math.ceil((clampedDetour / KM_PER_DEG_LAT) / cd);
    const cosMid = Math.max(0.25, Math.cos(Math.max(Math.abs(bbox.minLat), Math.abs(bbox.maxLat)) * DEG2RAD));
    const cellRadiusLon = Math.ceil((clampedDetour / (KM_PER_DEG_LAT * cosMid)) / cd);
    const candidateCellKeys = new Set();

    for (const key of sampled.segGrid.keys()) {
      const baseRow = Math.floor((key / 8192)) - 2000;
      const baseCol = (key % 8192) - 2000;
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
  const stations = raw.filter(it => !it.reason);
  const byNet = (a, b) => a.netCost - b.netCost || a.detourMinutes - b.detourMinutes || a.roundTripDetourKm - b.roundTripDetourKm;
  const byPrice = (a, b) => a.entry.price - b.entry.price || byNet(a, b);
  const byDetour = (a, b) => a.roundTripDetourKm - b.roundTripDetourKm || byNet(a, b);
  const minimum = (list, compare) => list.reduce((best, it) => !best || compare(it, best) < 0 ? it : best, null);
  const bestByNet = minimum(stations, byNet);
  const bestByPrice = minimum(stations, byPrice);
  const shortest = minimum(stations, byDetour);
  const rejected = minimum(raw.filter(it => it.reason && it.reason !== 'autonomy' && it.detourVerified), byPrice);
  const avgPrice = stations.length ? stations.reduce((sum, it) => sum + it.entry.price, 0) / stations.length : null;
  const maxPrice = stations.length ? Math.max(...stations.map(it => it.entry.price)) : null;
  for (const it of stations) {
    it.netSavingsAvg = avgPrice * tankLiters - it.netCost;
    it.netSavingsMax = maxPrice * tankLiters - it.netCost;
  }
  const verifiedCount = stations.filter(it => it.detourVerified).length;
  stations.sort(sortOrder === 'LOWEST_PRICE' ? byPrice : sortOrder === 'ALONG_ROUTE'
    ? (a, b) => a.alongKm - b.alongKm : sortOrder === 'MIN_DETOUR' ? byDetour : byNet);
  return {
    route, fuelId, maxDetourKm: clampedDetour, bestByPrice, bestByNet, shortest,
    trappedCheapStation: rejected && bestByNet && rejected.entry.price < bestByNet.entry.price ? rejected : null,
    stations, excluded, avgPrice, maxPrice, minPrice: bestByPrice?.entry.price ?? null,
    tripLiters, tripCostBest: bestByNet ? tripLiters * bestByNet.entry.price : null,
    verifiedCount, hasVerifiedDetours: verifiedCount > 0,
    // Un détour géométrique trop élevé peut encore être admissible par la route.
    candidates: raw.filter(it => !it.detourVerified && (!maxReachableKm || haversineKm(route.origin, it.station) <= maxReachableKm))
      .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || byNet(a, b))
  };
}

export function pickCandidatesForRealDetour(opt, maxCandidates = 8, attempted = new Set()) {
  return (opt?.candidates || []).filter(it => !attempted.has(it.station.id))
    .slice(0, maxCandidates).map(it => it.station);
}

/**
 * Calcule les moyennes nationales et le surcoût autoroutier par carburant.
 * @param {any[]} stations
 */
export function computeNationalStats(stations, maxAgeDays = 7, now = Date.now()) {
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
      if (!e || !isFreshEnough(e.ts, Math.min(7, maxAgeDays), now)) continue;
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
