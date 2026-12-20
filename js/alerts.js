import { getAvailablePrice, isFreshEnough, FUEL_BY_ID, haversineKm } from './engine.js';

export function cleanAlerts(raw) {
  return Array.isArray(raw) ? raw.filter(w => w && Number.isSafeInteger(w.id) && w.id > 0 &&
    Object.hasOwn(FUEL_BY_ID, w.fuel) && typeof w.name === 'string').map(w => ({
    id: w.id, fuel: w.fuel, name: w.name, shortage: Boolean(w.shortage),
    price: Number.isFinite(w.price) ? w.price : null, ts: Number(w.ts) || 0
  })) : [];
}

export function createWatch(st, fuel) {
  const entry = getAvailablePrice(st, fuel);
  return { id: st.id, fuel, name: [st.brand, st.city, st.address].filter(Boolean).join(' · '),
    shortage: st.shortages.includes(fuel), price: entry?.price ?? null, ts: entry?.ts || 0 };
}

// Une station en rupture peut être absente de toutes les listes classées par prix.
export function nearbyShortages(stations, fuel, center, radiusKm) {
  return stations.filter(st => st.shortages?.includes(fuel))
    .map(station => ({ station, km: haversineKm(center, station) }))
    .filter(item => item.km <= radiusKm)
    .sort((a,b) => a.km - b.km);
}

// Une absence dans l’export ne prouve ni une rupture ni un retour en stock.
export function compareWatches(watches, stations, now = Date.now()) {
  const events = [];
  let changed = false;
  const next = watches.map(w => {
    const st = stations.get(w.id);
    if (!st) return w;
    const current = createWatch(st, w.fuel);
    if (current.shortage) {
      if (w.shortage) return w;
      changed = true;
      return { ...w, shortage: true };
    }
    if (current.price === null || !isFreshEnough(current.ts, 7, now) || current.ts < w.ts) return w;
    if (!w.shortage && current.price === w.price && current.ts === w.ts) return w;
    const drop = w.price !== null && current.price < w.price;
    if (drop || w.shortage) {
      events.push({ ...current, drop, previous: w.price, restocked: w.shortage, at: now });
    }
    changed = true;
    return current;
  });
  return { next, events, changed };
}
