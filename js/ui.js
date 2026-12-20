// @ts-check
// === Composants UI Réutilisables, Accessibilité (RGAA/WCAG), Sparklines SVG & Délégation DOM (O12) ===

import { Formatters, brandColor, brandInitials } from './engine.js';
import { evaluateOpenStatus } from './hours.js';

/** @param {string} id */
export const $ = (id) => document.getElementById(id);

/** @param {unknown} str */
export const esc = (str) =>
  String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c] || c));

/** @type {any} */
let toastTimer = null;

/** @param {string | null | undefined} msg */
export function showToast(msg) {
  if (!msg) return;
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2900);
}

/** @param {{ shape: string, color: string, euCode: string }} fuel */
export function renderEuBadge(fuel) {
  return `<span class="eu-badge ${fuel.shape}" style="color:${fuel.color};background:${fuel.color}26" aria-hidden="true">${fuel.euCode}</span>`;
}

/**
 * @param {number} price
 * @param {boolean} [isBest]
 * @param {boolean} [large]
 */
export function renderTotem(price, isBest = false, large = false) {
  const { major, tenth } = Formatters.splitTotem(price);
  return `
    <div class="totem ${isBest ? 'best' : ''} ${large ? 'large' : ''}" aria-label="${Formatters.pricePerLiter(price)}">
      <span class="totem-major">${major}</span>
      <span class="totem-right">
        <span class="totem-tenth">${tenth}</span>
        <span class="totem-unit">€/L</span>
      </span>
    </div>`;
}

/** @param {string} brand */
export function renderBrandMonogram(brand) {
  const col = brandColor(brand);
  const ini = brandInitials(brand);
  return `<div class="brand-monogram" style="color:${col};background:${col}24" aria-hidden="true">${esc(ini)}</div>`;
}

/** @param {{ address?: string, cp?: string, city?: string }} st */
export function stationSubtitle(st) {
  return [st.address, `${st.cp || ''} ${st.city || ''}`.trim()].filter(Boolean).join(' • ');
}

/**
 * Pastille d'alerte fraîcheur A10 (> 3 jours orange, > 7 jours rouge).
 * @param {number} tsMs
 * @param {number} [now]
 */
export function renderFreshnessAlertPill(tsMs, now = Date.now()) {
  const tier = Formatters.freshnessTier(tsMs, now);
  if (tier === 'stale') {
    return `<span class="status-pill pill-alert" title="Relevé de plus de 7 jours">${esc(Formatters.freshness(tsMs, now))}</span>`;
  }
  if (tier === 'aging') {
    return `<span class="status-pill pill-caution" title="Relevé de plus de 3 jours">${esc(Formatters.freshness(tsMs, now))}</span>`;
  }
  return '';
}

/**
 * Pastille d'ouverture en temps réel A2 (24/24, Ouvert -> HHhMM, Ferme bientôt, Fermé).
 * @param {any} station
 * @param {{ dayIdx: number, mins: number }} [parisTime]
 */
export function renderOpenStatusPill(station, parisTime) {
  const st = evaluateOpenStatus(station, parisTime);
  if (st.state === '24H') return `<span class="status-pill pill-neutral">24/24</span>`;
  if (st.state === 'OPEN') return `<span class="status-pill pill-mint">${esc(st.shortLabel)}</span>`;
  if (st.state === 'CLOSING_SOON') return `<span class="status-pill pill-caution">${esc(st.shortLabel)}</span>`;
  if (st.state === 'CLOSED') return `<span class="status-pill pill-alert">FERMÉ</span>`;
  return '';
}

/**
 * Sparkline SVG légère et lisible pour les tendances 7 / 30 jours (A13).
 * @param {Array<{ day: string, price: number }>} series
 * @param {string} [strokeColor]
 * @param {number} [width]
 * @param {number} [height]
 */
export function renderSparklineSvg(series, strokeColor = 'var(--primary)', width = 104, height = 28) {
  if (!Array.isArray(series) || series.length < 2) return '';
  let minP = Infinity;
  let maxP = -Infinity;
  for (let i = 0; i < series.length; i++) {
    const p = series[i].price;
    if (p < minP) minP = p;
    if (p > maxP) maxP = p;
  }
  const span = Math.max(0.008, maxP - minP);
  const padX = 3;
  const padY = 4;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const coords = series.map((pt, idx) => {
    const x = padX + (idx / (series.length - 1)) * innerW;
    const y = padY + (1 - (pt.price - minP) / span) * innerH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const last = coords[coords.length - 1].split(',');

  return `
    <svg class="sparkline-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
      <polyline fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${coords.join(' ')}" />
      <circle cx="${last[0]}" cy="${last[1]}" r="2.6" fill="${strokeColor}" />
    </svg>`;
}

/**
 * Squelettes de chargement animés (B6 / 3.2).
 * @param {number} [count]
 */
export function renderLoadingSkeletons(count = 4) {
  return Array.from({ length: count }, () => `
    <div class="station-card skeleton-card" aria-hidden="true">
      <div class="station-top">
        <div class="skel-box" style="width:42px;height:42px;border-radius:12px"></div>
        <div class="station-info">
          <div class="skel-box" style="width:42%;height:12px;margin-bottom:7px"></div>
          <div class="skel-box" style="width:74%;height:15px;margin-bottom:5px"></div>
          <div class="skel-box" style="width:58%;height:11px"></div>
        </div>
        <div class="skel-box" style="width:68px;height:40px;border-radius:11px"></div>
      </div>
    </div>`).join('');
}

/**
 * Préserve le défilement horizontal (`scrollLeft`) des rangées de puces `.chip-row` lors d'un re-rendu (fix B18).
 * @param {HTMLElement} container
 * @param {() => void} renderFn
 */
export function preserveChipRowScroll(container, renderFn) {
  const expanded = !!container.querySelector('.filter-details[open]');
  const focused = document.activeElement;
  const restore = focused && container.contains(focused);
  const saved = new Map();
  container.querySelectorAll('.chip-row').forEach((row, idx) => {
    const key = row.getAttribute('data-row-key') || String(idx);
    saved.set(key, /** @type {HTMLElement} */ (row).scrollLeft);
  });
  renderFn();
  if (expanded) container.querySelector('.filter-details')?.setAttribute('open', '');
  if (restore && !focused.isConnected) {
    const data = [...focused.attributes].find(a => a.name.startsWith('data-'));
    const next = focused.id ? $(focused.id) : data ? container.querySelector(focused.localName + '[' + data.name + '="' + CSS.escape(data.value) + '"]') : null;
    next?.focus({ preventScroll: true });
  }
  container.querySelectorAll('.chip-row').forEach((row, idx) => {
    const key = row.getAttribute('data-row-key') || String(idx);
    const val = saved.get(key);
    if (val !== undefined) /** @type {HTMLElement} */ (row).scrollLeft = val;
  });
}

/**
 * Délégation d'événements unique (clic + clavier Entrée/Espace) sur un conteneur de cartes stations (fix O12 + 3.2).
 * @param {HTMLElement} container
 * @param {{
 *   onOpenStation: (stationId: number) => void,
 *   onToggleFav: (stationId: number) => void,
 *   onNavigateStation: (stationId: number) => void
 * }} handlers
 */
export function bindDelegatedStationActions(container, handlers) {
  if (container.dataset.delegatedBound === '1') return;
  container.dataset.delegatedBound = '1';

  container.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement | null} */ (e.target);
    if (!target) return;

    const favBtn = target.closest('[data-fav-st]');
    if (favBtn) {
      e.stopPropagation();
      handlers.onToggleFav(Number(favBtn.getAttribute('data-fav-st')));
      return;
    }

    const navBtn = target.closest('[data-nav-st]');
    if (navBtn) {
      e.stopPropagation();
      handlers.onNavigateStation(Number(navBtn.getAttribute('data-nav-st')));
      return;
    }

    // Ne pas ouvrir la fiche si clic sur un autre bouton interne (ex: Carte trajet, Afficher plus)
    if (target.closest('button:not([data-open-st])')) return;

    const card = target.closest('[data-open-st]');
    if (card) {
      handlers.onOpenStation(Number(card.getAttribute('data-open-st')));
    }
  });

}
const renderedLists = new WeakMap();
export const invalidateList = element => renderedLists.delete(element);

// Ne pas perdre le focus et l’état des panneaux lorsque le rendu est identique.
export function setListContent(element, html) {
  if (renderedLists.get(element) === html) return;
  element.innerHTML = html;
  renderedLists.set(element, html);
}

export function freshnessNote(entry) {
  return entry ? Formatters.freshness(entry.ts) : 'Prix indisponible';
}

export function exclusionText(counts) {
  const names = { highway: 'autoroute', automate: 'sans automate', closed: 'fermé ou horaire inconnu',
    price: 'prix indisponible', age: 'prix ancien ou non daté', favorite: 'hors favoris', service: 'service absent',
    autonomy: 'autonomie', km: 'distance', minutes: 'durée' };
  const labels = Object.entries(counts).filter(([, n]) => n).map(([k,n]) => names[k] + ' (' + n + ')');
  const total = Object.values(counts).reduce((a,b) => a+b,0);
  return labels.length ? '<details class="filter-details"><summary>' + total
    + (total === 1 ? ' station écartée' : ' stations écartées') + '</summary>' + labels.join(' · ') + '</details>' : '';
}

export function setupChoiceKeys() {
  document.addEventListener('keydown', e => {
    const item = e.target.closest('[role="radio"],[role="tab"]');
    if (!item || !['ArrowRight','ArrowLeft','ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    const group = item.closest('[role="tablist"],[role="radiogroup"]');
    if (!group) return;
    const options = [...group.querySelectorAll('[role="tab"],[role="radio"]')];
    const delta = ['ArrowLeft','ArrowUp'].includes(e.key) ? -1 : 1;
    const idx = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1
      : (options.indexOf(item) + options.length + delta) % options.length;
    e.preventDefault();
    options[idx].focus();
    options[idx].click();
  });
}
