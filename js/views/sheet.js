// @ts-check
// === Fiche Détail Station (Bottom Sheet) : Simulateur Live (B11), Horaires 7j (A2), Historique 30j (A13), Gestes & Focus Trap (3.2) ===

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
import { state, toggleFavorite } from '../state.js';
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

  // Fermeture Échap + Focus Trap dans la modale (3.2)
  document.addEventListener('keydown', (e) => {
    if (!state.detailStation) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDetailSheet();
      return;
    }
    if (e.key === 'Tab') {
      const focusables = sheet.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])');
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

  // Glissement tactile vers le bas pour fermer la fiche (3.2)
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
export function openDetailSheet(station) {
  if (!station) return;
  lastFocusedBeforeSheet = /** @type {HTMLElement | null} */ (document.activeElement);
  state.detailStation = station;
  state.detailSimLiters = state.settings.tankFillLiters;
  document.body.classList.add('modal-open');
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
  const overlay = $('detailOverlay');
  if (overlay) overlay.classList.add('hidden');
  if (lastFocusedBeforeSheet && typeof lastFocusedBeforeSheet.focus === 'function') {
    lastFocusedBeforeSheet.focus();
  }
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
            <div class="section-label" style="margin-bottom:2px">HISTORIQUE 30 JOURS (${esc(meta.shortLabel)})</div>
            <div class="muted">${pts.length} relevés • <strong style="color:${diffColor}">${sign}${diffCts.toFixed(1).replace('.', ',')} cts/L</strong> sur la période</div>
          </div>
          ${renderSparklineSvg(pts, meta.color, 118, 32)}
        </div>
      </div>`;
  } catch (_) {
    /* historique optionnel silencieux hors-ligne */
  }
}

export function renderDetailSheet() {
  const st = state.detailStation;
  const sheet = $('detailSheet');
  if (!st || !sheet) return;

  const isFav = state.settings.favorites.includes(st.id);
  const openInfo = evaluateOpenStatus(st);
  const weekly = formatWeeklySchedule(st);
  const services = decodeServicesMask(st.servicesMask);

  // Choix du carburant simulé (évite tout carburant en rupture)
  const simFuelId = getAvailablePrice(st, state.settings.primaryFuel)
    ? state.settings.primaryFuel
    : (state.settings.secondaryFuel && getAvailablePrice(st, state.settings.secondaryFuel))
      ? state.settings.secondaryFuel
      : FUEL_TYPES.map((f) => f.id).find((id) => Boolean(getAvailablePrice(st, id)));

  const simEntry = simFuelId ? getAvailablePrice(st, simFuelId) : null;
  const simFuelMeta = simFuelId ? FUEL_BY_ID[simFuelId] : FUEL_BY_ID[state.settings.primaryFuel];
  const natAvg = simFuelId ? state.nationalStats[simFuelId]?.avg : null;

  // Contexte distance ou trajet
  const isRouteCtx = (state.tab === 'route' || (state.tab === 'map' && state.mapRouteMode)) && Boolean(state.routeOptimization);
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
      <button type="button" id="btnSheetFav" class="mini-btn ${isFav ? 'fav' : ''}" aria-label="${isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-pressed="${isFav}">${isFav ? '★' : '☆'}</button>
      <button type="button" id="btnSheetShare" class="mini-btn" aria-label="Partager ce bon plan">📤</button>
      <button type="button" id="btnSheetClose" class="mini-btn" aria-label="Fermer la fiche">✕</button>
    </div>

    <div class="muted" style="margin-bottom:12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center">
      ${corridorMatch
        ? `<span style="color:var(--mint);font-weight:700">🛣️ Km ${Math.round(corridorMatch.alongKm)} • Détour ${Formatters.distanceKm(corridorMatch.roundTripDetourKm)} A/R (~${corridorMatch.detourMinutes} min)${corridorMatch.detourVerified ? ' ✓ IGN' : ''}</span>`
        : `<span>📍 À ${Formatters.distanceKm(distFromCenterKm)} de ${esc(state.centerLabel)}</span>`}
      <span>• ${esc(openInfo.detailLabel)}</span>
    </div>

    <div class="btn-row" style="margin-bottom:14px">
      <button type="button" id="btnSheetNav" class="btn-primary">🧭 ${esc(navLabel)}</button>
      <button type="button" id="btnSheetMap" class="btn-outline">🗺️ Voir carte</button>
    </div>

    <div class="section-label">TARIFS EN DIRECT (PRIX-CARBURANTS.GOUV.FR)</div>
    ${FUEL_TYPES.map((f) => {
      const e = st.prices?.[f.id];
      const shortage = (st.shortages || []).includes(f.id);
      if (!e && !shortage) return '';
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
                ${isPrimary ? '<span class="status-pill pill-primary">MOTEUR</span>' : (isSecondary ? '<span class="status-pill pill-cobalt">2e</span>' : '')}
                ${freshAlert}
              </div>
              ${e ? `<div class="muted" style="font-size:11px">Relevé : ${esc(Formatters.freshness(e.ts))}</div>` : ''}
            </div>
          </div>
          ${shortage ? `<span class="status-pill pill-alert">RUPTURE</span>` : renderTotem(e.price, isPrimary)}
        </div>`;
    }).join('')}

    ${simEntry ? `
      <div class="slider-panel" style="margin-top:12px">
        <div class="slider-header">
          <label for="simSlider">SIMULATEUR DE PLEIN (${esc(simFuelMeta.shortLabel)})</label>
          <span id="simOutVal" class="slider-val" style="color:var(--mint)">${state.detailSimLiters} L = ${Formatters.currency(state.detailSimLiters * simEntry.price)}</span>
        </div>
        <input id="simSlider" type="range" min="10" max="100" step="1" value="${state.detailSimLiters}">
        <div id="simNatDelta" style="font-size:11.5px;margin-top:4px"></div>
      </div>` : ''}

    <div id="sheetHistoryHost"></div>

    ${weekly.length ? `
      <details class="hours-details" style="margin-top:10px">
        <summary class="section-label" style="cursor:pointer;color:var(--muted);margin:0">HORAIRES HEBDOMADAIRES (${esc(openInfo.shortLabel)})</summary>
        <div class="hours-table">
          ${weekly.map((row) => `
            <div class="hours-row ${row.isToday ? 'today' : ''}">
              <span>${esc(row.dayName)}</span>
              <span>${esc(row.slotsText)}</span>
            </div>`).join('')}
        </div>
      </details>` : ''}

    ${services.length ? `
      <div class="section-label" style="margin-top:12px;color:var(--muted)">SERVICES (${services.length})</div>
      <div class="chip-wrap">
        ${services.map((srv) => `<span class="chip static-chip">${esc(srv)}</span>`).join('')}
      </div>` : ''}
  `;

  // Mise à jour initiale et dynamique de l'économie vs moyenne nationale (fix B11)
  const updateSimDeltaText = () => {
    const deltaEl = $('simNatDelta');
    if (!deltaEl || !simEntry || !natAvg) return;
    const diff = (natAvg - simEntry.price) * state.detailSimLiters;
    if (diff >= 0.15) {
      deltaEl.style.color = 'var(--mint)';
      deltaEl.textContent = `Économie de ${Formatters.currency(diff)} vs moyenne nationale (${Formatters.pricePerLiter(natAvg)})`;
    } else if (diff <= -0.15) {
      deltaEl.style.color = 'var(--alert)';
      deltaEl.textContent = `Surcoût de +${Formatters.currency(Math.abs(diff))} vs moyenne nationale (${Formatters.pricePerLiter(natAvg)})`;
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
        renderDetailSheet();
        if (refreshCallback) refreshCallback();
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
      // Fix B8 : préserver mapRouteMode si la fiche a été ouverte depuis l'onglet Carte !
      const preserveRouteMode = state.tab === 'map'
        ? state.mapRouteMode
        : (state.tab === 'route' && Boolean(state.routeOptimization));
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
