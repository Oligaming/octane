// @ts-check
// === Onglet 3 : CARTE INTERACTIVE (Thème Unique « Asphalte » Sombre + Icônes Icons.Rounded.*) ===

import { Formatters, haversineKm, getAvailablePrice } from '../engine.js';
import {
  reverseGeocode,
  openNavigationToStation,
  openRouteViaStation,
  gpsActionLabel
} from '../api.js';
import { state, setCenter } from '../state.js';
import { openDetailSheet } from './sheet.js';
import { icon } from '../icons.js';
import {
  $,
  esc,
  showToast,
  renderTotem,
  renderBrandMonogram,
  stationSubtitle,
  renderOpenStatusPill
} from '../ui.js';

const DARK_BASE_URL = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
const DARK_LABELS_URL = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
const OSM_FALLBACK_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const MAP_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">contributeurs OpenStreetMap</a> • Esri';

/** @type {Promise<boolean> | null} */
let leafletLoadPromise = null;
/** @type {any} */
let leafletMap = null;
/** @type {any} */
let baseTileLayer = null;
/** @type {any} */
let labelTileLayer = null;
let usingOsmFallback = false;
/** @type {any} */
let overlayGroup = null;
/** @type {any} */
let markersGroup = null;
/** @type {(() => void) | null} */
let onAreaSearchedFn = null;

/**
 * @param {{ onAreaSearched: () => void }} deps
 */
export function initMapView(deps) {
  onAreaSearchedFn = deps.onAreaSearched;
}

/**
 * @returns {Promise<boolean>}
 */
function ensureLeafletLoaded() {
  // @ts-ignore
  if (typeof window.L !== 'undefined') return Promise.resolve(true);
  if (leafletLoadPromise) return leafletLoadPromise;

  leafletLoadPromise = new Promise((resolve) => {
    if (!document.getElementById('leafletCssLink')) {
      const link = document.createElement('link');
      link.id = 'leafletCssLink';
      link.rel = 'stylesheet';
      link.href = './vendor/leaflet/leaflet.css';
      document.head.appendChild(link);
    }
    const script = document.createElement('script');
    script.src = './vendor/leaflet/leaflet.js';
    script.onload = () => {
      // @ts-ignore
      resolve(typeof window.L !== 'undefined');
    };
    script.onerror = () => {
      leafletLoadPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return leafletLoadPromise;
}

function mountAsphalteTiles() {
  // @ts-ignore
  const L = window.L;
  if (!leafletMap || !L || baseTileLayer) return;
  const host = $('leafletMap');

  let tileErrors = 0;
  baseTileLayer = L.tileLayer(DARK_BASE_URL, {
    maxNativeZoom: 16,
    maxZoom: 19,
    attribution: MAP_ATTRIBUTION
  });
  baseTileLayer.on('tileerror', () => {
    tileErrors++;
    if (!usingOsmFallback && tileErrors >= 4) {
      usingOsmFallback = true;
      if (labelTileLayer) {
        leafletMap.removeLayer(labelTileLayer);
        labelTileLayer = null;
      }
      if (baseTileLayer) leafletMap.removeLayer(baseTileLayer);
      baseTileLayer = L.tileLayer(OSM_FALLBACK_URL, { maxZoom: 19, attribution: MAP_ATTRIBUTION }).addTo(leafletMap);
      if (host) host.classList.add('osm-dark-fallback');
    }
  });
  baseTileLayer.addTo(leafletMap);

  labelTileLayer = L.tileLayer(DARK_LABELS_URL, {
    maxNativeZoom: 16,
    maxZoom: 19,
    pane: 'tilePane'
  }).addTo(leafletMap);
}

function ensureMapInitialized() {
  // @ts-ignore
  const L = window.L;
  if (leafletMap || !L) return;
  const host = $('leafletMap');
  if (!host) return;

  leafletMap = L.map('leafletMap', { zoomControl: false }).setView([state.center.lat, state.center.lon], 12);
  L.control.zoom({ position: 'bottomleft', zoomInTitle: 'Zoom avant', zoomOutTitle: 'Zoom arrière' }).addTo(leafletMap);
  mountAsphalteTiles();
  overlayGroup = L.layerGroup().addTo(leafletMap);
  markersGroup = L.layerGroup().addTo(leafletMap);

  leafletMap.on('click', () => {
    if (state.mapFocusedStation) {
      state.mapFocusedStation = null;
      renderMapFloatingCard();
      redrawMarkersOnly();
    }
  });


  leafletMap.on('moveend', () => {
    if (state.tab !== 'map') return;
    redrawMarkersOnly();
    const isRouteMode = state.mapRouteMode && Boolean(state.routeOptimization);
    const btnArea = $('btnSearchMapArea');
    if (!btnArea) return;
    if (isRouteMode) {
      btnArea.classList.add('hidden');
      return;
    }
    const c = leafletMap.getCenter();
    const movedKm = haversineKm(state.center, { lat: c.lat, lon: c.lng });
    if (movedKm >= 2.2) {
      state.mapMovedCenter = { lat: c.lat, lon: c.lng };
      btnArea.classList.remove('hidden');
    } else {
      state.mapMovedCenter = null;
      btnArea.classList.add('hidden');
    }
  });
}

/** @type {Array<{ station: any, price: number, cls: string, isWin: boolean }>} */
let currentMarkerCandidates = [];

function redrawMarkersOnly() {
  // @ts-ignore
  const L = window.L;
  if (!leafletMap || !markersGroup || !L) return;
  markersGroup.clearLayers();

  const zoom = leafletMap.getZoom();
  const focusedId = state.mapFocusedStation?.id;
  const bounds = leafletMap.getBounds().pad(0.1);
  // Les étiquettes ont une largeur réelle. Ancrer les groupes sur la première
  // station garde leur centre stable et laisse la priorité au point sélectionné.
  const groups = [];
  const visible = currentMarkerCandidates.filter(item => bounds.contains([item.station.lat, item.station.lon]));
  const priority = item => item.station.id === focusedId ? 2 : Number(item.isWin);
  visible.sort((a,b) => priority(b) - priority(a));
  for (const item of visible) {
    const pt = leafletMap.latLngToContainerPoint([item.station.lat, item.station.lon]);
    const group = groups.find(g => Math.abs(g.pt.x - pt.x) < 112 && Math.abs(g.pt.y - pt.y) < 36);
    if (group) group.items.push(item);
    else groups.push({ pt, items: [item] });
  }
  for (const {items} of groups) {
    const first = items[0];
    const st = first.station;
    if (items.length === 1) {
      addSinglePriceMarker(st, first.price, first.cls, first.isWin, st.id === focusedId);
      continue;
    }
    const minP = Math.min(...items.map(it => it.price));
    const shownPrice = first.isWin ? first.price : minP;
    const label = items.length + ' stations · ' + (first.isWin ? 'sélection ' : 'dès ') + Formatters.pricePerLiter(shownPrice);
    const pin = L.divIcon({ className: 'pin-zero-anchor', iconSize: [0,0], iconAnchor: [0,0],
      html: `<div class="price-pin cluster ${first.isWin ? 'winner' : ''} ${st.id === focusedId ? 'focused' : ''}">${first.isWin ? '★ ' : ''}${items.length} · ${shownPrice.toFixed(3).replace('.', ',')}</div>` });
    const marker = L.marker([st.lat,st.lon], { icon: pin, title: label, zIndexOffset: priority(first) * 500 }).addTo(markersGroup);
    marker.getElement()?.setAttribute('aria-label', label);
    marker.on('click', () => {
      if (zoom < 19 && items.length > 10 && !priority(first)) {
        leafletMap.setView([st.lat, st.lon], Math.min(19, zoom + 2));
        return;
      }
      // À très fort zoom, des stations peuvent partager la même coordonnée.
      const list = $('mapGroup');
      list.innerHTML = '<div class="library-head"><strong>Stations proches</strong><button class="icon-btn" aria-label="Fermer">' + icon('close') + '</button></div>' +
        items.map(it => `<button class="row-main" data-id="${it.station.id}">${it.isWin ? '★ ' : ''}${esc(it.station.brand)} · ${Formatters.pricePerLiter(it.price)}<small>${esc(stationSubtitle(it.station))}</small></button>`).join('');
      list.onclick = e => {
        const btn = e.target.closest('button');
        if (!btn) return;
        list.close();
        // Une synchronisation ou une vérification IGN peut avoir renouvelé le groupe ouvert.
        const selected = currentMarkerCandidates.find(it => it.station.id === Number(btn.dataset.id));
        if (btn.dataset.id && !selected) showToast('Cette station ne fait plus partie des résultats.');
        if (selected) {
          state.mapFocusedStation = selected.station;
          leafletMap.setView([selected.station.lat,selected.station.lon], Math.max(zoom, 15));
          renderMapFloatingCard();
          redrawMarkersOnly();
        }
      };
      list.showModal();
    });
  }
}

/**
 * @param {any} station
 * @param {number} price
 * @param {string} cls
 * @param {boolean} isWin
 * @param {boolean} isFocused
 */
function addSinglePriceMarker(station, price, cls, isWin, isFocused) {
  // @ts-ignore
  const L = window.L;
  const txt = `${isWin ? '★ ' : ''}${price.toFixed(3).replace('.', ',')}`;
  const focusCls = isFocused ? 'focused' : '';
  const iconDiv = L.divIcon({
    className: 'pin-zero-anchor',
    html: `<div class="price-pin ${cls} ${focusCls}">${txt}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
  const zOffset = isFocused ? 1400 : (isWin ? 1000 : 0);
  const m = L.marker([station.lat, station.lon], { icon: iconDiv, zIndexOffset: zOffset }).addTo(markersGroup);
  m.getElement()?.setAttribute('aria-label', station.brand + ' · ' + stationSubtitle(station) + ' · ' + Formatters.pricePerLiter(price));
  m.on('click', (/** @type {any} */ ev) => {
    L.DomEvent.stopPropagation(ev);
    state.mapFocusedStation = station;
    leafletMap.panTo([station.lat, station.lon]);
    renderMapFloatingCard();
    redrawMarkersOnly();
  });
}

/**
 * @param {boolean} [forceFit]
 */
export async function renderMapTab(forceFit = false) {
  const ok = await ensureLeafletLoaded();
  const host = $('leafletMap');
  if (!ok) {
    if (host) {
      host.innerHTML = `
        <div class="empty-state" style="margin:72px 16px">
          <div style="font-weight:700">Carte indisponible hors connexion</div>
          <div class="muted" style="margin-top:6px">Reconnectez-vous une première fois pour charger le moteur cartographique.</div>
        </div>`;
    }
    return;
  }

  if (state.tab !== 'map') return;
  ensureMapInitialized();
  // @ts-ignore
  const L = window.L;
  if (!leafletMap || !L) return;

  setTimeout(() => leafletMap.invalidateSize(), 50);

  const opt = state.routeOptimization;
  const isRouteMode = state.mapRouteMode && Boolean(opt);

  const activeItems = isRouteMode ? opt.stations : state.nearbyMatches;
  const previous = state.mapFocusedStation;
  state.mapFocusedStation = previous && activeItems.find(it => it.station.id === previous.id)?.station || null;
  if (previous && !state.mapFocusedStation) forceFit = true;
  $('mapBestLabel').textContent = isRouteMode ? 'Coût total' : sortLabel();
  const modeBar = $('mapModeBar');
  if (modeBar) {
    modeBar.innerHTML = `
      <button type="button" class="map-mode-btn ${!isRouteMode ? 'active' : ''}" id="mapModeAround" aria-pressed="${!isRouteMode}">
        ${icon('myLocation', 15)} <span>Autour (${state.nearbyMatches.length})</span>
      </button>
      ${opt ? `<button type="button" class="map-mode-btn ${isRouteMode ? 'active' : ''}" id="mapModeRoute" aria-pressed="${isRouteMode}">
        ${icon('route', 15)} <span>Trajet (${opt.stations.length})</span>
      </button>` : ''}
    `;
    const btnAround = $('mapModeAround');
    if (btnAround) {
      btnAround.onclick = () => {
        state.mapRouteMode = false;
        state.mapFocusedStation = null;
        renderMapTab(true);
      };
    }
    const btnRoute = $('mapModeRoute');
    if (btnRoute) {
      btnRoute.onclick = () => {
        state.mapRouteMode = true;
        state.mapFocusedStation = null;
        renderMapTab(true);
      };
    }
  }

  const btnArea = $('btnSearchMapArea');
  if (btnArea && !btnArea.dataset.wired) {
    btnArea.dataset.wired = '1';
    btnArea.onclick = async () => {
      if (!leafletMap) return;
      const c = leafletMap.getCenter();
      setCenter({lat:c.lat, lon:c.lng}, 'Zone carte');
      const request = state.locationSeq;
      btnArea.classList.add('hidden');
      renderMapTab(false);
      onAreaSearchedFn?.();
      const city = await reverseGeocode(c.lat, c.lng);
      if (city && request === state.locationSeq && state.center.lat === c.lat && state.center.lon === c.lng) {
        state.centerLabel = state.centerAddress = city;
        onAreaSearchedFn?.();
        showToast(`Radar centré sur ${city}`);
      }
    };
  }

  overlayGroup.clearLayers();
  currentMarkerCandidates = [];

  if (isRouteMode && opt) {
    if (btnArea) btnArea.classList.add('hidden');

    const polyPts = opt.route.polyline
      .map((/** @type {any} */ p) => [p.lat, p.lon]);
    const poly = L.polyline(polyPts, { color: '#38BDF8', weight: 5, opacity: 0.9 }).addTo(overlayGroup);

    const startIcon = L.divIcon({
      className: 'pin-zero-anchor',
      html: `<div class="endpoint-pin start" title="Départ : ${esc(opt.route.originLabel)}">D</div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    const endIcon = L.divIcon({
      className: 'pin-zero-anchor',
      html: `<div class="endpoint-pin end" title="Arrivée : ${esc(opt.route.destinationLabel)}">A</div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    L.marker([opt.route.origin.lat, opt.route.origin.lon], { icon: startIcon, zIndexOffset: -950, interactive: false }).addTo(overlayGroup);
    L.marker([opt.route.destination.lat, opt.route.destination.lon], { icon: endIcon, zIndexOffset: -950, interactive: false }).addTo(overlayGroup);

    const bestId = (opt.bestByNet || opt.bestByPrice)?.station.id;
    const span = Math.max(0.02, opt.maxPrice - opt.minPrice);

    for (const item of opt.stations) {
      const isWin = item.station.id === bestId;
      const ratio = (item.entry.price - opt.minPrice) / span;
      const cls = isWin ? 'winner' : ratio <= 0.25 ? 'good' : ratio > 0.68 ? 'expensive' : '';
      currentMarkerCandidates.push({ station: item.station, price: item.entry.price, cls, isWin });
    }


    if (forceFit) {
      if (state.mapFocusedStation) {
        leafletMap.setView([state.mapFocusedStation.lat, state.mapFocusedStation.lon], 13);
      } else {
        leafletMap.fitBounds(poly.getBounds(), { padding: [46, 46] });
      }
    }
  } else {
    const centerIcon = L.divIcon({
      className: 'pin-zero-anchor',
      html: `<div class="user-center-dot" title="${esc(state.centerLabel)}"></div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
    L.marker([state.center.lat, state.center.lon], { icon: centerIcon, interactive: false }).addTo(overlayGroup);
    const radiusCircle = L.circle([state.center.lat, state.center.lon], {
      radius: state.settings.nearbyRadiusKm * 1000,
      color: '#38BDF8',
      weight: 1.4,
      opacity: 0.45,
      dashArray: '6 6',
      fillColor: '#38BDF8',
      fillOpacity: 0.04,
      interactive: false
    }).addTo(overlayGroup);

    const bestId = state.nearbyMatches[0]?.station.id;
    const topNearby = state.nearbyMatches;
    let minP = Infinity;
    let maxP = -Infinity;
    for (const m of topNearby) {
      if (m.entry.price < minP) minP = m.entry.price;
      if (m.entry.price > maxP) maxP = m.entry.price;
    }
    const span = Math.max(0.02, maxP - minP);

    for (const m of topNearby) {
      const isWin = m.station.id === bestId;
      const ratio = (m.entry.price - minP) / span;
      const cls = isWin ? 'winner' : ratio <= 0.25 ? 'good' : ratio > 0.68 ? 'expensive' : '';
      currentMarkerCandidates.push({ station: m.station, price: m.entry.price, cls, isWin });
    }


    if (forceFit) {
      if (state.mapFocusedStation) {
        leafletMap.setView([state.mapFocusedStation.lat, state.mapFocusedStation.lon], 14);
      } else {
        leafletMap.fitBounds(radiusCircle.getBounds(), { padding: [24, 24] });
      }
      if (btnArea) btnArea.classList.add('hidden');
    }
  }

  redrawMarkersOnly();
  renderMapFloatingCard();
}

function sortLabel() {
  return ({ LOWEST_PRICE: 'Moins cher', FRESHEST: 'Plus récent', CLOSEST: 'Plus proche' })[state.nearbySort] || 'Compromis';
}

export function renderMapFloatingCard() {
  const box = $('mapFloatingCard');
  const legend = $('mapLegend');
  if (!box) return;
  const st = state.mapFocusedStation;
  if (!st) {
    box.classList.add('hidden');
    legend?.classList.remove('hidden');
    return;
  }
  box.classList.remove('hidden');
  legend?.classList.add('hidden');

  const isRouteMode = state.mapRouteMode && Boolean(state.routeOptimization);
  const bestId = isRouteMode
    ? (state.routeOptimization?.bestByNet || state.routeOptimization?.bestByPrice)?.station.id
    : state.nearbyMatches[0]?.station.id;
  const isWinner = st.id === bestId;

  const entry = getAvailablePrice(st, state.settings.primaryFuel);
  const corridor = isRouteMode
    ? state.routeOptimization?.stations.find((/** @type {any} */ x) => x.station.id === st.id)
    : null;
  const distKm = haversineKm(state.center, st);
  const navLabel = gpsActionLabel(state.settings.gpsApp, Boolean(isRouteMode && state.activeRoute));

  box.innerHTML = `
    <div class="station-top">
      ${renderBrandMonogram(st.brand)}
      <div class="station-info">
        <div class="pills-line">
          ${isWinner ? '<span class="status-pill pill-mint">★ ' + (isRouteMode ? 'Coût total' : sortLabel()) + '</span>' : ''}
          ${renderOpenStatusPill(st)}
        </div>
        <div class="station-name">${esc(st.brand)}</div>
        <div class="station-addr">${esc(stationSubtitle(st))}</div>
      </div>
      ${entry ? renderTotem(entry.price, isWinner) : ''}
      <button type="button" id="btnCloseMapCard" class="mini-btn" aria-label="Fermer l’aperçu">${icon('close', 18)}</button>
    </div>
    <div class="muted">Relevé · ${Formatters.freshness(entry?.ts)} · Synchro ${Formatters.freshness(state.syncMeta?.lastSyncMs)}</div>
    ${corridor
      ? `<div style="font-size:12px;color:var(--mint);font-weight:700;margin-top:8px">Km ${Math.round(corridor.alongKm)} • Détour +${Formatters.distanceKm(corridor.roundTripDetourKm)} A/R (~${corridor.detourMinutes} min)${corridor.detourVerified ? ' ✓ IGN' : ' estimé'} • Plein ${Formatters.currency(corridor.fillCost)}</div>`
      : `<div class="station-meta-line" style="margin-top:8px"><span style="color:var(--alert);display:inline-flex">${icon('place', 14)}</span><span>À ${Formatters.distanceKm(distKm)} de ${esc(state.centerLabel)}</span></div>`}
    <div class="btn-row">
      <button type="button" id="btnMapOpenDetail" class="btn-outline">${icon('info', 17)} <span>Tous les prix</span></button>
      <button type="button" id="btnMapNav" class="btn-primary">${icon('directions', 18)} <span>${esc(navLabel)}</span></button>
    </div>
  `;

  const btnClose = $('btnCloseMapCard');
  if (btnClose) {
    btnClose.onclick = () => {
      state.mapFocusedStation = null;
      renderMapFloatingCard();
      redrawMarkersOnly();
    };
  }
  const btnDetail = $('btnMapOpenDetail');
  if (btnDetail) btnDetail.onclick = () => openDetailSheet(st);

  const btnNav = $('btnMapNav');
  if (btnNav) {
    btnNav.onclick = () => {
      if (isRouteMode && !state.routeOptimization?.stations.some(it => it.station.id === st.id)) return;
      if (isRouteMode && state.activeRoute) openRouteViaStation(state.activeRoute, st, state.settings.gpsApp);
      else openNavigationToStation(st, state.settings.gpsApp);
    };
  }
}
