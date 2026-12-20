// @ts-check
// === Contrôleur d'Autocomplétion Réutilisable Sans Destruction DOM (Fix B1, B2, B22) ===

import { searchAddresses } from './api.js';
import { esc } from './ui.js';
import { icon } from './icons.js';

/** @type {Set<() => void>} */
const activeClosers = new Set();
let globalOutsideListenerAttached = false;

function ensureOutsideDismissListener() {
  if (globalOutsideListenerAttached) return;
  globalOutsideListenerAttached = true;
  document.addEventListener('pointerdown', (e) => {
    const target = /** @type {HTMLElement | null} */ (e.target);
    for (const close of activeClosers) close(target);
  });
}

/**
 * Attache une autocomplétion adresse/ville fluide (avec AbortController, compteur de séquence,
 * navigation clavier ↑/↓/Entrée/Échap et fermeture au clic extérieur) sans jamais détruire l'`<input>`.
 *
 * @param {{
 *   inputEl: HTMLInputElement,
 *   listEl: HTMLElement,
 *   clearBtnEl?: HTMLElement | null,
 *   onInputChange: (val: string) => void,
 *   onSelect: (item: { label: string, city: string, postcode: string, context: string, lat: number, lon: number }) => void,
 *   onEnterWithoutSelection?: () => void
 * }} cfg
 */
export function attachAddressAutocomplete(cfg) {
  ensureOutsideDismissListener();
  const { inputEl, listEl, clearBtnEl, onInputChange, onSelect, onEnterWithoutSelection } = cfg;

  /** @type {any[]} */
  let items = [];
  let activeIdx = -1;
  let reqSeq = 0;
  /** @type {AbortController | null} */
  let abortCtrl = null;
  /** @type {any} */
  let debounceTimer = null;

  const syncClearBtn = () => {
    if (!clearBtnEl) return;
    clearBtnEl.classList.toggle('hidden', inputEl.value.length === 0);
  };

  const closeList = () => {
    items = [];
    activeIdx = -1;
    listEl.innerHTML = '';
    listEl.classList.add('hidden');
    inputEl.setAttribute('aria-expanded', 'false');
    inputEl.removeAttribute('aria-activedescendant');
  };

  const cancelPending = () => {
    reqSeq++;
    clearTimeout(debounceTimer);
    debounceTimer = null;
    if (abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
    }
  };

  const dismiss = target => {
    if (target && inputEl.closest('.input-wrap')?.contains(target)) return;
    cancelPending();
    closeList();
  };
  inputEl.addEventListener('focus', () => {
    for (const close of activeClosers) close(inputEl);
  });
  const message = text => {
    closeList();
    listEl.innerHTML = '<div role="status" class="search-message">' + esc(text) + '</div>';
    listEl.classList.remove('hidden');
  };

  const renderList = () => {
    if (!items.length) {
      closeList();
      return;
    }
    const listId = listEl.id || `${inputEl.id}_listbox`;
    listEl.id = listId;
    listEl.setAttribute('role', 'listbox');
    inputEl.setAttribute('aria-expanded', 'true');
    inputEl.setAttribute('aria-controls', listId);

    listEl.innerHTML = items.map((s, idx) => {
      const optId = `${listId}_opt_${idx}`;
      const isAct = idx === activeIdx;
      return `
        <button type="button" id="${optId}" role="option" aria-selected="${isAct}" class="suggestion-item ${isAct ? 'active' : ''}" data-sugg-idx="${idx}">
          <span style="color:var(--primary);display:inline-flex">${icon('place', 17)}</span>
          <span class="suggestion-text">
            <span>${esc(s.label)}</span>
            ${s.context ? `<span class="suggestion-ctx">${esc(s.context)}</span>` : ''}
          </span>
        </button>`;
    }).join('');
    listEl.classList.remove('hidden');

    if (activeIdx >= 0) {
      inputEl.setAttribute('aria-activedescendant', `${listId}_opt_${activeIdx}`);
      listEl.children[activeIdx]?.scrollIntoView({ block: 'nearest' });
    } else {
      inputEl.removeAttribute('aria-activedescendant');
    }
  };

  /** @param {number} idx */
  const chooseIndex = (idx) => {
    const picked = items[idx];
    if (!picked) return;
    cancelPending();
    closeList();
    onSelect(picked);
    syncClearBtn();
  };

  listEl.addEventListener('mousedown', (e) => {
    // Empêche la perte de focus avant le clic sur l'option
    e.preventDefault();
  });

  listEl.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement | null} */ (e.target)?.closest('[data-sugg-idx]');
    if (!btn) return;
    chooseIndex(Number(btn.getAttribute('data-sugg-idx')));
  });

  inputEl.addEventListener('input', () => {
    const val = inputEl.value;
    syncClearBtn();
    onInputChange(val);
    cancelPending();

    closeList();
    if (val.trim().length < 2) {
      closeList();
      return;
    }

    const mySeq = reqSeq;
    debounceTimer = setTimeout(async () => {
      abortCtrl = new AbortController();
      try {
        const results = await searchAddresses(val, 6, abortCtrl.signal);
        if (mySeq !== reqSeq || document.activeElement !== inputEl || inputEl.value !== val) return;
        items = results;
        activeIdx = -1;
        if (items.length) renderList();
        else message('Aucun lieu trouvé. Précisez la ville ou le code postal.');
      } catch (error) {
        if (mySeq === reqSeq && document.activeElement === inputEl) message(error.message);
      }
    }, 220);
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (items.length || debounceTimer || !listEl.classList.contains('hidden')) {
        e.preventDefault();
        e.stopPropagation();
        cancelPending();
        closeList();
      }
      return;
    }
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % items.length;
      renderList();
      return;
    }
    if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      activeIdx = activeIdx <= 0 ? items.length - 1 : activeIdx - 1;
      renderList();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (items.length && activeIdx >= 0) {
        chooseIndex(activeIdx);
      } else if (items.length === 1) {
        chooseIndex(0);
      } else if (items.length > 1) {
        activeIdx = 0;
        renderList();
      } else if (onEnterWithoutSelection) {
        dismiss();
        onEnterWithoutSelection();
      }
    }
  });

  if (clearBtnEl) {
    clearBtnEl.addEventListener('click', () => {
      cancelPending();
      inputEl.value = '';
      closeList();
      onInputChange('');
      syncClearBtn();
      inputEl.focus();
    });
  }

  const wrap = inputEl.closest('.input-wrap');
  wrap?.addEventListener('focusout', e => {
    if (e.relatedTarget && !wrap.contains(e.relatedTarget)) dismiss();
  });
  activeClosers.add(dismiss);
  syncClearBtn();

  return {
    setValue(/** @type {string} */ text) {
      cancelPending();
      closeList();
      inputEl.value = text;
      syncClearBtn();
    },
    close: () => dismiss(),
    destroy() {
      cancelPending();
      activeClosers.delete(dismiss);
    }
  };
}
