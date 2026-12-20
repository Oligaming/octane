// @ts-check
// === Fiche Détail Station (Bottom Sheet) : Icônes Icons.Rounded.* identiques à l'app Kotlin ===

import { FUEL_TYPES, FUEL_BY_ID, Formatters, haversineKm, getAvailablePrice } from '../engine.js';
import { decodeServicesMask } from '../services.js';
import { evaluateOpenStatus, formatWeeklySchedule } from '../hours.js';
import {
  openNavigationToStation,
  openRouteViaStation,
  shareStationDeal,
  fetchStationPriceHistory,
  gpsActionLabel
} from '../api.js';
import { LIMITS } from '../config.js';
import { state, toggleFavorite, watchStation } from '../state.js';
import { icon } from '../icons.js';
import {
  $,
  esc,
  showToast,
  renderEuBadge,
  renderTotem,
  renderBrandMonogram,
  stationSubtitle,
  renderFreshnessAlertPill,
  renderSparklineSvg
} from '../ui.js';

/** @type {HTMLElement | null} */
let lastFocusedBeforeSheet = null;
/** @type {((tab: string) => void) | null} */
let switchTabCallback = null;
/** @type {(() => void) | null} */
let refreshCallback = null;
let sheetGlobalWired = false;
let historyLoadSeq = 0;
let fromResults = true;
let currentHistory = null;
let historyAt = 0;
let lastStationId = null;

/**
 * @param {{ switchTab: (tab: string) => void, onStateChanged: () => void }} deps
 */
export function initDetailSheet(deps) {
  switchTabCallback = deps.switchTab;
  refreshCallback = deps.onStateChanged;
  if (sheetGlobalWired) return;
  sheetGlobalWired = true;

  const overlay = $('detailOverlay');
  const sheet = $('detailSheet');
  if (!overlay || !sheet) return;

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeDetailSheet();
  });

  document.addEventListener('keydown', (e) => {
    if (!state.detailStation || $('library')?.open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDetailSheet();
      return;
    }
    if (e.key === 'Tab') {
      const focusables = sheet.querySelectorAll('button:not([disabled]), input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])');
      if (!focusables.length) return;
      const first = /** @type {HTMLElement} */ (focusables[0]);
      const last = /** @type {HTMLElement} */ (focusables[focusables.length - 1]);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  let touchStartY = 0;
  let touchDeltaY = 0;
  let draggingSheet = false;

  sheet.addEventListener('touchstart', (e) => {
    if (sheet.scrollTop > 2) return;
    const t = /** @type {HTMLElement | null} */ (e.target);
    if (t && t.tagName === 'INPUT') return;
    touchStartY = e.touches[0].clientY;
    touchDeltaY = 0;
    draggingSheet = true;
    sheet.style.transition = 'none';
  }, { passive: true });

  sheet.addEventListener('touchmove', (e) => {
    if (!draggingSheet) return;
    const dy = e.touches[0].clientY - touchStartY;
    if (dy > 0 && sheet.scrollTop <= 0) {
      touchDeltaY = dy;
      sheet.style.transform = `translateY(${Math.min(340, dy)}px)`;
    } else if (dy < -5) {
      draggingSheet = false;
      sheet.style.transform = '';
    }
  }, { passive: true });

  const endTouch = () => {
    if (!draggingSheet) return;
    draggingSheet = false;
    sheet.style.transition = 'transform 0.2s ease-out';
    if (touchDeltaY > 95) {
      sheet.style.transform = '';
      closeDetailSheet();
    } else {
      sheet.style.transform = '';
    }
  };
  sheet.addEventListener('touchend', endTouch);
  sheet.addEventListener('touchcancel', endTouch);
}

/** @param {any} station */
export function openDetailSheet(station, results = true) {
  fromResults = results;
  currentHistory = null;
  historyAt = Date.now();
  lastStationId = station?.id;
  if (!station) return;
  lastFocusedBeforeSheet = /** @type {HTMLElement | null} */ (document.activeElement);
  state.detailStation = station;
  state.detailSimLiters = state.settings.tankFillLiters;
  document.body.classList.add('modal-open');
  $('app').inert = true;
  $('detailSheet').scrollTop = 0;
  renderDetailSheet();
  const overlay = $('detailOverlay');
  if (overlay) overlay.classList.remove('hidden');
  const closeBtn = $('btnSheetClose');
  if (closeBtn) closeBtn.focus();
  loadStationHistoryIntoSheet(station.id);
}

export function closeDetailSheet() {
  state.detailStation = null;
  historyLoadSeq++;
  document.body.classList.remove('modal-open');
  $('app').inert = false;
  const overlay = $('detailOverlay');
  if (overlay) overlay.classList.add('hidden');
  const restore = lastFocusedBeforeSheet?.isConnected && lastFocusedBeforeSheet !== document.body && !lastFocusedBeforeSheet.closest('dialog')
    ? lastFocusedBeforeSheet : document.querySelector('.tab-view.active .station-open[data-open-st="' + lastStationId + '"]') || $('btnAlerts');
  restore?.focus({ preventScroll: true });
  lastFocusedBeforeSheet = null;
}

/** @param {number} stationId */
async function loadStationHistoryIntoSheet(stationId) {
  const seq = ++historyLoadSeq;
  try {
    const byFuel = await fetchStationPriceHistory(stationId);
    if (seq !== historyLoadSeq || state.detailStation?.id !== stationId) return;
    const host = $('sheetHistoryHost');
    if (!host) return;

    const fuelOrder = [
      state.settings.primaryFuel,
      state.settings.secondaryFuel,
      ...FUEL_TYPES.map((f) => f.id)
    ].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);

    const pickedFuelId = fuelOrder.find((id) => id && byFuel[id] && byFuel[id].length >= 2);
    if (!pickedFuelId) {
      host.innerHTML = '';
      return;
    }

    const pts = byFuel[pickedFuelId];
    const meta = FUEL_BY_ID[pickedFuelId];
    const firstP = pts[0].price;
    const lastP = pts[pts.length - 1].price;
    const diffCts = (lastP - firstP) * 100;
    const sign = diffCts > 0.05 ? '+' : '';
    const diffColor = diffCts <= -0.5 ? 'var(--mint)' : (diffCts >= 0.5 ? 'var(--alert)' : 'var(--muted)');

    host.innerHTML = `
      <div class="slider-panel" style="margin-top:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <div>
            <div class="section-label" style="margin-bottom:2px">HISTORIQUE (${esc(meta.shortLabel)})</div>
            <div class="muted">${pts[0].day} au ${pts.at(-1).day} · ${pts.length} relevés • <strong style="color:${diffColor}">${sign}${diffCts.toFixed(1).replace('.', ',')} cts/L</strong> sur la période</div>
          </div>
          ${renderSparklineSvg(pts, meta.color, 118, 32)}
        </div>
      </div>`;
    currentHistory = host.innerHTML;
  } catch (_) { /* L’historique est facultatif. */ }
}

export function renderDetailSheet() {
  const st = state.detailStation;
  const sheet = $('detailSheet');
  if (!st || !sheet) return;

  const focused = document.activeElement;
  const focusKey = sheet.contains(focused) ? focused.id || (focused.tagName === 'SUMMARY' ? 'hoursSummary' : null) : null;
  const expanded = !!sheet.querySelector('details[open]');
  const y = sheet.scrollTop;
  const isFav = state.settings.favorites.includes(st.id);
  const openInfo = evaluateOpenStatus(st);
  const weekly = formatWeeklySchedule(st);
  const services = decodeServicesMask(st.servicesMask);

  const simFuelId = getAvailablePrice(st, state.settings.primaryFuel)
    ? state.settings.primaryFuel
    : (state.settings.secondaryFuel && getAvailablePrice(st, state.settings.secondaryFuel))
      ? state.settings.secondaryFuel
      : FUEL_TYPES.map((f) => f.id).find((id) => Boolean(getAvailablePrice(st, id)));

  const simEntry = simFuelId ? getAvailablePrice(st, simFuelId) : null;
  const simFuelMeta = simFuelId ? FUEL_BY_ID[simFuelId] : FUEL_BY_ID[state.settings.primaryFuel];
  const natAvg = simFuelId ? state.nationalStats[simFuelId]?.avg : null;

  const isRouteCtx = fromResults && (state.tab === 'route' || (state.tab === 'map' && state.mapRouteMode)) && Boolean(state.routeOptimization);
  const corridorMatch = isRouteCtx
    ? state.routeOptimization?.stations?.find((/** @type {any} */ x) => x.station.id === st.id)
    : null;
  const distFromCenterKm = haversineKm(state.center, st);

  const openPillClass = openInfo.state === 'OPEN' || openInfo.state === '24H'
    ? 'pill-mint'
    : openInfo.state === 'CLOSING_SOON'
      ? 'pill-caution'
      : openInfo.state === 'CLOSED'
        ? 'pill-alert'
        : 'pill-neutral';

  const navLabel = gpsActionLabel(state.settings.gpsApp, Boolean(corridorMatch && state.activeRoute));

  sheet.innerHTML = `
    <div class="sheet-handle" aria-hidden="true"></div>
    <div class="station-top" style="margin-bottom:10px">
      ${renderBrandMonogram(st.brand)}
      <div class="station-info">
        <div class="pills-line">
          <span class="status-pill ${st.isHighway ? 'pill-cobalt' : 'pill-neutral'}">${st.isHighway ? 'AUTOROUTE' : 'ROUTE'}</span>
          <span class="status-pill ${openPillClass}">${esc(openInfo.shortLabel)}</span>
        </div>
        <div style="font-size:18px;font-weight:900">${esc(st.brand)}</div>
        <div class="muted">${esc(stationSubtitle(st))}</div>
      </div>
      <button type="button" id="btnSheetFav" class="mini-btn ${isFav ? 'fav' : ''}" aria-label="${isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-pressed="${isFav}">${isFav ? icon('star', 20) : icon('starBorder', 20)}</button>
      <button type="button" id="btnSheetShare" class="mini-btn" style="color:var(--text)" aria-label="Partager ce bon plan">${icon('share', 19)}</button>
      <button type="button" id="btnSheetClose" class="mini-btn" style="color:var(--text)" aria-label="Fermer la fiche">${icon('close', 19)}</button>
    </div>

    <div class="station-meta-line" style="margin-bottom:12px">
      ${corridorMatch
        ? `<span style="color:var(--mint);display:inline-flex;align-items:center;gap:4px;font-weight:700">${icon('route', 15)} Km ${Math.round(corridorMatch.alongKm)} • Détour ${Formatters.distanceKm(corridorMatch.roundTripDetourKm)} A/R (~${corridorMatch.detourMinutes} min)${corridorMatch.detourVerified ? ' ✓ IGN' : ''}</span>`
        : `<span style="color:var(--alert);display:inline-flex">${icon('place', 15)}</span><span>À ${Formatters.distanceKm(distFromCenterKm)} de ${esc(state.centerLabel)}</span>`}
      <span style="display:inline-flex;margin-left:3px">${icon('schedule', 14)}</span>
      <span>${esc(openInfo.detailLabel)}</span>
    </div>

    <div class="btn-row" style="margin-bottom:14px">
      <button type="button" id="btnSheetNav" class="btn-primary">${icon('directions', 19)} <span>${esc(navLabel)}</span></button>
      <button type="button" id="btnSheetMap" class="btn-outline">${icon('map', 18)} <span>Voir carte</span></button>
    </div>

    <div class="section-label">Tarifs · ${esc(Formatters.freshness(state.syncMeta?.lastSyncMs))}</div>
    <p class="muted">Activez le suivi d’un carburant pour ses baisses de prix et retours en stock à la synchronisation.</p>
    ${FUEL_TYPES.map((f) => {
      const e = st.prices?.[f.id];
      const shortage = (st.shortages || []).includes(f.id);
      const watched = state.settings.watches.some(w => w.id === st.id && w.fuel === f.id);
      if (!e && !shortage && !watched) return '';
      const isPrimary = f.id === state.settings.primaryFuel;
      const isSecondary = f.id === state.settings.secondaryFuel;
      const freshAlert = e ? renderFreshnessAlertPill(e.ts) : '';
      return `
        <div class="fuel-detail-row ${isPrimary || isSecondary ? 'active-motor' : ''}">
          <div style="display:flex;align-items:center;gap:10px;min-width:0">
            ${renderEuBadge(f)}
            <div style="min-width:0">
              <div style="font-size:13.5px;font-weight:700;display:flex;flex-wrap:wrap;align-items:center;gap:5px">
                <span>${esc(f.displayName)}</span>
                ${isPrimary ? '<span class="status-pill pill-primary">VOTRE MOTEUR</span>' : (isSecondary ? '<span class="status-pill pill-cobalt">2e</span>' : '')}
                ${freshAlert}
              </div>
              <button type="button" class="watch-btn" id="watch${f.id}" data-watch="${f.id}" aria-label="Suivre ${esc(f.shortLabel)}" aria-pressed="${watched}">${watched ? '✓ Alerte active' : '+ Suivre'}</button>
              ${e ? `<div class="muted" style="font-size:11px">Relevé : ${esc(Formatters.freshness(e.ts))}</div>` : ''}
            </div>
          </div>
          ${shortage ? `<span class="status-pill pill-alert">RUPTURE</span>` : e ? renderTotem(e.price, isPrimary) : 'Prix NC'}
        </div>`;
    }).join('')}

    ${simEntry ? `
      <div class="slider-panel" style="margin-top:12px">
        <div class="slider-header">
          <label for="simSlider">SIMULATEUR DE PLEIN (${esc(simFuelMeta.shortLabel)})</label>
          <span id="simOutVal" class="slider-val" style="color:var(--mint)">${state.detailSimLiters} L = ${Formatters.currency(state.detailSimLiters * simEntry.price)}</span>
        </div>
        <input id="simSlider" type="range" min="${LIMITS.tank[0]}" max="${LIMITS.tank[1]}" step="1" value="${state.detailSimLiters}">
        <div id="simNatDelta" style="font-size:11.5px;margin-top:4px"></div>
      </div>` : ''}

    <div id="sheetHistoryHost">${currentHistory || ''}</div>

    ${weekly.length ? `
      <details class="hours-details" ${expanded ? 'open' : ''} style="margin-top:10px">
        <summary id="hoursSummary" class="section-label" style="cursor:pointer;color:var(--muted);margin:0">HORAIRES HEBDOMADAIRES (${esc(openInfo.shortLabel)})</summary>
        <div class="hours-table">
          ${weekly.map((row) => `
            <div class="hours-row ${row.isToday ? 'today' : ''}">
              <span>${esc(row.dayName)}</span>
              <span>${esc(row.slotsText)}</span>
            </div>`).join('')}
        </div>
      </details>` : ''}

    ${services.length ? `
      <div class="section-label" style="margin-top:12px;color:var(--muted)">SERVICES DISPONIBLES (${services.length})</div>
      <div class="chip-wrap">
        ${services.map((srv) => `<span class="chip static-chip">${esc(srv)}</span>`).join('')}
      </div>` : ''}
  `;

  sheet.scrollTop = y;
  if (focusKey) ($(focusKey) || $('btnSheetClose'))?.focus({ preventScroll: true });
  if (Date.now() - historyAt >= 4 * 3600000) {
    historyAt = Date.now();
    currentHistory = null;
    $('sheetHistoryHost').innerHTML = '';
    loadStationHistoryIntoSheet(st.id);
  }
  sheet.querySelectorAll('[data-watch]').forEach(btn => btn.onclick = () => {
    watchStation(st, btn.dataset.watch);
    refreshCallback?.(true);
    const enabled = state.settings.watches.some(w => w.id === st.id && w.fuel === btn.dataset.watch);
    btn.textContent = enabled ? '✓ Alerte active' : '+ Suivre';
    btn.setAttribute('aria-pressed', String(enabled));
    showToast(state.storageError ? 'Stockage indisponible' : enabled ? 'Alerte activée pour cette station' : 'Alerte désactivée');
  });

  const updateSimDeltaText = () => {
    const deltaEl = $('simNatDelta');
    if (!deltaEl || !simEntry || !natAvg) return;
    const diff = (natAvg - simEntry.price) * state.detailSimLiters;
    if (diff >= 0.15) {
      deltaEl.style.color = 'var(--mint)';
      deltaEl.textContent = `Économie de ${Formatters.currency(diff)} par rapport à la moyenne nationale (${Formatters.pricePerLiter(natAvg)})`;
    } else if (diff <= -0.15) {
      deltaEl.style.color = 'var(--alert)';
      deltaEl.textContent = `Surcoût de +${Formatters.currency(Math.abs(diff))} par rapport à la moyenne nationale (${Formatters.pricePerLiter(natAvg)})`;
    } else {
      deltaEl.style.color = 'var(--muted)';
      deltaEl.textContent = `Tarif aligné sur la moyenne nationale (${Formatters.pricePerLiter(natAvg)})`;
    }
  };
  updateSimDeltaText();

  const btnFav = $('btnSheetFav');
  if (btnFav) {
    btnFav.onclick = () => {
      toggleFavorite(st.id, () => {
        const active = state.settings.favorites.includes(st.id);
        btnFav.setAttribute('aria-pressed', String(active));
        btnFav.setAttribute('aria-label', active ? 'Retirer des favoris' : 'Ajouter aux favoris');
        btnFav.classList.toggle('fav', active);
        btnFav.innerHTML = icon(active ? 'star' : 'starBorder', 20);
        refreshCallback?.(true);
      });
    };
  }

  const btnShare = $('btnSheetShare');
  if (btnShare) {
    btnShare.onclick = async () => {
      const fuelMeta = FUEL_BY_ID[state.settings.primaryFuel];
      const msg = await shareStationDeal(st, fuelMeta, getAvailablePrice(st, state.settings.primaryFuel));
      if (msg) showToast(msg);
    };
  }

  const btnClose = $('btnSheetClose');
  if (btnClose) btnClose.onclick = () => closeDetailSheet();

  const btnNav = $('btnSheetNav');
  if (btnNav) {
    btnNav.onclick = () => {
      if (corridorMatch && state.activeRoute) {
        openRouteViaStation(state.activeRoute, st, state.settings.gpsApp);
      } else {
        openNavigationToStation(st, state.settings.gpsApp);
      }
    };
  }

  const btnMap = $('btnSheetMap');
  if (btnMap) {
    btnMap.onclick = () => {
      const preserveRouteMode = Boolean(corridorMatch);
      if (!preserveRouteMode && !state.nearbyMatches.some(m => m.station.id === st.id)) {
        showToast('Station hors de la zone ou des filtres actuels');
        return;
      }
      closeDetailSheet();
      state.mapFocusedStation = st;
      state.mapRouteMode = preserveRouteMode;
      if (switchTabCallback) switchTabCallback('map');
    };
  }

  const simSlider = /** @type {HTMLInputElement | null} */ ($('simSlider'));
  if (simSlider && simEntry) {
    simSlider.addEventListener('input', () => {
      state.detailSimLiters = Number(simSlider.value);
      const out = $('simOutVal');
      if (out) {
        out.textContent = `${state.detailSimLiters} L = ${Formatters.currency(state.detailSimLiters * simEntry.price)}`;
      }
      updateSimDeltaText();
    });
  }
}
