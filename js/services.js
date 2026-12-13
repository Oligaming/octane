// @ts-check
// === Encodage Bitmask 32-bit des Services Stations (O1 : -30% RAM & IndexedDB) ===

export const OFFICIAL_SERVICES = [
  'Vente de gaz domestique (Butane, Propane)', // 0
  'Automate CB 24/24',                         // 1
  'Station de gonflage',                       // 2
  'Boutique alimentaire',                      // 3
  'Piste poids lourds',                        // 4
  'DAB (Distributeur automatique de billets)', // 5
  'Boutique non alimentaire',                  // 6
  'Carburant additivé',                        // 7
  'Lavage automatique',                        // 8
  'Toilettes publiques',                       // 9
  'Lavage manuel',                             // 10
  'Relais colis',                              // 11
  'Restauration à emporter',                   // 12
  'Laverie',                                   // 13
  "Vente d'additifs carburants",               // 14
  'Location de véhicule',                      // 15
  'Wifi',                                      // 16
  'Services réparation / entretien',           // 17
  'Restauration sur place',                    // 18
  'Bornes électriques',                        // 19
  'Vente de fioul domestique',                 // 20
  'Vente de pétrole lampant',                  // 21
  'Espace bébé',                               // 22
  'Bar',                                       // 23
  'Douches',                                   // 24
  'Aire de camping-cars',                      // 25
  'GNV'                                        // 26
];

/** @type {Map<string, number>} */
const SERVICE_TO_BIT = new Map(
  OFFICIAL_SERVICES.map((name, idx) => [name.toLowerCase(), 1 << idx])
);

/**
 * Encode un tableau de libellés `services_service` en entier bitmask 32-bit.
 * @param {string[] | null | undefined} services
 * @returns {number}
 */
export function encodeServicesMask(services) {
  if (!Array.isArray(services) || services.length === 0) return 0;
  let mask = 0;
  for (let i = 0; i < services.length; i++) {
    const raw = String(services[i] || '').trim().toLowerCase();
    if (!raw) continue;
    const exact = SERVICE_TO_BIT.get(raw);
    if (exact !== undefined) {
      mask |= exact;
      continue;
    }
    if (raw.includes('24/24')) mask |= (1 << 1);
    else if (raw.includes('gonflage')) mask |= (1 << 2);
    else if (raw.includes('poids lourds')) mask |= (1 << 4);
    else if (raw.includes('additivé')) mask |= (1 << 7);
    else if (raw.includes('lavage auto')) mask |= (1 << 8);
    else if (raw.includes('toilettes')) mask |= (1 << 9);
    else if (raw.includes('lavage manuel')) mask |= (1 << 10);
    else if (raw.includes('additif')) mask |= (1 << 14);
    else if (raw.includes('électrique')) mask |= (1 << 19);
    else if (raw.includes('camping-car')) mask |= (1 << 25);
  }
  return mask;
}

/**
 * Décode un entier bitmask en liste de libellés lisibles (uniquement pour la fiche détail).
 * @param {number | undefined} mask
 * @returns {string[]}
 */
export function decodeServicesMask(mask) {
  if (!mask) return [];
  const out = [];
  for (let i = 0; i < OFFICIAL_SERVICES.length; i++) {
    if ((mask & (1 << i)) !== 0) out.push(OFFICIAL_SERVICES[i]);
  }
  return out;
}

export const SERVICE_FILTERS = [
  { id: 'gonflage', label: 'Gonflage', mask: 1 << 2 },
  { id: 'lavage', label: 'Lavage', mask: (1 << 8) | (1 << 10) },
  { id: 'toilettes', label: 'Toilettes', mask: 1 << 9 },
  { id: 'elec', label: 'Bornes élec.', mask: 1 << 19 },
  { id: 'additifs', label: 'Additifs', mask: (1 << 7) | (1 << 14) },
  { id: 'pl', label: 'Poids lourds', mask: 1 << 4 }
];

/** @type {Record<string, number>} */
export const SERVICE_FILTER_BY_ID = Object.fromEntries(
  SERVICE_FILTERS.map((f) => [f.id, f.mask])
);
