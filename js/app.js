// @ts-check
// === Orchestrateur Principal — OCTANE PWA ===

import { fuelChange } from './config.js';
import { initLibrary, refreshLibrary } from './views/library.js';
import { FUEL_TYPES, Formatters, computeNationalStats } from './engine.js';
import {
  loadCachedStations,
  fetchLiveStationsFromGouv,
  fetchNationalPriceTrends,
  reverseGeocode
} from './api.js';
import {
  state,
  setStationsDataset, checkAlerts, setCenter,
  applyTheme,
  updateSettings,
  recomputeNearby,
  recomputeRoute
} from './state.js';
import { $, esc, showToast, renderEuBadge, preserveChipRowScroll, setListContent, setupChoiceKeys } from './ui.js';
import { initAroundView, renderAroundTab, clearAroundInput } from './views/around.js';
import { initRouteView, renderRouteTab, syncRouteInputValues, invalidateRoute } from './views/route.js';
import { initMapView, renderMapTab } from './views/map.js';
import { initVehicleView, renderVehicleTab } from './views/vehicle.js';
import { initDetailSheet, renderDetailSheet, closeDetailSheet } from './views/sheet.js';

// === En-tête & Ruban Motorisation (ARIA tablist + échange intelligent carburant secondaire) ===
export function renderStatusTextOnly() {
  const txt = $('syncStatusText');
  if (!txt) return;
  if (state.isSyncing) {
    txt.textContent = 'Synchronisation prix-carburants.gouv.fr…';
  } else if (state.syncError) {
    txt.textContent = state.syncMeta ? 'Cache · ' + Formatters.freshness(state.syncMeta.lastSyncMs) : 'Prix indisponibles';
  } else if (state.syncMeta) {
    txt.textContent = `${state.stations.length} stations • Maj ${Formatters.freshness(state.syncMeta.lastSyncMs).toLowerCase()}`;
  } else {
    txt.textContent = state.initialLoadPending ? 'Chargement des prix…' : 'Prix indisponibles';
  }
}

export function renderHeader() {
  const dot = $('liveDot');
  const icon = $('refreshIcon');
  if (dot) dot.classList.toggle('syncing', state.isSyncing);
  if (icon) icon.classList.toggle('spin', state.isSyncing);
  dot?.classList.toggle('offline', Boolean(state.syncError));
  refreshLibrary();
  renderStatusTextOnly();

  const banner = $('syncBanner');
  const bannerTxt = $('syncBannerText');
  const bannerAct = $('btnBannerAction');
  if (banner && bannerTxt) {
    if (state.bannerDismissed) {
      banner.classList.add('hidden');
    } else if (state.swUpdateReg?.waiting) {
      bannerTxt.textContent = 'Mise à jour disponible. Le rechargement effacera le trajet en cours.';
      if (bannerAct) {
        bannerAct.textContent = 'Mettre à jour';
        bannerAct.classList.remove('hidden');
      }
      banner.classList.remove('hidden');
    } else if (state.syncError || state.storageError || state.syncMeta?.cacheFailed) {
      bannerTxt.textContent = state.syncError || (state.storageError ? 'Stockage indisponible. Réglages temporaires.' : 'Impossible de sauvegarder les nouveaux prix hors ligne.');
      if (bannerAct) bannerAct.classList.add('hidden');
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  const ribbon = $('fuelRibbon');
  if (!ribbon) return;
  ribbon.classList.toggle('hidden', state.tab === 'vehicle');
  if (state.tab !== 'vehicle') {
    preserveChipRowScroll(ribbon.parentElement || ribbon, () => {
      setListContent(ribbon, FUEL_TYPES.map((f) => {
        const sel = state.settings.primaryFuel === f.id;
        const sec = state.settings.secondaryFuel === f.id;
        const avg = state.nationalStats[f.id]?.avg;
        const style = sel ? `border-color:${f.color};background:${f.color}24` : (sec ? `border-color:${f.color}88` : '');
        return `
          <button type="button" role="tab" aria-selected="${sel}" class="fuel-pill ${sel ? 'selected' : ''}" data-fuel="${f.id}" style="${style}">
            ${renderEuBadge(f)}
            <div style="text-align:left">
              <div class="fuel-pill-name">${esc(f.shortLabel)}${sec && !sel ? ` <small style="color:${f.color}">2e</small>` : ''}</div>
              ${avg ? `<div class="fuel-pill-avg">Moy. ${Formatters.pricePerLiter(avg)}</div>` : ''}
            </div>
          </button>`;
      }).join(''));
    });
  }
}

/**
 * @param {boolean} [forceMapFit]
 */
export function renderActiveTab(forceMapFit = false) {
  if (state.tab === 'around') renderAroundTab();
  else if (state.tab === 'route') renderRouteTab();
  else if (state.tab === 'map') renderMapTab(forceMapFit);
  else if (state.tab === 'vehicle') renderVehicleTab();
}

function refreshAllViews(keepSheet = false) {
  renderHeader();
  renderActiveTab(false);
  if (state.detailStation && !keepSheet) renderDetailSheet();
  if (!state.detailStation && document.body.classList.contains('modal-open')) {
    closeDetailSheet();
    showToast('Cette station ne figure plus dans le relevé.');
  }
}

/**
 * @param {string} tab
 */
export function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.nav-item').forEach((b) => {
    const isAct = /** @type {HTMLElement} */ (b).dataset.tab === tab;
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-selected', String(isAct));
  });
  document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
  renderHeader();
  renderActiveTab(true);
}

let retryAt = 0;
let retryDelay = 60000;
let syncId = 0;
let lastCheck = 0;
let trendCheck = 0;
async function refreshTrends() {
  if (Date.now() - trendCheck < 600000) return;
  trendCheck = Date.now();
  try {
    const trends = await fetchNationalPriceTrends();
    state.priceTrends = trends;
  } catch {
    if (Date.now() - (state.priceTrends?.fetchedAt || 0) >= 4 * 3600000) state.priceTrends = null;
  }
  if (state.tab === 'vehicle') renderVehicleTab();
}

function applyDataset(payload, fromCache = false) {
  setStationsDataset(payload.stations, payload.nationalStats, payload.meta);
  state.initialLoadPending = false;
  // Une ancienne copie locale ne doit pas réintroduire une rupture déjà résolue.
  const events = fromCache ? [] : checkAlerts();
  recomputeNearby();
  recomputeRoute();
  if (events.length) showToast(events.length === 1
    ? (events[0].restocked ? 'Retour en stock · ' : 'Prix en baisse · ') + events[0].name
    : events.length + ' nouvelles alertes');
  return events.length;
}

// === Synchronisation Temps Réel (Web Worker O2) ===
/**
 * @param {boolean} [force]
 */
export async function syncLiveStations(force = false) {
  if (state.isSyncing) return;
  if (!force && retryAt > Date.now()) return;
  if (!force && navigator.onLine === false) {
    state.initialLoadPending = false;
    state.syncError = 'Hors connexion.' + (state.stations.length ? ' Dernier relevé conservé.' : '');
    refreshAllViews();
    return;
  }
  if (!force && !state.syncError && state.syncMeta && state.stations.length > 0 && (Date.now() - state.syncMeta.lastSyncMs) < 5 * 60000) {
    return;
  }
  syncId++;
  state.isSyncing = true;
  state.bannerDismissed = false;
  renderHeader();
  if (state.stations.length === 0) renderActiveTab(false);

  try {
    const payload = await fetchLiveStationsFromGouv();
    if (!payload?.stations?.length) throw new Error('Données indisponibles.');
    retryAt = 0;
    retryDelay = 60000;
    state.syncError = null;
    const alertCount = applyDataset(payload);
    if (force && !alertCount) showToast(payload.stations.length + ' stations actualisées');
  } catch (err) {
    state.initialLoadPending = false;
    state.syncError = (navigator.onLine === false ? 'Hors connexion.' : err.message || 'Échec de la synchronisation.')
      + (state.stations.length ? ' Dernier relevé conservé.' : '');
    retryAt = Date.now() + retryDelay;
    retryDelay = Math.min(15 * 60000, retryDelay * 2);
  } finally {
    state.isSyncing = false;
    refreshAllViews();
  }
}

// === Géolocalisation Instantanée + Reverse Geocode Asynchrone (Fix B20) ===
/**
 * @param {'around' | 'origin'} target
 */
export function requestGps(target) {
  if (!navigator.geolocation) {
    showToast('Géolocalisation non supportée sur ce navigateur.');
    return;
  }
  if (state.locatingGpsTarget) return;

  if (target === 'origin') invalidateRoute();
  const request = ++state.locationSeq;
  state.locatingGpsTarget = target;
  renderActiveTab(false);

  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      if (state.locationSeq !== request) return;
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      state.locatingGpsTarget = null;

      // Applique immédiatement les coordonnées sans attendre le géocodage inverse (fix B20)
      if (target === 'around') {
        setCenter({lat, lon}, 'Ma position GPS', 'Ma position GPS', true);
        clearAroundInput();
      } else {
        state.originPoint = { lat, lon };
        state.originText = 'Ma position GPS';
        state.routeError = null;
        if (state.activeRoute) state.routeInputsDirty = true;
        syncRouteInputValues();
      }
      renderActiveTab(false);

      const revision = state.locationSeq;
      const city = await reverseGeocode(lat, lon);
      const p = target === 'around' ? state.center : state.originPoint;
      if (revision !== state.locationSeq || p?.lat !== lat || p?.lon !== lon) return;
      if (city && target === 'around') {
        state.centerLabel = state.centerAddress = city;
        renderActiveTab(false);
      } else if (city && target === 'origin') {
        state.originText = city;
        syncRouteInputValues();
      }
      showToast(city ? 'Position détectée · ' + city : 'Position GPS appliquée');
    },
    (err) => {
      if (state.locationSeq !== request) return;
      state.locatingGpsTarget = null;
      renderActiveTab(false);
      if (err.code === 1) {
        showToast('Autorisez l’accès à la position GPS dans votre navigateur.');
      } else if (err.code === 3) {
        showToast('Délai GPS dépassé. Réessayez à ciel ouvert ou saisissez une ville.');
      } else {
        showToast('Position GPS momentanément indisponible.');
      }
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 180000 }
  );
}

// === Bootstrap, Auto-Refresh, Erreurs Globales & SW ===
async function bootstrap() {
  applyTheme();

  // Filet de sécurité global erreurs non interceptées
  window.addEventListener('error', (ev) => {
    console.error('[Octane]', ev.error || ev.message);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    console.error('[Octane Promise]', ev.reason);
  });

  // Initialisation des sous-vues modulaires
  initLibrary(refreshAllViews);
  setupChoiceKeys();
  initAroundView({ requestGps, syncLiveStations, onGlobalRefresh: refreshAllViews });
  initRouteView({ requestGps, switchTab, onGlobalRefresh: refreshAllViews });
  initMapView({ onAreaSearched: () => { clearAroundInput(); if (state.tab !== 'map') renderAroundTab(); } });
  initVehicleView({ onGlobalRefresh: refreshAllViews });
  initDetailSheet({ switchTab, onStateChanged: refreshAllViews });

  // Délégation unique sur le ruban carburant (échange primary/secondary si on clique le 2e carburant)
  const ribbon = $('fuelRibbon');
  if (ribbon) {
    ribbon.addEventListener('click', (e) => {
      const btn = /** @type {HTMLElement | null} */ (e.target)?.closest('[data-fuel]');
      if (!btn) return;
      const fuelId = btn.getAttribute('data-fuel');
      if (!fuelId || fuelId === state.settings.primaryFuel) return;
      updateSettings(fuelChange(state.settings, fuelId), refreshAllViews);
    });
  }

  document.querySelectorAll('.nav-item').forEach((btn) => {
    /** @type {HTMLElement} */ (btn).onclick = () => {
      const t = /** @type {HTMLElement} */ (btn).dataset.tab;
      if (t) switchTab(t);
    };
  });

  const btnRefresh = $('btnRefresh');
  if (btnRefresh) btnRefresh.onclick = () => syncLiveStations(true);

  const btnCloseBanner = $('btnCloseBanner');
  if (btnCloseBanner) {
    btnCloseBanner.onclick = () => {
      state.bannerDismissed = true;
      renderHeader();
    };
  }

  let updateRequested = false;
  const btnBannerAct = $('btnBannerAction');
  if (btnBannerAct) {
    btnBannerAct.onclick = () => {
      if (state.swUpdateReg?.waiting) {
        updateRequested = true;
        state.swUpdateReg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    };
  }

  const btnMapRecenter = $('btnMapRecenter');
  if (btnMapRecenter) {
    btnMapRecenter.onclick = () => {
      state.mapFocusedStation = null;
      renderMapTab(true);
    };
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('btnInstallPwa')?.classList.remove('hidden');
  });

  const btnInstall = $('btnInstallPwa');
  if (btnInstall) {
    btnInstall.onclick = async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      btnInstall.classList.add('hidden');
    };
  }

  // Enregistrement Service Worker sans cache HTTP sur sw.js + rechargement atomique à l'activation
  /** @type {ServiceWorkerRegistration | null} */
  let swRegistration = null;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
      swRegistration = reg;
      const offer = () => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          state.swUpdateReg = reg;
          state.bannerDismissed = false;
          renderHeader();
        }
      };
      const watch = () => reg.installing?.addEventListener('statechange', offer);
      offer();
      watch();
      reg.addEventListener('updatefound', watch);
    }).catch(() => { state.storageError = true; renderHeader(); });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updateRequested) window.location.reload();
      else { state.swUpdateReg = null; renderHeader(); }
    });
  }

  function tick() {
    if (document.visibilityState !== 'visible') return;
    renderStatusTextOnly();
    if (Math.floor(Date.now() / 60000) !== lastCheck) {
      lastCheck = Math.floor(Date.now() / 60000);
      state.nationalStats = computeNationalStats(state.stations);
      recomputeNearby();
      recomputeRoute('ifChanged');
      refreshAllViews();
    }
    refreshTrends();
    if (!state.syncMeta || state.syncError || Date.now() - state.syncMeta.lastSyncMs >= 600000) syncLiveStations();
  }
  const clock = () => setTimeout(() => { tick(); clock(); }, 60010 - Date.now() % 60000);
  clock();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      swRegistration?.update().catch(() => {});
      tick();
    }
  });
  window.addEventListener('online', () => { retryAt = 0; tick(); });
  window.addEventListener('offline', () => {
    state.syncError = 'Hors connexion.' + (state.stations.length ? ' Derniers prix conservés.' : '');
    state.bannerDismissed = false;
    refreshAllViews();
  });

  renderHeader();
  renderActiveTab(false);

  // 1. Chargement instantané du cache IndexedDB via le Worker (< 40 ms)
  const cached = await loadCachedStations();
  if (navigator.onLine === false) state.syncError = 'Hors connexion.';
  if (!syncId && cached?.stations?.length) {
    applyDataset(cached, true);
    refreshAllViews();
  }
  refreshTrends();
  await syncLiveStations(false);
}

bootstrap();
