// Configuration partagée par l'interface et le worker de données.
export const APP_VERSION = '1.3.0';
export const LIMITS = {
  radius: [5, 50], lateral: [0.5, 20], distance: [0.5, 80], minutes: [1, 120],
  tank: [10, 120], consumption: [2.5, 25]
};
export const FUEL_EXPORT =
  'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json' +
  '?select=id,cp,pop,adresse,ville,geom,gazole_prix,gazole_maj,e10_prix,e10_maj,sp98_prix,sp98_maj,sp95_prix,sp95_maj,e85_prix,e85_maj,gplc_prix,gplc_maj,carburants_rupture_temporaire,horaires_automate_24_24,horaires,services_service';
export const validPoint = p => Number.isFinite(p?.lat) && Math.abs(p.lat) <= 90 &&
  Number.isFinite(p?.lon) && Math.abs(p.lon) <= 180;

export function fuelChange(settings, primaryFuel) {
  return { primaryFuel, secondaryFuel: settings.secondaryFuel === primaryFuel ? settings.primaryFuel : settings.secondaryFuel };
}
