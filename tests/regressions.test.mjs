import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  optimizeForRoute, preparePolyline, pickCandidatesForRealDetour, isFreshEnough,
  buildStationSpatialIndex, computeNationalStats, Formatters, findNearbyStations
} from '../js/engine.js';
import { evaluateOpenStatus } from '../js/hours.js';
import { buildDataset, fetchDataset } from '../js/dataset.js';
import { resolveBrand } from '../js/normalizer.js';
import { fuelChange } from '../js/config.js';
import { compareWatches, createWatch, nearbyShortages } from '../js/alerts.js';
import { state, loadSettings, setStationsDataset, setCenter, recomputeRoute, onRouteCandidatesChanged } from '../js/state.js';
import { trendForDays, verifyRealRouteDetours, openRouteViaStation, fetchStationPriceHistory, searchAddresses, computeRoadRoute } from '../js/api.js';
import { calculateRouteNow, invalidateRoute, routeKey } from '../js/views/route.js';
import { attachAddressAutocomplete } from '../js/autocomplete.js';

const now = Date.now();
const day = 86400000;
const a = {lat:48,lon:2}, b = {lat:47,lon:2};
const route = { origin:a, destination:b, totalDistanceKm:111.2, totalDurationMinutes:70,
  polyline:[a,b], engine:'bdtopo-osrm' };
const station = (id = 1, price = 1.8, patch = {}) => ({
  id, lat:47.5, lon:2.005, brand:'Station ' + id, city:'Test', address:'Rue A',
  isHighway:false, is24h:true, prices:{ E10:{ price, ts:now } }, shortages:[], ...patch
});
const opts = { route, sampled:preparePolyline(route.polyline), maxDetourKm:3, maxExtraKm:10,
  maxExtraMinutes:15, fuelId:'E10', maxPriceAgeDays:7, tankLiters:45, consumption:6.2, now };
const run = (stations, values = [], extra = {}) => optimizeForRoute(stations, {
  ...opts, realDetours:new Map(values.map(([id,detourKm,detourMinutes,toStationKm]) =>
    [id,{detourKm,detourMinutes,toStationKm}])), ...extra
});
const response = data => ({ok:true,json:async()=>data});

test('B01 B02 B17 · aucun gagnant hors limite, y compris sur autoroute', () => {
  for (const isHighway of [false,true]) {
    const st = station(1,1.8,{isHighway,lon:2.002});
    assert.equal(pickCandidatesForRealDetour(run([st]))[0],st);
    const opt = run([st],[[1,24,22]]);
    assert.equal(opt.bestByNet,null);
    assert.equal(opt.bestByPrice,null);
    assert.equal(opt.stations.length,0);
    assert.equal(opt.tripCostBest,null);
    assert.ok(opt.tripLiters > 6);
  }
});

test('B11 B15 B19 · les deux plafonds et la première étape routière sont indépendants', () => {
  const sts = [station(1,1.5),station(2,1.6),station(3,1.82),station(4,1.7)];
  const opt = run(sts,[[1,10.01,2,20],[2,1,15.01,20],[3,10,15,50],[4,2,1,51]],{maxReachableKm:50});
  assert.equal(opt.stations.length,1);
  assert.equal(opt.bestByNet.station.id,3);
  assert.equal(opt.bestByNet.reachVerified,true);
  assert.equal(opt.avgPrice,1.82);
  assert.equal(opt.excluded.minutes,1);
  assert.equal(opt.excluded.km,1);
  assert.equal(opt.excluded.autonomy,1);
  assert.equal(opt.bestByNet.alongKm,50);
  assert.equal(Formatters.savings(opt.bestByNet.netSavingsAvg),'Surcoût 1,13 €');
});

test('B12 · la neuvième station reste à vérifier après huit rejets', () => {
  const sts = Array.from({length:9},(_,i)=>station(i+1,1.70+i/100));
  const opt = run(sts,sts.slice(0,8).map(s=>[s.id,20,20]));
  assert.equal(opt.bestByNet.station.id,9);
  assert.equal(opt.verifiedCount,0);
  assert.deepEqual(pickCandidatesForRealDetour(opt),[sts[8]]);
});

test('B16 · index et parcours intégral identiques au nord du tracé', () => {
  const pts = [{lat:43.1,lon:1.999},{lat:50.99,lon:1.999}];
  const sts = [station(1,1.7,{lat:50.99,lon:2.203})];
  const params = { sampled:preparePolyline(pts),maxDetourKm:15,maxExtraKm:60,maxExtraMinutes:90 };
  const full = run(sts,[],params);
  assert.equal(full.stations.length,1);
  assert.deepEqual(run(sts,[],{...params,spatialIndex:buildStationSpatialIndex(sts)}).stations,full.stations);
});

test('B09 B40 · rejeter un flux vide, garder le zéro réel et le dernier prix par carburant', () => {
  for (const input of [[],{},null,[{id:1,geom:{lat:48,lon:null},e10_prix:1.8}]])
    assert.throws(()=>buildDataset(input),/invalide/);
  const rec = {id:1,geom:{lat:48,lon:0},e10_prix:1.90,e10_maj:new Date(now).toISOString()};
  const dataset = buildDataset([rec,{...rec,e10_prix:1.70,e10_maj:new Date(now-day).toISOString(),sp98_prix:2},
    {id:2,geom:a,carburants_rupture_temporaire:'SP95-E10'}]);
  assert.equal(dataset.stations.length,2);
  assert.equal(dataset.stations[0].prices.E10.price,1.90);
  assert.equal(dataset.stations[0].prices.SP98.price,2);
  assert.equal(dataset.stations[0].lon,0);
  assert.deepEqual(dataset.stations[1].shortages,['E10']);
});

test('B21 B23 B41 · les prix nationaux sont récents et les tendances suivent le calendrier', () => {
  const s = [1,2,3].map(i=>({day:'2026-12-0'+i,price:1.7+i/100}));
  assert.equal(trendForDays(s,7),null);
  assert.equal(trendForDays(s,30),null);
  s.push({day:'2026-12-10',price:1.8});
  assert.equal(Math.round(trendForDays(s,7)),7);
  assert.equal(isFreshEnough(now+19*3600000,30,now),false);
  assert.equal(Formatters.freshness(now+day,now),'Date incohérente');
  const stale = station(1,1,{prices:{E10:{price:1,ts:now-400*day}}});
  assert.equal(computeNationalStats([stale,station(2)]).E10.cheapestPrice,1.8);
});

test('B09 B35 · revalidation HTTP, mesure du flux et erreurs de téléchargement distinctes', async t => {
  let payload = JSON.stringify([{id:1,ville:'Évry',geom:a,e10_prix:1.75,e10_maj:new Date(now).toISOString()}]);
  let status = 200;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(options.cache,'no-cache');
    return String(url).endsWith('.tsv') ? new Response('') : new Response(payload,{status});
  });
  const {meta,stations} = await fetchDataset();
  assert.equal(stations[0].city,'Évry');
  assert.equal(meta.decodedBytes, Buffer.byteLength(payload));
  assert.ok(meta.durationMs >= 0);
  payload = '[]';
  await assert.rejects(fetchDataset(),/vide/);
  payload = 'illisible';
  await assert.rejects(fetchDataset(),/illisible/);
  status = 503;
  await assert.rejects(fetchDataset(),/HTTP 503/);
});

test('B24 B38 · guichet et automate, passage après minuit et filtre local', () => {
  const hours = [[[480,1080],[1380,1530]],[],[],[],[],[],[]];
  const st = station(1,1.8,{hours});
  const status = evaluateOpenStatus(st,{dayIdx:0,mins:1260});
  assert.equal(status.isShopOpen,false);
  assert.equal(status.isOpenFuel,true);
  const visible = mins => findNearbyStations([{...st,is24h:false}],{...opts,center:st,radiusKm:10,
    onlyOpenNow:true,parisTime:{dayIdx:1,mins}}).length;
  assert.equal(visible(89),1);
  assert.equal(visible(90),0);
});

test('B33 B39 B42 · identité des trajets, enseignes et permutation', () => {
  assert.notEqual(routeKey(route),routeKey({...route,origin:{...a,lon:2.01}}));
  assert.notEqual(routeKey(route),routeKey({...route,avoidHighways:true}));
  assert.equal(routeKey(route),routeKey({...route,originLabel:'Autre nom'}));
  for (const street of ['AVENUE DU GÉNÉRAL LECLERC','CARREFOUR DE LA CROIX'])
    assert.equal(resolveBrand(1,street,'Paris',false,new Map()),'Station Paris');
  assert.deepEqual(fuelChange({primaryFuel:'E10',secondaryFuel:'E85'},'E85'),{primaryFuel:'E85',secondaryFuel:'E10'});
});

test('Alertes · baisse, hausse, rupture, absence et retour sans doublons', () => {
  let watches = [createWatch(station(),'E10')];
  function sync(st) {
    const r = compareWatches(watches,new Map(st ? [[1,st]] : []),now);
    watches = r.next;
    return r.events;
  }
  assert.equal(sync(station(1,1.9)).length,0);
  const drop = sync(station(1,1.85));
  assert.equal(drop[0].previous,1.9);
  assert.equal(drop[0].drop,true);
  assert.equal(sync(station(1,1.85)).length,0);
  assert.equal(sync(station(1,1.85,{shortages:['E10']})).length,0);
  assert.equal(sync(null).length,0);
  assert.equal(sync(station(1,1.6,{prices:{}})).length,0);
  assert.equal(sync(station(1,1.6,{prices:{E10:{price:1.6,ts:now-1000}}})).length,0);
  assert.equal(sync(station(1,1.85))[0].restocked,true);
  assert.equal(sync(station(1,1.85)).length,0);
});

test('Lieux, alertes et plafonds · conservation et migration des réglages', () => {
  const p = {...a,name:'Domicile',id:'home',label:'Paris'};
  const w = createWatch(station(),'E10');
  globalThis.localStorage = {getItem:()=>JSON.stringify({places:[p,{...p,lat:null}], startPlace:'home',
    watches:[w,{...w,fuel:'X'}],defaultExtraKm:9.5,defaultExtraMinutes:14,tankFillLiters:110,
    savedRoutes:[{id:'preset_paris_lyon',name:'Paris → Lyon',origin:a,destination:b,originLabel:'Paris',destinationLabel:'Lyon'}]})};
  try {
    const saved = loadSettings();
    assert.deepEqual(saved.places,[p]);
    assert.deepEqual(saved.watches,[w]);
    assert.equal(saved.startPlace,'home');
    assert.equal(saved.defaultExtraKm,9.5);
    assert.equal(saved.defaultExtraMinutes,14);
    assert.equal(saved.tankFillLiters,110);
    assert.deepEqual(saved.savedRoutes,[]);
  } finally { delete globalThis.localStorage; }
});

test('Alertes · suivi depuis une rupture locale sans prix ni autre carburant', () => {
  const withoutPrice = { prices:{}, shortages:['E10'], lat:48 };
  const local = station(2,0,{ ...withoutPrice, lon:2.01 });
  const nearby = nearbyShortages([
    station(1,0,{...withoutPrice,lon:2.05}), station(3,0,{...withoutPrice,lon:3}),
    station(4,0,{...withoutPrice,shortages:['SP98']}), local
  ],'E10',a,10);
  assert.deepEqual(nearby.map(it => it.station.id),[2,1]);
  const watch = createWatch(local,'E10');
  const {events} = compareWatches([watch], new Map([[2,station(2)]]), now);
  assert.equal(events[0].restocked,true);
  assert.equal(events[0].drop,false);
});

test('B03 B05 B13 · resélection sur nouveau jeu, changement de zone et arrivée des prix', () => {
  state.mapFocusedStation = state.detailStation = station();
  const newer = station(1,2.1);
  setStationsDataset([newer],{},null);
  assert.equal(state.mapFocusedStation,newer);
  assert.equal(state.detailStation,newer);
  setCenter(a,'A');
  assert.equal(state.mapFocusedStation,null);
  state.activeRoute = route;
  state.activeSampled = opts.sampled;
  let called = 0;
  onRouteCandidatesChanged(()=>called++);
  recomputeRoute();
  assert.equal(called,1);
  assert.equal(state.routeOptimization.bestByNet.station,newer);
  recomputeRoute('ifChanged');
  assert.equal(called,1);
  newer.prices.E10.ts = now - 8 * day;
  recomputeRoute('ifChanged');
  assert.equal(called,2);
  assert.equal(state.routeOptimization.bestByNet,null);
  setStationsDataset([],{},null);
  assert.equal(state.detailStation,null);
  invalidateRoute();
});

test('B06 B07 · une requête tardive ou en erreur ne valide pas un ancien trajet', async t => {
  globalThis.document = {getElementById:()=>null};
  t.after(()=>delete globalThis.document);
  Object.assign(state,{originPoint:a,destPoint:b,originText:'A',destText:'B'});
  let release;
  t.mock.method(globalThis,'fetch',async()=>new Promise(resolve=>{ release=()=>resolve(response({
    geometry:{coordinates:[[2,48],[2,47]]},distance:111200,duration:4200
  })); }));
  const pending = calculateRouteNow();
  await new Promise(resolve=>setImmediate(resolve));
  state.destText = 'C';
  state.destPoint = null;
  invalidateRoute();
  release();
  await pending;
  assert.equal(state.activeRoute,null);
  assert.equal(state.computingRoute,false);
  Object.assign(state,{activeRoute:route,destPoint:a,destText:'A',mapFocusedStation:station(),mapRouteMode:true});
  await calculateRouteNow();
  assert.match(state.routeError,/identiques/);
  assert.equal(state.activeRoute,null);
  assert.equal(state.routeOptimization,null);
  assert.equal(state.mapFocusedStation,null);
  assert.equal(state.mapRouteMode,false);
});

test('B14 B20 · partage de requête, changement de tracé, distance avant arrêt et GPS', async t => {
  let count = 0;
  t.mock.method(globalThis,'fetch',async()=>{ count++; return response({distance:115000,duration:4500,
    portions:[{distance:54000},{distance:61000}]}); });
  const run = r => verifyRealRouteDetours(r,[station()]);
  const [first] = await Promise.all([run(route),run(route)]);
  assert.equal(count,1);
  assert.equal(first.get(1).detourKm,3.8);
  assert.equal(first.get(1).toStationKm,54);
  assert.equal((await run({...route,totalDistanceKm:95})).get(1).detourKm,20);
  assert.equal((await run({...route,engine:'osrm-public'})).size,0);
  let link;
  globalThis.window = { open:url=>{link=url;} };
  try { openRouteViaStation({...route,avoidHighways:true},station(),'gmaps'); }
  finally { delete globalThis.window; }
  assert.equal(new URL(link).searchParams.get('avoid'),'highways');
});

test('B22 B44 · expiration des historiques et message réseau distinct', async t => {
  let count=0;
  t.mock.method(globalThis,'fetch',async()=>{ count++; return response({results:[
    {update:'2026-12-09',price_e10:1.75},{update:'2026-12-10',price_e10:1.8}
  ]}); });
  await fetchStationPriceHistory(2);
  await fetchStationPriceHistory(2);
  assert.equal(count,1);
  t.mock.method(Date,'now',()=>now+5*3600000);
  await fetchStationPriceHistory(2);
  assert.equal(count,2);
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('test');});
  await assert.rejects(searchAddresses('Lille'),/indisponible/);
});

test('B07 B14 · validation du tracé de secours et des unités de distance et de temps', async t => {
  const geometry = {coordinates:[[2,48],[2,47]]};
  const replies = [
    {geometry:{coordinates:[[null,48],[2,47]]},distance:120000,duration:5400},
    {geometry,distance:120,distanceUnit:'km',duration:1.5,timeUnit:'hour'},
    {distance:125,distanceUnit:'kilometer',duration:99,timeUnit:'minute',portions:[{distance:45},{distance:80}]}
  ];
  t.mock.method(globalThis,'fetch',async()=>response(replies.shift()));
  const plan = await computeRoadRoute('A',a,'B',b,true);
  assert.equal(plan.engine,'bdtopo-valhalla');
  assert.equal(plan.avoidHighwaysIgnored,true);
  assert.equal(plan.totalDistanceKm,120);
  assert.equal(plan.totalDurationMinutes,90);
  const detours = await verifyRealRouteDetours(plan,[station()]);
  assert.deepEqual(detours.get(1),{detourKm:5,detourMinutes:9,toStationKm:45});
});

test('B08 B28 B29 · saisie rapide et fermeture de la recherche', async t => {
  const mock = () => ({listeners:{},classList:{add(){},remove(){},contains(){return false;}},
    addEventListener(ev,cb){this.listeners[ev]=cb;},setAttribute(key,v){this[key]=v;},
    removeAttribute(k){delete this[k];},closest(){return null;}});
  const inputEl = mock(), listEl = mock();
  globalThis.document = {...mock(),activeElement:inputEl};
  t.after(()=>delete globalThis.document);
  let picked;
  t.mock.method(globalThis,'fetch',async()=>response({features:[{properties:{label:'Paris'},geometry:{coordinates:[2,48]}}]}));
  const controller = attachAddressAutocomplete({inputEl,listEl,onInputChange(){},onSelect:s=>picked=s.label});
  inputEl.value='Paris';
  inputEl.listeners.input();
  await new Promise(r=>setTimeout(r,250));
  assert.equal(inputEl['aria-expanded'],'true');
  inputEl.value='Lyon';
  inputEl.listeners.input();
  inputEl.listeners.keydown({key:'Enter',preventDefault(){}});
  assert.equal(picked,undefined);
  document.listeners.pointerdown({target:mock()});
  await new Promise(r=>setTimeout(r,250));
  assert.equal(inputEl['aria-expanded'],'false');
  controller.destroy();
});

test('B10 B37 · activation isolée, pas de rechargement imposé et préchargement complet', async () => {
  const hooks={}, deleted=[], loaded=[];
  const scope='https://example.org/octane/';
  let skip=0;
  runInNewContext(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),{
    self:{registration:{scope},clients:{claim(){}},addEventListener:(k,cb)=>hooks[k]=cb,skipWaiting(){skip++;}},
    caches:{keys:async()=>['octane-pwa-v6','autre-app-v4','octane-pwa:'+scope+':v1','octane-pwa:https://example.org/other/:v1'],
      delete:async k=>deleted.push(k),open:async()=>({put:async path=>loaded.push(path)})},
    Request:class {},fetch:async()=>({ok:true})
  });
  let wait;
  const event = {waitUntil(p){wait=p;}};
  hooks.install(event);
  await wait;
  assert.equal(skip,0);
  assert.ok(loaded.includes('./js/views/library.js'));
  for (const path of loaded) assert.ok(existsSync(new URL('../'+path,import.meta.url)),path);
  hooks.activate(event);
  await wait;
  assert.deepEqual(deleted,['octane-pwa-v6','octane-pwa:'+scope+':v1']);
  hooks.message({...event,data:{type:'SKIP_WAITING'}});
  assert.equal(skip,1);
});
