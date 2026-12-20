// @ts-check
// === Web Worker Dédié : Téléchargement, Parsing 7-10 Mo, Bitmask, Horaires & IndexedDB (O2 + B5) ===

import { fetchDataset } from './dataset.js';
import { computeNationalStats } from './engine.js';

const IDB_NAME = 'octane_pwa_db';
const IDB_STORE = 'cache';
const IDB_KEY = 'stations_v2';

/** @type {Promise<IDBDatabase> | null} */
let dbPromise = null;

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
    return await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(payload, IDB_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onabort = tx.onerror = () => resolve(false);
    });
  } catch { return false; }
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
      const payload = await fetchDataset();
      // Une base bloquée ne doit pas rendre les prix du réseau indisponibles.
      const saved = await Promise.race([saveToIdb(payload), new Promise(resolve => setTimeout(() => resolve(false), 1800))]);
      payload.meta.cacheFailed = !saved;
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
