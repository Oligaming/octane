// @ts-check
// === Orchestrateur Principal — OCTANE PWA ===

import { FUEL_TYPES, Formatters } from './engine.js';
import {
  loadCachedStations,
  fetchLiveStationsFromGouv,
  fetchNationalPriceTrends,
  reverseGeocode
} from './api.js';
import {
  state,
  setStationsDataset,
  applyTheme,
  updateSettings,
  recomputeNearby,
  recomputeRoute
} from './state.js';
import { $, esc, showToast, renderEuBadge, preserveChipRowScroll } from './ui.js';
import { initAroundView, renderAroundTab } from './views/around.js';
import { initRouteView, renderRouteTab, syncRouteInputValues } from './views/route.js';
import { initMapView, renderMapTab } from './views/map.js';
import { initVehicleView, renderVehicleTab } from './views/vehicle.js';
import { initDetailSheet, renderDetailSheet } from './views/sheet.js';

// === En-tête & Ruban Motorisation (ARIA tablist + échange intelligent carburant secondaire) ===
export function renderStatusTextOnly() {
  const txt = $('syncStatusText');
  if (!txt) return;
  if (state.isSyncing) {
    txt.textContent = 'Synchronisation prix-carburants.gouv.fr…';
  } else if (state.syncMeta) {
    txt.textContent = `${state.stations.length} stations • Maj ${Formatters.freshness(state.syncMeta.lastSyncMs).toLowerCase()}`;
  } else {
    txt.textContent = 'Prix officiels en direct';
  }
}

export function renderHeader() {
  const dot = $('liveDot');
  const icon = $('refreshIcon');
  if (dot) dot.classList.toggle('syncing', state.isSyncing);
  if (icon) icon.classList.toggle('spin', state.isSyncing);
  renderStatusTextOnly();

  const banner = $('syncBanner');
  const bannerTxt = $('syncBannerText');
  const bannerAct = $('btnBannerAction');
  if (banner && bannerTxt) {
    if (state.swUpdateReg?.waiting) {
      bannerTxt.textContent = 'Une nouvelle version d’Octane est prête.';
      if (bannerAct) {
        bannerAct.textContent = 'Mettre à jour';
        bannerAct.classList.remove('hidden');
      }
      banner.classList.remove('hidden');
    } else if (state.syncError) {
      bannerTxt.textContent = state.syncError;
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
      ribbon.innerHTML = FUEL_TYPES.map((f) => {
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
      }).join('');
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

function refreshAllViews() {
  renderHeader();
  renderActiveTab(false);
  if (state.detailStation) renderDetailSheet();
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

// === Synchronisation Temps Réel (Web Worker O2) ===
/**
 * @param {boolean} [force]
 */
export async function syncLiveStations(force = false) {
  if (state.isSyncing) return;
  if (!force && state.syncMeta && state.stations.length > 0 && (Date.now() - state.syncMeta.lastSyncMs) < 5 * 60000) {
    return;
  }
  state.isSyncing = true;
  state.syncError = null;
  renderHeader();
  if (state.stations.length === 0) renderActiveTab(false);

  try {
    const payload = await fetchLiveStationsFromGouv();
    setStationsDataset(payload.stations, payload.nationalStats, payload.meta);
    state.initialLoadPending = false;
    recomputeNearby();
    recomputeRoute();
    if (force) showToast(`${payload.stations.length} stations mises à jour en direct`);
  } catch (err) {
    state.initialLoadPending = false;
    state.syncError = state.stations.length
      ? 'Hors-ligne : affichage du cache local prix-carburants.gouv.fr.'
      // @ts-ignore
      : (err?.message || 'Impossible de joindre prix-carburants.gouv.fr.');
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

  state.locatingGpsTarget = target;
  renderActiveTab(false);

  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      state.locatingGpsTarget = null;

      // Applique immédiatement les coordonnées sans attendre le géocodage inverse (fix B20)
      if (target === 'around') {
        state.center = { lat, lon };
        state.centerLabel = 'Ma position GPS';
        state.usingGps = true;
        state.nearbyDisplayLimit = 40;
        recomputeNearby();
      } else {
        state.originPoint = { lat, lon };
        state.originText = 'Ma position GPS';
        state.routeError = null;
        if (state.activeRoute) state.routeInputsDirty = true;
        syncRouteInputValues();
      }
      renderActiveTab(false);

      const city = await reverseGeocode(lat, lon);
      if (city) {
        if (target === 'around' && state.usingGps && Math.abs(state.center.lat - lat) < 1e-5) {
          state.centerLabel = city;
          renderActiveTab(false);
        } else if (target === 'origin' && state.originPoint && Math.abs(state.originPoint.lat - lat) < 1e-5) {
          state.originText = city;
          syncRouteInputValues();
        }
        showToast(`Position détectée : ${city}`);
      } else {
        showToast('Position GPS appliquée');
      }
    },
    (err) => {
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

// === Bootstrap, Auto-Refresh (A9), Système Thème (B19), Erreurs Globales & SW ===
async function bootstrap() {
  applyTheme();

  // Suivi automatique du thème système iOS/Android/Desktop (fix B19)
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  mql.addEventListener('change', () => {
    if (state.settings.theme === 'system') {
      applyTheme();
      if (state.tab === 'map') renderMapTab(false);
    }
  });

  // Filet de sécurité global erreurs non interceptées (3.4)
  window.addEventListener('error', (ev) => {
    console.error('[Octane]', ev.error || ev.message);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    console.error('[Octane Promise]', ev.reason);
  });

  // Initialisation des sous-vues modulaires
  initAroundView({ requestGps, syncLiveStations, onGlobalRefresh: refreshAllViews });
  initRouteView({ requestGps, switchTab, onGlobalRefresh: refreshAllViews });
  initMapView({ onAreaSearched: () => { if (state.tab !== 'map') renderAroundTab(); } });
  initVehicleView({ syncLiveStations, onGlobalRefresh: refreshAllViews });
  initDetailSheet({ switchTab, onStateChanged: refreshAllViews });

  // Délégation unique sur le ruban carburant (échange primary/secondary si on clique le 2e carburant)
  const ribbon = $('fuelRibbon');
  if (ribbon) {
    ribbon.addEventListener('click', (e) => {
      const btn = /** @type {HTMLElement | null} */ (e.target)?.closest('[data-fuel]');
      if (!btn) return;
      const fuelId = btn.getAttribute('data-fuel');
      if (!fuelId || fuelId === state.settings.primaryFuel) return;
      const nextSecondary = state.settings.secondaryFuel === fuelId
        ? state.settings.primaryFuel
        : state.settings.secondaryFuel;
      updateSettings({ primaryFuel: fuelId, secondaryFuel: nextSecondary }, refreshAllViews);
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
      state.syncError = null;
      state.swUpdateReg = null;
      renderHeader();
    };
  }

  const btnBannerAct = $('btnBannerAction');
  if (btnBannerAct) {
    btnBannerAct.onclick = () => {
      if (state.swUpdateReg?.waiting) {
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

  // Enregistrement Service Worker avec notification douce de mise à jour (O18)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      if (reg.waiting) {
        state.swUpdateReg = reg;
        renderHeader();
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            state.swUpdateReg = reg;
            renderHeader();
          }
        });
      });
    }).catch(() => {});

    let refreshingSw = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshingSw) return;
      refreshingSw = true;
      window.location.reload();
    });
  }

  // A9 + B22 : Rafraîchissement périodique du libellé "Maj il y a X min" + auto-sync au retour dans l'app
  setInterval(() => {
    renderStatusTextOnly();
    if (document.visibilityState === 'visible' && state.syncMeta && (Date.now() - state.syncMeta.lastSyncMs) >= 10 * 60000) {
      syncLiveStations(false);
    }
  }, 60000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      renderStatusTextOnly();
      if (!state.syncMeta || (Date.now() - state.syncMeta.lastSyncMs) >= 10 * 60000) {
        syncLiveStations(false);
      }
    }
  });

  window.addEventListener('online', () => {
    syncLiveStations(false);
  });

  renderHeader();
  renderActiveTab(false);

  // 1. Chargement instantané du cache IndexedDB via le Worker (< 40 ms)
  const cached = await loadCachedStations();
  if (cached && Array.isArray(cached.stations) && cached.stations.length) {
    setStationsDataset(cached.stations, cached.nationalStats, cached.meta);
    state.initialLoadPending = false;
    recomputeNearby();
    recomputeRoute();
    refreshAllViews();
  }

  // 2. Synchronisation en direct + tendances historiques 7/30j en parallèle (non bloquant)
  fetchNationalPriceTrends(false).then((trends) => {
    if (trends) {
      state.priceTrends = trends;
      if (state.tab === 'vehicle') renderVehicleTab();
    }
  }).catch(() => {});

  await syncLiveStations(false);
}

bootstrap();
