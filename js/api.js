// === Couche Données Temps Réel, IndexedDB Hors-Ligne & Navigation — OCTANE PWA ===

const ECONOMIE_SLIM_EXPORT_URL =
  'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json' +
  '?select=id,cp,pop,adresse,ville,geom,gazole_prix,gazole_maj,e10_prix,e10_maj,sp98_prix,sp98_maj,sp95_prix,sp95_maj,e85_prix,e85_maj,gplc_prix,gplc_maj,carburants_rupture_temporaire,horaires_automate_24_24,services_service';

const IDB_NAME = 'octane_pwa_db';
const IDB_STORE = 'cache';
const IDB_KEY = 'stations_v1';

let brandMapCache = null;

export async function loadBrandDirectory() {
  if (brandMapCache) return brandMapCache;
  const map = new Map();
  try {
    const resp = await fetch('./data/station_brands.tsv');
    if (resp.ok) {
      const text = await resp.text();
      for (const line of text.split(/\r?\n/)) {
        if (!line) continue;
        const parts = line.split('\t');
        if (parts.length >= 2) {
          const id = Number(parts[0]);
          const brand = parts[1].trim();
          const lat = parts[2] ? Number(parts[2]) : NaN;
          const lon = parts[3] ? Number(parts[3]) : NaN;
          if (id && brand) {
            map.set(id, {
              brand,
              lat: Number.isFinite(lat) ? lat : null,
              lon: Number.isFinite(lon) ? lon : null
            });
          }
        }
      }
    }
  } catch (_) { /* fallback heuristique */ }
  brandMapCache = map;
  return map;
}

function resolveBrand(id, address, city, isHighway, brandMap) {
  const hit = brandMap.get(id);
  if (hit && hit.brand) return hit.brand;
  const u = (address || '').toUpperCase();
  if (u.includes('LECLERC')) return 'E.Leclerc';
  if (u.includes('INTERMARCH')) return 'Intermarché';
  if (u.includes('CARREFOUR MARKET')) return 'Carrefour Market';
  if (u.includes('CARREFOUR')) return 'Carrefour';
  if (u.includes('SUPER U')) return 'Super U';
  if (u.includes('HYPER U')) return 'Hyper U';
  if (u.includes('AUCHAN')) return 'Auchan';
  if (u.includes('TOTAL ACCESS')) return 'Total Access';
  if (u.includes('TOTAL')) return 'TotalEnergies';
  if (u.includes('ESSO')) return 'Esso';
  if (u.includes('SHELL')) return 'Shell';
  if (u.includes('AVIA')) return 'Avia';
  if (isHighway || u.includes('AIRE DE') || u.includes('AUTOROUTE')) return 'Station Autoroute';
  return city ? `Station ${city}` : 'Station-service';
}

function parseShortages(raw) {
  if (!raw) return [];
  const tokens = String(raw).split(/[;,]/).map((s) => s.trim().toUpperCase());
  const out = [];
  for (const t of tokens) {
    if (t === 'GAZOLE') out.push('GAZOLE');
    else if (t === 'E10' || t === 'SP95-E10') out.push('E10');
    else if (t === 'SP98') out.push('SP98');
    else if (t === 'SP95') out.push('SP95');
    else if (t === 'E85') out.push('E85');
    else if (t === 'GPLC' || t === 'GPL') out.push('GPLC');
  }
  return out;
}

export async function fetchLiveStationsFromGouv() {
  const brandMap = await loadBrandDirectory();
  const resp = await fetch(ECONOMIE_SLIM_EXPORT_URL, { headers: { Accept: 'application/json' } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} sur data.economie.gouv.fr`);
  const records = await resp.json();

  const stations = [];
  for (const rec of records) {
    const id = Number(rec.id);
    if (!id || !rec.geom || typeof rec.geom.lat !== 'number' || typeof rec.geom.lon !== 'number') continue;

    let lat = rec.geom.lat;
    let lon = rec.geom.lon;
    const osm = brandMap.get(id);
    if (osm && osm.lat !== null && osm.lon !== null) {
      if (Math.abs(osm.lat - lat) < 0.015 && Math.abs(osm.lon - lon) < 0.020) {
        lat = osm.lat;
        lon = osm.lon;
      }
    }

    const prices = {};
    const add = (key, pVal, maj) => {
      if (typeof pVal === 'number' && pVal >= 0.30 && pVal <= 5.0) {
        const ts = maj ? Date.parse(maj) || 0 : 0;
        prices[key] = { price: pVal, ts };
      }
    };
    add('GAZOLE', rec.gazole_prix, rec.gazole_maj);
    add('E10', rec.e10_prix, rec.e10_maj);
    add('SP98', rec.sp98_prix, rec.sp98_maj);
    add('SP95', rec.sp95_prix, rec.sp95_maj);
    add('E85', rec.e85_prix, rec.e85_maj);
    add('GPLC', rec.gplc_prix, rec.gplc_maj);

    if (Object.keys(prices).length === 0) continue;

    const isHighway = String(rec.pop || '').toUpperCase() === 'A';
    const services = Array.isArray(rec.services_service) ? rec.services_service : [];
    const is24h = String(rec.horaires_automate_24_24 || '').toLowerCase() === 'oui' ||
      services.some((s) => s.includes('24/24'));
    const address = (rec.adresse || '').trim();
    const city = (rec.ville || '').trim();
    const cp = (rec.cp || '').trim();

    stations.push({
      id,
      brand: resolveBrand(id, address, city, isHighway, brandMap),
      address,
      cp,
      city,
      lat,
      lon,
      isHighway,
      is24h,
      prices,
      shortages: parseShortages(rec.carburants_rupture_temporaire),
      services
    });
  }

  return {
    stations,
    meta: {
      lastSyncMs: Date.now(),
      stationCount: stations.length,
      source: 'prix-carburants.gouv.fr (Flux instantané v2)'
    }
  };
}

// === IndexedDB Offline Cache ===
function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('No IndexedDB'));
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadCachedStations() {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

export async function saveCachedStations(payload) {
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(payload, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (_) { /* ignore quota */ }
}

// === Base Adresse Nationale Geocoding ===
export async function searchAddresses(query, limit = 6) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const enc = encodeURIComponent(q);
  const urls = [
    `https://api-adresse.data.gouv.fr/search/?q=${enc}&limit=${limit}`,
    `https://data.geopf.fr/geocodage/search?q=${enc}&limit=${limit}`
  ];
  for (const url of urls) {
    try {
      const r = await fetch(url);
      if (!r.ok) continue;
      const data = await r.json();
      return (data.features || []).map((f) => ({
        label: f.properties?.label || '',
        city: f.properties?.city || f.properties?.name || f.properties?.label || '',
        context: f.properties?.context || '',
        lat: f.geometry?.coordinates?.[1],
        lon: f.geometry?.coordinates?.[0]
      })).filter((x) => x.label && Number.isFinite(x.lat) && Number.isFinite(x.lon));
    } catch (_) { /* try fallback */ }
  }
  return [];
}

export async function reverseGeocode(lat, lon) {
  try {
    const r = await fetch(`https://api-adresse.data.gouv.fr/reverse/?lon=${lon.toFixed(6)}&lat=${lat.toFixed(6)}`);
    if (!r.ok) return null;
    const data = await r.json();
    const first = data.features?.[0]?.properties;
    return first?.city || first?.label || null;
  } catch (_) {
    return null;
  }
}

// === IGN Géoplateforme Routing (+ OSRM Fallback) ===
export async function computeRoadRoute(originLabel, origin, destLabel, dest, avoidHighways = false) {
  const start = `${origin.lon.toFixed(6)},${origin.lat.toFixed(6)}`;
  const end = `${dest.lon.toFixed(6)},${dest.lat.toFixed(6)}`;

  const ignUrl = avoidHighways
    ? `https://data.geopf.fr/navigation/itineraire?resource=bdtopo-valhalla&start=${start}&end=${end}&profile=car&optimization=fastest&geometryFormat=geojson&constraints=${encodeURIComponent('{"constraintType":"banned","key":"wayType","operator":"=","value":"autoroute"}')}`
    : `https://data.geopf.fr/navigation/itineraire?resource=bdtopo-osrm&start=${start}&end=${end}&profile=car&optimization=fastest&geometryFormat=geojson`;

  try {
    const r = await fetch(ignUrl);
    if (r.ok) {
      const dto = await r.json();
      const pts = (dto.geometry?.coordinates || []).map((c) => ({ lat: c[1], lon: c[0] }));
      if (pts.length >= 2) {
        const distKm = dto.distanceUnit?.toLowerCase().startsWith('kilo') ? dto.distance : dto.distance / 1000;
        const durMin = Math.max(1, Math.round(dto.timeUnit?.toLowerCase().startsWith('min') ? dto.duration : dto.duration / 60));
        return { originLabel, origin, destinationLabel: destLabel, destination: dest, totalDistanceKm: distKm, totalDurationMinutes: durMin, polyline: pts, avoidHighways };
      }
    }
  } catch (_) { /* fallback OSRM */ }

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${start};${end}?overview=full&geometries=geojson${avoidHighways ? '&exclude=motorway' : ''}`;
  const r2 = await fetch(osrmUrl);
  if (!r2.ok) throw new Error('Calcul d’itinéraire indisponible.');
  const dto2 = await r2.json();
  const best = dto2.routes?.[0];
  if (!best) throw new Error('Aucun itinéraire trouvé.');
  const pts2 = (best.geometry?.coordinates || []).map((c) => ({ lat: c[1], lon: c[0] }));
  return {
    originLabel,
    origin,
    destinationLabel: destLabel,
    destination: dest,
    totalDistanceKm: best.distance / 1000,
    totalDurationMinutes: Math.max(1, Math.round(best.duration / 60)),
    polyline: pts2,
    avoidHighways
  };
}

// === Cross-Platform GPS Navigation & Native Share (iOS & Android) ===
export function isIosDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function openNavigationToStation(station) {
  const lat = station.lat.toFixed(6);
  const lon = station.lon.toFixed(6);
  const label = encodeURIComponent(`${station.brand} (${station.city})`);
  const url = isIosDevice()
    ? `https://maps.apple.com/?daddr=${lat},${lon}&q=${label}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`;
  window.open(url, '_blank', 'noopener');
}

export function openRouteViaStation(route, station) {
  const o = `${route.origin.lat.toFixed(6)},${route.origin.lon.toFixed(6)}`;
  const s = `${station.lat.toFixed(6)},${station.lon.toFixed(6)}`;
  const d = `${route.destination.lat.toFixed(6)},${route.destination.lon.toFixed(6)}`;
  const url = isIosDevice()
    ? `https://maps.apple.com/?saddr=${o}&daddr=${s}+to:${d}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&origin=${o}&destination=${d}&waypoints=${s}&travelmode=driving`;
  window.open(url, '_blank', 'noopener');
}

export async function shareStationDeal(station, fuelMeta, priceEntry) {
  const priceTxt = priceEntry ? `${fuelMeta.shortLabel} à ${priceEntry.price.toFixed(3).replace('.', ',')} €/L` : 'Prix en direct';
  const mapUrl = isIosDevice()
    ? `https://maps.apple.com/?ll=${station.lat.toFixed(6)},${station.lon.toFixed(6)}`
    : `https://maps.google.com/?q=${station.lat.toFixed(6)},${station.lon.toFixed(6)}`;
  const text = `⛽ Bon plan Octane — ${station.brand}\n💶 ${priceTxt}\n📍 ${station.address ? station.address + ' • ' : ''}${station.cp} ${station.city}\n🧭 ${mapUrl}`;

  if (navigator.share) {
    try {
      await navigator.share({ title: `Octane — ${station.brand}`, text });
      return 'Partagé !';
    } catch (_) { return null; }
  }
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return 'Bon plan copié dans le presse-papiers !';
  }
  return null;
}
