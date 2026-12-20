import { state, updateSettings, watchStation } from '../state.js';
import { nearbyShortages } from '../alerts.js';
import { FUEL_BY_ID, Formatters } from '../engine.js';
import { $, esc } from '../ui.js';
import { icon } from '../icons.js';
import { openDetailSheet } from './sheet.js';

let refresh;
let mode = '';
let choosePlace;
let visibleSettings;
let visibleStations;

export function initLibrary(onRefresh) {
  refresh = onRefresh;
  $('btnAlerts').onclick = openAlerts;
  $('library').addEventListener('close', () => { mode = ''; });
}

export function refreshLibrary() {
  if (mode === 'alerts' && $('library').open &&
      (visibleSettings !== state.settings || visibleStations !== state.stationById)) showAlerts();
  const count = state.settings.unread;
  const badge = $('alertCount');
  badge.classList.toggle('hidden', !count);
  badge.textContent = String(count);
  const suffix = count === 1 ? ', 1 nouvelle alerte' : count ? ', ' + count + ' nouvelles alertes' : '';
  $('btnAlerts').setAttribute('aria-label', 'Alertes de prix et de stock' + suffix);
}

function panel(title, body) {
  const dialog = $('library');
  dialog.innerHTML = `<div class="library-head"><h2 id="libraryTitle">${title}</h2>
    <button type="button" class="icon-btn" id="closeLibrary" aria-label="Fermer">${icon('close')}</button></div>
    <div role="status" id="libraryStatus" class="muted">${state.storageError ? 'Stockage indisponible. Modifications temporaires.' : ''}</div>${body}`;
  $('closeLibrary').onclick = () => dialog.close();
  if (!dialog.open) {
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  return dialog;
}

export function renameSavedRoute(route) {
  mode = 'rename';
  const dialog = panel('Renommer le trajet', `<form id="renameForm">
    <label class="field-label">Nom du trajet<input id="routeName" required maxlength="90" value="${esc(route.name)}"></label>
    <button class="btn-primary">Enregistrer</button>
  </form>`);
  $('routeName').select();
  $('renameForm').onsubmit = event => {
    event.preventDefault();
    const name = $('routeName').value.trim();
    if (!name) return $('routeName').focus();
    updateSettings({ savedRoutes: state.settings.savedRoutes.map(r => r.id === route.id ? { ...r, name } : r) });
    dialog.close();
    refresh();
  };
}

export function openPlaces(target, onSelect) {
  mode = target;
  choosePlace = onSelect;
  showPlaces();
}

function showPlaces() {
  const { places, startPlace } = state.settings;
  const around = mode === 'around';
  const point = around ? state.center : state[mode + 'Point'];
  const label = around ? state.centerAddress : state[mode + 'Text'];
  const dialog = panel('Mes lieux', `
    <p class="muted">${around ? 'Choisissez le centre de recherche.' : mode === 'origin' ? 'Choisissez votre départ.' : 'Choisissez votre destination.'}</p>
    <div class="library-list">${places.map((p,i) => `<div class="library-row">
      <button class="row-main" data-use="${i}"><strong>${esc(p.name)}</strong><small>${esc(p.label)}</small></button>
      ${around ? `<button class="mini-btn" aria-label="Supprimer ${esc(p.name)}" data-remove="${i}">${icon('close')}</button>` : ''}
    </div>`).join('') || '<p class="muted">Aucun lieu enregistré sur cet appareil.</p>'}</div>
    ${around && places.length ? `<label class="field-label">Au démarrage
      <select id="startPlace"><option value="">Paris par défaut</option>
      ${places.map(p => `<option value="${esc(p.id)}" ${p.id === startPlace ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    </label>` : ''}
    ${point ? `<form id="placeForm" class="slider-panel">
      <div class="section-label">Enregistrer ce point</div>
      <strong>${esc(label)}</strong><p class="muted">${point.lat.toFixed(5)} · ${point.lon.toFixed(5)}</p>
      <div class="chip-wrap"><button type="button" class="chip" data-name="Domicile">Domicile</button><button type="button" class="chip" data-name="Travail">Travail</button></div>
      <label class="field-label">Nom du lieu<input id="placeName" placeholder="Domicile, travail, autre lieu…" required maxlength="45" autocomplete="off"></label>
      <button class="btn-primary" id="savePlace">Enregistrer</button>
    </form>` : ''}
    <p class="muted">Pour ajouter une autre adresse, sélectionnez-la dans la recherche puis revenez ici. Les lieux restent sur cet appareil.</p>`);
  dialog.querySelectorAll('[data-use]').forEach(btn => btn.onclick = () => {
    dialog.close();
    choosePlace(places[Number(btn.dataset.use)]);
  });
  dialog.querySelectorAll('[data-remove]').forEach(btn => btn.onclick = () => {
    const place = places[Number(btn.dataset.remove)];
    updateSettings({ places: places.filter(p => p !== place), startPlace: startPlace === place.id ? '' : startPlace });
    showPlaces();
    refresh();
  });
  if ($('startPlace')) $('startPlace').onchange = e => updateSettings({ startPlace: e.target.value }, refresh);
  if (!point) return;
  const name = $('placeName');
  const existing = () => places.find(p => p.name.toLocaleLowerCase('fr') === name.value.trim().toLocaleLowerCase('fr'));
  name.oninput = () => { $('savePlace').textContent = existing() ? 'Remplacer ce lieu' : 'Enregistrer'; };
  dialog.querySelectorAll('[data-name]').forEach(btn => btn.onclick = () => {
    name.value = btn.dataset.name;
    name.oninput();
  });
  $('placeForm').onsubmit = e => {
    e.preventDefault();
    if (!name.value.trim()) return name.focus();
    const previous = existing();
    const place = { name: name.value.trim(), label, lat: point.lat, lon: point.lon, id: previous?.id || 'place_' + Date.now() };
    updateSettings({ places: [...places.filter(p => p !== previous), place] });
    showPlaces();
    $('libraryStatus').textContent = state.storageError ? 'Stockage indisponible. Lieu temporaire.' : place.name + ' enregistré.';
    dialog.scrollTop = 0;
    $('closeLibrary').focus({ preventScroll: true });
    refresh();
  };
}

export function openAlerts() {
  mode = 'alerts';
  showAlerts();
  refreshLibrary();
}

function showAlerts() {
  if (state.settings.unread) updateSettings({ unread: 0 });
  visibleSettings = state.settings;
  visibleStations = state.stationById;
  const { watches, notifications, favorites, primaryFuel } = state.settings;
  const favoriteStations = favorites.map(id => state.stationById.get(id)).filter(Boolean);
  const shortages = nearbyShortages(state.stations, primaryFuel, state.center, state.settings.nearbyRadiusKm);
  const fuelName = id => esc(FUEL_BY_ID[id].shortLabel);
  const money = Formatters.pricePerLiter;
  const followButton = (st, info = '') => {
    const active = watches.some(w => w.id === st.id && w.fuel === primaryFuel);
    return `<button class="row-main" data-follow="${st.id}" aria-pressed="${active}">${active ? '✓ ' : '+ '}${esc(st.brand)} · ${esc(st.city)} · ${esc(st.address)}${info}</button>`;
  };
  const expanded = [...$('library').querySelectorAll('details[open]')].map(el => el.id);
  const dialog = panel('Alertes', `
    <p class="muted">Baisses de prix et retours en stock détectés à chaque synchronisation dans Octane, y compris à la réouverture. Aucune surveillance quand l’application est fermée.</p>
    <div class="section-label">Stations suivies · ${watches.length}</div>
    <div class="library-list">${watches.map((w,i) => `<div class="library-row">
      <button class="row-main" data-station="${w.id}"><strong>${esc(w.name)}</strong>
        <small>${fuelName(w.fuel)} · ${w.shortage ? 'En rupture' : w.price ? money(w.price) : 'Prix inconnu'}</small></button>
      <button class="mini-btn" data-stop="${i}" aria-label="Arrêter le suivi ${fuelName(w.fuel)} chez ${esc(w.name)}">${icon('close')}</button>
    </div>`).join('') || '<p class="muted">Ouvrez une fiche station et choisissez le carburant à suivre.</p>'}</div>
    ${favoriteStations.length ? `<details class="filter-details" id="followFavorites"><summary>Suivre mes favoris · ${fuelName(primaryFuel)}</summary>
      ${favoriteStations.map(st => followButton(st)).join('')}</details>` : ''}
    <details class="filter-details" id="followShortages">
      <summary>Ruptures autour de ${esc(state.centerLabel)} · ${fuelName(primaryFuel)} (${shortages.length})</summary>
      ${shortages.length ? '<p>Choisissez une station pour suivre le retour en stock.</p>' : '<p>Aucune rupture signalée dans le rayon de recherche.</p>'}
      ${shortages.map(({station,km}) => followButton(station, '<small>' + Formatters.distanceKm(km) + '</small>')).join('')}
    </details>
    <div class="section-label">Dernières alertes</div>
    ${notifications.map(n => `<button class="row-main library-row" data-station="${n.id}">
      <strong>${n.restocked ? 'Retour en stock' : 'Baisse de prix'} · ${fuelName(n.fuel)}</strong>
      <span>${esc(n.name)}</span><b>${n.drop ? money(n.previous) + ' → ' : ''}${money(n.price)}</b>
      <small>${new Date(n.at).toLocaleString('fr-FR')}</small></button>`).join('') || '<p class="muted">Aucun changement détecté pour le moment.</p>'}
    ${notifications.length ? '<button id="clearAlerts" class="text-btn">Effacer l’historique des alertes</button>' : ''}`);
  for (const id of expanded) $('library').querySelector('#' + id)?.setAttribute('open', '');
  dialog.querySelectorAll('[data-station]').forEach(btn => btn.onclick = () => {
    const st = state.stationById.get(Number(btn.dataset.station));
    if (!st) {
      $('libraryStatus').textContent = 'Cette station est absente du dernier relevé.';
      dialog.scrollTop = 0;
      return;
    }
    dialog.close();
    openDetailSheet(st, false);
  });
  dialog.querySelectorAll('[data-stop]').forEach(btn => btn.onclick = () =>
    updateSettings({ watches: watches.filter((_,i) => i !== Number(btn.dataset.stop)) }, refresh));
  dialog.querySelectorAll('[data-follow]').forEach(btn => btn.onclick = () => {
    const group = btn.closest('details').id;
    watchStation(state.stationById.get(Number(btn.dataset.follow)), primaryFuel);
    refresh();
    $(group)?.querySelector('[data-follow="' + btn.dataset.follow + '"]')?.focus({ preventScroll: true });
  });
  if ($('clearAlerts')) $('clearAlerts').onclick = () => updateSettings({ notifications: [], unread: 0 }, refresh);
}
