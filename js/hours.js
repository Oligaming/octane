// @ts-check
// === Parsing Compact & Évaluation Temps Réel des Horaires Stations (A2) ===

const DAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

/**
 * Convertit "06.30" ou "06:30" en minutes depuis minuit (0..1440).
 * @param {unknown} str
 * @returns {number | null}
 */
function parseTimeMinutes(str) {
  if (typeof str !== 'string') return null;
  const m = /^(\d{1,2})[.:](\d{2})$/.exec(str.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 24 || mm < 0 || mm > 59) return null;
  if (hh === 24 && mm > 0) return null;
  return hh * 60 + mm;
}

/**
 * Formate un nombre de minutes (ex: 390) en "06h30" ou "20h".
 * @param {number} mins
 * @returns {string}
 */
export function formatMinutesLabel(mins) {
  const norm = ((mins % 1440) + 1440) % 1440;
  const hh = Math.floor(norm / 60);
  const mm = norm % 60;
  return mm === 0 ? `${hh}h` : `${hh}h${String(mm).padStart(2, '0')}`;
}

/**
 * Parse la chaîne JSON `horaires` du flux gouvernemental en structure ultra-compacte :
 * - `auto24`: booléen `@automate-24-24 === "1"`
 * - `days`: `null` si aucun horaire exploitable n'est renseigné, sinon un tableau de 7 jours
 *   (index 0 = Lundi .. 6 = Dimanche), chaque jour étant une liste de créneaux `[openMin, closeMin]`.
 *
 * @param {unknown} rawHoraires
 * @returns {{ auto24: boolean, days: Array<Array<[number, number]>> | null }}
 */
export function parseCompactHours(rawHoraires) {
  if (!rawHoraires) return { auto24: false, days: null };
  let obj = rawHoraires;
  if (typeof rawHoraires === 'string') {
    const trimmed = rawHoraires.trim();
    if (!trimmed || trimmed[0] !== '{') return { auto24: false, days: null };
    try {
      obj = JSON.parse(trimmed);
    } catch (_) {
      return { auto24: false, days: null };
    }
  }
  if (!obj || typeof obj !== 'object') return { auto24: false, days: null };

  // @ts-ignore
  const auto24 = String(obj['@automate-24-24'] || '') === '1';
  // @ts-ignore
  const jours = Array.isArray(obj.jour) ? obj.jour : [];
  if (jours.length === 0) return { auto24, days: null };

  /** @type {Array<Array<[number, number]>>} */
  const days = [[], [], [], [], [], [], []];
  let hasAnyValidSlot = false;
  let closedCount = 0;

  for (let i = 0; i < jours.length; i++) {
    const j = jours[i];
    if (!j || typeof j !== 'object') continue;
    const id = Number(j['@id']);
    if (!Number.isInteger(id) || id < 1 || id > 7) continue;
    const dayIdx = id - 1;
    const isClosed = String(j['@ferme'] || '') === '1';
    if (isClosed) {
      closedCount++;
      days[dayIdx] = [];
      continue;
    }

    const rawSlots = j.horaire ? (Array.isArray(j.horaire) ? j.horaire : [j.horaire]) : [];
    /** @type {Array<[number, number]>} */
    const parsedSlots = [];
    for (let s = 0; s < rawSlots.length; s++) {
      const slot = rawSlots[s];
      if (!slot) continue;
      const o = parseTimeMinutes(slot['@ouverture']);
      const c = parseTimeMinutes(slot['@fermeture']);
      if (o === null || c === null) continue;

      if (o === c) {
        // "00.00" -> "00.00" sur un jour non fermé signifie ouvert 24h ce jour-là
        if (o === 0) {
          parsedSlots.push([0, 1440]);
          hasAnyValidSlot = true;
        }
        continue;
      }
      const closeAdj = c === 1439 && o === 0 ? 1440 : (c < o ? c + 1440 : c);
      parsedSlots.push([o, closeAdj]);
      hasAnyValidSlot = true;
    }
    parsedSlots.sort((a, b) => a[0] - b[0]);
    days[dayIdx] = parsedSlots;
  }

  // Si aucune plage valide et que les 7 jours sont vides ou marqués fermés (placeholder automate), inutile de stocker
  if (!hasAnyValidSlot || closedCount === 7) {
    return { auto24, days: null };
  }
  return { auto24, days };
}

/**
 * Retourne le jour (0 = Lundi .. 6 = Dimanche) et les minutes depuis minuit en heure de Paris.
 * @param {Date} [nowDate]
 * @returns {{ dayIdx: number, mins: number }}
 */
export function getParisDayAndMinutes(nowDate = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(nowDate);
    let wd = '';
    let hh = 0;
    let mm = 0;
    for (const p of parts) {
      if (p.type === 'weekday') wd = p.value;
      else if (p.type === 'hour') hh = Number(p.value) % 24;
      else if (p.type === 'minute') mm = Number(p.value);
    }
    const map = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
    // @ts-ignore
    const dayIdx = map[wd] ?? ((nowDate.getDay() + 6) % 7);
    return { dayIdx, mins: hh * 60 + mm };
  } catch (_) {
    return {
      dayIdx: (nowDate.getDay() + 6) % 7,
      mins: nowDate.getHours() * 60 + nowDate.getMinutes()
    };
  }
}

/**
 * Évalue si la station est ouverte en ce moment (carburant 24/24 ou horaires boutique).
 * @param {{ is24h?: boolean, hours?: Array<Array<[number, number]>> | null }} station
 * @param {{ dayIdx: number, mins: number }} [parisTime]
 * @returns {{
 *   isOpenFuel: boolean,
 *   isShopOpen: boolean,
 *   state: '24H' | 'OPEN' | 'CLOSING_SOON' | 'CLOSED' | 'UNKNOWN',
 *   shortLabel: string,
 *   detailLabel: string
 * }}
 */
export function evaluateOpenStatus(station, parisTime = getParisDayAndMinutes()) {
  const { dayIdx, mins } = parisTime;
  const days = station.hours;
  let shopOpenCloseMin = null;
  let shopFullDay = false;
  let nextOpenMin = null;

  if (Array.isArray(days) && days.length === 7) {
    // 1. Créneau de la veille débordant après minuit
    const prevIdx = (dayIdx + 6) % 7;
    const prevSlots = days[prevIdx] || [];
    for (let i = 0; i < prevSlots.length; i++) {
      const [o, c] = prevSlots[i];
      if (c > 1440 && (mins + 1440) >= o && (mins + 1440) < c) {
        shopOpenCloseMin = c - 1440;
      }
    }
    // 2. Créneaux du jour
    const todaySlots = days[dayIdx] || [];
    for (let i = 0; i < todaySlots.length; i++) {
      const [o, c] = todaySlots[i];
      if (o === 0 && c >= 1439) {
        shopFullDay = true;
        shopOpenCloseMin = 1440;
        break;
      }
      if (mins >= o && mins < c) {
        shopOpenCloseMin = c;
        break;
      }
      if (o > mins && nextOpenMin === null) {
        nextOpenMin = o;
      }
    }
  }

  const isShopOpen = shopOpenCloseMin !== null;

  if (station.is24h) {
    let detail = 'Automate CB 24h/24';
    if (days) {
      if (shopFullDay) detail = 'Ouvert 24h/24 (guichet + automate)';
      else if (isShopOpen && shopOpenCloseMin !== null) detail = `Automate 24h/24 • Guichet jusqu’à ${formatMinutesLabel(shopOpenCloseMin)}`;
      else if (nextOpenMin !== null) detail = `Automate 24h/24 • Guichet ouvre à ${formatMinutesLabel(nextOpenMin)}`;
      else detail = 'Automate 24h/24 • Guichet fermé';
    }
    return {
      isOpenFuel: true,
      isShopOpen: true,
      state: '24H',
      shortLabel: '24/24',
      detailLabel: detail
    };
  }

  if (!days) {
    return {
      isOpenFuel: false,
      isShopOpen: false,
      state: 'UNKNOWN',
      shortLabel: 'Horaires NC',
      detailLabel: 'Horaires non communiqués'
    };
  }

  if (isShopOpen && shopOpenCloseMin !== null) {
    if (shopFullDay) {
      return {
        isOpenFuel: true,
        isShopOpen: true,
        state: 'OPEN',
        shortLabel: 'Ouvert 24h',
        detailLabel: 'Ouvert 24h/24 aujourd’hui'
      };
    }
    const remaining = shopOpenCloseMin - mins;
    const closeTxt = formatMinutesLabel(shopOpenCloseMin);
    if (remaining <= 45) {
      return {
        isOpenFuel: true,
        isShopOpen: true,
        state: 'CLOSING_SOON',
        shortLabel: `Ferme à ${closeTxt}`,
        detailLabel: `Ouvert • Ferme bientôt (${closeTxt})`
      };
    }
    return {
      isOpenFuel: true,
      isShopOpen: true,
      state: 'OPEN',
      shortLabel: `Ouvert → ${closeTxt}`,
      detailLabel: `Ouvert jusqu’à ${closeTxt}`
    };
  }

  const nextTxt = nextOpenMin !== null ? ` • Ouvre à ${formatMinutesLabel(nextOpenMin)}` : '';
  return {
    isOpenFuel: false,
    isShopOpen: false,
    state: 'CLOSED',
    shortLabel: 'Fermé',
    detailLabel: `Fermé actuellement${nextTxt}`
  };
}

/**
 * Formate la grille hebdomadaire des 7 jours pour la fiche détail station.
 * @param {{ is24h?: boolean, hours?: Array<Array<[number, number]>> | null }} station
 * @param {number} [todayIdx]
 * @returns {Array<{ dayName: string, slotsText: string, isToday: boolean }>}
 */
export function formatWeeklySchedule(station, todayIdx = getParisDayAndMinutes().dayIdx) {
  const days = station.hours;
  if (!Array.isArray(days) || days.length !== 7) return [];
  return DAY_NAMES.map((dayName, idx) => {
    const slots = days[idx] || [];
    let slotsText = 'Fermé';
    if (slots.length === 0) {
      slotsText = station.is24h ? 'Automate 24/24' : 'Fermé';
    } else if (slots.length === 1 && slots[0][0] === 0 && slots[0][1] >= 1439) {
      slotsText = '24h/24';
    } else {
      slotsText = slots
        .map(([o, c]) => `${formatMinutesLabel(o)} – ${formatMinutesLabel(c)}`)
        .join(' / ');
    }
    return { dayName, slotsText, isToday: idx === todayIdx };
  });
}
