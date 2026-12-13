// @ts-check
// === Onglet 3 : CARTE INTERACTIVE (Lazy Leaflet Local O8, CARTO Natif Jour/Nuit O17, Clustering & Zone A11, Fix B7/B8/B9/B15/B16) ===

import { Formatters, haversineKm, getAvailablePrice } from '../engine.js';
import {
  reverseGeocode,
  openNavigationToStation,
  openRouteViaStation,
  gpsActionLabel
} from '../api.js';
import { state, recomputeNearby } from '../state.js';
import { openDetailSheet } from './sheet.js';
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
const IGN_LIGHT_URL =
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
  '&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png' +
  '&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
const OSM_FALLBACK_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const MAP_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">contributeurs OpenStreetMap</a> ' +
  '© <a href="https://geoservices.ign.fr/" target="_blank" rel="noopener">IGN</a> • Esri';

/** @type {Promise<boolean> | null} */
let leafletLoadPromise = null;
/** @type {any} */
let leafletMap = null;
/** @type {any} */
let baseTileLayer = null;
/** @type {any} */
let labelTileLayer = null;
let currentTileTheme = '';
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
 * Charge Leaflet (CSS + JS) localement à la demande uniquement à l'ouverture de l'onglet Carte (O8).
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

function activeThemeName() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function syncMapTileTheme() {
  // @ts-ignore
  const L = window.L;
  if (!leafletMap || !L) return;
  const theme = activeThemeName();
  const host = $('leafletMap');
  if (host) host.classList.toggle('osm-dark-fallback', usingOsmFallback && theme === 'dark');

  if (usingOsmFallback) {
    if (labelTileLayer) {
      leafletMap.removeLayer(labelTileLayer);
      labelTileLayer = null;
    }
    return;
  }
  if (baseTileLayer && currentTileTheme === theme) return;

  currentTileTheme = theme;
  if (baseTileLayer) {
    leafletMap.removeLayer(baseTileLayer);
    baseTileLayer = null;
  }
  if (labelTileLayer) {
    leafletMap.removeLayer(labelTileLayer);
    labelTileLayer = null;
  }

  let tileErrors = 0;
  const onTileError = () => {
    tileErrors++;
    if (!usingOsmFallback && tileErrors >= 4) {
      usingOsmFallback = true;
      if (labelTileLayer) {
        leafletMap.removeLayer(labelTileLayer);
        labelTileLayer = null;
      }
      if (baseTileLayer) leafletMap.removeLayer(baseTileLayer);
      baseTileLayer = L.tileLayer(OSM_FALLBACK_URL, { maxZoom: 19, attribution: MAP_ATTRIBUTION }).addTo(leafletMap);
      if (host) host.classList.toggle('osm-dark-fallback', activeThemeName() === 'dark');
    }
  };

  if (theme === 'dark') {
    baseTileLayer = L.tileLayer(DARK_BASE_URL, {
      maxNativeZoom: 16,
      maxZoom: 19,
      attribution: MAP_ATTRIBUTION
    });
    baseTileLayer.on('tileerror', onTileError);
    baseTileLayer.addTo(leafletMap);

    labelTileLayer = L.tileLayer(DARK_LABELS_URL, {
      maxNativeZoom: 16,
      maxZoom: 19,
      pane: 'tilePane'
    }).addTo(leafletMap);
  } else {
    baseTileLayer = L.tileLayer(IGN_LIGHT_URL, {
      maxNativeZoom: 18,
      maxZoom: 19,
      attribution: MAP_ATTRIBUTION
    });
    baseTileLayer.on('tileerror', onTileError);
    baseTileLayer.addTo(leafletMap);
  }
}

function ensureMapInitialized() {
  // @ts-ignore
  const L = window.L;
  if (leafletMap || !L) return;
  const host = $('leafletMap');
  if (!host) return;

  leafletMap = L.map('leafletMap', { zoomControl: false }).setView([state.center.lat, state.center.lon], 12);
  syncMapTileTheme();
  overlayGroup = L.layerGroup().addTo(leafletMap);
  markersGroup = L.layerGroup().addTo(leafletMap);

  // Clic sur le fond de carte -> ferme la carte flottante
  leafletMap.on('click', () => {
    if (state.mapFocusedStation) {
      state.mapFocusedStation = null;
      renderMapFloatingCard();
      redrawMarkersOnly();
    }
  });

  // Recalcule le clustering adaptatif au zoom et affiche "Rechercher dans cette zone" au déplacement (A11)
  leafletMap.on('zoomend', () => {
    if (state.tab === 'map') redrawMarkersOnly();
  });

  leafletMap.on('moveend', () => {
    if (state.tab !== 'map') return;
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

/**
 * Dessine les marqueurs avec clustering adaptatif à faible zoom (A11), centrage CSS exact (B16)
 * et présence garantie de la station focalisée (B7).
 */
function redrawMarkersOnly() {
  // @ts-ignore
  const L = window.L;
  if (!leafletMap || !markersGroup || !L) return;
  markersGroup.clearLayers();

  const zoom = leafletMap.getZoom();
  const focusedId = state.mapFocusedStation?.id;
  const shouldCluster = zoom <= 10 && currentMarkerCandidates.length > 18;
  const cellPx = zoom <= 7 ? 56 : zoom <= 9 ? 48 : 38;

  /** @type {Map<string, Array<{ station: any, price: number, cls: string, isWin: boolean }>>} */
  const buckets = new Map();

  for (const item of currentMarkerCandidates) {
    const isFocused = item.station.id === focusedId;
    if (!shouldCluster || item.isWin || isFocused) {
      addSinglePriceMarker(item.station, item.price, item.cls, item.isWin, isFocused);
      continue;
    }
    const pt = leafletMap.latLngToContainerPoint([item.station.lat, item.station.lon]);
    const key = `${Math.floor(pt.x / cellPx)}:${Math.floor(pt.y / cellPx)}`;
    let b = buckets.get(key);
    if (!b) {
      b = [];
      buckets.set(key, b);
    }
    b.push(item);
  }

  for (const group of buckets.values()) {
    if (group.length === 1) {
      const g = group[0];
      addSinglePriceMarker(g.station, g.price, g.cls, g.isWin, false);
    } else {
      let minP = Infinity;
      let sumLat = 0;
      let sumLon = 0;
      for (const g of group) {
        if (g.price < minP) minP = g.price;
        sumLat += g.station.lat;
        sumLon += g.station.lon;
      }
      const cLat = sumLat / group.length;
      const cLon = sumLon / group.length;
      const icon = L.divIcon({
        className: 'pin-zero-anchor',
        html: `<div class="price-pin cluster">${group.length} • ${minP.toFixed(2).replace('.', ',')}</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      const marker = L.marker([cLat, cLon], { icon, zIndexOffset: 200 }).addTo(markersGroup);
      marker.on('click', (/** @type {any} */ ev) => {
        L.DomEvent.stopPropagation(ev);
        leafletMap.setView([cLat, cLon], Math.min(15, zoom + 2));
      });
    }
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
  const icon = L.divIcon({
    className: 'pin-zero-anchor',
    html: `<div class="price-pin ${cls} ${focusCls}">${txt}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
  const zOffset = isFocused ? 1400 : (isWin ? 1000 : 0);
  const m = L.marker([station.lat, station.lon], { icon, zIndexOffset: zOffset }).addTo(markersGroup);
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

  ensureMapInitialized();
  // @ts-ignore
  const L = window.L;
  if (!leafletMap || !L) return;

  syncMapTileTheme();
  setTimeout(() => leafletMap.invalidateSize(), 50);

  const opt = state.routeOptimization;
  const isRouteMode = state.mapRouteMode && Boolean(opt);

  const modeBar = $('mapModeBar');
  if (modeBar) {
    modeBar.innerHTML = `
      <button type="button" class="map-mode-btn ${!isRouteMode ? 'active' : ''}" id="mapModeAround" aria-pressed="${!isRouteMode}">
        Autour (${state.nearbyMatches.length})
      </button>
      ${opt ? `<button type="button" class="map-mode-btn ${isRouteMode ? 'active' : ''}" id="mapModeRoute" aria-pressed="${isRouteMode}">
        Trajet (${opt.stations.length})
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
      state.center = { lat: c.lat, lon: c.lng };
      state.usingGps = false;
      state.centerLabel = 'Zone carte';
      state.mapMovedCenter = null;
      btnArea.classList.add('hidden');
      recomputeNearby();
      renderMapTab(false);
      onAreaSearchedFn?.();
      const city = await reverseGeocode(c.lat, c.lng);
      if (city) {
        state.centerLabel = city;
        onAreaSearchedFn?.();
        showToast(`Radar centré sur ${city}`);
      }
    };
  }

  overlayGroup.clearLayers();
  currentMarkerCandidates = [];

  if (isRouteMode && opt) {
    if (btnArea) btnArea.classList.add('hidden');

    // O16 : Utilise la polyligne échantillonnée (~2 500 pts au lieu de 27 000 pts)
    const polyPts = (state.activeSampled?.points?.length >= 2 ? state.activeSampled.points : opt.route.polyline)
      .map((/** @type {any} */ p) => [p.lat, p.lon]);
    const poly = L.polyline(polyPts, { color: '#38BDF8', weight: 5, opacity: 0.9 }).addTo(overlayGroup);

    // Marqueurs Départ & Arrivée (A11)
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
    L.marker([opt.route.origin.lat, opt.route.origin.lon], { icon: startIcon, zIndexOffset: 950, interactive: false }).addTo(overlayGroup);
    L.marker([opt.route.destination.lat, opt.route.destination.lon], { icon: endIcon, zIndexOffset: 950, interactive: false }).addTo(overlayGroup);

    const bestId = (opt.bestByNet || opt.bestByPrice)?.station.id;
    const span = Math.max(0.02, opt.maxPrice - opt.minPrice);

    // Fix B9 : toujours sélectionner les 90 meilleures stations par coût net (indépendamment du tri de liste)
    const topByNet = [...opt.stations]
      .sort((a, b) => Number(a.exceedsRealDetour) - Number(b.exceedsRealDetour) || a.netCost - b.netCost)
      .slice(0, 90);

    const includedIds = new Set();
    for (const item of topByNet) {
      includedIds.add(item.station.id);
      const isWin = item.station.id === bestId;
      const ratio = (item.entry.price - opt.minPrice) / span;
      const cls = isWin ? 'winner' : ratio <= 0.25 ? 'good' : ratio > 0.68 ? 'expensive' : '';
      currentMarkerCandidates.push({ station: item.station, price: item.entry.price, cls, isWin });
    }

    // Fix B7 : garantit la présence de `mapFocusedStation` même si elle est hors Top 90
    if (state.mapFocusedStation && !includedIds.has(state.mapFocusedStation.id)) {
      const e = getAvailablePrice(state.mapFocusedStation, state.settings.primaryFuel);
      if (e) {
        currentMarkerCandidates.push({
          station: state.mapFocusedStation,
          price: e.price,
          cls: state.mapFocusedStation.id === bestId ? 'winner' : '',
          isWin: state.mapFocusedStation.id === bestId
        });
      }
    }

    if (forceFit) {
      if (state.mapFocusedStation) {
        leafletMap.setView([state.mapFocusedStation.lat, state.mapFocusedStation.lon], 13);
      } else {
        leafletMap.fitBounds(poly.getBounds(), { padding: [46, 46] });
      }
    }
  } else {
    // Mode Autour : Marqueur de référence utilisateur + Cercle de rayon (A11)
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
    // Fix B9 : sélectionne les 90 meilleures stations par smartScore
    const topNearby = [...state.nearbyMatches]
      .sort((a, b) => a.smartScore - b.smartScore)
      .slice(0, 90);

    let minP = Infinity;
    let maxP = -Infinity;
    for (const m of topNearby) {
      if (m.entry.price < minP) minP = m.entry.price;
      if (m.entry.price > maxP) maxP = m.entry.price;
    }
    const span = Math.max(0.02, maxP - minP);
    const includedIds = new Set();

    for (const m of topNearby) {
      includedIds.add(m.station.id);
      const isWin = m.station.id === bestId;
      const ratio = (m.entry.price - minP) / span;
      const cls = isWin ? 'winner' : ratio <= 0.25 ? 'good' : ratio > 0.68 ? 'expensive' : '';
      currentMarkerCandidates.push({ station: m.station, price: m.entry.price, cls, isWin });
    }

    // Fix B7 : garantit un marqueur pour la station focalisée (ex: n°81 à 100 ou favori hors filtre)
    if (state.mapFocusedStation && !includedIds.has(state.mapFocusedStation.id)) {
      const e = getAvailablePrice(state.mapFocusedStation, state.settings.primaryFuel);
      if (e) {
        currentMarkerCandidates.push({
          station: state.mapFocusedStation,
          price: e.price,
          cls: state.mapFocusedStation.id === bestId ? 'winner' : '',
          isWin: state.mapFocusedStation.id === bestId
        });
      }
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
          ${isWinner ? '<span class="status-pill pill-mint">★ RECOMMANDÉ</span>' : ''}
          ${renderOpenStatusPill(st)}
        </div>
        <div class="station-name">${esc(st.brand)}</div>
        <div class="station-addr">${esc(stationSubtitle(st))}</div>
      </div>
      ${entry ? renderTotem(entry.price, isWinner) : ''}
      <button type="button" id="btnCloseMapCard" class="mini-btn" aria-label="Fermer l’aperçu">✕</button>
    </div>
    ${corridor
      ? `<div style="font-size:12px;color:var(--mint);font-weight:700;margin-top:8px">Km ${Math.round(corridor.alongKm)} • Détour +${Formatters.distanceKm(corridor.roundTripDetourKm)} A/R (~${corridor.detourMinutes} min)${corridor.detourVerified ? ' ✓ IGN' : ''} • Plein ${Formatters.currency(corridor.fillCost)}</div>`
      : `<div class="muted" style="margin-top:8px">📍 À ${Formatters.distanceKm(distKm)} de ${esc(state.centerLabel)}</div>`}
    <div class="btn-row">
      <button type="button" id="btnMapOpenDetail" class="btn-outline">ℹ️ Tous les prix</button>
      <button type="button" id="btnMapNav" class="btn-primary">🧭 ${esc(navLabel)}</button>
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
      if (isRouteMode && state.activeRoute) openRouteViaStation(state.activeRoute, st, state.settings.gpsApp);
      else openNavigationToStation(st, state.settings.gpsApp);
    };
  }
}
