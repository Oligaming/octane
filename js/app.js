import {
  FUEL_TYPES,
  FUEL_BY_ID,
  QUICK_CITIES,
  PRESET_ROUTES,
  Formatters,
  brandColor,
  brandInitials,
  preparePolyline,
  findNearbyStations,
  optimizeForRoute,
  computeNationalStats,
  analyzeDetourBreakEven,
  getAvailablePrice
} from './engine.js';

import {
  fetchLiveStationsFromGouv,
  loadCachedStations,
  saveCachedStations,
  searchAddresses,
  reverseGeocode,
  computeRoadRoute,
  openNavigationToStation,
  openRouteViaStation,
  shareStationDeal,
  isIosDevice
} from './api.js';

// === Persisted Global Settings ===
const SETTINGS_KEY = 'octane_pwa_settings_v1';

function loadSettings() {
  const defaults = {
    primaryFuel: 'E10',
    secondaryFuel: null,
    defaultMaxDetourKm: 3.0,
    nearbyRadiusKm: 15,
    tankFillLiters: 45,
    consumptionL100: 6.2,
    avoidHighwayStations: false,
    only24h: false,
    maxPriceAgeDays: 7,
    theme: 'dark',
    favorites: [],
    savedRoutes: [...PRESET_ROUTES]
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...parsed,
      savedRoutes: Array.isArray(parsed.savedRoutes) && parsed.savedRoutes.length ? parsed.savedRoutes : defaults.savedRoutes
    };
  } catch (_) {
    return defaults;
  }
}

function saveSettings(s) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch (_) { /* ignore */ }
}

// === App State ===
const state = {
  tab: 'around',
  settings: loadSettings(),
  stations: [],
  nationalStats: {},
  syncMeta: null,
  isSyncing: false,
  syncError: null,

  // Around
  centerLabel: 'Paris',
  center: { lat: 48.8566, lon: 2.3522 },
  usingGps: false,
  locatingGps: false,
  cityQuery: '',
  citySuggestions: [],
  nearbySort: 'SMART_SCORE',
  nearbyOnly24h: false,
  nearbyExcludeHighways: false,
  nearbyFavOnly: false,
  nearbyService: null,
  nearbyMatches: [],

  // Route
  originText: 'Paris',
  originPoint: { lat: 48.8566, lon: 2.3522 },
  originSuggestions: [],
  destText: 'Lyon',
  destPoint: { lat: 45.7640, lon: 4.8357 },
  destSuggestions: [],
  routeMaxDetourKm: 3.0,
  routeAvoidHighwaysItinerary: false,
  routeAvoidHighwayStations: false,
  routeOnly24h: false,
  routeLimitAutonomy: false,
  routeAutonomyKm: 350,
  routeSort: 'BEST_NET',
  computingRoute: false,
  routeError: null,
  activeRoute: null,
  activeSampled: null,
  routeOptimization: null,

  // Map & Detail
  mapRouteMode: false,
  mapFocusedStation: null,
  detailStation: null,
  detailSimLiters: 45,
  deferredInstallPrompt: null
};

state.routeMaxDetourKm = state.settings.defaultMaxDetourKm;
state.routeAvoidHighwayStations = state.settings.avoidHighwayStations;
state.routeOnly24h = state.settings.only24h;

// === DOM Helpers ===
const $ = (id) => document.getElementById(id);
const esc = (str) => String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function showToast(msg) {
  if (!msg) return;
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2800);
}

function applyTheme() {
  const pref = state.settings.theme;
  const isDark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  const meta = $('metaThemeColor');
  if (meta) meta.setAttribute('content', isDark ? '#0B0F14' : '#F3F6FA');
}

function updateSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  saveSettings(state.settings);
  applyTheme();
  recomputeNearby();
  recomputeRoute();
  renderHeader();
  renderActiveTab();
}

// === Computations ===
function recomputeNearby() {
  if (!state.stations.length) {
    state.nearbyMatches = [];
    return;
  }
  state.nearbyMatches = findNearbyStations(state.stations, {
    center: state.center,
    radiusKm: state.settings.nearbyRadiusKm,
    fuelId: state.settings.primaryFuel,
    tankLiters: state.settings.tankFillLiters,
    consumption: state.settings.consumptionL100,
    only24h: state.nearbyOnly24h || state.settings.only24h,
    excludeHighways: state.nearbyExcludeHighways,
    favoritesOnly: state.nearbyFavOnly,
    favoriteIds: new Set(state.settings.favorites),
    serviceKeyword: state.nearbyService,
    maxPriceAgeDays: state.settings.maxPriceAgeDays,
    sortOrder: state.nearbySort
  });
}

function recomputeRoute() {
  if (!state.activeRoute || !state.activeSampled || !state.stations.length) {
    state.routeOptimization = null;
    return;
  }
  state.routeOptimization = optimizeForRoute(state.stations, {
    route: state.activeRoute,
    sampled: state.activeSampled,
    fuelId: state.settings.primaryFuel,
    maxDetourKm: state.routeMaxDetourKm,
    tankLiters: state.settings.tankFillLiters,
    consumption: state.settings.consumptionL100,
    avoidHighwayStations: state.routeAvoidHighwayStations,
    only24h: state.routeOnly24h,
    maxPriceAgeDays: state.settings.maxPriceAgeDays,
    maxReachableKm: state.routeLimitAutonomy ? state.routeAutonomyKm : null,
    sortOrder: state.routeSort
  });
}

// === Live Sync ===
async function syncLiveStations(force = false) {
  if (state.isSyncing) return;
  if (!force && state.syncMeta && state.stations.length > 0 && (Date.now() - state.syncMeta.lastSyncMs) < 5 * 60000) {
    return;
  }
  state.isSyncing = true;
  state.syncError = null;
  renderHeader();

  try {
    const payload = await fetchLiveStationsFromGouv();
    state.stations = payload.stations;
    state.syncMeta = payload.meta;
    state.nationalStats = computeNationalStats(payload.stations);
    await saveCachedStations(payload);
    recomputeNearby();
    recomputeRoute();
    if (force) showToast(`${payload.stations.length} stations mises à jour en direct`);
  } catch (err) {
    state.syncError = state.stations.length
      ? 'Hors-ligne : affichage du cache local prix-carburants.gouv.fr.'
      : (err.message || 'Impossible de joindre prix-carburants.gouv.fr.');
  } finally {
    state.isSyncing = false;
    renderHeader();
    renderActiveTab();
  }
}

// === Reusable HTML Builders ===
function renderEuBadge(fuel) {
  return `<span class="eu-badge ${fuel.shape}" style="color:${fuel.color};background:${fuel.color}26">${fuel.euCode}</span>`;
}

function renderTotem(price, isBest = false, large = false) {
  const { major, tenth } = Formatters.splitTotem(price);
  return `
    <div class="totem ${isBest ? 'best' : ''} ${large ? 'large' : ''}">
      <span class="totem-major">${major}</span>
      <span class="totem-right">
        <span class="totem-tenth">${tenth}</span>
        <span class="totem-unit">€/L</span>
      </span>
    </div>`;
}

function renderBrandMonogram(brand) {
  const col = brandColor(brand);
  const ini = brandInitials(brand);
  return `<div class="brand-monogram" style="color:${col};background:${col}24">${esc(ini)}</div>`;
}

function stationSubtitle(st) {
  return [st.address, `${st.cp} ${st.city}`.trim()].filter(Boolean).join(' • ');
}

// === Header & Ribbon ===
function renderHeader() {
  const dot = $('liveDot');
  const txt = $('syncStatusText');
  const icon = $('refreshIcon');
  dot.classList.toggle('syncing', state.isSyncing);
  icon.classList.toggle('spin', state.isSyncing);

  if (state.isSyncing) {
    txt.textContent = 'Synchronisation prix-carburants.gouv.fr…';
  } else if (state.syncMeta) {
    txt.textContent = `${state.stations.length} stations • Maj ${Formatters.freshness(state.syncMeta.lastSyncMs).toLowerCase()}`;
  } else {
    txt.textContent = 'Prix officiels en direct';
  }

  const banner = $('syncBanner');
  if (state.syncError) {
    $('syncBannerText').textContent = state.syncError;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }

  const ribbon = $('fuelRibbon');
  ribbon.classList.toggle('hidden', state.tab === 'vehicle');
  if (state.tab !== 'vehicle') {
    ribbon.innerHTML = FUEL_TYPES.map((f) => {
      const sel = state.settings.primaryFuel === f.id;
      const sec = state.settings.secondaryFuel === f.id;
      const avg = state.nationalStats[f.id]?.avg;
      const style = sel ? `border-color:${f.color};background:${f.color}24` : (sec ? `border-color:${f.color}88` : '');
      return `
        <button class="fuel-pill ${sel ? 'selected' : ''}" data-fuel="${f.id}" style="${style}">
          ${renderEuBadge(f)}
          <div style="text-align:left">
            <div class="fuel-pill-name">${f.shortLabel}${sec && !sel ? ' <small style="color:' + f.color + '">2e</small>' : ''}</div>
            ${avg ? `<div class="fuel-pill-avg">Moy. ${Formatters.pricePerLiter(avg)}</div>` : ''}
          </div>
        </button>`;
    }).join('');

    ribbon.querySelectorAll('[data-fuel]').forEach((btn) => {
      btn.onclick = () => {
        const fuelId = btn.dataset.fuel;
        updateSettings({
          primaryFuel: fuelId,
          secondaryFuel: state.settings.secondaryFuel === fuelId ? null : state.settings.secondaryFuel
        });
      };
    });
  }
}

// === Tab 1 : AUTOUR ===
let citySearchTimer = null;

function renderAroundTab() {
  const root = $('view-around');
  const fuel = FUEL_BY_ID[state.settings.primaryFuel];
  const matches = state.nearbyMatches;
  const minP = matches.length ? Math.min(...matches.map((m) => m.entry.price)) : null;
  const avgP = matches.length ? matches.reduce((a, m) => a + m.entry.price, 0) / matches.length : null;
  const natAvg = state.nationalStats[fuel.id]?.avg || null;
  const favSet = new Set(state.settings.favorites);

  root.innerHTML = `
    <div class="input-wrap">
      <div class="input-box">
        <span style="color:var(--primary)">🔍</span>
        <input id="aroundCityInput" type="search" value="${esc(state.cityQuery)}" placeholder="Rechercher une ville, adresse ou code postal…" autocomplete="off">
        ${state.cityQuery ? `<button id="btnClearCity" class="input-icon-btn" style="color:var(--muted)">✕</button>` : ''}
        <button id="btnAroundGps" class="input-icon-btn" title="Autour de moi">${state.locatingGps ? '⏳' : '📍'}</button>
      </div>
      ${state.citySuggestions.length ? `
        <div class="suggestions-list">
          ${state.citySuggestions.map((s, idx) => `
            <button class="suggestion-item" data-city-idx="${idx}">
              <span>${esc(s.label)}</span>
              ${s.context ? `<span class="suggestion-ctx">${esc(s.context)}</span>` : ''}
            </button>`).join('')}
        </div>` : ''}
    </div>

    <div class="chip-row">
      <button id="chipGpsCenter" class="chip cobalt ${state.usingGps ? 'active' : ''}">📍 Autour de moi</button>
      ${QUICK_CITIES.map((c) => `
        <button class="chip ${!state.usingGps && state.centerLabel.toLowerCase() === c.name.toLowerCase() ? 'active' : ''}" data-qcity="${c.name}">${c.name}</button>`).join('')}
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div>
          <div class="section-label">RADAR • ${esc(state.centerLabel)}</div>
          <div class="muted">${matches.length} stations ${fuel.shortLabel} à moins de ${state.settings.nearbyRadiusKm} km</div>
        </div>
        <div style="display:flex;gap:4px">
          ${[5, 10, 15, 25, 40].map((r) => `
            <button class="preset-step ${state.settings.nearbyRadiusKm === r ? 'active' : ''}" style="padding:4px 7px" data-radius="${r}">${r}k</button>`).join('')}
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
          <div class="stat-tile-lbl">FRANCE DIRECT</div>
          <div class="stat-tile-val">${natAvg ? Formatters.pricePerLiter(natAvg) : '—'}</div>
        </div>
      </div>
    </div>

    <div class="chip-row">
      ${[
        ['SMART_SCORE', 'Compromis'],
        ['LOWEST_PRICE', 'Moins cher'],
        ['CLOSEST', 'Plus proche'],
        ['FRESHEST', 'Récent']
      ].map(([k, lbl]) => `<button class="chip ${state.nearbySort === k ? 'active' : ''}" data-nsort="${k}">${lbl}</button>`).join('')}
    </div>

    <div class="chip-row">
      <button class="chip ${state.nearbyOnly24h || state.settings.only24h ? 'active' : ''}" id="f24h">Automate 24/24</button>
      <button class="chip ${state.nearbyExcludeHighways ? 'active' : ''}" id="fNoHwy">Hors autoroute</button>
      <button class="chip ${state.nearbyFavOnly ? 'active' : ''}" id="fFav">★ Favoris</button>
      ${[['gonflage', 'Gonflage'], ['lavage', 'Lavage'], ['électrique', 'Bornes élec.'], ['additif', 'AdBlue']].map(([kw, lbl]) =>
        `<button class="chip ${state.nearbyService === kw ? 'active' : ''}" data-srv="${kw}">${lbl}</button>`).join('')}
    </div>

    ${state.stations.length === 0 && state.isSyncing ? `
      <div class="empty-state">
        <div style="font-size:26px;margin-bottom:8px">⛽</div>
        <div style="font-weight:700">Chargement des prix en direct…</div>
        <div class="muted" style="margin-top:4px">Connexion au flux officiel prix-carburants.gouv.fr</div>
      </div>
    ` : matches.length === 0 ? `
      <div class="empty-state">
        <div style="font-size:26px;margin-bottom:8px">⛽</div>
        <div style="font-weight:700">Aucune station ${fuel.shortLabel} dans ce rayon</div>
        <div class="muted" style="margin-top:4px">Élargissez le rayon (25 ou 40 km) ou ajustez les filtres.</div>
      </div>
    ` : matches.slice(0, 100).map((m, idx) => {
      const isBest = idx === 0;
      const isFav = favSet.has(m.station.id);
      const deltaCts = Math.round(m.deltaVsLocalAvg * 100);
      return `
        <div class="station-card ${isBest ? 'best' : ''}" data-open-st="${m.station.id}">
          <div class="station-top">
            ${renderBrandMonogram(m.station.brand)}
            <div class="station-info">
              <div class="pills-line">
                ${isBest ? `<span class="status-pill pill-mint">N°1 RECOMMANDÉ</span>` : ''}
                ${m.station.isHighway ? `<span class="status-pill pill-cobalt">AUTOROUTE</span>` : (m.station.is24h ? `<span class="status-pill pill-neutral">24/24</span>` : '')}
                ${deltaCts <= -2 ? `<span class="status-pill pill-mint">−${Math.abs(deltaCts)} cts vs moy.</span>` : ''}
              </div>
              <div class="station-name">${esc(m.station.brand)}</div>
              <div class="station-addr">${esc(stationSubtitle(m.station))}</div>
            </div>
            ${renderTotem(m.entry.price, isBest)}
          </div>
          <div class="station-bottom">
            <div class="muted">📍 ${Formatters.distanceKm(m.distanceKm)} • 🕒 ${Formatters.freshness(m.entry.ts)}</div>
            <div class="station-actions">
              <span style="font-weight:700;color:${isBest ? 'var(--mint)' : 'var(--muted)'}">${state.settings.tankFillLiters}L : ${Formatters.currency(m.fullTankCost)}</span>
              <button class="mini-btn ${isFav ? 'fav' : ''}" data-fav-st="${m.station.id}" title="Favori">${isFav ? '★' : '☆'}</button>
              <button class="mini-btn go" data-nav-st="${m.station.id}" title="GPS">🧭</button>
            </div>
          </div>
        </div>`;
    }).join('')}
  `;

  // Wire events
  const input = $('aroundCityInput');
  input.oninput = (e) => {
    state.cityQuery = e.target.value;
    clearTimeout(citySearchTimer);
    if (state.cityQuery.trim().length < 2) {
      state.citySuggestions = [];
      renderAroundTab();
      $('aroundCityInput')?.focus();
      return;
    }
    citySearchTimer = setTimeout(async () => {
      state.citySuggestions = await searchAddresses(state.cityQuery);
      renderAroundTab();
      const el = $('aroundCityInput');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    }, 260);
  };
  $('btnClearCity')?.addEventListener('click', () => { state.cityQuery = ''; state.citySuggestions = []; renderAroundTab(); });
  $('btnAroundGps').onclick = () => requestGps('around');
  $('chipGpsCenter').onclick = () => requestGps('around');

  root.querySelectorAll('[data-city-idx]').forEach((b) => {
    b.onclick = () => {
      const s = state.citySuggestions[Number(b.dataset.cityIdx)];
      if (!s) return;
      state.centerLabel = s.city || s.label;
      state.center = { lat: s.lat, lon: s.lon };
      state.usingGps = false;
      state.cityQuery = '';
      state.citySuggestions = [];
      recomputeNearby();
      renderAroundTab();
    };
  });

  root.querySelectorAll('[data-qcity]').forEach((b) => {
    b.onclick = () => {
      const c = QUICK_CITIES.find((x) => x.name === b.dataset.qcity);
      if (!c) return;
      state.centerLabel = c.name;
      state.center = { lat: c.lat, lon: c.lon };
      state.usingGps = false;
      state.cityQuery = '';
      state.citySuggestions = [];
      recomputeNearby();
      renderAroundTab();
    };
  });

  root.querySelectorAll('[data-radius]').forEach((b) => {
    b.onclick = () => updateSettings({ nearbyRadiusKm: Number(b.dataset.radius) });
  });
  root.querySelectorAll('[data-nsort]').forEach((b) => {
    b.onclick = () => { state.nearbySort = b.dataset.nsort; recomputeNearby(); renderAroundTab(); };
  });
  $('f24h').onclick = () => { state.nearbyOnly24h = !state.nearbyOnly24h; recomputeNearby(); renderAroundTab(); };
  $('fNoHwy').onclick = () => { state.nearbyExcludeHighways = !state.nearbyExcludeHighways; recomputeNearby(); renderAroundTab(); };
  $('fFav').onclick = () => { state.nearbyFavOnly = !state.nearbyFavOnly; recomputeNearby(); renderAroundTab(); };
  root.querySelectorAll('[data-srv]').forEach((b) => {
    b.onclick = () => {
      state.nearbyService = state.nearbyService === b.dataset.srv ? null : b.dataset.srv;
      recomputeNearby();
      renderAroundTab();
    };
  });

  bindStationCardActions(root, false);
}

// === Tab 2 : TRAJET (Corridor Optimizer) ===
let origTimer = null;
let destTimer = null;

function renderRouteTimelineSvg(opt, winner) {
  const totalKm = Math.max(1, opt.route.totalDistanceKm);
  const winX = 6 + (winner.progress * 88);
  const autoEnd = state.routeLimitAutonomy ? 6 + Math.min(1, state.routeAutonomyKm / totalKm) * 88 : 94;
  const dots = opt.stations.slice(0, 35).map((st) => {
    const cx = 6 + (st.progress * 88);
    return `<circle cx="${cx.toFixed(1)}" cy="12" r="2.1" fill="#94A3B8" opacity="0.5"/>`;
  }).join('');

  return `
    <div class="timeline-box">
      <div class="timeline-labels">
        <span>${esc(opt.route.originLabel)}</span>
        <span class="timeline-mid">Arrêt au km ${Math.round(winner.alongKm)} / ${Math.round(totalKm)} km (${Math.round(winner.progress * 100)}%)</span>
        <span>${esc(opt.route.destinationLabel)}</span>
      </div>
      <svg viewBox="0 0 100 24" width="100%" height="24" preserveAspectRatio="none">
        <line x1="6" y1="12" x2="94" y2="12" stroke="#283548" stroke-width="3" stroke-linecap="round"/>
        <line x1="6" y1="12" x2="${autoEnd.toFixed(1)}" y2="12" stroke="#38BDF8" stroke-width="3" stroke-linecap="round" opacity="0.7"/>
        ${dots}
        <circle cx="${winX.toFixed(1)}" cy="12" r="6" fill="#00E599" opacity="0.28"/>
        <circle cx="${winX.toFixed(1)}" cy="12" r="3.4" fill="#00E599"/>
      </svg>
    </div>`;
}

function renderRouteTab() {
  const root = $('view-route');
  const fuel = FUEL_BY_ID[state.settings.primaryFuel];
  const opt = state.routeOptimization;
  const favSet = new Set(state.settings.favorites);

  root.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <div>
          <div class="section-label">OPTIMISEUR DE TRAJET</div>
          <div class="muted">Meilleur prix ${fuel.shortLabel} le long de votre route</div>
        </div>
        <button id="btnSwapRoute" class="icon-btn" title="Inverser">⇅</button>
      </div>

      <div class="input-wrap">
        <div class="input-box">
          <span style="color:var(--mint)">●</span>
          <input id="routeOriginInput" type="text" value="${esc(state.originText)}" placeholder="Départ (ville, adresse ou GPS)…" autocomplete="off">
          <button id="btnOriginGps" class="input-icon-btn" title="Ma position GPS">${state.locatingGps ? '⏳' : '📍'}</button>
        </div>
        ${state.originSuggestions.length ? `
          <div class="suggestions-list">
            ${state.originSuggestions.map((s, i) => `
              <button class="suggestion-item" data-orig-idx="${i}">
                <span>${esc(s.label)}</span>
                ${s.context ? `<span class="suggestion-ctx">${esc(s.context)}</span>` : ''}
              </button>`).join('')}
          </div>` : ''}
      </div>

      <div class="input-wrap">
        <div class="input-box">
          <span style="color:var(--primary)">🏁</span>
          <input id="routeDestInput" type="text" value="${esc(state.destText)}" placeholder="Destination (ville ou adresse)…" autocomplete="off">
        </div>
        ${state.destSuggestions.length ? `
          <div class="suggestions-list">
            ${state.destSuggestions.map((s, i) => `
              <button class="suggestion-item" data-dest-idx="${i}">
                <span>${esc(s.label)}</span>
                ${s.context ? `<span class="suggestion-ctx">${esc(s.context)}</span>` : ''}
              </button>`).join('')}
          </div>` : ''}
      </div>

      <div class="chip-row">
        ${state.settings.savedRoutes.map((sr) => `
          <button class="chip" data-saved-route="${esc(sr.id)}">${esc(sr.name)}</button>`).join('')}
      </div>

      <div class="slider-panel">
        <div class="slider-header">
          <span>Écart / détour max du chemin</span>
          <span id="detourValLabel" class="slider-val">± ${state.routeMaxDetourKm.toFixed(1).replace('.', ',')} km</span>
        </div>
        <input id="detourSlider" type="range" min="0.5" max="20" step="0.5" value="${state.routeMaxDetourKm}">
        <div class="preset-steps">
          ${[1, 2, 3, 5, 10, 15].map((km) => `
            <button class="preset-step ${Math.abs(state.routeMaxDetourKm - km) < 0.2 ? 'active' : ''}" data-dstep="${km}">${km} km</button>`).join('')}
        </div>
      </div>

      <div class="chip-wrap">
        <button class="chip mint ${state.routeAvoidHighwayStations ? 'active' : ''}" id="rNoHwySt">Exclure aires d'autoroute</button>
        <button class="chip ${state.routeOnly24h ? 'active' : ''}" id="r24h">Automate 24/24</button>
        <button class="chip ${state.routeAvoidHighwaysItinerary ? 'active' : ''}" id="rNoHwyPath">Trajet sans autoroute</button>
        <button class="chip cobalt ${state.routeLimitAutonomy ? 'active' : ''}" id="rAutoToggle">
          ${state.routeLimitAutonomy ? `Autonomie ≤ ${state.routeAutonomyKm} km` : 'Limiter par autonomie'}
        </button>
      </div>

      ${state.routeLimitAutonomy ? `
        <div class="slider-panel">
          <div class="slider-header">
            <span>Autonomie restante actuelle</span>
            <span id="autoValLabel" class="slider-val" style="color:var(--cobalt)">${state.routeAutonomyKm} km max</span>
          </div>
          <input id="autoSlider" type="range" min="50" max="900" step="10" value="${state.routeAutonomyKm}">
        </div>` : ''}

      ${state.routeError ? `<div style="color:var(--alert);font-size:12.5px;margin-bottom:8px">⚠️ ${esc(state.routeError)}</div>` : ''}

      <button id="btnComputeRoute" class="btn-primary" ${state.computingRoute ? 'disabled' : ''}>
        ${state.computingRoute ? '⏳ Calcul itinéraire IGN & analyse…' : '🧭 Trouver la meilleure station sur ce trajet'}
      </button>
    </div>

    ${opt ? renderRouteResultsHtml(opt, favSet) : ''}
  `;

  // Wire Route events
  $('btnSwapRoute').onclick = () => {
    [state.originText, state.destText] = [state.destText, state.originText];
    [state.originPoint, state.destPoint] = [state.destPoint, state.originPoint];
    renderRouteTab();
    if (state.originPoint && state.destPoint) calculateRouteNow();
  };
  $('btnOriginGps').onclick = () => requestGps('origin');

  const oInput = $('routeOriginInput');
  oInput.oninput = (e) => {
    state.originText = e.target.value;
    state.originPoint = null;
    clearTimeout(origTimer);
    if (state.originText.trim().length < 2) { state.originSuggestions = []; renderRouteTab(); $('routeOriginInput')?.focus(); return; }
    origTimer = setTimeout(async () => {
      state.originSuggestions = await searchAddresses(state.originText);
      renderRouteTab();
      const el = $('routeOriginInput');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    }, 260);
  };

  const dInput = $('routeDestInput');
  dInput.oninput = (e) => {
    state.destText = e.target.value;
    state.destPoint = null;
    clearTimeout(destTimer);
    if (state.destText.trim().length < 2) { state.destSuggestions = []; renderRouteTab(); $('routeDestInput')?.focus(); return; }
    destTimer = setTimeout(async () => {
      state.destSuggestions = await searchAddresses(state.destText);
      renderRouteTab();
      const el = $('routeDestInput');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    }, 260);
  };
  dInput.onkeydown = (e) => { if (e.key === 'Enter') calculateRouteNow(); };

  root.querySelectorAll('[data-orig-idx]').forEach((b) => {
    b.onclick = () => {
      const s = state.originSuggestions[Number(b.dataset.origIdx)];
      if (!s) return;
      state.originText = s.label;
      state.originPoint = { lat: s.lat, lon: s.lon };
      state.originSuggestions = [];
      renderRouteTab();
    };
  });
  root.querySelectorAll('[data-dest-idx]').forEach((b) => {
    b.onclick = () => {
      const s = state.destSuggestions[Number(b.dataset.destIdx)];
      if (!s) return;
      state.destText = s.label;
      state.destPoint = { lat: s.lat, lon: s.lon };
      state.destSuggestions = [];
      renderRouteTab();
    };
  });

  root.querySelectorAll('[data-saved-route]').forEach((b) => {
    b.onclick = () => {
      const sr = state.settings.savedRoutes.find((r) => r.id === b.dataset.savedRoute);
      if (!sr) return;
      state.originText = sr.originLabel;
      state.originPoint = sr.origin;
      state.destText = sr.destinationLabel;
      state.destPoint = sr.destination;
      calculateRouteNow();
    };
  });

  const dSlider = $('detourSlider');
  dSlider.oninput = (e) => {
    state.routeMaxDetourKm = Number(e.target.value);
    $('detourValLabel').textContent = `± ${state.routeMaxDetourKm.toFixed(1).replace('.', ',')} km`;
  };
  dSlider.onchange = () => { recomputeRoute(); renderRouteTab(); };

  root.querySelectorAll('[data-dstep]').forEach((b) => {
    b.onclick = () => { state.routeMaxDetourKm = Number(b.dataset.dstep); recomputeRoute(); renderRouteTab(); };
  });

  $('rNoHwySt').onclick = () => { state.routeAvoidHighwayStations = !state.routeAvoidHighwayStations; recomputeRoute(); renderRouteTab(); };
  $('r24h').onclick = () => { state.routeOnly24h = !state.routeOnly24h; recomputeRoute(); renderRouteTab(); };
  $('rNoHwyPath').onclick = () => {
    state.routeAvoidHighwaysItinerary = !state.routeAvoidHighwaysItinerary;
    if (state.activeRoute) calculateRouteNow(); else renderRouteTab();
  };
  $('rAutoToggle').onclick = () => { state.routeLimitAutonomy = !state.routeLimitAutonomy; recomputeRoute(); renderRouteTab(); };

  const aSlider = $('autoSlider');
  if (aSlider) {
    aSlider.oninput = (e) => {
      state.routeAutonomyKm = Number(e.target.value);
      $('autoValLabel').textContent = `${state.routeAutonomyKm} km max`;
    };
    aSlider.onchange = () => { recomputeRoute(); renderRouteTab(); };
  }

  $('btnComputeRoute').onclick = () => calculateRouteNow();

  $('btnSaveCurrRoute')?.addEventListener('click', () => {
    if (!state.activeRoute) return;
    const r = state.activeRoute;
    const item = {
      id: `route_${Date.now()}`,
      name: `${r.originLabel} → ${r.destinationLabel}`,
      originLabel: r.originLabel,
      origin: r.origin,
      destinationLabel: r.destinationLabel,
      destination: r.destination
    };
    const next = [item, ...state.settings.savedRoutes.filter((x) => x.name !== item.name)].slice(0, 12);
    updateSettings({ savedRoutes: next });
    showToast('Trajet enregistré dans vos favoris');
  });

  root.querySelectorAll('[data-open-route-map]').forEach((b) => {
    b.onclick = () => {
      state.mapRouteMode = true;
      state.mapFocusedStation = (state.routeOptimization?.bestByNet || state.routeOptimization?.bestByPrice)?.station || null;
      switchTab('map');
    };
  });

  $('btnHeroNavVia')?.addEventListener('click', () => {
    const win = state.routeOptimization?.bestByNet || state.routeOptimization?.bestByPrice;
    if (win && state.activeRoute) openRouteViaStation(state.activeRoute, win.station);
  });

  root.querySelectorAll('[data-rsort]').forEach((b) => {
    b.onclick = () => { state.routeSort = b.dataset.rsort; recomputeRoute(); renderRouteTab(); };
  });

  bindStationCardActions(root, true);
}

function renderRouteResultsHtml(opt, favSet) {
  const winner = opt.bestByNet || opt.bestByPrice;
  const bestNetId = opt.bestByNet?.station.id;
  const bestPriceId = opt.bestByPrice?.station.id;

  return `
    <div class="route-banner">
      <div>
        <div class="route-banner-title">${esc(opt.route.originLabel)} → ${esc(opt.route.destinationLabel)}</div>
        <div class="route-banner-sub">${Math.round(opt.route.totalDistanceKm)} km • ${Formatters.durationMin(opt.route.totalDurationMinutes)} • Conso ~${opt.tripLiters.toFixed(1).replace('.', ',')} L (${Formatters.currency(opt.tripCostBest)})</div>
      </div>
      <div style="display:flex;gap:6px">
        <button id="btnSaveCurrRoute" class="icon-btn" title="Enregistrer trajet">🔖</button>
        <button data-open-route-map class="icon-btn" title="Voir carte">🗺️</button>
      </div>
    </div>

    ${winner ? `
      <div class="card hero-card" data-open-st="${winner.station.id}">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
          <div style="min-width:0">
            <span class="status-pill pill-mint">★ MEILLEURE STATION SUR VOTRE CHEMIN</span>
            <div style="font-size:19px;font-weight:900;margin-top:6px">${esc(winner.station.brand)}</div>
            <div class="muted">${esc(stationSubtitle(winner.station))}</div>
          </div>
          ${renderTotem(winner.entry.price, true, true)}
        </div>

        ${renderRouteTimelineSvg(opt, winner)}

        <div class="stat-grid">
          <div class="stat-tile">
            <div class="stat-tile-lbl">ÉCART DU CHEMIN</div>
            <div class="stat-tile-val">+${Formatters.distanceKm(winner.distanceFromRouteKm)}</div>
            <div class="stat-tile-sub">~${winner.detourMinutes} min (${Formatters.distanceKm(winner.roundTripDetourKm)} A/R)</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-lbl">PLEIN ${state.settings.tankFillLiters} L</div>
            <div class="stat-tile-val">${Formatters.currency(winner.fillCost)}</div>
            <div class="stat-tile-sub">Détour : ${Formatters.currency(winner.detourCost)}</div>
          </div>
          <div class="stat-tile mint">
            <div class="stat-tile-lbl">ÉCONOMIE MAX</div>
            <div class="stat-tile-val">−${Formatters.currency(Math.max(0, winner.netSavingsMax))}</div>
            <div class="stat-tile-sub" style="color:var(--mint)">vs moy: −${Formatters.currency(Math.max(0, winner.netSavingsAvg))}</div>
          </div>
        </div>

        ${opt.bestByPrice && opt.bestByPrice.station.id !== winner.station.id ? `
          <div style="font-size:12px;color:var(--mint);margin-top:10px">
            💡 ${esc(opt.bestByPrice.station.brand)} (${esc(opt.bestByPrice.station.city)}) affiche ${Formatters.pricePerLiter(opt.bestByPrice.entry.price)}, mais son détour (+${Formatters.distanceKm(opt.bestByPrice.distanceFromRouteKm)}) consomme ${Formatters.currency(opt.bestByPrice.detourCost)} : ${esc(winner.station.brand)} reste plus rentable net !
          </div>` : ''}

        <div class="btn-row">
          <button id="btnHeroNavVia" class="btn-primary mint" onclick="event.stopPropagation()">🧭 Naviguer via cet arrêt</button>
          <button data-open-route-map class="btn-outline" onclick="event.stopPropagation()">🗺️ Carte trajet</button>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 2px 6px">
        <span class="section-label" style="margin:0;color:var(--muted)">CORRIDOR (${opt.stations.length} STATIONS)</span>
        <span class="muted">Moy. ${Formatters.pricePerLiter(opt.avgPrice)}</span>
      </div>

      <div class="chip-row">
        ${[
          ['BEST_NET', 'Rentabilité nette'],
          ['LOWEST_PRICE', 'Prix au litre'],
          ['ALONG_ROUTE', 'Ordre du trajet'],
          ['MIN_DETOUR', 'Détour minimal']
        ].map(([k, lbl]) => `<button class="chip ${state.routeSort === k ? 'active' : ''}" data-rsort="${k}">${lbl}</button>`).join('')}
      </div>

      ${opt.stations.slice(0, 120).map((it) => {
        const isNet = it.station.id === bestNetId;
        const isPr = it.station.id === bestPriceId;
        const isFav = favSet.has(it.station.id);
        return `
          <div class="station-card ${isNet ? 'best' : (isPr ? 'price-best' : '')}" data-open-st="${it.station.id}">
            <div class="station-top">
              ${renderBrandMonogram(it.station.brand)}
              <div class="station-info">
                <div class="pills-line">
                  ${isNet && isPr ? `<span class="status-pill pill-mint">★ OPTIMAL SUR TRAJET</span>`
                    : isNet ? `<span class="status-pill pill-mint">★ PLUS RENTABLE NET</span>`
                    : isPr ? `<span class="status-pill pill-primary">PRIX MINI / L</span>` : ''}
                  ${it.station.isHighway ? `<span class="status-pill pill-cobalt">AIRE AUTOROUTE</span>` : ''}
                </div>
                <div class="station-name">${esc(it.station.brand)}</div>
                <div class="station-addr">${esc(stationSubtitle(it.station))}</div>
              </div>
              ${renderTotem(it.entry.price, isNet || isPr)}
            </div>
            <div class="station-bottom">
              <div>
                <div style="font-weight:600">Km ${Math.round(it.alongKm)} • Écart +${Formatters.distanceKm(it.distanceFromRouteKm)} (~${it.detourMinutes} min)</div>
                <div class="muted">Plein ${state.settings.tankFillLiters}L : ${Formatters.currency(it.fillCost)}${it.netSavingsAvg >= 0.3 ? ` • <span style="color:var(--mint);font-weight:700">Gain net ${Formatters.currency(it.netSavingsAvg)}</span>` : ''}</div>
              </div>
              <div class="station-actions">
                <button class="mini-btn ${isFav ? 'fav' : ''}" data-fav-st="${it.station.id}">${isFav ? '★' : '☆'}</button>
                <button class="mini-btn go" data-nav-st="${it.station.id}" title="Naviguer via cet arrêt">🧭</button>
              </div>
            </div>
          </div>`;
      }).join('')}
    ` : `
      <div class="empty-state">
        <div style="font-weight:700">Aucune station ${FUEL_BY_ID[opt.fuelId].shortLabel} à moins de ${Formatters.distanceKm(opt.maxDetourKm)} du tracé</div>
        <div class="muted" style="margin-top:6px">Augmentez le curseur de détour max ou désactivez certains filtres.</div>
      </div>
    `}
  `;
}

async function calculateRouteNow() {
  const oq = state.originText.trim();
  const dq = state.destText.trim();
  if (!oq || !dq) {
    state.routeError = 'Renseignez un départ et une destination.';
    renderRouteTab();
    return;
  }
  state.computingRoute = true;
  state.routeError = null;
  state.originSuggestions = [];
  state.destSuggestions = [];
  renderRouteTab();

  try {
    let orig = state.originPoint;
    let origLbl = oq;
    if (!orig) {
      const hit = (await searchAddresses(oq, 1))[0];
      if (hit) { orig = { lat: hit.lat, lon: hit.lon }; origLbl = hit.city || hit.label; }
    }
    let dest = state.destPoint;
    let destLbl = dq;
    if (!dest) {
      const hit = (await searchAddresses(dq, 1))[0];
      if (hit) { dest = { lat: hit.lat, lon: hit.lon }; destLbl = hit.city || hit.label; }
    }
    if (!orig || !dest) throw new Error('Adresse introuvable en France. Vérifiez départ/arrivée.');

    state.originPoint = orig;
    state.originText = origLbl;
    state.destPoint = dest;
    state.destText = destLbl;

    const plan = await computeRoadRoute(origLbl, orig, destLbl, dest, state.routeAvoidHighwaysItinerary);
    state.activeRoute = plan;
    state.activeSampled = preparePolyline(plan.polyline);
    state.mapRouteMode = true;
    recomputeRoute();
  } catch (err) {
    state.routeError = err.message || 'Impossible de calculer cet itinéraire.';
  } finally {
    state.computingRoute = false;
    renderRouteTab();
  }
}

// === Tab 3 : CARTE INTERACTIVE (Leaflet) ===
let leafletMap = null;
let mapLayerGroup = null;

function ensureMapInitialized() {
  if (leafletMap || typeof L === 'undefined') return;
  leafletMap = L.map('leafletMap', { zoomControl: false }).setView([state.center.lat, state.center.lon], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap'
  }).addTo(leafletMap);
  mapLayerGroup = L.layerGroup().addTo(leafletMap);
}

function renderMapTab(forceFit = false) {
  ensureMapInitialized();
  if (!leafletMap) return;
  setTimeout(() => leafletMap.invalidateSize(), 60);

  const opt = state.routeOptimization;
  const isRouteMode = state.mapRouteMode && opt;

  // Mode Bar
  $('mapModeBar').innerHTML = `
    <button class="map-mode-btn ${!isRouteMode ? 'active' : ''}" id="mapModeAround">Autour (${Math.min(80, state.nearbyMatches.length)})</button>
    ${opt ? `<button class="map-mode-btn ${isRouteMode ? 'active' : ''}" id="mapModeRoute">Trajet (${Math.min(80, opt.stations.length)})</button>` : ''}
  `;
  $('mapModeAround').onclick = () => { state.mapRouteMode = false; state.mapFocusedStation = null; renderMapTab(true); };
  $('mapModeRoute')?.addEventListener('click', () => { state.mapRouteMode = true; state.mapFocusedStation = null; renderMapTab(true); });

  mapLayerGroup.clearLayers();

  if (isRouteMode) {
    const latlngs = opt.route.polyline.map((p) => [p.lat, p.lon]);
    const poly = L.polyline(latlngs, { color: '#38BDF8', weight: 5, opacity: 0.9 }).addTo(mapLayerGroup);
    const bestId = (opt.bestByNet || opt.bestByPrice)?.station.id;
    const span = Math.max(0.02, opt.maxPrice - opt.minPrice);

    opt.stations.slice(0, 80).forEach((item) => {
      const isWin = item.station.id === bestId;
      const ratio = (item.entry.price - opt.minPrice) / span;
      const cls = isWin ? 'winner' : ratio <= 0.25 ? 'good' : ratio > 0.68 ? 'expensive' : '';
      addPriceMarker(item.station, item.entry.price, cls, isWin);
    });

    if (forceFit) {
      if (state.mapFocusedStation) {
        leafletMap.setView([state.mapFocusedStation.lat, state.mapFocusedStation.lon], 13);
      } else {
        leafletMap.fitBounds(poly.getBounds(), { padding: [50, 50] });
      }
    }
  } else {
    const list = state.nearbyMatches.slice(0, 80);
    const bestId = list[0]?.station.id;
    const minP = list.length ? Math.min(...list.map((m) => m.entry.price)) : 0;
    const maxP = list.length ? Math.max(...list.map((m) => m.entry.price)) : 0;
    const span = Math.max(0.02, maxP - minP);

    list.forEach((m) => {
      const isWin = m.station.id === bestId;
      const ratio = (m.entry.price - minP) / span;
      const cls = isWin ? 'winner' : ratio <= 0.25 ? 'good' : ratio > 0.68 ? 'expensive' : '';
      addPriceMarker(m.station, m.entry.price, cls, isWin);
    });

    if (forceFit) {
      const target = state.mapFocusedStation || state.center;
      leafletMap.setView([target.lat, target.lon], state.mapFocusedStation ? 14 : 12);
    }
  }

  renderMapFloatingCard();
}

function addPriceMarker(station, price, cls, isWin) {
  const txt = `${isWin ? '★ ' : ''}${price.toFixed(3).replace('.', ',')}`;
  const icon = L.divIcon({
    className: '',
    html: `<div class="price-pin ${cls}">${txt}</div>`,
    iconSize: null,
    iconAnchor: [30, 14]
  });
  const m = L.marker([station.lat, station.lon], { icon, zIndexOffset: isWin ? 1000 : 0 }).addTo(mapLayerGroup);
  m.on('click', () => {
    state.mapFocusedStation = station;
    leafletMap.panTo([station.lat, station.lon]);
    renderMapFloatingCard();
  });
}

function renderMapFloatingCard() {
  const box = $('mapFloatingCard');
  const st = state.mapFocusedStation;
  if (!st) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');

  const entry = getAvailablePrice(st, state.settings.primaryFuel);
  const corridor = state.routeOptimization?.stations.find((x) => x.station.id === st.id);

  box.innerHTML = `
    <div class="station-top">
      ${renderBrandMonogram(st.brand)}
      <div class="station-info">
        <div class="station-name">${esc(st.brand)}</div>
        <div class="station-addr">${esc(stationSubtitle(st))}</div>
      </div>
      ${entry ? renderTotem(entry.price, true) : ''}
      <button id="btnCloseMapCard" class="mini-btn">✕</button>
    </div>
    ${corridor ? `<div style="font-size:12px;color:var(--mint);font-weight:700;margin-top:8px">Km ${Math.round(corridor.alongKm)} • Écart +${Formatters.distanceKm(corridor.distanceFromRouteKm)} (~${corridor.detourMinutes} min) • Plein ${Formatters.currency(corridor.fillCost)}</div>` : ''}
    <div class="btn-row">
      <button id="btnMapOpenDetail" class="btn-outline">ℹ️ Tous les prix</button>
      <button id="btnMapNav" class="btn-primary">🧭 Y aller (${isIosDevice() ? 'Plans' : 'GPS'})</button>
    </div>
  `;
  $('btnCloseMapCard').onclick = () => { state.mapFocusedStation = null; renderMapFloatingCard(); };
  $('btnMapOpenDetail').onclick = () => openDetailSheet(st);
  $('btnMapNav').onclick = () => {
    if (state.mapRouteMode && state.activeRoute) openRouteViaStation(state.activeRoute, st);
    else openNavigationToStation(st);
  };
}

// === Tab 4 : VÉHICULE & PARAMÈTRES GLOBAUX ===
function renderVehicleTab() {
  const root = $('view-vehicle');
  const s = state.settings;
  const fuel = FUEL_BY_ID[s.primaryFuel];
  const refPrice = state.nationalStats[s.primaryFuel]?.avg || 1.72;

  root.innerHTML = `
    <div class="card">
      <div class="section-label">MOTORISATION GLOBALE DU VÉHICULE</div>
      <div class="muted">Carburant principal utilisé partout dans Octane (Autour, Trajet et Carte).</div>
      <div class="motor-grid">
        ${FUEL_TYPES.map((f) => {
          const sel = s.primaryFuel === f.id;
          return `
            <button class="motor-tile ${sel ? 'selected' : ''}" data-gfuel="${f.id}" style="${sel ? `border-color:${f.color};background:${f.color}22` : ''}">
              ${renderEuBadge(f)}
              <div>
                <div style="font-size:13.5px;font-weight:700">${f.shortLabel}</div>
                <div class="muted" style="font-size:10.5px">${f.group}</div>
              </div>
            </button>`;
        }).join('')}
      </div>
      <div class="muted" style="margin:12px 0 6px">Carburant secondaire / Bi-carburation (optionnel)</div>
      <div class="chip-wrap">
        <button class="chip ${s.secondaryFuel === null ? 'active' : ''}" data-sfuel="">Aucun</button>
        ${FUEL_TYPES.filter((f) => f.id !== s.primaryFuel).map((f) =>
          `<button class="chip ${s.secondaryFuel === f.id ? 'active' : ''}" data-sfuel="${f.id}">${f.shortLabel}</button>`).join('')}
      </div>
    </div>

    <div class="card">
      <div class="section-label">DÉTOUR MAX &amp; PRÉFÉRENCES TRAJET</div>
      <div class="slider-panel">
        <div class="slider-header">
          <span>Détour maximal par défaut</span>
          <span class="slider-val">± ${s.defaultMaxDetourKm.toFixed(1).replace('.', ',')} km</span>
        </div>
        <input id="prefDetour" type="range" min="0.5" max="20" step="0.5" value="${s.defaultMaxDetourKm}">
      </div>

      <div class="slider-panel">
        <div class="slider-header">
          <span>Rayon de recherche (Autour)</span>
          <span class="slider-val">${s.nearbyRadiusKm} km</span>
        </div>
        <input id="prefRadius" type="range" min="5" max="50" step="1" value="${s.nearbyRadiusKm}">
      </div>

      <div class="toggle-row">
        <div>
          <div class="toggle-title">Exclure les aires d'autoroute</div>
          <div class="toggle-sub">Privilégie les sorties proches (souvent −20 à −30 cts/L)</div>
        </div>
        <label class="switch"><input id="prefNoHwy" type="checkbox" ${s.avoidHighwayStations ? 'checked' : ''}><span class="switch-track"></span></label>
      </div>

      <div class="toggle-row">
        <div>
          <div class="toggle-title">Exiger un automate CB 24h/24</div>
          <div class="toggle-sub">Idéal pour la conduite de nuit</div>
        </div>
        <label class="switch"><input id="pref24h" type="checkbox" ${s.only24h ? 'checked' : ''}><span class="switch-track"></span></label>
      </div>

      <div class="muted" style="margin:8px 0 6px">Fraîcheur maximale des relevés</div>
      <div class="chip-wrap">
        ${[[3, '< 3 j'], [7, '< 7 j'], [15, '< 15 j'], [30, 'Tous']].map(([d, lbl]) =>
          `<button class="chip ${s.maxPriceAgeDays === d ? 'active' : ''}" data-age="${d}">${lbl}</button>`).join('')}
      </div>
    </div>

    <div class="card">
      <div class="section-label">PROFIL RÉSERVOIR &amp; RENTABILITÉ DÉTOUR</div>
      <div class="slider-panel">
        <div class="slider-header">
          <span>Volume moyen d'un plein</span>
          <span class="slider-val">${s.tankFillLiters} L</span>
        </div>
        <input id="prefTank" type="range" min="15" max="100" step="1" value="${s.tankFillLiters}">
      </div>

      <div class="slider-panel">
        <div class="slider-header">
          <span>Consommation moyenne</span>
          <span class="slider-val">${s.consumptionL100.toFixed(1).replace('.', ',')} L/100 km</span>
        </div>
        <input id="prefConso" type="range" min="3" max="16" step="0.1" value="${s.consumptionL100}">
      </div>

      <div class="slider-panel">
        <div class="section-label" style="color:var(--mint)">SEUIL DE RENTABILITÉ (${fuel.shortLabel})</div>
        ${[2, 5, 10].map((km) => {
          const a = analyzeDetourBreakEven(km, s.tankFillLiters, s.consumptionL100, refPrice);
          return `
            <div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0">
              <span>Écart ${km} km (${Formatters.distanceKm(a.roundTripKm)} A/R)</span>
              <span style="color:var(--mint);font-weight:700">Dès −${a.breakEvenCents.toFixed(1).replace('.', ',')} cts/L (${Formatters.currency(a.extraCost)})</span>
            </div>`;
        }).join('')}
      </div>
    </div>

    ${Object.keys(state.nationalStats).length ? `
      <div class="card">
        <div class="section-label">OBSERVATOIRE NATIONAL EN DIRECT</div>
        <div class="muted" style="margin-bottom:8px">Calculé sur ${state.stations.length} stations françaises ouvertes</div>
        ${FUEL_TYPES.map((f) => {
          const st = state.nationalStats[f.id];
          if (!st) return '';
          return `
            <div class="obs-row">
              <div style="display:flex;align-items:center;gap:8px">
                ${renderEuBadge(f)}
                <div>
                  <div style="font-size:13px;font-weight:700">${f.displayName}</div>
                  <div class="muted" style="font-size:10.5px">${st.count} stations • Plancher ${Formatters.pricePerLiter(st.cheapestPrice)}</div>
                  <div style="font-size:10.5px;color:var(--mint)">🏆 ${esc(st.cheapestLabel)}</div>
                </div>
              </div>
              <div style="text-align:right">
                <div style="font-weight:900;font-size:14px">${Formatters.pricePerLiter(st.avg)}</div>
                ${st.hwySurchargeCents > 1 ? `<span class="status-pill pill-cobalt">Autoroute +${Math.round(st.hwySurchargeCents)} cts</span>` : ''}
              </div>
            </div>`;
        }).join('')}
      </div>` : ''}

    <div class="card">
      <div class="section-label">APPARENCE &amp; INSTALLATION PWA</div>
      <div class="chip-wrap">
        ${[['dark', 'Cockpit Nuit'], ['light', 'Asphalte Jour'], ['system', 'Système']].map(([k, lbl]) =>
          `<button class="chip ${s.theme === k ? 'active' : ''}" data-theme-pref="${k}">${lbl}</button>`).join('')}
      </div>
      <div class="muted" style="margin-bottom:10px">
        ${state.syncMeta ? `Source : ${state.syncMeta.source} • ${state.syncMeta.stationCount} stations • Maj ${Formatters.freshness(state.syncMeta.lastSyncMs).toLowerCase()}` : 'Flux officiel prix-carburants.gouv.fr'}
      </div>
      <button id="btnForceSyncSettings" class="btn-outline">🔄 Actualiser depuis prix-carburants.gouv.fr</button>
    </div>
  `;

  root.querySelectorAll('[data-gfuel]').forEach((b) => {
    b.onclick = () => updateSettings({
      primaryFuel: b.dataset.gfuel,
      secondaryFuel: s.secondaryFuel === b.dataset.gfuel ? null : s.secondaryFuel
    });
  });
  root.querySelectorAll('[data-sfuel]').forEach((b) => {
    b.onclick = () => updateSettings({ secondaryFuel: b.dataset.sfuel || null });
  });
  $('prefDetour').onchange = (e) => {
    const v = Number(e.target.value);
    state.routeMaxDetourKm = v;
    updateSettings({ defaultMaxDetourKm: v });
  };
  $('prefRadius').onchange = (e) => updateSettings({ nearbyRadiusKm: Number(e.target.value) });
  $('prefNoHwy').onchange = (e) => {
    state.routeAvoidHighwayStations = e.target.checked;
    updateSettings({ avoidHighwayStations: e.target.checked });
  };
  $('pref24h').onchange = (e) => {
    state.routeOnly24h = e.target.checked;
    updateSettings({ only24h: e.target.checked });
  };
  root.querySelectorAll('[data-age]').forEach((b) => {
    b.onclick = () => updateSettings({ maxPriceAgeDays: Number(b.dataset.age) });
  });
  $('prefTank').onchange = (e) => updateSettings({ tankFillLiters: Number(e.target.value) });
  $('prefConso').onchange = (e) => updateSettings({ consumptionL100: Number(e.target.value) });
  root.querySelectorAll('[data-theme-pref]').forEach((b) => {
    b.onclick = () => updateSettings({ theme: b.dataset.themePref });
  });
  $('btnForceSyncSettings').onclick = () => syncLiveStations(true);
}

// === Station Detail Bottom Sheet ===
function openDetailSheet(station) {
  state.detailStation = station;
  state.detailSimLiters = state.settings.tankFillLiters;
  renderDetailSheet();
  $('detailOverlay').classList.remove('hidden');
}

function closeDetailSheet() {
  state.detailStation = null;
  $('detailOverlay').classList.add('hidden');
}

function renderDetailSheet() {
  const st = state.detailStation;
  if (!st) return;
  const sheet = $('detailSheet');
  const isFav = state.settings.favorites.includes(st.id);
  const simFuelId = getAvailablePrice(st, state.settings.primaryFuel)
    ? state.settings.primaryFuel
    : Object.keys(st.prices)[0];
  const simEntry = simFuelId ? st.prices[simFuelId] : null;
  const simFuelMeta = simFuelId ? FUEL_BY_ID[simFuelId] : FUEL_BY_ID[state.settings.primaryFuel];
  const natAvg = simFuelId ? state.nationalStats[simFuelId]?.avg : null;

  sheet.innerHTML = `
    <div class="sheet-handle"></div>
    <div class="station-top" style="margin-bottom:12px">
      ${renderBrandMonogram(st.brand)}
      <div class="station-info">
        <div class="pills-line">
          <span class="status-pill ${st.isHighway ? 'pill-cobalt' : 'pill-neutral'}">${st.isHighway ? 'AUTOROUTE' : 'ROUTE'}</span>
          ${st.is24h ? `<span class="status-pill pill-mint">AUTOMATE 24/24</span>` : ''}
        </div>
        <div style="font-size:18px;font-weight:900">${esc(st.brand)}</div>
        <div class="muted">${esc(stationSubtitle(st))}</div>
      </div>
      <button id="btnSheetFav" class="mini-btn ${isFav ? 'fav' : ''}">${isFav ? '★' : '☆'}</button>
      <button id="btnSheetShare" class="mini-btn">📤</button>
    </div>

    <div class="btn-row" style="margin-bottom:14px">
      <button id="btnSheetNav" class="btn-primary">🧭 Lancer le GPS</button>
      <button id="btnSheetMap" class="btn-outline">🗺️ Voir carte</button>
    </div>

    <div class="section-label">TARIFS EN DIRECT (PRIX-CARBURANTS.GOUV.FR)</div>
    ${FUEL_TYPES.map((f) => {
      const e = st.prices[f.id];
      const shortage = (st.shortages || []).includes(f.id);
      if (!e && !shortage) return '';
      const isMine = f.id === state.settings.primaryFuel || f.id === state.settings.secondaryFuel;
      return `
        <div class="fuel-detail-row ${isMine ? 'active-motor' : ''}">
          <div style="display:flex;align-items:center;gap:10px">
            ${renderEuBadge(f)}
            <div>
              <div style="font-size:13.5px;font-weight:700">${f.displayName} ${f.id === state.settings.primaryFuel ? '<span class="status-pill pill-primary">MOTEUR</span>' : ''}</div>
              ${e ? `<div class="muted" style="font-size:11px">Relevé : ${Formatters.freshness(e.ts)}</div>` : ''}
            </div>
          </div>
          ${shortage ? `<span class="status-pill pill-alert">RUPTURE</span>` : renderTotem(e.price, f.id === state.settings.primaryFuel)}
        </div>`;
    }).join('')}

    ${simEntry ? `
      <div class="slider-panel" style="margin-top:12px">
        <div class="slider-header">
          <span>SIMULATEUR DE PLEIN (${simFuelMeta.shortLabel})</span>
          <span id="simOutVal" class="slider-val" style="color:var(--mint)">${state.detailSimLiters} L = ${Formatters.currency(state.detailSimLiters * simEntry.price)}</span>
        </div>
        <input id="simSlider" type="range" min="10" max="100" step="1" value="${state.detailSimLiters}">
        ${natAvg && (natAvg - simEntry.price) * state.detailSimLiters >= 0.25
          ? `<div id="simNatDelta" style="font-size:11.5px;color:var(--mint);margin-top:4px">Économie de ${Formatters.currency((natAvg - simEntry.price) * state.detailSimLiters)} vs moyenne nationale (${Formatters.pricePerLiter(natAvg)})</div>`
          : ''}
      </div>` : ''}

    ${(st.services || []).length ? `
      <div class="section-label" style="margin-top:12px;color:var(--muted)">SERVICES (${st.services.length})</div>
      <div class="chip-wrap">
        ${st.services.map((srv) => `<span class="chip">${esc(srv)}</span>`).join('')}
      </div>` : ''}
  `;

  $('btnSheetFav').onclick = () => { toggleFavorite(st.id); renderDetailSheet(); };
  $('btnSheetShare').onclick = async () => {
    const fuelMeta = FUEL_BY_ID[state.settings.primaryFuel];
    const msg = await shareStationDeal(st, fuelMeta, getAvailablePrice(st, state.settings.primaryFuel));
    if (msg) showToast(msg);
  };
  $('btnSheetNav').onclick = () => openNavigationToStation(st);
  $('btnSheetMap').onclick = () => {
    closeDetailSheet();
    state.mapFocusedStation = st;
    state.mapRouteMode = state.tab === 'route' && Boolean(state.routeOptimization);
    switchTab('map');
  };
  $('simSlider')?.addEventListener('input', (e) => {
    state.detailSimLiters = Number(e.target.value);
    $('simOutVal').textContent = `${state.detailSimLiters} L = ${Formatters.currency(state.detailSimLiters * simEntry.price)}`;
  });
}

// === Shared Actions ===
function toggleFavorite(stationId) {
  const set = new Set(state.settings.favorites);
  if (set.has(stationId)) set.delete(stationId); else set.add(stationId);
  updateSettings({ favorites: [...set] });
}

function bindStationCardActions(container, isRouteContext) {
  container.querySelectorAll('[data-open-st]').forEach((el) => {
    el.onclick = () => {
      const st = state.stations.find((x) => x.id === Number(el.dataset.openSt));
      if (st) openDetailSheet(st);
    };
  });
  container.querySelectorAll('[data-fav-st]').forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      toggleFavorite(Number(el.dataset.favSt));
    };
  });
  container.querySelectorAll('[data-nav-st]').forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      const st = state.stations.find((x) => x.id === Number(el.dataset.navSt));
      if (!st) return;
      if (isRouteContext && state.activeRoute) openRouteViaStation(state.activeRoute, st);
      else openNavigationToStation(st);
    };
  });
}

function requestGps(target) {
  if (!navigator.geolocation) {
    showToast('Géolocalisation non disponible sur ce navigateur.');
    return;
  }
  state.locatingGps = true;
  renderActiveTab();
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      const city = (await reverseGeocode(lat, lon)) || 'Ma position GPS';
      state.locatingGps = false;
      if (target === 'around') {
        state.center = { lat, lon };
        state.centerLabel = city;
        state.usingGps = true;
        recomputeNearby();
      } else {
        state.originPoint = { lat, lon };
        state.originText = city;
      }
      renderActiveTab();
      showToast(`Position détectée : ${city}`);
    },
    () => {
      state.locatingGps = false;
      renderActiveTab();
      showToast('Autorisez le GPS dans Safari / Chrome pour vous localiser.');
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 180000 }
  );
}

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
  renderHeader();
  renderActiveTab(true);
}

function renderActiveTab(forceMapFit = false) {
  if (state.tab === 'around') renderAroundTab();
  else if (state.tab === 'route') renderRouteTab();
  else if (state.tab === 'map') renderMapTab(forceMapFit);
  else if (state.tab === 'vehicle') renderVehicleTab();
}

// === Bootstrap & PWA Install Hook ===
async function bootstrap() {
  applyTheme();

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });
  $('btnRefresh').onclick = () => syncLiveStations(true);
  $('btnCloseBanner').onclick = () => { state.syncError = null; renderHeader(); };
  $('btnMapRecenter').onclick = () => { state.mapFocusedStation = null; renderMapTab(true); };
  $('detailOverlay').onclick = (e) => { if (e.target.id === 'detailOverlay') closeDetailSheet(); };

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('btnInstallPwa').classList.remove('hidden');
  });
  $('btnInstallPwa').onclick = async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    $('btnInstallPwa').classList.add('hidden');
  };

  // Register Service Worker for offline shell & fast startup
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  renderHeader();
  renderActiveTab();

  // 1. Load IndexedDB cache immediately (<40ms cold start)
  const cached = await loadCachedStations();
  if (cached && Array.isArray(cached.stations) && cached.stations.length) {
    state.stations = cached.stations;
    state.syncMeta = cached.meta;
    state.nationalStats = computeNationalStats(cached.stations);
    recomputeNearby();
    recomputeRoute();
    renderHeader();
    renderActiveTab();
  }

  // 2. Refresh live from prix-carburants.gouv.fr
  await syncLiveStations(false);
}

bootstrap();
