// @ts-check
// === Onglet 1 : AUTOUR (Icônes Icons.Rounded.* identiques à l'app Kotlin) ===

import { FUEL_BY_ID, QUICK_CITIES, Formatters, getAvailablePrice } from '../engine.js';
import { SERVICE_FILTERS } from '../services.js';
import { getParisDayAndMinutes } from '../hours.js';
import { openNavigationToStation } from '../api.js';
import { openPlaces } from './library.js';
import { exclusionText, freshnessNote, setListContent } from '../ui.js';
import { state, setCenter, updateSettings, recomputeNearby, toggleFavorite } from '../state.js';
import { attachAddressAutocomplete } from '../autocomplete.js';
import { openDetailSheet } from './sheet.js';
import { icon } from '../icons.js';
import {
  $,
  esc,
  renderTotem,
  renderBrandMonogram,
  stationSubtitle,
  renderFreshnessAlertPill,
  renderOpenStatusPill,
  renderLoadingSkeletons,
  preserveChipRowScroll,
  bindDelegatedStationActions
} from '../ui.js';

/** @type {ReturnType<typeof attachAddressAutocomplete> | null} */
let aroundAutocomplete = null;
/** @type {((target: 'around' | 'origin') => void) | null} */
let requestGpsFn = null;
/** @type {((force: boolean) => void) | null} */
let triggerSyncFn = null;
/** @type {(() => void) | null} */
let onGlobalRefreshFn = null;

/**
 * @param {{
 *   requestGps: (target: 'around' | 'origin') => void,
 *   syncLiveStations: (force: boolean) => void,
 *   onGlobalRefresh: () => void
 * }} deps
 */
export function initAroundView(deps) {
  requestGpsFn = deps.requestGps;
  triggerSyncFn = deps.syncLiveStations;
  onGlobalRefreshFn = deps.onGlobalRefresh;
}

export function clearAroundInput() { aroundAutocomplete?.setValue(''); }

function usePlace(point, name, address = name) {
  setCenter(point, name, address);
  clearAroundInput();
  renderAroundTab();
}

function ensureAroundShellMounted() {
  const root = $('view-around');
  if (!root || root.dataset.mounted === '1') return root;
  root.dataset.mounted = '1';

  root.innerHTML = `
    <div class="input-wrap">
      <div class="input-box">
        <span style="color:var(--primary);display:inline-flex" aria-hidden="true">${icon('search', 20)}</span>
        <input id="aroundCityInput" type="text" inputmode="search" enterkeyhint="search"
          placeholder="Rechercher une ville, adresse ou code postal…" autocomplete="off"
          role="combobox" aria-autocomplete="list" aria-expanded="false" aria-label="Rechercher une ville ou adresse">
        <button type="button" id="btnClearCity" class="input-icon-btn hidden" style="color:var(--muted)" aria-label="Effacer la recherche">${icon('clear', 18)}</button>
        <button type="button" id="btnAroundGps" class="input-icon-btn" title="Autour de moi" aria-label="Me localiser par GPS">${icon('myLocation', 20)}</button>
      </div>
      <div id="aroundCitySuggestions" class="suggestions-list hidden"></div>
    </div>
    <div id="aroundDynamicBody"></div>
  `;

  const inputEl = /** @type {HTMLInputElement} */ ($('aroundCityInput'));
  const listEl = /** @type {HTMLElement} */ ($('aroundCitySuggestions'));
  const clearBtnEl = $('btnClearCity');

  aroundAutocomplete = attachAddressAutocomplete({
    inputEl,
    listEl,
    clearBtnEl,
    onInputChange: (val) => {
      if (state.locatingGpsTarget === 'around') {
        state.locationSeq++;
        state.locatingGpsTarget = null;
        renderAroundTab();
      }
      state.cityQuery = val;
    },
    onSelect: (s) => {
      usePlace(s, s.label);
    }
  });

  const btnGps = $('btnAroundGps');
  if (btnGps) btnGps.onclick = () => requestGpsFn && requestGpsFn('around');

  const dynBody = /** @type {HTMLElement} */ ($('aroundDynamicBody'));
  bindDelegatedStationActions(dynBody, {
    onOpenStation: (id) => {
      const st = state.stationById.get(id);
      if (st) openDetailSheet(st);
    },
    onToggleFav: (id) => {
      toggleFavorite(id, () => {
        if (onGlobalRefreshFn) onGlobalRefreshFn();
      });
    },
    onNavigateStation: (id) => {
      const st = state.stationById.get(id);
      if (st) openNavigationToStation(st, state.settings.gpsApp);
    }
  });

  dynBody.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement | null} */ (e.target)?.closest('button');
    if (!btn) return;

    if (btn.id === 'places') {
      openPlaces('around', place => usePlace(place, place.name, place.label));
      return;
    }
    if (btn.dataset.quickPlace) {
      const place = state.settings.places.find(p => p.id === btn.dataset.quickPlace);
      if (place) usePlace(place, place.name, place.label);
      return;
    }
    if (btn.id === 'allFilters') {
      state.filtersExpanded = !state.filtersExpanded;
      renderAroundTab();
      return;
    }
    if (btn.id === 'chipGpsCenter') {
      requestGpsFn?.('around');
      return;
    }
    if (btn.dataset.qcity) {
      const c = QUICK_CITIES.find((x) => x.name === btn.dataset.qcity);
      if (!c) return;
      usePlace(c, c.name);
      return;
    }
    if (btn.dataset.radius) {
      state.nearbyDisplayLimit = 40;
      updateSettings({ nearbyRadiusKm: Number(btn.dataset.radius) }, () => onGlobalRefreshFn?.());
      return;
    }
    if (btn.dataset.nsort) {
      state.nearbySort = btn.dataset.nsort;
      recomputeNearby();
      renderAroundTab();
      return;
    }
    if (btn.id === 'fOpenNow') {
      state.nearbyOnlyOpenNow = !state.nearbyOnlyOpenNow;
      state.nearbyDisplayLimit = 40;
      recomputeNearby();
      renderAroundTab();
      return;
    }
    if (btn.id === 'f24h') {
      state.nearbyOnly24h = !state.nearbyOnly24h;
      state.nearbyDisplayLimit = 40;
      recomputeNearby();
      renderAroundTab();
      return;
    }
    if (btn.id === 'fNoHwy') {
      state.nearbyExcludeHighways = !state.nearbyExcludeHighways;
      state.nearbyDisplayLimit = 40;
      recomputeNearby();
      renderAroundTab();
      return;
    }
    if (btn.id === 'fFav') {
      state.nearbyFavOnly = !state.nearbyFavOnly;
      state.nearbyDisplayLimit = 40;
      recomputeNearby();
      renderAroundTab();
      return;
    }
    if (btn.dataset.srv) {
      state.nearbyServiceId = state.nearbyServiceId === btn.dataset.srv ? null : btn.dataset.srv;
      state.nearbyDisplayLimit = 40;
      recomputeNearby();
      renderAroundTab();
      return;
    }
    if (btn.id === 'btnRetrySyncAround') {
      triggerSyncFn?.(true);
      return;
    }
    if (btn.id === 'btnResetAroundFilters') {
      state.nearbyOnlyOpenNow = false;
      state.nearbyOnly24h = false;
      state.nearbyExcludeHighways = false;
      state.nearbyFavOnly = false;
      state.nearbyServiceId = null;
      state.nearbyDisplayLimit = 40;
      recomputeNearby();
      renderAroundTab();
      return;
    }
    if (btn.id === 'btnLoadMoreAround') {
      state.nearbyDisplayLimit += 40;
      renderAroundTab();
    }
  });

  return root;
}

export function renderAroundTab() {
  const root = ensureAroundShellMounted();
  if (!root) return;

  const isLocatingHere = state.locatingGpsTarget === 'around';
  const btnGps = $('btnAroundGps');
  if (btnGps) btnGps.innerHTML = isLocatingHere ? icon('refresh', 19, 'spin') : icon('myLocation', 20);

  const dynBody = /** @type {HTMLElement | null} */ ($('aroundDynamicBody'));
  if (!dynBody) return;

  const fuel = FUEL_BY_ID[state.settings.primaryFuel] || FUEL_BY_ID.E10;
  const secFuel = state.settings.secondaryFuel ? FUEL_BY_ID[state.settings.secondaryFuel] : null;
  const matches = state.nearbyMatches;

  let minP = null;
  let sumP = 0;
  for (let i = 0; i < matches.length; i++) {
    const p = matches[i].entry.price;
    sumP += p;
    if (minP === null || p < minP) minP = p;
  }
  const avgP = matches.length ? sumP / matches.length : null;
  const natAvg = state.nationalStats[fuel.id]?.avg || null;
  const favSet = new Set(state.settings.favorites);
  const parisTime = getParisDayAndMinutes();
  const nowMs = Date.now();
  const hasActiveFilters =
    state.nearbyOnlyOpenNow || state.nearbyOnly24h || state.nearbyExcludeHighways || state.nearbyFavOnly || Boolean(state.nearbyServiceId);

  let listHtml = '';
  if (state.stations.length === 0 && (state.initialLoadPending || state.isSyncing)) {
    listHtml = `
      <div class="muted" style="text-align:center;margin:6px 0 10px">Synchronisation en direct avec prix-carburants.gouv.fr…</div>
      ${renderLoadingSkeletons(4)}`;
  } else if (state.stations.length === 0 && state.syncError) {
    listHtml = `
      <div class="empty-state">
        <div style="color:var(--alert);margin-bottom:8px">${icon('localGasStation', 30)}</div>
        <div style="font-weight:700">Connexion impossible au flux officiel</div>
        <div class="muted" style="margin:6px 0 14px">${esc(state.syncError)}</div>
        <button type="button" id="btnRetrySyncAround" class="btn-primary" style="max-width:240px">${icon('refresh', 18)} <span>Réessayer maintenant</span></button>
      </div>`;
  } else if (matches.length === 0) {
    listHtml = `
      <div class="empty-state">
        <div style="color:var(--primary);margin-bottom:8px">${icon('localGasStation', 30)}</div>
        <div style="font-weight:700">Aucune station ${esc(fuel.shortLabel)} trouvée</div>
        <div class="muted" style="margin:6px 0 12px">Élargissez le rayon (25 ou 40 km) ou assouplissez les filtres actifs.</div>
        ${state.settings.nearbyRadiusKm < 25 ? '<button type="button" class="btn-outline" data-radius="25">Élargir à 25 km</button>' : ''}
      </div>`;
  } else {
    const visible = matches.slice(0, state.nearbyDisplayLimit);
    const remaining = matches.length - visible.length;
    listHtml = visible.map((m, idx) => {
      const isBest = idx === 0;
      const isFav = favSet.has(m.station.id);
      const deltaCts = Math.round(m.deltaVsLocalAvg * 100);
      const secEntry = secFuel ? getAvailablePrice(m.station, secFuel.id) : null;
      const openPill = renderOpenStatusPill(m.station, parisTime);
      const freshAlert = renderFreshnessAlertPill(m.entry.ts, nowMs);

      return `
        <article class="station-card ${isBest ? 'best' : ''}"><button type="button" class="station-open" data-open-st="${m.station.id}" aria-label="${esc(m.station.brand)} à ${Formatters.distanceKm(m.distanceKm)}, ${Formatters.pricePerLiter(m.entry.price)}"></button>
          <div class="station-top">
            ${renderBrandMonogram(m.station.brand)}
            <div class="station-info">
              <div class="pills-line">
                ${isBest ? `<span class="status-pill pill-mint">${({CLOSEST:'PLUS PROCHE',FRESHEST:'PLUS RÉCENT',LOWEST_PRICE:'MOINS CHER'})[state.nearbySort] || 'MEILLEUR COMPROMIS'}</span>` : ''}
                ${m.station.isHighway ? `<span class="status-pill pill-cobalt">AUTOROUTE</span>` : ''}
                ${openPill}
                ${deltaCts <= -2 ? `<span class="status-pill pill-mint">−${Math.abs(deltaCts)} cts vs moy.</span>` : (deltaCts >= 9 ? `<span class="status-pill pill-alert">+${deltaCts} cts vs moy.</span>` : '')}
                ${freshAlert}
                ${secEntry && secFuel ? `<span class="status-pill pill-cobalt">+ ${esc(secFuel.shortLabel)} ${secEntry.price.toFixed(3).replace('.', ',')} · ${freshnessNote(secEntry)}</span>` : ''}
              </div>
              <div class="station-name">${esc(m.station.brand)}</div>
              <div class="station-addr">${esc(stationSubtitle(m.station))}</div>
            </div>
            ${renderTotem(m.entry.price, isBest)}
          </div>
          ${isBest && state.nearbySort === 'SMART_SCORE' ? `<div class="score-note">Plein ${Formatters.currency(m.fullTankCost)} + aller-retour estimé ${Formatters.currency(m.travelCost)} + distance ${Formatters.currency(m.penalty)} (0,08 €/km à vol d’oiseau). Score ${Formatters.currency(m.smartScore)}.</div>` : ''}
          <div class="station-bottom">
            <div class="station-meta-line">
              <span style="color:var(--alert);display:inline-flex">${icon('place', 14)}</span>
              <strong style="color:var(--text)">${Formatters.distanceKm(m.distanceKm)}</strong>
              <span style="display:inline-flex;margin-left:3px">${icon('schedule', 14)}</span>
              <span>${Formatters.freshness(m.entry.ts, nowMs)}${isBest ? ' · Synchro ' + Formatters.freshness(state.syncMeta?.lastSyncMs, nowMs).toLowerCase() : ''}</span>
            </div>
            <div class="station-actions">
              <span style="font-weight:700;color:${isBest ? 'var(--mint)' : 'var(--muted)'}">${state.settings.tankFillLiters}L : ${Formatters.currency(m.fullTankCost)}</span>
              <button type="button" class="mini-btn ${isFav ? 'fav' : ''}" data-fav-st="${m.station.id}" title="Favori" aria-label="${isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-pressed="${isFav}">${isFav ? icon('star', 19) : icon('starBorder', 19)}</button>
              <button type="button" class="mini-btn go" data-nav-st="${m.station.id}" title="Lancer le GPS" aria-label="Itinéraire GPS vers ${esc(m.station.brand)}">${icon('directions', 19)}</button>
            </div>
          </div>
        </article>`;
    }).join('') + (remaining > 0 ? `
      <button type="button" id="btnLoadMoreAround" class="btn-outline" style="margin-top:4px">
        Afficher plus de stations (+${Math.min(40, remaining)} sur ${remaining} restantes)
      </button>` : '');
  }

  preserveChipRowScroll(dynBody, () => {
    setListContent(dynBody, `
      <div class="chip-row" data-row-key="locations">
        <button type="button" class="chip" id="places">${icon('bookmarkAdd', 16)} Mes lieux</button>
        ${['Domicile','Travail'].map(name => {
          const p = state.settings.places.find(x => x.name.toLowerCase() === name.toLowerCase());
          return p ? `<button type="button" class="chip" data-quick-place="${esc(p.id)}">${esc(p.name)}</button>` : '';
        }).join('')}
        ${state.settings.places.filter(p => !/^(domicile|travail)$/i.test(p.name)).map(p =>
          `<button type="button" class="chip" data-quick-place="${esc(p.id)}">${esc(p.name)}</button>`).join('')}
        <button type="button" id="chipGpsCenter" class="chip cobalt ${state.usingGps ? 'active' : ''}" aria-pressed="${state.usingGps}">
          <span style="color:var(--cobalt);display:inline-flex">${isLocatingHere ? icon('refresh', 15, 'spin') : icon('myLocation', 15)}</span>
          <span>${isLocatingHere ? 'Localisation…' : 'Autour de moi'}</span>
        </button>
        ${QUICK_CITIES.map((c) => {
          const act = !state.usingGps && state.centerLabel.toLowerCase() === c.name.toLowerCase();
          return `<button type="button" class="chip ${act ? 'active' : ''}" data-qcity="${esc(c.name)}" aria-pressed="${act}">${esc(c.name)}</button>`;
        }).join('')}
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <div class="section-label">RADAR • ${esc(state.centerLabel)}</div>
            <div class="muted">${matches.length} station${matches.length > 1 ? 's' : ''} ${esc(fuel.shortLabel)} à moins de ${state.settings.nearbyRadiusKm} km</div>
          </div>
          <div style="display:flex;gap:4px" role="group" aria-label="Rayon de recherche">
            ${[5, 10, 15, 25, 40].map((r) => {
              const act = state.settings.nearbyRadiusKm === r;
              return `<button type="button" class="preset-step ${act ? 'active' : ''}" style="padding:5px 6px" data-radius="${r}" aria-pressed="${act}" aria-label="${r} kilomètres">${r} km</button>`;
            }).join('')}
          </div>
        </div>
        <div class="stat-grid">
          <div class="stat-tile mint">
            <div class="stat-tile-lbl">PLANCHER LOCAL</div>
            <div class="stat-tile-val">${minP ? Formatters.pricePerLiter(minP) : '—'}</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-lbl">MOYENNE ZONE</div>
            <div class="stat-tile-val">${avgP ? Formatters.pricePerLiter(avgP) : '—'}</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-lbl">FRANCE 7J</div>
            <div class="stat-tile-val">${natAvg ? Formatters.pricePerLiter(natAvg) : '—'}</div>
          </div>
        </div>
      </div>

      <div class="chip-row" data-row-key="sorts" role="group" aria-label="Ordre de tri">
        <span class="row-lead-icon" aria-hidden="true">${icon('tune', 18)}</span>
        ${[
          ['SMART_SCORE', 'Compromis'],
          ['LOWEST_PRICE', 'Moins cher'],
          ['CLOSEST', 'Plus proche'],
          ['FRESHEST', 'Récent']
        ].map(([k, lbl]) => {
          const act = state.nearbySort === k;
          return `<button type="button" class="chip ${act ? 'active' : ''}" data-nsort="${k}" aria-pressed="${act}">${lbl}</button>`;
        }).join('')}
      </div>

      <div class="filter-head">
        <button type="button" id="allFilters" class="text-btn" aria-expanded="${state.filtersExpanded}">${state.filtersExpanded ? 'Réduire les filtres' : 'Tous les filtres'}</button>
        ${hasActiveFilters ? '<button type="button" class="text-btn" id="btnResetAroundFilters">Effacer les filtres</button>' : ''}
      </div>
      <div class="${state.filtersExpanded ? 'chip-wrap' : 'chip-row'}" data-row-key="filters" role="group" aria-label="Filtres de stations">
        <button type="button" class="chip mint ${state.nearbyOnlyOpenNow ? 'active' : ''}" id="fOpenNow" aria-pressed="${state.nearbyOnlyOpenNow}">${icon('schedule', 15)} <span>Ouvert maintenant</span></button>
        <button type="button" class="chip ${state.nearbyOnly24h ? 'active' : ''}" id="f24h" aria-pressed="${state.nearbyOnly24h}">Automate 24/24</button>
        <button type="button" class="chip ${state.nearbyExcludeHighways ? 'active' : ''}" id="fNoHwy" aria-pressed="${state.nearbyExcludeHighways}">Hors autoroute</button>
        <button type="button" class="chip ${state.nearbyFavOnly ? 'active' : ''}" id="fFav" aria-pressed="${state.nearbyFavOnly}">${icon('star', 15)} <span>Favoris</span></button>
        ${SERVICE_FILTERS.map((sf) => {
          const act = state.nearbyServiceId === sf.id;
          return `<button type="button" class="chip ${act ? 'active' : ''}" data-srv="${sf.id}" aria-pressed="${act}">${esc(sf.label)}</button>`;
        }).join('')}
      </div>

      ${hasActiveFilters ? `<div class="muted">Actifs · ${[state.nearbyOnlyOpenNow && 'Ouvert', state.nearbyOnly24h && '24/24',
        state.nearbyExcludeHighways && 'Hors autoroute', state.nearbyFavOnly && 'Favoris', SERVICE_FILTERS.find(sf => sf.id === state.nearbyServiceId)?.label].filter(Boolean).join(' · ')}</div>` : ''}
      ${exclusionText(state.nearbyExcluded)}
      ${listHtml}
    `);
  });
}
