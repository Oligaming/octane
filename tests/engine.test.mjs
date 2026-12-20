import test from 'node:test';
import assert from 'node:assert/strict';

import {
  Formatters,
  preparePolyline,
  buildStationSpatialIndex,
  findNearbyStations,
  optimizeForRoute,
  isFreshEnough,
  computeNationalStats,
  analyzeDetourBreakEven,
  brandInitials
} from '../js/engine.js';
import { encodeServicesMask, decodeServicesMask, SERVICE_FILTER_BY_ID } from '../js/services.js';
import { parseCompactHours, evaluateOpenStatus } from '../js/hours.js';
import { parseBrandTsv, resolveBrand, parseShortages, normalizeGouvRecords } from '../js/normalizer.js';
import { ICON_PATHS, icon } from '../js/icons.js';

test('Formatters.splitTotem & savings avoid -0,00 €', () => {
  assert.deepEqual(Formatters.splitTotem(1.789), { major: '1,78', tenth: '9' });
  assert.deepEqual(Formatters.splitTotem(0.849), { major: '0,84', tenth: '9' });
  assert.equal(Formatters.savings(0), '0,00 €');
  assert.equal(Formatters.savings(-1.2), 'Surcoût 1,20 €');
  assert.equal(Formatters.savings(0.002), '0,00 €');
  assert.equal(Formatters.savings(4.35), 'Économie 4,35 €');
});

test('Formatters.freshnessTier & isFreshEnough handle missing and stale timestamps', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  assert.equal(Formatters.freshnessTier(0, now), 'stale');
  assert.equal(Formatters.freshnessTier(now - 2 * 86400000, now), 'fresh');
  assert.equal(Formatters.freshnessTier(now - 5 * 86400000, now), 'aging');
  assert.equal(Formatters.freshnessTier(now - 9 * 86400000, now), 'stale');

  assert.equal(isFreshEnough(0, 7, now), false);
  assert.equal(isFreshEnough(0, 30, now), true);
  assert.equal(isFreshEnough(now - 2 * 86400000, 3, now), true);
  assert.equal(isFreshEnough(now - 5 * 86400000, 3, now), false);
});

test('Services 32-bit bitmask round-trip & filter mask matching', () => {
  const list = ['Station de gonflage', 'Toilettes publiques', "Vente d'additifs carburants"];
  const mask = encodeServicesMask(list);
  assert.ok(mask > 0);
  assert.ok((mask & SERVICE_FILTER_BY_ID.gonflage) !== 0);
  assert.ok((mask & SERVICE_FILTER_BY_ID.toilettes) !== 0);
  assert.ok((mask & SERVICE_FILTER_BY_ID.additifs) !== 0);
  assert.equal(mask & SERVICE_FILTER_BY_ID.elec, 0);
  assert.deepEqual(decodeServicesMask(mask), list);
});

test('Opening hours parser & real-time status evaluation (A2)', () => {
  const rawShop = JSON.stringify({
    '@automate-24-24': '',
    jour: [
      { '@id': '1', '@nom': 'Lundi', '@ferme': '', horaire: { '@ouverture': '07.00', '@fermeture': '20.00' } },
      { '@id': '2', '@nom': 'Mardi', '@ferme': '1', horaire: { '@ouverture': '01.00', '@fermeture': '01.00' } },
      { '@id': '3', '@nom': 'Mercredi', '@ferme': '', horaire: [{ '@ouverture': '08.00', '@fermeture': '12.00' }, { '@ouverture': '14.00', '@fermeture': '19.00' }] },
      { '@id': '4', '@nom': 'Jeudi', '@ferme': '', horaire: { '@ouverture': '00.00', '@fermeture': '00.00' } },
      { '@id': '5', '@nom': 'Vendredi', '@ferme': '1' },
      { '@id': '6', '@nom': 'Samedi', '@ferme': '1' },
      { '@id': '7', '@nom': 'Dimanche', '@ferme': '1' }
    ]
  });
  const parsed = parseCompactHours(rawShop);
  assert.equal(parsed.auto24, false);
  assert.ok(Array.isArray(parsed.days));

  const station = { is24h: false, hours: parsed.days };
  // Lundi 10h00 -> Ouvert
  const monMorning = evaluateOpenStatus(station, { dayIdx: 0, mins: 10 * 60 });
  assert.equal(monMorning.isOpenFuel, true);
  assert.equal(monMorning.state, 'OPEN');

  // Lundi 19h30 -> Ferme bientôt
  const monClosing = evaluateOpenStatus(station, { dayIdx: 0, mins: 19 * 60 + 30 });
  assert.equal(monClosing.isOpenFuel, true);
  assert.equal(monClosing.state, 'CLOSING_SOON');

  // Mercredi 13h00 (pause midi) -> Fermé
  const wedLunch = evaluateOpenStatus(station, { dayIdx: 2, mins: 13 * 60 });
  assert.equal(wedLunch.isOpenFuel, false);
  assert.equal(wedLunch.state, 'CLOSED');

  // Jeudi 03h00 ("00.00"-"00.00") -> Ouvert 24h
  const thuNight = evaluateOpenStatus(station, { dayIdx: 3, mins: 3 * 60 });
  assert.equal(thuNight.isOpenFuel, true);
});

test('resolveBrand avoids false positives on street names (B22)', () => {
  const emptyMap = new Map();
  assert.equal(resolveBrand(1, '12 RUE BELANGER', 'Lyon', false, emptyMap), 'Station Lyon');
  assert.equal(resolveBrand(2, "AVENUE DE L'AVIATION", 'Bron', false, emptyMap), 'Station Bron');
  assert.equal(resolveBrand(3, 'RUE DU CASINO', 'Aix', false, emptyMap), 'Station Aix');
  assert.equal(resolveBrand(4, 'CENTRE E. LECLERC', 'Nantes', false, emptyMap), 'E.Leclerc');
  assert.equal(resolveBrand(5, 'STATION AVIA RN7', 'Vienne', false, emptyMap), 'Avia');
  assert.equal(brandInitials('TotalEnergies'), 'TE');
  assert.equal(brandInitials('E.Leclerc'), 'EL');
});

test('parseShortages & normalizeGouvRecords produce compact stations', () => {
  assert.deepEqual(parseShortages('SP95-E10; GPLc , e85'), ['E10', 'GPLC', 'E85']);
  const tsv = parseBrandTsv('1001\tE.Leclerc\t48.8566\t2.3522\n');
  const stations = normalizeGouvRecords([{
    id: 1001,
    cp: '75001',
    pop: 'R',
    adresse: '1 Rue de Rivoli',
    ville: 'Paris',
    geom: { lat: 48.856, lon: 2.352 },
    e10_prix: 1.719,
    e10_maj: '2026-12-13T10:00:00+00:00',
    horaires_automate_24_24: 'Oui',
    services_service: ['Station de gonflage', 'Automate CB 24/24']
  }], tsv);

  assert.equal(stations.length, 1);
  assert.equal(stations[0].brand, 'E.Leclerc');
  assert.equal(stations[0].is24h, true);
  assert.equal(typeof stations[0].servicesMask, 'number');
  assert.equal('services' in stations[0], false);
});

test('optimizeForRoute & real IGN detour override (A1 + O14)', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  const route = {
    originLabel: 'A',
    origin: { lat: 48.0, lon: 2.0 },
    destinationLabel: 'B',
    destination: { lat: 47.0, lon: 2.0 },
    totalDistanceKm: 111.2,
    totalDurationMinutes: 70,
    avoidHighways: false,
    polyline: [
      { lat: 48.0, lon: 2.0 },
      { lat: 47.5, lon: 2.0 },
      { lat: 47.0, lon: 2.0 }
    ]
  };
  const sampled = preparePolyline(route.polyline);

  const stAccessible = {
    id: 10,
    brand: 'Intermarché',
    city: 'Accessible',
    lat: 47.5,
    lon: 2.01,
    isHighway: false,
    is24h: true,
    prices: { E10: { price: 1.72, ts: now - 3600000 } },
    shortages: [],
    servicesMask: 0,
    hours: null
  };
  const stTrapBehindFence = {
    id: 20,
    brand: 'E.Leclerc',
    city: 'PiegeEchangeur',
    lat: 47.6,
    lon: 2.005, // Seulement ~370 m à vol d'oiseau !
    isHighway: false,
    is24h: true,
    prices: { E10: { price: 1.70, ts: now - 3600000 } },
    shortages: [],
    servicesMask: 0,
    hours: null
  };

  const stations = [stAccessible, stTrapBehindFence];
  const spatialIndex = buildStationSpatialIndex(stations);

  // 1. Sans vérification routière réelle : stTrapBehindFence gagne à vol d'oiseau
  const naive = optimizeForRoute(stations, {
    route,
    sampled,
    fuelId: 'E10',
    maxDetourKm: 3,
    tankLiters: 45,
    consumption: 6.5,
    avoidHighwayStations: false,
    only24h: false,
    onlyOpenNow: false,
    maxPriceAgeDays: 7,
    sortOrder: 'BEST_NET',
    spatialIndex,
    now
  });
  assert.equal(naive.bestByNet.station.id, 20);

  // 2. Avec détour routier réel IGN (A1) : la station 20 impose +24 km A/R pour sortir de l'échangeur !
  const realDetours = new Map([
    [10, { detourKm: 2.1, detourMinutes: 3 }],
    [20, { detourKm: 24.0, detourMinutes: 22 }]
  ]);
  const verified = optimizeForRoute(stations, {
    route,
    sampled,
    fuelId: 'E10',
    maxDetourKm: 3,
    tankLiters: 45,
    consumption: 6.5,
    avoidHighwayStations: false,
    only24h: false,
    onlyOpenNow: false,
    maxPriceAgeDays: 7,
    sortOrder: 'BEST_NET',
    spatialIndex,
    realDetours,
    now
  });

  assert.equal(verified.hasVerifiedDetours, true);
  assert.equal(verified.bestByNet.station.id, 10);
  assert.equal(verified.trappedCheapStation?.station.id, 20);
});

test('findNearbyStations, computeNationalStats & analyzeDetourBreakEven', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  const stations = [
    {
      id: 1, brand: 'Total Access', city: 'Paris', lat: 48.857, lon: 2.353,
      isHighway: false, is24h: true,
      prices: { E10: { price: 1.749, ts: now - 1000 } },
      shortages: [], servicesMask: SERVICE_FILTER_BY_ID.gonflage, hours: null
    },
    {
      id: 2, brand: 'Station Autoroute', city: 'A6', lat: 48.860, lon: 2.360,
      isHighway: true, is24h: true,
      prices: { E10: { price: 1.999, ts: now - 1000 } },
      shortages: [], servicesMask: 0, hours: null
    }
  ];
  const idx = buildStationSpatialIndex(stations);
  const matches = findNearbyStations(stations, {
    center: { lat: 48.8566, lon: 2.3522 },
    radiusKm: 10,
    fuelId: 'E10',
    tankLiters: 45,
    consumption: 6.0,
    only24h: true,
    excludeHighways: true,
    serviceMask: SERVICE_FILTER_BY_ID.gonflage,
    maxPriceAgeDays: 7,
    sortOrder: 'SMART_SCORE',
    spatialIndex: idx,
    now
  });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].station.id, 1);

  const stats = computeNationalStats(stations);
  assert.equal(stats.E10.count, 2);
  assert.ok(stats.E10.hwySurchargeCents > 20);

  const be = analyzeDetourBreakEven(5, 50, 6.5, 1.80);
  assert.ok(be.roundTripKm > 10);
  assert.ok(be.breakEvenCents > 2);
});

test('Icons.Rounded catalog renders valid inline SVGs for all Kotlin icons', () => {
  const keys = Object.keys(ICON_PATHS);
  assert.ok(keys.length >= 25);
  for (const k of keys) {
    const svg = icon(k, 20);
    assert.ok(svg.startsWith('<svg class="md-icon" width="20" height="20"'));
    assert.ok(svg.includes('<path d="') && svg.endsWith('"/></svg>'));
  }
  assert.equal(icon('nonExistentIcon'), '');
});
