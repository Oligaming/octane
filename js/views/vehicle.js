// @ts-check
// === Onglet 4 : VÉHICULE, OBSERVATOIRE & TENDANCES 7/30J (A13), CHOIX GPS (A8), CURSEURS LIVE (B17) & CRÉDITS ===

import { FUEL_TYPES, FUEL_BY_ID, Formatters, analyzeDetourBreakEven } from '../engine.js';
import { GPS_APPS } from '../api.js';
import { state, updateSettings } from '../state.js';
import { $, esc, renderEuBadge, renderSparklineSvg } from '../ui.js';

/** @type {((force: boolean) => void) | null} */
let triggerSyncFn = null;
/** @type {(() => void) | null} */
let onGlobalRefreshFn = null;

/**
 * @param {{ syncLiveStations: (force: boolean) => void, onGlobalRefresh: () => void }} deps
 */
export function initVehicleView(deps) {
  triggerSyncFn = deps.syncLiveStations;
  onGlobalRefreshFn = deps.onGlobalRefresh;
}

/**
 * @param {number} tank
 * @param {number} conso
 * @param {number} refPrice
 */
function renderBreakEvenRowsHtml(tank, conso, refPrice) {
  return [2, 5, 10].map((km) => {
    const a = analyzeDetourBreakEven(km, tank, conso, refPrice);
    return `
      <div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0">
        <span>Écart ${km} km (${Formatters.distanceKm(a.roundTripKm)} A/R)</span>
        <span style="color:var(--mint);font-weight:700">Dès −${a.breakEvenCents.toFixed(1).replace('.', ',')} cts/L (${Formatters.currency(a.extraCost)})</span>
      </div>`;
  }).join('');
}

export function renderVehicleTab() {
  const root = $('view-vehicle');
  if (!root) return;
  const s = state.settings;
  const fuel = FUEL_BY_ID[s.primaryFuel] || FUEL_BY_ID.E10;
  const refPrice = state.nationalStats[fuel.id]?.avg || 1.78;
  const primaryTrend = state.priceTrends?.fuels?.[fuel.id] || null;

  root.innerHTML = `
    <div class="card">
      <div class="section-label">MOTORISATION GLOBALE DU VÉHICULE</div>
      <div class="muted">Carburant principal utilisé partout dans Octane (Autour, Trajet et Carte).</div>
      <div class="motor-grid" role="radiogroup" aria-label="Carburant principal">
        ${FUEL_TYPES.map((f) => {
          const sel = s.primaryFuel === f.id;
          return `
            <button type="button" role="radio" aria-checked="${sel}" class="motor-tile ${sel ? 'selected' : ''}" data-gfuel="${f.id}" style="${sel ? `border-color:${f.color};background:${f.color}22` : ''}">
              ${renderEuBadge(f)}
              <div>
                <div style="font-size:13.5px;font-weight:700">${esc(f.shortLabel)}</div>
                <div class="muted" style="font-size:10.5px">${esc(f.group)}</div>
              </div>
            </button>`;
        }).join('')}
      </div>
      <div class="muted" style="margin:12px 0 6px">Carburant secondaire / Bi-carburation (optionnel)</div>
      <div class="chip-wrap" role="group" aria-label="Carburant secondaire">
        <button type="button" class="chip ${s.secondaryFuel === null ? 'active' : ''}" data-sfuel="" aria-pressed="${s.secondaryFuel === null}">Aucun</button>
        ${FUEL_TYPES.filter((f) => f.id !== s.primaryFuel).map((f) => {
          const act = s.secondaryFuel === f.id;
          return `<button type="button" class="chip ${act ? 'active' : ''}" data-sfuel="${f.id}" aria-pressed="${act}">${esc(f.shortLabel)}</button>`;
        }).join('')}
      </div>
    </div>

    <div class="card">
      <div class="section-label">APPLICATION GPS &amp; PRÉFÉRENCES TRAJET</div>
      <div class="muted" style="margin-bottom:6px">Application de guidage ouverte au clic sur 🧭</div>
      <div class="chip-wrap" role="radiogroup" aria-label="Application GPS préférée">
        ${GPS_APPS.map((app) => {
          const act = s.gpsApp === app.id;
          return `<button type="button" role="radio" aria-checked="${act}" class="chip cobalt ${act ? 'active' : ''}" data-gps-app="${app.id}">${esc(app.label)}</button>`;
        }).join('')}
      </div>

      <div class="slider-panel">
        <div class="slider-header">
          <label for="prefDetour">Détour maximal par défaut</label>
          <span id="prefDetourVal" class="slider-val">± ${s.defaultMaxDetourKm.toFixed(1).replace('.', ',')} km</span>
        </div>
        <input id="prefDetour" type="range" min="0.5" max="20" step="0.5" value="${s.defaultMaxDetourKm}">
      </div>

      <div class="slider-panel">
        <div class="slider-header">
          <label for="prefRadius">Rayon de recherche (Autour)</label>
          <span id="prefRadiusVal" class="slider-val">${s.nearbyRadiusKm} km</span>
        </div>
        <input id="prefRadius" type="range" min="5" max="50" step="1" value="${s.nearbyRadiusKm}">
      </div>

      <div class="toggle-row">
        <div>
          <div class="toggle-title">Exclure les aires d'autoroute</div>
          <div class="toggle-sub">Privilégie les sorties proches (souvent −20 à −30 cts/L)</div>
        </div>
        <label class="switch"><input id="prefNoHwy" type="checkbox" aria-label="Exclure les aires d'autoroute" ${s.avoidHighwayStations ? 'checked' : ''}><span class="switch-track"></span></label>
      </div>

      <div class="toggle-row">
        <div>
          <div class="toggle-title">Exiger un automate CB 24h/24</div>
          <div class="toggle-sub">Idéal pour la conduite de nuit</div>
        </div>
        <label class="switch"><input id="pref24h" type="checkbox" aria-label="Exiger un automate CB 24h/24" ${s.only24h ? 'checked' : ''}><span class="switch-track"></span></label>
      </div>

      <div class="muted" style="margin:8px 0 6px">Fraîcheur maximale des relevés</div>
      <div class="chip-wrap" role="group" aria-label="Fraîcheur maximale des relevés">
        ${[[3, '< 3 j'], [7, '< 7 j'], [15, '< 15 j'], [30, 'Tous']].map(([d, lbl]) => {
          const act = s.maxPriceAgeDays === d;
          return `<button type="button" class="chip ${act ? 'active' : ''}" data-age="${d}" aria-pressed="${act}">${lbl}</button>`;
        }).join('')}
      </div>
    </div>

    <div class="card">
      <div class="section-label">PROFIL RÉSERVOIR &amp; RENTABILITÉ DÉTOUR</div>
      <div class="slider-panel">
        <div class="slider-header">
          <label for="prefTank">Volume moyen d'un plein</label>
          <div class="inline-num-wrap">
            <input id="prefTankNum" class="inline-num-input" type="number" min="10" max="120" step="1" value="${s.tankFillLiters}" aria-label="Volume d'un plein en litres">
            <span class="slider-val">L</span>
          </div>
        </div>
        <input id="prefTank" type="range" min="15" max="100" step="1" value="${s.tankFillLiters}">
      </div>

      <div class="slider-panel">
        <div class="slider-header">
          <label for="prefConso">Consommation moyenne</label>
          <div class="inline-num-wrap">
            <input id="prefConsoNum" class="inline-num-input" type="number" min="2.5" max="25" step="0.1" value="${s.consumptionL100}" aria-label="Consommation en litres aux 100 km">
            <span class="slider-val">L/100</span>
          </div>
        </div>
        <input id="prefConso" type="range" min="3" max="16" step="0.1" value="${s.consumptionL100}">
      </div>

      <div class="slider-panel">
        <div class="section-label" style="color:var(--mint)">SEUIL DE RENTABILITÉ (${esc(fuel.shortLabel)})</div>
        <div id="breakEvenHost">${renderBreakEvenRowsHtml(s.tankFillLiters, s.consumptionL100, refPrice)}</div>
      </div>
    </div>

    ${Object.keys(state.nationalStats).length ? `
      <div class="card">
        <div class="section-label">OBSERVATOIRE NATIONAL &amp; TENDANCES 7 / 30 JOURS</div>
        <div class="muted" style="margin-bottom:8px">Calculé sur ${state.stations.length} stations françaises référencées</div>
        ${primaryTrend ? `
          <div class="trend-advice-box ${primaryTrend.trend}">
            <span>${primaryTrend.trend === 'down' ? '📉' : primaryTrend.trend === 'up' ? '📈' : '➖'} <strong>${esc(fuel.shortLabel)}</strong> : ${esc(primaryTrend.advice)}</span>
          </div>` : ''}
        ${FUEL_TYPES.map((f) => {
          const st = state.nationalStats[f.id];
          if (!st) return '';
          const tr = state.priceTrends?.fuels?.[f.id] || null;
          const d7 = tr ? tr.delta7dCents : null;
          const d30 = tr ? tr.delta30dCents : null;
          const d7Cls = d7 !== null ? (d7 <= -0.6 ? 'pill-mint' : d7 >= 0.6 ? 'pill-alert' : 'pill-neutral') : '';
          const d30Cls = d30 !== null ? (d30 <= -0.6 ? 'pill-mint' : d30 >= 0.6 ? 'pill-alert' : 'pill-neutral') : '';

          return `
            <div class="obs-row">
              <div style="display:flex;align-items:center;gap:8px;min-width:0">
                ${renderEuBadge(f)}
                <div style="min-width:0">
                  <div style="font-size:13px;font-weight:700">${esc(f.displayName)}</div>
                  <div class="muted" style="font-size:10.5px">${st.count} stations • Plancher ${Formatters.pricePerLiter(st.cheapestPrice)}</div>
                  <div style="font-size:10.5px;color:var(--mint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">🏆 ${esc(st.cheapestLabel)}</div>
                  ${tr ? `
                    <div class="pills-line" style="margin-top:4px;margin-bottom:0">
                      <span class="status-pill ${d7Cls}">7j : ${d7 > 0 ? '+' : ''}${d7.toFixed(1).replace('.', ',')} cts</span>
                      <span class="status-pill ${d30Cls}">30j : ${d30 > 0 ? '+' : ''}${d30.toFixed(1).replace('.', ',')} cts</span>
                    </div>` : ''}
                </div>
              </div>
              <div style="text-align:right;flex-shrink:0">
                <div style="font-weight:900;font-size:14px">${Formatters.pricePerLiter(st.avg)}</div>
                ${tr ? `<div style="margin-top:3px">${renderSparklineSvg(tr.series, f.color, 88, 24)}</div>` : ''}
                ${st.hwySurchargeCents > 1 ? `<span class="status-pill pill-cobalt">Autoroute +${Math.round(st.hwySurchargeCents)} cts</span>` : ''}
              </div>
            </div>`;
        }).join('')}
      </div>` : ''}

    <div class="card">
      <div class="section-label">APPARENCE &amp; SYNCHRONISATION</div>
      <div class="chip-wrap" role="radiogroup" aria-label="Thème visuel">
        ${[['dark', 'Cockpit Nuit'], ['light', 'Asphalte Jour'], ['system', 'Système']].map(([k, lbl]) => {
          const act = s.theme === k;
          return `<button type="button" role="radio" aria-checked="${act}" class="chip ${act ? 'active' : ''}" data-theme-pref="${k}">${lbl}</button>`;
        }).join('')}
      </div>
      <div class="muted" style="margin-bottom:10px">
        ${state.syncMeta
          ? `Source : ${esc(state.syncMeta.source)} • ${state.syncMeta.stationCount} stations • Maj ${Formatters.freshness(state.syncMeta.lastSyncMs).toLowerCase()}`
          : 'Flux officiel prix-carburants.gouv.fr'}
      </div>
      <button type="button" id="btnForceSyncSettings" class="btn-outline">🔄 Actualiser depuis prix-carburants.gouv.fr</button>
    </div>

    <div class="card">
      <div class="section-label" style="color:var(--muted)">À PROPOS &amp; SOURCES DE DONNÉES</div>
      <div class="muted" style="line-height:1.5">
        <strong>Octane PWA</strong> — Optimiseur temps réel de pleins et de trajets.<br>
        • Tarifs officiels : <a href="https://www.prix-carburants.gouv.fr/" target="_blank" rel="noopener">prix-carburants.gouv.fr</a> (Licence Ouverte Etalab 2.0) &amp; historique OpenDataSoft.<br>
        • Cartographie &amp; enseignes : © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">contributeurs OpenStreetMap</a> (ODbL), <a href="https://geoservices.ign.fr/" target="_blank" rel="noopener">Plan IGN</a> &amp; Esri.<br>
        • Géocodage &amp; calcul d’itinéraires : <a href="https://geoservices.ign.fr/" target="_blank" rel="noopener">IGN Géoplateforme</a>.
      </div>
    </div>
  `;

  // Branchement des contrôles (avec mise à jour en direct pendant le glissement — fix B17)
  root.querySelectorAll('[data-gfuel]').forEach((b) => {
    /** @type {HTMLElement} */ (b).onclick = () => {
      const fid = /** @type {HTMLElement} */ (b).dataset.gfuel || 'E10';
      updateSettings({
        primaryFuel: fid,
        secondaryFuel: s.secondaryFuel === fid ? null : s.secondaryFuel
      }, () => onGlobalRefreshFn?.());
    };
  });

  root.querySelectorAll('[data-sfuel]').forEach((b) => {
    /** @type {HTMLElement} */ (b).onclick = () => {
      const val = /** @type {HTMLElement} */ (b).dataset.sfuel || null;
      updateSettings({ secondaryFuel: val }, () => onGlobalRefreshFn?.());
    };
  });

  root.querySelectorAll('[data-gps-app]').forEach((b) => {
    /** @type {HTMLElement} */ (b).onclick = () => {
      const app = /** @type {HTMLElement} */ (b).dataset.gpsApp || 'auto';
      updateSettings({ gpsApp: app }, () => onGlobalRefreshFn?.());
    };
  });

  const prefDetour = /** @type {HTMLInputElement | null} */ ($('prefDetour'));
  if (prefDetour) {
    prefDetour.oninput = () => {
      const v = Number(prefDetour.value);
      const lbl = $('prefDetourVal');
      if (lbl) lbl.textContent = `± ${v.toFixed(1).replace('.', ',')} km`;
    };
    prefDetour.onchange = () => {
      updateSettings({ defaultMaxDetourKm: Number(prefDetour.value) }, () => onGlobalRefreshFn?.());
    };
  }

  const prefRadius = /** @type {HTMLInputElement | null} */ ($('prefRadius'));
  if (prefRadius) {
    prefRadius.oninput = () => {
      const lbl = $('prefRadiusVal');
      if (lbl) lbl.textContent = `${prefRadius.value} km`;
    };
    prefRadius.onchange = () => {
      updateSettings({ nearbyRadiusKm: Number(prefRadius.value) }, () => onGlobalRefreshFn?.());
    };
  }

  const prefNoHwy = /** @type {HTMLInputElement | null} */ ($('prefNoHwy'));
  if (prefNoHwy) {
    prefNoHwy.onchange = () => {
      updateSettings({ avoidHighwayStations: prefNoHwy.checked }, () => onGlobalRefreshFn?.());
    };
  }

  const pref24h = /** @type {HTMLInputElement | null} */ ($('pref24h'));
  if (pref24h) {
    pref24h.onchange = () => {
      updateSettings({ only24h: pref24h.checked }, () => onGlobalRefreshFn?.());
    };
  }

  root.querySelectorAll('[data-age]').forEach((b) => {
    /** @type {HTMLElement} */ (b).onclick = () => {
      updateSettings({ maxPriceAgeDays: Number(/** @type {HTMLElement} */ (b).dataset.age) }, () => onGlobalRefreshFn?.());
    };
  });

  const prefTank = /** @type {HTMLInputElement | null} */ ($('prefTank'));
  const prefTankNum = /** @type {HTMLInputElement | null} */ ($('prefTankNum'));
  const prefConso = /** @type {HTMLInputElement | null} */ ($('prefConso'));
  const prefConsoNum = /** @type {HTMLInputElement | null} */ ($('prefConsoNum'));

  const refreshBreakEvenPreview = () => {
    const t = Number(prefTankNum?.value || s.tankFillLiters);
    const c = Number(prefConsoNum?.value || s.consumptionL100);
    const host = $('breakEvenHost');
    if (host) host.innerHTML = renderBreakEvenRowsHtml(t, c, refPrice);
  };

  if (prefTank && prefTankNum) {
    prefTank.oninput = () => {
      prefTankNum.value = prefTank.value;
      refreshBreakEvenPreview();
    };
    prefTank.onchange = () => updateSettings({ tankFillLiters: Number(prefTank.value) }, () => onGlobalRefreshFn?.());
    prefTankNum.onchange = () => {
      const clamped = Math.min(120, Math.max(10, Math.round(Number(prefTankNum.value) || 45)));
      prefTankNum.value = String(clamped);
      prefTank.value = String(Math.min(100, Math.max(15, clamped)));
      updateSettings({ tankFillLiters: clamped }, () => onGlobalRefreshFn?.());
    };
  }

  if (prefConso && prefConsoNum) {
    prefConso.oninput = () => {
      prefConsoNum.value = Number(prefConso.value).toFixed(1);
      refreshBreakEvenPreview();
    };
    prefConso.onchange = () => updateSettings({ consumptionL100: Number(prefConso.value) }, () => onGlobalRefreshFn?.());
    prefConsoNum.onchange = () => {
      const clamped = Math.round(Math.min(25, Math.max(2.5, Number(prefConsoNum.value) || 6.2)) * 10) / 10;
      prefConsoNum.value = String(clamped);
      prefConso.value = String(Math.min(16, Math.max(3, clamped)));
      updateSettings({ consumptionL100: clamped }, () => onGlobalRefreshFn?.());
    };
  }

  root.querySelectorAll('[data-theme-pref]').forEach((b) => {
    /** @type {HTMLElement} */ (b).onclick = () => {
      const th = /** @type {HTMLElement} */ (b).dataset.themePref || 'dark';
      updateSettings({ theme: th }, () => onGlobalRefreshFn?.());
    };
  });

  const btnForce = $('btnForceSyncSettings');
  if (btnForce) btnForce.onclick = () => triggerSyncFn?.(true);
}
