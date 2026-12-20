// @ts-check
// === Normalisation Pure du Flux Gouvernemental & Répertoire Enseignes (Worker + Tests) ===

import { validPoint } from './config.js';
import { encodeServicesMask } from './services.js';
import { parseCompactHours } from './hours.js';

/**
 * Parse le contenu texte de `station_brands.tsv` sans allocations superflues.
 * @param {string} text
 * @returns {Map<number, { brand: string, lat: number | null, lon: number | null }>}
 */
export function parseBrandTsv(text) {
  const map = new Map();
  if (!text) return map;
  let start = 0;
  const len = text.length;
  while (start < len) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = len;
    const lineEnd = end > start && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
    if (lineEnd > start) {
      const t1 = text.indexOf('\t', start);
      if (t1 !== -1 && t1 < lineEnd) {
        const id = Number(text.slice(start, t1));
        const t2 = text.indexOf('\t', t1 + 1);
        const bEnd = (t2 !== -1 && t2 < lineEnd) ? t2 : lineEnd;
        const brand = text.slice(t1 + 1, bEnd).trim();
        if (id && brand) {
          let lat = null;
          let lon = null;
          if (t2 !== -1 && t2 < lineEnd) {
            const t3 = text.indexOf('\t', t2 + 1);
            if (t3 !== -1 && t3 < lineEnd) {
              const pLat = Number(text.slice(t2 + 1, t3));
              const pLon = Number(text.slice(t3 + 1, lineEnd));
              if (Number.isFinite(pLat) && Number.isFinite(pLon)) {
                lat = pLat;
                lon = pLon;
              }
            }
          }
          map.set(id, { brand, lat, lon });
        }
      }
    }
    start = end + 1;
  }
  return map;
}

/**
 * Résout l'enseigne d'une station via l'annuaire OSM ou heuristiques à frontières de mots (fix B22 : pas de faux positifs BELANGER / AVIATION / RUE DU CASINO).
 * @param {number} id
 * @param {string} address
 * @param {string} city
 * @param {boolean} isHighway
 * @param {Map<number, { brand: string, lat: number | null, lon: number | null }>} brandMap
 * @returns {string}
 */
export function resolveBrand(id, address, city, isHighway, brandMap) {
  const hit = brandMap.get(id);
  if (hit && hit.brand) return hit.brand;
  const u = (address || '').toUpperCase();
  if (/\b(?:RUE|AVENUE|AV|BOULEVARD|BD|PLACE|ROUTE|ALL[EÉ]E)\b.*\bLECLERC\b|\bCARREFOUR (?:D[EU]|DES|DE LA|DU|D['’])\b/.test(u) && !/\b(?:STATION|CENTRE)\b/.test(u)) return city ? `Station ${city}` : 'Station-service';
  if (/\bLECLERC\b/.test(u)) return 'E.Leclerc';
  if (/\bINTERMARCH/.test(u)) return 'Intermarché';
  if (/\bNETTO\b/.test(u)) return 'Netto';
  if (/\bCARREFOUR\s+MARKET\b/.test(u)) return 'Carrefour Market';
  if (/\bCARREFOUR\s+CONTACT\b/.test(u)) return 'Carrefour Contact';
  if (/\bCARREFOUR\b/.test(u)) return 'Carrefour';
  if (/\bSUPER\s*U\b/.test(u)) return 'Super U';
  if (/\bHYPER\s*U\b/.test(u)) return 'Hyper U';
  if (/\bU\s*EXPRESS\b/.test(u)) return 'U Express';
  if (/\b(STATION\s+U|SYST[EÈ]ME\s+U)\b/.test(u)) return 'Système U';
  if (/\bAUCHAN\b/.test(u)) return 'Auchan';
  if (/\bTOTAL\s*ACCESS\b/.test(u)) return 'Total Access';
  if (/\bTOTAL(?:ENERGIES)?\b/.test(u)) return 'TotalEnergies';
  if (/\bESSO\s+EXPRESS\b/.test(u)) return 'Esso Express';
  if (/\bESSO\b/.test(u)) return 'Esso';
  if (/\bSHELL\b/.test(u)) return 'Shell';
  if (/\bAVIA\b/.test(u)) return 'Avia';
  if (/\bELAN\b/.test(u) && !/\bRUE\b/.test(u)) return 'Elan';
  if (/\b(ENI|AGIP)\b/.test(u)) return 'Eni';
  if (/\bBP\b/.test(u)) return 'BP';
  if (/\bDYNEFF\b/.test(u)) return 'Dyneff';
  if (/\b(COLRUYT|DATS\s*24)\b/.test(u)) return 'Colruyt / DATS 24';
  if (/\bCORA\b/.test(u)) return 'Cora';
  if (/\bFULLI\b/.test(u)) return 'Fulli';
  if (isHighway || /\bAIRE\s+D[E'’\s]/.test(u) || /\bAUTOROUTE\b/.test(u)) return 'Station Autoroute';
  return city ? `Station ${city}` : 'Station-service';
}

/**
 * Parse `carburants_rupture_temporaire`.
 * @param {unknown} raw
 * @returns {string[]}
 */
export function parseShortages(raw) {
  if (!raw) return [];
  const tokens = String(raw).split(/[;,]/);
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i].trim().toUpperCase();
    if (!t) continue;
    if (t === 'GAZOLE') out.push('GAZOLE');
    else if (t === 'E10' || t === 'SP95-E10') out.push('E10');
    else if (t === 'SP98') out.push('SP98');
    else if (t === 'SP95') out.push('SP95');
    else if (t === 'E85') out.push('E85');
    else if (t === 'GPLC' || t === 'GPL') out.push('GPLC');
  }
  return out;
}

/**
 * Normalise l'export brut `data.economie.gouv.fr` en objets stations compacts.
 * @param {any[]} records
 * @param {Map<number, { brand: string, lat: number | null, lon: number | null }>} brandMap
 */
export function normalizeGouvRecords(records, brandMap) {
  const byId = new Map();
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec || !validPoint(rec.geom)) continue;
    const id = Number(rec.id);
    if (!Number.isSafeInteger(id) || id < 1) continue;
    let lat = Number(rec.geom.lat);
    let lon = Number(rec.geom.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (Math.abs(lat) < 0.1 && Math.abs(lon) < 0.1)) continue;

    const osm = brandMap.get(id);
    if (osm && osm.lat !== null && osm.lon !== null) {
      if (Math.abs(osm.lat - lat) < 0.015 && Math.abs(osm.lon - lon) < 0.020) {
        lat = osm.lat;
        lon = osm.lon;
      }
    }

    /** @type {Record<string, { price: number, ts: number }>} */
    const prices = {};
    let countPrices = 0;
    /**
     * @param {string} key
     * @param {unknown} pVal
     * @param {unknown} maj
     */
    const add = (key, pVal, maj) => {
      const p = typeof pVal === 'number' ? pVal : (pVal !== null && pVal !== undefined ? Number(pVal) : NaN);
      if (Number.isFinite(p) && p >= 0.30 && p <= 5.0) {
        const ts = typeof maj === 'string' && maj ? (Date.parse(maj) || 0) : 0;
        prices[key] = { price: p, ts };
        countPrices++;
      }
    };
    add('GAZOLE', rec.gazole_prix, rec.gazole_maj);
    add('E10', rec.e10_prix, rec.e10_maj);
    add('SP98', rec.sp98_prix, rec.sp98_maj);
    add('SP95', rec.sp95_prix, rec.sp95_maj);
    add('E85', rec.e85_prix, rec.e85_maj);
    add('GPLC', rec.gplc_prix, rec.gplc_maj);

    const shortages = parseShortages(rec.carburants_rupture_temporaire);
    if (countPrices === 0 && !shortages.length) continue;

    const isHighway = String(rec.pop || '').toUpperCase() === 'A';
    const rawServices = Array.isArray(rec.services_service) ? rec.services_service : [];
    const servicesMask = encodeServicesMask(rawServices);
    const parsedHours = parseCompactHours(rec.horaires);
    const is24h =
      parsedHours.auto24 ||
      String(rec.horaires_automate_24_24 || '').toLowerCase() === 'oui' ||
      (servicesMask & (1 << 1)) !== 0;

    const address = String(rec.adresse || '').trim();
    const city = String(rec.ville || '').trim();
    const cp = String(rec.cp || '').trim();

    const previous = byId.get(id);
    const latest = entries => Math.max(0, ...Object.values(entries).map(e => e.ts));
    const preferPrevious = previous && latest(previous.prices) > latest(prices);
    if (previous) {
      for (const [fuel, entry] of Object.entries(previous.prices)) {
        if (!prices[fuel] || prices[fuel].ts < entry.ts) prices[fuel] = entry;
      }
    }
    byId.set(id, preferPrevious ? { ...previous, prices } : {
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
      shortages,
      servicesMask,
      hours: parsedHours.days
    });
  }
  return [...byId.values()];
}
