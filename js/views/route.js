// @ts-check
// === Onglet 2 : TRAJET (Icônes Icons.Rounded.* identiques à l'app Kotlin + Détours Réels IGN) ===

import {
  FUEL_BY_ID,
  PRESET_ROUTES,
  Formatters,
  preparePolyline,
  pickCandidatesForRealDetour,
  getAvailablePrice
} from '../engine.js';
import { getParisDayAndMinutes } from '../hours.js';
import {
  searchAddresses,
  computeRoadRoute,
  verifyRealRouteDetours,
  openRouteViaStation,
  gpsActionLabel
} from '../api.js';
import { LIMITS } from '../config.js';
import { openPlaces, renameSavedRoute } from './library.js';
import { exclusionText, freshnessNote, setListContent, invalidateList } from '../ui.js';
import { state, updateSettings, recomputeRoute, toggleFavorite, onRouteCandidatesChanged } from '../state.js';
import { attachAddressAutocomplete } from '../autocomplete.js';
import { openDetailSheet } from './sheet.js';
import { icon } from '../icons.js';
import {
  $,
  esc,
  showToast,
  renderTotem,
  renderBrandMonogram,
  stationSubtitle,
  renderFreshnessAlertPill,
  renderOpenStatusPill,
  preserveChipRowScroll,
  bindDelegatedStationActions
} from '../ui.js';

export function routeKey(r) {
  return [r.origin.lat, r.origin.lon, r.destination.lat, r.destination.lon,
    Boolean(r.avoidHighways || r.avoidHighwaysIgnored)].join('/');
}

export function invalidateRoute() {
  routeCalcSeq++;
  activeRouteAbort?.abort();
  activeRouteAbort = null;
  clearTimeout(verifyTimer);
  verificationSeq++;
  state.locationSeq++;
  state.locatingGpsTarget = null;
  state.routeInputsDirty = Boolean(state.activeRoute || state.routeInputsDirty || state.computingRoute);
  state.activeRoute = state.activeSampled = state.routeOptimization = null;
  state.mapFocusedStation = null;
  state.mapRouteMode = false;
  state.routeError = null;
  state.computingRoute = state.verifyingRealDetours = false;
  state.realDetoursMap.clear();
}

function edited() {
  invalidateRoute();
  renderRouteTab();
}


/** @type {ReturnType<typeof attachAddressAutocomplete> | null} */
let originAutocomplete = null;
/** @type {ReturnType<typeof attachAddressAutocomplete> | null} */
let destAutocomplete = null;

/** @type {((target: 'around' | 'origin') => void) | null} */
let requestGpsFn = null;
/** @type {((tab: string) => void) | null} */
let switchTabFn = null;
/** @type {(() => void) | null} */
let onGlobalRefreshFn = null;

let routeCalcSeq = 0;
/** @type {AbortController | null} */
let activeRouteAbort = null;

/**
 * @param {{
 *   requestGps: (target: 'around' | 'origin') => void,
 *   switchTab: (tab: string) => void,
 *   onGlobalRefresh: () => void
 * }} deps
 */
export function initRouteView(deps) {
  onRouteCandidatesChanged(scheduleVerification);
  requestGpsFn = deps.requestGps;
  switchTabFn = deps.switchTab;
  onGlobalRefreshFn = deps.onGlobalRefresh;
}

export function syncRouteInputValues() {
  originAutocomplete?.setValue(state.originText);
  destAutocomplete?.setValue(state.destText);
}

function ensureRouteShellMounted() {
  const root = $('view-route');
  if (!root || root.dataset.mounted === '1') return root;
  root.dataset.mounted = '1';

  root.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <div style="display:flex;align-items:center;gap:10px">
          <span style="color:var(--primary);display:inline-flex" aria-hidden="true">${icon('route', 22)}</span>
          <div>
            <div class="section-label" style="margin-bottom:2px">OPTIMISEUR DE TRAJET</div>
            <div id="routeHeaderSub" class="muted">Meilleur prix le long de votre route</div>
          </div>
        </div>
        <button type="button" id="btnSwapRoute" class="icon-btn" style="color:var(--cobalt)" title="Inverser départ et destination" aria-label="Inverser départ et destination">${icon('swapVert', 21)}</button>
      </div>

      <div class="input-wrap">
        <div class="input-box">
          <span style="color:var(--primary);display:inline-flex" aria-hidden="true">${icon('tripOrigin', 19)}</span>
          <input id="routeOriginInput" type="text" enterkeyhint="next" value="${esc(state.originText)}"
            placeholder="Départ (ville, adresse ou GPS)…" autocomplete="off"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-label="Point de départ">
          <button type="button" id="btnClearOrigin" class="input-icon-btn hidden" style="color:var(--muted)" aria-label="Effacer le départ">${icon('clear', 18)}</button>
          <button type="button" id="btnOriginGps" class="input-icon-btn" title="Ma position GPS" aria-label="Utiliser ma position GPS au départ">${icon('myLocation', 20)}</button>
        </div>
        <div id="routeOriginSuggestions" class="suggestions-list hidden"></div>
      </div>

      <div class="input-wrap">
        <div class="input-box">
          <span style="color:var(--primary);display:inline-flex" aria-hidden="true">${icon('flag', 19)}</span>
          <input id="routeDestInput" type="text" enterkeyhint="go" value="${esc(state.destText)}"
            placeholder="Destination (ville ou adresse)…" autocomplete="off"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-label="Destination">
          <button type="button" id="btnClearDest" class="input-icon-btn hidden" style="color:var(--muted)" aria-label="Effacer la destination">${icon('clear', 18)}</button>
        </div>
        <div id="routeDestSuggestions" class="suggestions-list hidden"></div>
      </div>

      <div id="routeControlsBody"></div>
    </div>

    <div id="routeResultsBody"></div>
  `;

  originAutocomplete = attachAddressAutocomplete({
    inputEl: /** @type {HTMLInputElement} */ ($('routeOriginInput')),
    listEl: /** @type {HTMLElement} */ ($('routeOriginSuggestions')),
    clearBtnEl: $('btnClearOrigin'),
    onInputChange: (val) => {
      state.originText = val;
      state.originPoint = null;
      edited();
    },
    onSelect: (s) => {
      state.originText = s.label;
      state.originPoint = { lat: s.lat, lon: s.lon };
      originAutocomplete?.setValue(s.label);
      edited();
    },
    onEnterWithoutSelection: () => {
      if (!state.destText.trim()) $('routeDestInput')?.focus();
      else calculateRouteNow();
    }
  });

  destAutocomplete = attachAddressAutocomplete({
    inputEl: /** @type {HTMLInputElement} */ ($('routeDestInput')),
    listEl: /** @type {HTMLElement} */ ($('routeDestSuggestions')),
    clearBtnEl: $('btnClearDest'),
    onInputChange: (val) => {
      state.destText = val;
      state.destPoint = null;
      edited();
    },
    onSelect: (s) => {
      state.destText = s.label;
      state.destPoint = { lat: s.lat, lon: s.lon };
      destAutocomplete?.setValue(s.label);
      edited();
    },
    onEnterWithoutSelection: () => calculateRouteNow()
  });

  const btnSwap = $('btnSwapRoute');
  if (btnSwap) {
    btnSwap.onclick = () => {
      invalidateRoute();
      [state.originText, state.destText] = [state.destText, state.originText];
      [state.originPoint, state.destPoint] = [state.destPoint, state.originPoint];
      syncRouteInputValues();
      if (state.originText.trim() && state.destText.trim()) {
        calculateRouteNow();
      } else {
        renderRouteTab();
      }
    };
  }

  const btnOriginGps = $('btnOriginGps');
  if (btnOriginGps) btnOriginGps.onclick = () => requestGpsFn?.('origin');

  const controlsBody = /** @type {HTMLElement} */ ($('routeControlsBody'));
  controlsBody.addEventListener('input', (e) => {
    const t = /** @type {HTMLInputElement} */ (e.target);
    if (t.id === 'detourSlider') {
      state.routeMaxDetourKm = Number(t.value);
      const lbl = $('detourValLabel');
      if (lbl) lbl.textContent = `± ${state.routeMaxDetourKm.toFixed(1).replace('.', ',')} km`;
    } else if (t.id === 'extraKm' || t.id === 'extraMinutes') {
      const km = t.id === 'extraKm';
      state[km ? 'routeExtraKm' : 'routeExtraMinutes'] = Number(t.value);
      $(t.id + 'Label').textContent = t.value.replace('.', ',') + (km ? ' km' : ' min');
    } else if (t.id === 'autoSlider') {
      state.routeAutonomyKm = Number(t.value);
      const lbl = $('autoValLabel');
      if (lbl) lbl.textContent = `${state.routeAutonomyKm} km max`;
    }
  });

  controlsBody.addEventListener('change', (e) => {
    const t = /** @type {HTMLInputElement} */ (e.target);
    if (t.type === 'range') {
      recomputeRoute();
      for (const step of controlsBody.querySelectorAll('[data-dstep]')) {
        const active = Number(step.dataset.dstep) === state.routeMaxDetourKm;
        step.classList.toggle('active', active);
        step.setAttribute('aria-pressed', String(active));
      }
      if (t.id === 'autoSlider') $('rAutoToggle').textContent = 'Autonomie ≤ ' + state.routeAutonomyKm + ' km';
      // Les curseurs sont modifiés en place, le prochain rendu doit refléter leur état.
      invalidateList(controlsBody);
      renderRouteResultsOnly();
    }
  });

  controlsBody.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement | null} */ (e.target);
    if (!target) return;

    const delBtn = target.closest('[data-del-saved-route]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.getAttribute('data-del-saved-route');
      const next = state.settings.savedRoutes.filter((r) => r.id !== id);
      updateSettings({ savedRoutes: next }, () => renderRouteTab());
      return;
    }

    const btn = target.closest('button');
    if (!btn) return;

    if (btn.dataset.placeTarget) {
      openPlaces(btn.dataset.placeTarget, place => {
        invalidateRoute();
        const key = btn.dataset.placeTarget;
        state[key + 'Text'] = place.name;
        state[key + 'Point'] = { lat: place.lat, lon: place.lon };
        syncRouteInputValues();
        renderRouteTab();
      });
      return;
    }
    if (btn.id === 'resetRoute') {
      state.routeLimitAutonomy = state.routeOnly24h = state.routeOnlyOpenNow = state.routeAvoidHighwayStations = false;
      state.routeMaxDetourKm = state.settings.defaultMaxDetourKm;
      state.routeExtraKm = state.settings.defaultExtraKm;
      state.routeExtraMinutes = state.settings.defaultExtraMinutes;
      recomputeRoute();
      renderRouteTab();
      return;
    }
    if (btn.dataset.savedRoute) {
      const sr = [...state.settings.savedRoutes, ...PRESET_ROUTES].find((r) => r.id === btn.dataset.savedRoute);
      if (!sr) return;
      if ('avoidHighways' in sr) state.routeAvoidHighwaysItinerary = sr.avoidHighways;
      state.originText = sr.originLabel;
      state.originPoint = { ...sr.origin };
      state.destText = sr.destinationLabel;
      state.destPoint = { ...sr.destination };
      syncRouteInputValues();
      calculateRouteNow();
      return;
    }
    if (btn.dataset.dstep) {
      state.routeMaxDetourKm = Number(btn.dataset.dstep);
      recomputeRoute();
      renderRouteTab();
      return;
    }
    if (btn.id === 'rOpenNow') {
      state.routeOnlyOpenNow = !state.routeOnlyOpenNow;
      recomputeRoute();
      renderRouteTab();
      return;
    }
    if (btn.id === 'rNoHwySt') {
      state.routeAvoidHighwayStations = !state.routeAvoidHighwayStations;
      recomputeRoute();
      renderRouteTab();
      return;
    }
    if (btn.id === 'r24h') {
      state.routeOnly24h = !state.routeOnly24h;
      recomputeRoute();
      renderRouteTab();
      return;
    }
    if (btn.id === 'rNoHwyPath') {
      state.routeAvoidHighwaysItinerary = !state.routeAvoidHighwaysItinerary;
      if (state.activeRoute || (state.originText.trim() && state.destText.trim())) {
        calculateRouteNow();
      } else {
        renderRouteTab();
      }
      return;
    }
    if (btn.id === 'rAutoToggle') {
      state.routeLimitAutonomy = !state.routeLimitAutonomy;
      recomputeRoute();
      renderRouteTab();
      return;
    }
    if (btn.id === 'btnComputeRoute') {
      calculateRouteNow();
    }
  });

  const resultsBody = /** @type {HTMLElement} */ ($('routeResultsBody'));
  bindDelegatedStationActions(resultsBody, {
    onOpenStation: (id) => {
      const st = state.stationById.get(id);
      if (st) openDetailSheet(st);
    },
    onToggleFav: (id) => {
      toggleFavorite(id, () => onGlobalRefreshFn?.());
    },
    onNavigateStation: (id) => {
      const st = state.stationById.get(id);
      if (st && state.activeRoute && state.routeOptimization?.stations.some(it => it.station.id === id)) {
        openRouteViaStation(state.activeRoute, st, state.settings.gpsApp);
      }
    }
  });

  resultsBody.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement | null} */ (e.target)?.closest('button');
    if (!btn) return;

    if (btn.id === 'btnHeroNavVia') {
      e.stopPropagation();
      const win = state.routeOptimization?.bestByNet || state.routeOptimization?.bestByPrice;
      if (win && state.activeRoute) {
        openRouteViaStation(state.activeRoute, win.station, state.settings.gpsApp);
      }
      return;
    }
    if (btn.hasAttribute('data-open-route-map')) {
      e.stopPropagation();
      state.mapRouteMode = true;
      state.mapFocusedStation = null;
      switchTabFn?.('map');
      return;
    }
    if (btn.dataset.renameRoute) {
      const saved = state.settings.savedRoutes.find(r => r.id === btn.dataset.renameRoute);
      if (saved) renameSavedRoute(saved);
      return;
    }
    if (btn.id === 'btnSaveCurrRoute') {
      if (!state.activeRoute) return;
      const r = state.activeRoute;
      const name = `${r.originLabel} → ${r.destinationLabel}`;
      const existing = state.settings.savedRoutes.find((x) => routeKey(x) === routeKey(r));
      if (existing) {
        const next = state.settings.savedRoutes.filter((x) => x.id !== existing.id);
        updateSettings({ savedRoutes: next }, () => renderRouteTab());
        showToast('Trajet retiré des favoris');
      } else {
        const item = {
          id: `route_${Date.now()}`,
          name,
          originLabel: r.originLabel,
          origin: r.origin,
          destinationLabel: r.destinationLabel,
          avoidHighways: Boolean(r.avoidHighways || r.avoidHighwaysIgnored),
          destination: r.destination
        };
        const next = [item, ...state.settings.savedRoutes];
        updateSettings({ savedRoutes: next }, () => renderRouteTab());
        showToast('Trajet enregistré dans vos favoris');
      }
      return;
    }
    if (btn.dataset.rsort) {
      state.routeSort = btn.dataset.rsort;
      recomputeRoute(false);
      renderRouteResultsOnly();
      return;
    }
    if (btn.id === 'btnLoadMoreRoute') {
      state.routeDisplayLimit += 40;
      renderRouteResultsOnly();
      return;
    }
  });

  return root;
}

/**
 * @param {any} opt
 * @param {any} winner
 */
function renderRouteTimelineSvg(opt, winner) {
  const totalKm = Math.max(1, opt.route.totalDistanceKm);
  const winX = 6 + (winner.progress * 88);
  const autoEnd = state.routeLimitAutonomy ? 6 + Math.min(1, state.routeAutonomyKm / totalKm) * 88 : 94;
  const dots = opt.stations.slice(0, 35).map((/** @type {any} */ st) => {
    const cx = 6 + (st.progress * 88);
    return `<circle cx="${cx.toFixed(1)}" cy="12" r="2.1" style="fill:var(--muted)" opacity="0.48"/>`;
  }).join('');

  return `
    <div class="timeline-box">
      <div class="timeline-labels">
        <span>${esc(opt.route.originLabel)}</span>
        <span class="timeline-mid">Arrêt au km ${Math.round(winner.alongKm)} / ${Math.round(totalKm)} km (${Math.round(winner.progress * 100)}%)</span>
        <span>${esc(opt.route.destinationLabel)}</span>
      </div>
      <svg viewBox="0 0 100 24" width="100%" height="24" preserveAspectRatio="none" aria-hidden="true">
        <line x1="6" y1="12" x2="94" y2="12" style="stroke:var(--border)" stroke-width="3" stroke-linecap="round"/>
        <line x1="6" y1="12" x2="${autoEnd.toFixed(1)}" y2="12" style="stroke:var(--cobalt)" stroke-width="3" stroke-linecap="round" opacity="0.72"/>
        ${dots}
        <circle cx="${winX.toFixed(1)}" cy="12" r="6" style="fill:var(--mint)" opacity="0.28"/>
        <circle cx="${winX.toFixed(1)}" cy="12" r="3.4" style="fill:var(--mint)"/>
      </svg>
    </div>`;
}

export function renderRouteResultsOnly() {
  const resultsBody = /** @type {HTMLElement | null} */ ($('routeResultsBody'));
  if (!resultsBody) return;
  const opt = state.routeOptimization;
  if (!opt) {
    setListContent(resultsBody, state.routeInputsDirty ? '<p class="muted">Trajet modifié. Relancez le calcul pour obtenir les nouveaux arrêts.</p>' : '');
    return;
  }

  const favSet = new Set(state.settings.favorites);
  const winner = opt.bestByNet || opt.bestByPrice;
  const bestNetId = opt.bestByNet?.station.id;
  const bestPriceId = opt.bestByPrice?.station.id;
  const saved = state.settings.savedRoutes.find(x => routeKey(x) === routeKey(opt.route));
  const isCustomSaved = Boolean(saved);
  const navHeroLabel = gpsActionLabel(state.settings.gpsApp, true);
  const secFuel = state.settings.secondaryFuel ? FUEL_BY_ID[state.settings.secondaryFuel] : null;
  const parisTime = getParisDayAndMinutes();
  const nowMs = Date.now();

  const visibleStations = opt.stations.slice(0, state.routeDisplayLimit);
  const remaining = opt.stations.length - visibleStations.length;

  preserveChipRowScroll(resultsBody, () => {
    setListContent(resultsBody, `
      ${opt.route.avoidHighwaysIgnored ? `
        <div class="caution-banner" style="margin-bottom:10px">
          <span>Itinéraire de secours : le serveur principal étant indisponible, les autoroutes n’ont pas pu être exclues du tracé.</span>
        </div>` : ''}

      <div class="route-banner">
        <div>
          <div class="route-banner-title">${esc(opt.route.originLabel)} → ${esc(opt.route.destinationLabel)}</div>
          <div class="route-banner-sub">
            ${Math.round(opt.route.totalDistanceKm)} km • ${Formatters.durationMin(opt.route.totalDurationMinutes)} • Conso ~${opt.tripLiters.toFixed(1).replace('.', ',')} L (${opt.tripCostBest === null ? 'Prix indisponible' : Formatters.currency(opt.tripCostBest)})
          </div>
          ${state.verifyingRealDetours
            ? `<div style="font-size:11px;color:var(--cobalt);margin-top:3px">Vérification IGN du détour routier réel (échangeurs)…</div>`
            : (winner ? `<div class="muted">${opt.verifiedCount} / ${opt.stations.length} détours vérifiés · Arrêt proposé ${winner.detourVerified ? 'vérifié' : 'estimé'}</div>` : '')}
        </div>
        <div style="display:flex;gap:6px">
          <button type="button" id="btnSaveCurrRoute" class="icon-btn" style="${isCustomSaved ? 'color:var(--primary)' : ''}" title="${isCustomSaved ? 'Retirer des trajets enregistrés' : 'Enregistrer ce trajet'}" aria-label="Enregistrer ce trajet" aria-pressed="${isCustomSaved}">${isCustomSaved ? icon('bookmark', 19) : icon('bookmarkAdd', 20)}</button>
          <button type="button" data-open-route-map class="icon-btn" title="Voir sur la carte" aria-label="Voir le trajet sur la carte">${icon('map', 19)}</button>
        </div>
      </div>

      ${saved ? `<button type="button" class="text-btn" data-rename-route="${esc(saved.id)}">Renommer « ${esc(saved.name)} »</button>` : ''}
      ${exclusionText(opt.excluded)}
      ${winner ? `
        <article class="card hero-card"><button type="button" class="station-open" data-open-st="${winner.station.id}" aria-label="Meilleure station sur le trajet : ${esc(winner.station.brand)}, ${Formatters.pricePerLiter(winner.entry.price)}"></button>
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
            <div style="min-width:0">
              <div class="pills-line">
                <span class="status-pill pill-mint">★ MEILLEURE STATION SUR VOTRE CHEMIN</span>
                ${winner.detourVerified ? `<span class="status-pill pill-cobalt">✓ DÉTOUR IGN VÉRIFIÉ</span>` : ''}
                ${renderOpenStatusPill(winner.station, parisTime)}
              </div>
              <div class="muted">${esc(freshnessNote(winner.entry))} · Synchro ${esc(Formatters.freshness(state.syncMeta?.lastSyncMs))}</div>
              <div style="font-size:19px;font-weight:900;margin-top:5px">${esc(winner.station.brand)}</div>
              <div class="muted">${esc(stationSubtitle(winner.station))}</div>
            </div>
            ${renderTotem(winner.entry.price, true, true)}
          </div>

          ${renderRouteTimelineSvg(opt, winner)}
          <div class="muted">${winner.reachVerified ? 'Distance routière jusqu’à la pompe' : 'Distance jusqu’à la pompe estimée'} · Le GPS recalcule son itinéraire.</div>

          <div class="stat-grid">
            <div class="stat-tile">
              <div class="stat-tile-lbl">${winner.detourVerified ? 'DÉTOUR ROUTIER A/R' : 'DÉTOUR ESTIMÉ A/R'}</div>
              <div class="stat-tile-val">+${Formatters.distanceKm(winner.roundTripDetourKm)}</div>
              <div class="stat-tile-sub">~${winner.detourMinutes} min (vol d’oiseau ${Formatters.distanceKm(winner.distanceFromRouteKm)})</div>
            </div>
            <div class="stat-tile">
              <div class="stat-tile-lbl">PLEIN ${state.settings.tankFillLiters} L</div>
              <div class="stat-tile-val">${Formatters.currency(winner.fillCost)}</div>
              <div class="stat-tile-sub">Coût détour : ${Formatters.currency(winner.detourCost)}</div>
            </div>
            <div class="stat-tile ${winner.netSavingsAvg >= 0 ? 'mint' : ''}">
              <div class="stat-tile-lbl">VS PLEIN MOYEN</div>
              <div class="stat-tile-val">${Formatters.savings(winner.netSavingsAvg)}</div>
              <div class="stat-tile-sub" style="color:var(--mint)">vs max : ${Formatters.savings(winner.netSavingsMax)}</div>
            </div>
          </div>

          ${opt.bestByPrice && opt.bestByPrice.station.id !== winner.station.id ? `
            <div style="font-size:12px;color:var(--mint);margin-top:10px">
              ${esc(opt.bestByPrice.station.brand)} (${esc(opt.bestByPrice.station.city)}) affiche ${Formatters.pricePerLiter(opt.bestByPrice.entry.price)}, mais son détour (+${Formatters.distanceKm(opt.bestByPrice.roundTripDetourKm)} A/R) coûte ${Formatters.currency(opt.bestByPrice.detourCost)} : ${esc(winner.station.brand)} reste plus rentable net !
            </div>` : ''}

          ${opt.trappedCheapStation ? `
            <div style="font-size:11.5px;color:var(--caution);margin-top:8px">
              Hors limite · ${esc(opt.trappedCheapStation.station.brand)} (${esc(opt.trappedCheapStation.station.city)}, ${Formatters.pricePerLiter(opt.trappedCheapStation.entry.price)}) impose en réalité +${Formatters.distanceKm(opt.trappedCheapStation.roundTripDetourKm)} et ${opt.trappedCheapStation.detourMinutes} min supplémentaires.
            </div>` : ''}

          <div class="btn-row">
            <button type="button" id="btnHeroNavVia" class="btn-primary mint">${icon('directions', 18)} <span>${esc(navHeroLabel)}</span></button>
            <button type="button" data-open-route-map class="btn-outline">${icon('map', 18)} <span>Carte trajet</span></button>
          </div>
        </article>

        <div class="card route-comparison">
          ${[['Prix minimal', opt.bestByPrice, Formatters.pricePerLiter(opt.minPrice)],
              ['Plein + détour', winner, Formatters.currency(winner.netCost)],
              ['Détour minimal', opt.shortest, Formatters.distanceKm(opt.shortest.roundTripDetourKm)]]
              .map(([label, row, value]) => `<button type="button" class="compare-choice" data-open-st="${row.station.id}"><span>${label}</span><b>${value}</b><small>${esc(row.station.brand)} · ${esc(row.station.city)}</small></button>`).join('')}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 2px 6px">
          <span class="section-label" style="margin:0;color:var(--muted)">CORRIDOR (${opt.stations.length} STATIONS)</span>
          <span class="muted">Moy. ${Formatters.pricePerLiter(opt.avgPrice)}</span>
        </div>

        <div class="chip-row" data-row-key="routeSorts" role="group" aria-label="Tri des stations du trajet">
          <span class="row-lead-icon" aria-hidden="true">${icon('tune', 18)}</span>
          ${[
            ['BEST_NET', 'Rentabilité nette'],
            ['LOWEST_PRICE', 'Prix au litre'],
            ['ALONG_ROUTE', 'Ordre du trajet'],
            ['MIN_DETOUR', 'Détour minimal']
          ].map(([k, lbl]) => {
            const act = state.routeSort === k;
            return `<button type="button" class="chip ${act ? 'active' : ''}" data-rsort="${k}" aria-pressed="${act}">${lbl}</button>`;
          }).join('')}
        </div>

        ${visibleStations.map((/** @type {any} */ it) => {
          const isNet = it.station.id === bestNetId;
          const isPr = it.station.id === bestPriceId;
          const isFav = favSet.has(it.station.id);
          const secEntry = secFuel ? getAvailablePrice(it.station, secFuel.id) : null;
          const openPill = renderOpenStatusPill(it.station, parisTime);
          const freshAlert = renderFreshnessAlertPill(it.entry.ts, nowMs);

          return `
            <article class="station-card ${isNet ? 'best' : (isPr ? 'price-best' : '')}"><button type="button" class="station-open" data-open-st="${it.station.id}" aria-label="${esc(it.station.brand)}, km ${Math.round(it.alongKm)}, ${Formatters.pricePerLiter(it.entry.price)}"></button>
              <div class="station-top">
                ${renderBrandMonogram(it.station.brand)}
                <div class="station-info">
                  <div class="pills-line">
                    ${isNet && isPr ? `<span class="status-pill pill-mint">★ OPTIMAL SUR TRAJET</span>`
                      : isNet ? `<span class="status-pill pill-mint">★ PLUS RENTABLE NET</span>`
                      : isPr ? `<span class="status-pill pill-primary">PRIX MINI / L</span>` : ''}
                    ${it.station.isHighway ? `<span class="status-pill pill-cobalt">AIRE AUTOROUTE</span>` : ''}
                    ${it.detourVerified ? `<span class="status-pill pill-cobalt" title="Détour routier réel vérifié par IGN">✓ IGN</span>` : ''}
                    ${it.exceedsRealDetour ? `<span class="status-pill pill-alert">DÉTOUR ÉCHANGEUR ÉLEVÉ</span>` : ''}
                    ${openPill}
                    ${freshAlert}
                    ${secEntry && secFuel ? `<span class="status-pill pill-cobalt">+ ${esc(secFuel.shortLabel)} ${secEntry.price.toFixed(3).replace('.', ',')} · ${freshnessNote(secEntry)}</span>` : ''}
                  </div>
                  <div class="station-name">${esc(it.station.brand)}</div>
                  <div class="station-addr">${esc(stationSubtitle(it.station))}</div>
                </div>
                ${renderTotem(it.entry.price, isNet || isPr)}
              </div>
              <div class="station-bottom">
                <div>
                  <div style="font-weight:600">Km ${Math.round(it.alongKm)} • Détour +${Formatters.distanceKm(it.roundTripDetourKm)} A/R (~${it.detourMinutes} min)</div>
                  <div class="muted">Plein ${state.settings.tankFillLiters}L : ${Formatters.currency(it.fillCost)} • ${Formatters.savings(it.netSavingsAvg)}</div>
                </div>
                <div class="station-actions">
                  <button type="button" class="mini-btn ${isFav ? 'fav' : ''}" data-fav-st="${it.station.id}" aria-label="${isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-pressed="${isFav}">${isFav ? icon('star', 19) : icon('starBorder', 19)}</button>
                  <button type="button" class="mini-btn go" data-nav-st="${it.station.id}" title="${esc(navHeroLabel)}" aria-label="${esc(navHeroLabel)}">${icon('directions', 19)}</button>
                </div>
              </div>
            </article>`;
        }).join('')}

        ${remaining > 0 ? `
          <button type="button" id="btnLoadMoreRoute" class="btn-outline" style="margin-top:4px">
            Afficher plus de stations (+${Math.min(40, remaining)} sur ${remaining} restantes)
          </button>` : ''}
      ` : `
        <div class="empty-state">
          <div style="color:var(--primary);margin-bottom:8px">${icon('localGasStation', 30)}</div>
          <div style="font-weight:700">${!state.stations.length ? 'Prix indisponibles' : state.verifyingRealDetours ? 'Vérification en cours…' : 'Aucun arrêt conforme à vos limites'}</div>
          <div class="muted" style="margin-top:6px">${state.stations.length ? 'Élargissez la zone, la distance ou le temps de détour.' : 'Actualisez les prix pour trouver une station.'}</div>
        </div>
      `}
    `);
  });
}

export function renderRouteTab() {
  const root = ensureRouteShellMounted();
  if (!root) return;

  const fuel = FUEL_BY_ID[state.settings.primaryFuel] || FUEL_BY_ID.E10;
  const sub = $('routeHeaderSub');
  if (sub) sub.textContent = `Meilleur prix ${fuel.shortLabel} le long de votre route`;

  const btnOriginGps = $('btnOriginGps');
  if (btnOriginGps) {
    btnOriginGps.innerHTML = state.locatingGpsTarget === 'origin'
      ? icon('refresh', 19, 'spin')
      : icon('myLocation', 20);
  }

  const controlsBody = /** @type {HTMLElement | null} */ ($('routeControlsBody'));
  if (!controlsBody) return;

  preserveChipRowScroll(controlsBody, () => {
    setListContent(controlsBody, `
      <div class="place-actions"><button type="button" class="chip" data-place-target="origin">${icon('bookmark',16)} Départ enregistré</button>
        <button type="button" class="chip" data-place-target="dest">${icon('bookmark',16)} Arrivée enregistrée</button></div>
      <div class="chip-row" data-row-key="savedRoutes">
        ${[...state.settings.savedRoutes, ...PRESET_ROUTES].map((sr) => {
          const isCustom = !PRESET_ROUTES.includes(sr);
          return `
            <span class="saved-route-pill">
              <button type="button" class="chip" data-saved-route="${esc(sr.id)}">${esc(sr.name)}</button>
              ${isCustom ? `<button type="button" class="saved-route-del" data-del-saved-route="${esc(sr.id)}" title="Supprimer ce trajet" aria-label="Supprimer ${esc(sr.name)}">${icon('close', 14)}</button>` : ''}
            </span>`;
        }).join('')}
      </div>

      <div class="slider-panel">
        <div class="slider-header">
          <label for="detourSlider">Distance au tracé</label>
          <span id="detourValLabel" class="slider-val">± ${state.routeMaxDetourKm.toFixed(1).replace('.', ',')} km</span>
        </div>
        <input id="detourSlider" type="range" min="${LIMITS.lateral[0]}" max="${LIMITS.lateral[1]}" step="0.5" value="${state.routeMaxDetourKm}">
        <div class="preset-steps" role="group" aria-label="Préréglages de détour">
          ${[1, 2, 3, 5, 10, 15].map((km) => {
            const act = Math.abs(state.routeMaxDetourKm - km) < 0.2;
            return `<button type="button" class="preset-step ${act ? 'active' : ''}" data-dstep="${km}" aria-pressed="${act}">${km} km</button>`;
          }).join('')}
        </div>
      </div>

      <div class="slider-panel">
        <div class="section-label">Détour maximal aller-retour</div>
        ${[['extraKm','Distance supplémentaire',state.routeExtraKm,LIMITS.distance,0.5,'km'],
            ['extraMinutes','Temps supplémentaire',state.routeExtraMinutes,LIMITS.minutes,1,'min']]
          .map(([id,label,val,bounds,step,unit]) => `<div class="slider-header"><label for="${id}">${label}</label>
            <span class="slider-val" id="${id}Label">${String(val).replace('.', ',')} ${unit}</span></div>
            <input id="${id}" type="range" min="${bounds[0]}" max="${bounds[1]}" step="${step}" value="${val}">`).join('')}
        <div class="muted">Les deux limites s’appliquent ensemble, hors temps du plein. Les détours restent estimés jusqu’à la vérification.</div>
      </div>
      <div class="chip-wrap" role="group" aria-label="Options du trajet">
        <button type="button" class="chip mint ${state.routeOnlyOpenNow ? 'active' : ''}" id="rOpenNow" aria-pressed="${state.routeOnlyOpenNow}">${icon('schedule', 15)} <span>Ouvert maintenant</span></button>
        <button type="button" class="chip mint ${state.routeAvoidHighwayStations ? 'active' : ''}" id="rNoHwySt" aria-pressed="${state.routeAvoidHighwayStations}">Exclure aires d'autoroute</button>
        <button type="button" class="chip ${state.routeOnly24h ? 'active' : ''}" id="r24h" aria-pressed="${state.routeOnly24h}">Automate 24/24</button>
        <button type="button" class="chip ${state.routeAvoidHighwaysItinerary ? 'active' : ''}" id="rNoHwyPath" aria-pressed="${state.routeAvoidHighwaysItinerary}">Trajet sans autoroute</button>
        <button type="button" class="chip cobalt ${state.routeLimitAutonomy ? 'active' : ''}" id="rAutoToggle" aria-pressed="${state.routeLimitAutonomy}">
          ${state.routeLimitAutonomy ? `Autonomie ≤ ${state.routeAutonomyKm} km` : 'Limiter par autonomie'}
        </button>
      </div>

      ${state.routeLimitAutonomy ? `
        <div class="slider-panel">
          <div class="slider-header">
            <label for="autoSlider">Autonomie restante actuelle</label>
            <span id="autoValLabel" class="slider-val" style="color:var(--cobalt)">${state.routeAutonomyKm} km max</span>
          </div>
          <input id="autoSlider" type="range" min="50" max="900" step="10" value="${state.routeAutonomyKm}">
        </div>` : ''}

      <button type="button" class="text-btn" id="resetRoute">Réinitialiser les limites et filtres de stations</button>
      ${state.routeError ? `<div role="alert" style="color:var(--alert);font-size:12.5px;margin-bottom:8px">${esc(state.routeError)}</div>` : ''}

      <button type="button" id="btnComputeRoute" class="btn-primary" ${state.computingRoute ? 'disabled' : ''}>
        ${state.computingRoute ? icon('refresh', 18, 'spin') : icon('navigation', 18)}
        <span>${state.computingRoute ? 'Calcul itinéraire IGN & analyse…' : 'Trouver la meilleure station sur ce trajet'}</span>
      </button>
    `);
  });

  renderRouteResultsOnly();
}

let verifyTimer;
let verificationSeq = 0;

function refreshVerification() {
  if (state.tab === 'route' && !state.detailStation) renderRouteResultsOnly();
  else if (state.tab === 'map' || state.detailStation) onGlobalRefreshFn?.();
}

function scheduleVerification() {
  clearTimeout(verifyTimer);
  const seq = ++verificationSeq;
  const route = state.activeRoute;
  const signal = activeRouteAbort?.signal;
  state.verifyingRealDetours = false;
  if (!route || route.engine === 'osrm-public' || !state.routeOptimization?.candidates.length) return;
  state.verifyingRealDetours = true;
  verifyTimer = setTimeout(async () => {
    const attempted = new Set();
    try {
      while (attempted.size < 12) {
        const candidates = pickCandidatesForRealDetour(state.routeOptimization, 4, attempted);
        if (!candidates.length) break;
        candidates.forEach(st => attempted.add(st.id));
        const measured = await verifyRealRouteDetours(route, candidates, signal);
        if (seq !== verificationSeq || signal?.aborted || route !== state.activeRoute) return;
        for (const [id, value] of measured) state.realDetoursMap.set(id, value);
        recomputeRoute(false);
        if (!measured.size || (attempted.size >= 8 && state.routeOptimization?.bestByNet?.detourVerified)) break;
        refreshVerification();
      }
    } finally {
      if (seq === verificationSeq) {
        state.verifyingRealDetours = false;
        refreshVerification();
      }
    }
  }, 300);
}

export async function calculateRouteNow() {
  invalidateRoute();
  state.routeInputsDirty = false;
  const oq = state.originText.trim();
  const dq = state.destText.trim();
  if (!oq || !dq) {
    state.routeError = 'Renseignez un départ et une destination.';
    renderRouteTab();
    return;
  }

  const mySeq = routeCalcSeq;
  const ctrl = new AbortController();
  activeRouteAbort = ctrl;

  originAutocomplete?.close();
  destAutocomplete?.close();
  state.computingRoute = true;
  state.verifyingRealDetours = false;
  state.routeError = null;
  state.routeDisplayLimit = 40;
  renderRouteTab();

  try {
    const [origHit, destHit] = await Promise.all([
      state.originPoint ? Promise.resolve(null) : searchAddresses(oq, 1, ctrl.signal).then((r) => r[0] || null),
      state.destPoint ? Promise.resolve(null) : searchAddresses(dq, 1, ctrl.signal).then((r) => r[0] || null)
    ]);
    if (mySeq !== routeCalcSeq || ctrl.signal.aborted) return;

    const orig = state.originPoint || (origHit ? { lat: origHit.lat, lon: origHit.lon } : null);
    const dest = state.destPoint || (destHit ? { lat: destHit.lat, lon: destHit.lon } : null);

    if (!orig || !dest) {
      throw new Error('Adresse introuvable en France. Vérifiez le départ et la destination.');
    }

    state.originPoint = orig;
    if (origHit) state.originText = origHit.label;
    state.destPoint = dest;
    if (destHit) state.destText = destHit.label;
    syncRouteInputValues();

    const plan = await computeRoadRoute(state.originText, orig, state.destText, dest, state.routeAvoidHighwaysItinerary, ctrl.signal);
    if (mySeq !== routeCalcSeq || ctrl.signal.aborted) return;

    state.activeRoute = plan;
    state.activeSampled = preparePolyline(plan.polyline);
    state.realDetoursMap = new Map();
    state.routeInputsDirty = false;
    state.mapRouteMode = true;
    recomputeRoute();
  } catch (err) {
    if (mySeq !== routeCalcSeq || ctrl.signal.aborted) return;
    // @ts-ignore
    if (err?.name === 'AbortError') return;
    // @ts-ignore
    state.routeError = err?.message || 'Impossible de calculer cet itinéraire.';
  } finally {
    if (mySeq === routeCalcSeq) {
      state.computingRoute = false;
      renderRouteTab();
      if (state.tab === 'map') onGlobalRefreshFn?.();
    }
  }
}
