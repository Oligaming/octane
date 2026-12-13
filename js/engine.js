// === Moteur Géodésique, Optimiseur Trajet & Statistiques — OCTANE PWA ===

export const FUEL_TYPES = [
  { id: 'GAZOLE', shortLabel: 'Gazole', displayName: 'Gazole (Diesel)', euCode: 'B7', shape: 'square', color: '#F5B700', group: 'Diesel' },
  { id: 'E10', shortLabel: 'SP95-E10', displayName: 'Sans Plomb 95-E10', euCode: 'E10', shape: 'circle', color: '#10B981', group: 'Essence' },
  { id: 'SP98', shortLabel: 'SP98', displayName: 'Sans Plomb 98', euCode: 'E5', shape: 'circle', color: '#059669', group: 'Essence' },
  { id: 'SP95', shortLabel: 'SP95', displayName: 'Sans Plomb 95', euCode: 'E5', shape: 'circle', color: '#34D399', group: 'Essence' },
  { id: 'E85', shortLabel: 'E85', displayName: 'Superéthanol E85', euCode: 'E85', shape: 'circle', color: '#3B82F6', group: 'FlexFuel' },
  { id: 'GPLC', shortLabel: 'GPLc', displayName: 'GPL Carburant', euCode: 'LPG', shape: 'diamond', color: '#F97316', group: 'Bicarburation' }
];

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

export function brandColor(brand = '') {
  const n = brand.toLowerCase();
  if (n.includes('total') || n.includes('elan')) return '#EF4444';
  if (n.includes('leclerc')) return '#2563EB';
  if (n.includes('intermarch') || n.includes('netto')) return '#DC2626';
  if (n.includes('carrefour')) return '#1D4ED8';
  if (n.includes('super u') || n.includes('hyper u') || n.includes('u express') || n.includes('syst')) return '#0891B2';
  if (n.includes('auchan')) return '#E11D48';
  if (n.includes('esso')) return '#EA580C';
  if (n.includes('shell')) return '#D97706';
  if (n.includes('avia')) return '#B91C1C';
  if (n === 'bp' || n.startsWith('bp ')) return '#16A34A';
  if (n.includes('cora') || n.includes('casino') || n.includes('colruyt') || n.includes('dyneff')) return '#7C3AED';
  return '#64748B';
}

export function brandInitials(brand = '') {
  const parts = brand.split(/[\s.-]+/).filter(Boolean);
  if (!parts.length) return 'ST';
  return parts.slice(0, 2).map((p) => p[0].toUpperCase()).join('');
}

// === Formatters ===
export const Formatters = {
  splitTotem(price) {
    const milli = Math.max(0, Math.round(price * 1000));
    const euros = Math.floor(milli / 1000);
    const cents = Math.floor((milli % 1000) / 10).toString().padStart(2, '0');
    const tenth = (milli % 10).toString();
    return { major: `${euros},${cents}`, tenth };
  },
  pricePerLiter(price) {
    return `${price.toFixed(3).replace('.', ',')} €/L`;
  },
  currency(eur) {
    return `${eur.toFixed(2).replace('.', ',')} €`;
  },
  distanceKm(km) {
    if (km < 1) return `${Math.max(10, Math.round(km * 1000))} m`;
    if (km < 10) return `${km.toFixed(1).replace('.', ',')} km`;
    return `${Math.round(km)} km`;
  },
  durationMin(mins) {
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h}h` : `${h}h ${m.toString().padStart(2, '0')}`;
  },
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
  }
};

// === Geodesic Math ===
const EARTH_R = 6371.0088;
const KM_PER_DEG_LAT = 111.195;
const DEG2RAD = Math.PI / 180;
const ROAD_WINDING = 1.28;
const DETOUR_SPEED_KMH = 45;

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

export function preparePolyline(rawPoints, minStepKm = 0.25, maxStepKm = 3.0) {
  if (!rawPoints || rawPoints.length === 0) return { points: [], cumKm: [], totalKm: 0 };
  if (rawPoints.length === 1) return { points: rawPoints, cumKm: [0], totalKm: 0 };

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
  return { points, cumKm, totalKm: total };
}

function polylineBbox(points, marginKm) {
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const p of points) {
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

function projectOntoPolylineWithin(point, sampled, maxLateralKm) {
  const pts = sampled.points;
  if (!pts.length) return null;
  const cosLat = Math.max(0.25, Math.cos(point.lat * DEG2RAD));
  const kmPerDegLon = KM_PER_DEG_LAT * cosLat;

  let bestDist = maxLateralKm + 1e-6;
  let bestAlong = 0;
  let bestClosest = null;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];

    const latM = (bestDist / KM_PER_DEG_LAT) + 0.002;
    if (point.lat < Math.min(a.lat, b.lat) - latM || point.lat > Math.max(a.lat, b.lat) + latM) continue;

    const lonM = (bestDist / kmPerDegLon) + 0.003;
    if (point.lon < Math.min(a.lon, b.lon) - lonM || point.lon > Math.max(a.lon, b.lon) + lonM) continue;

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
  }
  return bestClosest ? { lateralKm: bestDist, alongKm: bestAlong, closest: bestClosest } : null;
}

function isFreshEnough(tsMs, maxAgeDays, now) {
  if (!tsMs || tsMs <= 0 || maxAgeDays >= 30) return true;
  return Math.abs(now - tsMs) <= maxAgeDays * 86400000;
}

export function getAvailablePrice(station, fuelId) {
  if (station.shortages && station.shortages.includes(fuelId)) return null;
  return station.prices[fuelId] || null;
}

export function findNearbyStations(allStations, opts) {
  const {
    center, radiusKm, fuelId, tankLiters, consumption,
    only24h, excludeHighways, favoritesOnly, favoriteIds,
    serviceKeyword, maxPriceAgeDays, sortOrder
  } = opts;
  const now = Date.now();
  const r = Math.min(80, Math.max(1, radiusKm));
  const latD = (r / KM_PER_DEG_LAT) + 0.01;
  const cosLat = Math.max(0.25, Math.cos(center.lat * DEG2RAD));
  const lonD = (r / (KM_PER_DEG_LAT * cosLat)) + 0.015;

  const prelim = [];
  for (const st of allStations) {
    if (st.lat < center.lat - latD || st.lat > center.lat + latD || st.lon < center.lon - lonD || st.lon > center.lon + lonD) continue;
    if (favoritesOnly && !favoriteIds.has(st.id)) continue;
    if (only24h && !st.is24h) continue;
    if (excludeHighways && st.isHighway) continue;
    if (serviceKeyword && !(st.services || []).some((s) => s.toLowerCase().includes(serviceKeyword))) continue;

    const entry = getAvailablePrice(st, fuelId);
    if (!entry || !isFreshEnough(entry.ts, maxPriceAgeDays, now)) continue;

    const dist = haversineKm(center, st);
    if (dist <= r) prelim.push({ station: st, entry, dist });
  }

  if (!prelim.length) return [];
  const localAvg = prelim.reduce((acc, x) => acc + x.entry.price, 0) / prelim.length;

  const matches = prelim.map(({ station, entry, dist }) => ({
    station,
    entry,
    distanceKm: dist,
    fullTankCost: entry.price * tankLiters,
    deltaVsLocalAvg: entry.price - localAvg
  }));

  if (sortOrder === 'LOWEST_PRICE') {
    matches.sort((a, b) => a.entry.price - b.entry.price || a.distanceKm - b.distanceKm);
  } else if (sortOrder === 'CLOSEST') {
    matches.sort((a, b) => a.distanceKm - b.distanceKm || a.entry.price - b.entry.price);
  } else if (sortOrder === 'FRESHEST') {
    matches.sort((a, b) => b.entry.ts - a.entry.ts || a.entry.price - b.entry.price);
  } else {
    matches.sort((a, b) => {
      const scoreA = a.fullTankCost + ((a.distanceKm * 2 * ROAD_WINDING) / 100) * consumption * a.entry.price + a.distanceKm * 0.08;
      const scoreB = b.fullTankCost + ((b.distanceKm * 2 * ROAD_WINDING) / 100) * consumption * b.entry.price + b.distanceKm * 0.08;
      return scoreA - scoreB;
    });
  }
  return matches;
}

export function optimizeForRoute(allStations, opts) {
  const {
    route, sampled, fuelId, maxDetourKm, tankLiters, consumption,
    avoidHighwayStations, only24h, maxPriceAgeDays, maxReachableKm, sortOrder
  } = opts;
  const now = Date.now();
  const clampedDetour = Math.min(30, Math.max(0.2, maxDetourKm));
  const bbox = polylineBbox(sampled.points, clampedDetour);
  const totalRouteKm = Math.max(0.1, route.totalDistanceKm, sampled.totalKm);

  const raw = [];
  for (const st of allStations) {
    if (st.lat < bbox.minLat || st.lat > bbox.maxLat || st.lon < bbox.minLon || st.lon > bbox.maxLon) continue;
    if (avoidHighwayStations && st.isHighway) continue;
    if (only24h && !st.is24h) continue;

    const entry = getAvailablePrice(st, fuelId);
    if (!entry || !isFreshEnough(entry.ts, maxPriceAgeDays, now)) continue;

    const proj = projectOntoPolylineWithin(st, sampled, clampedDetour);
    if (!proj) continue;

    if (maxReachableKm && maxReachableKm > 0) {
      if (proj.alongKm + proj.lateralKm * ROAD_WINDING > maxReachableKm) continue;
    }

    const roundTripKm = (st.isHighway && proj.lateralKm <= 0.40) ? 0.2 : 2 * proj.lateralKm * ROAD_WINDING;
    const detourMins = (st.isHighway && proj.lateralKm <= 0.40) ? 1 : Math.max(1, Math.round((roundTripKm / DETOUR_SPEED_KMH) * 60));
    raw.push({ station: st, entry, proj, roundTripKm, detourMins });
  }

  const tripLiters = (totalRouteKm / 100) * consumption;
  if (!raw.length) {
    return {
      route, fuelId, maxDetourKm: clampedDetour, bestByPrice: null, bestByNet: null,
      stations: [], avgPrice: 0, maxPrice: 0, minPrice: 0, tripLiters, tripCostBest: 0
    };
  }

  let sum = 0, minP = Infinity, maxP = -Infinity;
  for (const c of raw) {
    const p = c.entry.price;
    sum += p;
    if (p < minP) minP = p;
    if (p > maxP) maxP = p;
  }
  const avgPrice = sum / raw.length;
  const avgFill = avgPrice * tankLiters;
  const maxFill = maxP * tankLiters;

  const enriched = raw.map((c) => {
    const p = c.entry.price;
    const fillCost = p * tankLiters;
    const detourCost = (c.roundTripKm / 100) * consumption * p;
    const netCost = fillCost + detourCost;
    return {
      station: c.station,
      entry: c.entry,
      distanceFromRouteKm: c.proj.lateralKm,
      roundTripDetourKm: c.roundTripKm,
      detourMinutes: c.detourMins,
      alongKm: c.proj.alongKm,
      progress: Math.min(1, Math.max(0, c.proj.alongKm / totalRouteKm)),
      fillCost,
      detourCost,
      netCost,
      netSavingsAvg: avgFill - netCost,
      netSavingsMax: maxFill - netCost
    };
  });

  const bestByPrice = [...enriched].sort((a, b) => a.entry.price - b.entry.price || a.distanceFromRouteKm - b.distanceFromRouteKm)[0];
  const bestByNet = [...enriched].sort((a, b) => a.netCost - b.netCost || a.distanceFromRouteKm - b.distanceFromRouteKm)[0];

  const sorted = [...enriched];
  if (sortOrder === 'LOWEST_PRICE') sorted.sort((a, b) => a.entry.price - b.entry.price || a.distanceFromRouteKm - b.distanceFromRouteKm);
  else if (sortOrder === 'ALONG_ROUTE') sorted.sort((a, b) => a.alongKm - b.alongKm);
  else if (sortOrder === 'MIN_DETOUR') sorted.sort((a, b) => a.distanceFromRouteKm - b.distanceFromRouteKm || a.entry.price - b.entry.price);
  else sorted.sort((a, b) => a.netCost - b.netCost || a.distanceFromRouteKm - b.distanceFromRouteKm);

  return {
    route,
    fuelId,
    maxDetourKm: clampedDetour,
    bestByPrice,
    bestByNet,
    stations: sorted,
    avgPrice,
    maxPrice: maxP,
    minPrice: minP,
    tripLiters,
    tripCostBest: tripLiters * (bestByPrice ? bestByPrice.entry.price : avgPrice)
  };
}

export function computeNationalStats(stations) {
  const stats = {};
  if (!stations || !stations.length) return stats;
  for (const f of FUEL_TYPES) {
    let sum = 0, count = 0, roadSum = 0, roadCnt = 0, hwySum = 0, hwyCnt = 0;
    let minP = Infinity, cheapestLabel = '';
    for (const st of stations) {
      const e = getAvailablePrice(st, f.id);
      if (!e || e.price < 0.35 || e.price > 4.5) continue;
      sum += e.price;
      count++;
      if (st.isHighway) { hwySum += e.price; hwyCnt++; }
      else { roadSum += e.price; roadCnt++; }
      if (e.price < minP) {
        minP = e.price;
        cheapestLabel = `${st.brand} (${st.city})`;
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

export function analyzeDetourBreakEven(oneWayKm, tankLiters, consumption, refPrice) {
  const roundTripKm = Math.max(0, oneWayKm) * 2 * ROAD_WINDING;
  const burnedL = (roundTripKm / 100) * Math.max(1, consumption);
  const extraCost = burnedL * Math.max(0.5, refPrice);
  const breakEvenCents = (extraCost / Math.max(5, tankLiters)) * 100;
  return { oneWayKm, roundTripKm, burnedL, extraCost, breakEvenCents };
}
