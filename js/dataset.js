import { parseBrandTsv, normalizeGouvRecords } from './normalizer.js';
import { computeNationalStats } from './engine.js';
import { FUEL_EXPORT } from './config.js';

let brands;
async function read(url, timeout, format) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    // Réutilise les validateurs HTTP de l’export lorsqu’ils sont disponibles.
    const response = await fetch(url, { signal: ctrl.signal, cache: 'no-cache' });
    if (!response.ok) throw new Error('Erreur du serveur de prix (HTTP ' + response.status + ').');
    if (format === 'text') return await response.text();
    // Le nombre d’octets après décompression reste mesurable même sans en-tête Content-Length.
    const data = await response.arrayBuffer();
    return { records: JSON.parse(new TextDecoder().decode(data)), decodedBytes: data.byteLength };
  } catch (error) {
    if (ctrl.signal.aborted) throw new Error('Le téléchargement des prix a pris trop de temps.');
    if (error instanceof SyntaxError) throw new Error('Flux de prix illisible.');
    if (error instanceof TypeError) throw new Error('Connexion au serveur de prix impossible.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function buildDataset(records, directory = new Map()) {
  if (!Array.isArray(records)) throw new Error('Format du flux de prix invalide.');
  const stations = normalizeGouvRecords(records, directory);
  if (!stations.some(st => Object.keys(st.prices).length)) throw new Error('Flux de prix vide ou invalide.');
  return { stations, nationalStats: computeNationalStats(stations),
    meta: { lastSyncMs: Date.now(), stationCount: stations.length, source: 'prix-carburants.gouv.fr' } };
}

export async function fetchDataset() {
  const start = performance.now();
  const [{ records, decodedBytes }, directory] = await Promise.all([
    read(FUEL_EXPORT, 28000, 'json'),
    brands || read(new URL('../data/station_brands.tsv', import.meta.url), 10000, 'text')
      .then(text => (brands = parseBrandTsv(text))).catch(() => new Map())
  ]);
  const dataset = buildDataset(records, directory);
  dataset.meta.decodedBytes = decodedBytes;
  dataset.meta.durationMs = Math.round(performance.now() - start);
  return dataset;
}
