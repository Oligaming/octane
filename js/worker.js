// @ts-check
// === Web Worker Dédié : Téléchargement, Parsing 7-10 Mo, Bitmask, Horaires & IndexedDB (O2 + B5) ===

import { parseBrandTsv, normalizeGouvRecords } from './normalizer.js';
import { computeNationalStats } from './engine.js';

const ECONOMIE_EXPORT_URL =
  'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json' +
  '?select=id,cp,pop,adresse,ville,geom,gazole_prix,gazole_maj,e10_prix,e10_maj,sp98_prix,sp98_maj,sp95_prix,sp95_maj,e85_prix,e85_maj,gplc_prix,gplc_maj,carburants_rupture_temporaire,horaires_automate_24_24,horaires,services_service';

const BRANDS_TSV_URL = new URL('../data/station_brands.tsv', import.meta.url).href;

const IDB_NAME = 'octane_pwa_db';
const IDB_STORE = 'cache';
const IDB_KEY = 'stations_v2';

/** @type {Map<number, { brand: string, lat: number | null, lon: number | null }> | null} */
let brandMapCache = null;
/** @type {Promise<IDBDatabase> | null} */
let dbPromise = null;

/**
 * Exécute un `fetch` dont le timeout couvre AUSSI la lecture complète du corps (fix B5).
 * @template T
 * @param {string} url
 * @param {(resp: Response) => Promise<T>} bodyReader
 * @param {number} timeoutMs
 * @returns {Promise<T>}
 */
async function fetchBodyWithTimeout(url, bodyReader, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { Accept: 'application/json, text/plain, */*' },
      signal: ctrl.signal
    });
    if (!resp.ok) {
      throw new Error(`Erreur serveur HTTP ${resp.status} (prix-carburants.gouv.fr)`);
    }
    return await bodyReader(resp);
  } catch (err) {
    // @ts-ignore
    if (err?.name === 'AbortError') {
      throw new Error('Délai de téléchargement dépassé (réseau lent ou instable).');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureBrandMap() {
  if (brandMapCache) return brandMapCache;
  try {
    const txt = await fetchBodyWithTimeout(BRANDS_TSV_URL, (r) => r.text(), 10000);
    brandMapCache = parseBrandTsv(txt);
  } catch (_) {
    brandMapCache = new Map();
  }
  return brandMapCache;
}

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      return reject(new Error('No IndexedDB'));
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

async function loadFromIdb() {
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

/** @param {any} payload */
async function saveToIdb(payload) {
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(payload, IDB_KEY);
      tx.oncomplete = () => resolve(undefined);
      tx.onerror = () => resolve(undefined);
    });
  } catch (_) { /* ignore quota */ }
}

self.addEventListener('message', async (event) => {
  const { id, type } = event.data || {};
  try {
    if (type === 'LOAD_CACHE') {
      const cached = await loadFromIdb();
      if (cached && Array.isArray(cached.stations) && cached.stations.length) {
        const nationalStats = computeNationalStats(cached.stations);
        self.postMessage({ id, ok: true, payload: { ...cached, nationalStats } });
      } else {
        self.postMessage({ id, ok: true, payload: null });
      }
      return;
    }

    if (type === 'SYNC_LIVE') {
      const [brandMap, records] = await Promise.all([
        ensureBrandMap(),
        fetchBodyWithTimeout(ECONOMIE_EXPORT_URL, (r) => r.json(), 28000)
      ]);
      if (!Array.isArray(records)) {
        throw new Error('Format de données inattendu sur data.economie.gouv.fr.');
      }
      const stations = normalizeGouvRecords(records, brandMap);
      const nationalStats = computeNationalStats(stations);
      const payload = {
        stations,
        nationalStats,
        meta: {
          lastSyncMs: Date.now(),
          stationCount: stations.length,
          source: 'prix-carburants.gouv.fr (Flux instantané v2)'
        }
      };
      // Persistance asynchrone dans IndexedDB depuis le Worker
      saveToIdb(payload);
      self.postMessage({ id, ok: true, payload });
      return;
    }

    self.postMessage({ id, ok: false, error: `Commande worker inconnue : ${type}` });
  } catch (err) {
    // @ts-ignore
    const message = err?.message || 'Impossible de joindre prix-carburants.gouv.fr.';
    self.postMessage({ id, ok: false, error: message });
  }
});
