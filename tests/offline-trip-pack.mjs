import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true, moduleTypes:{'**':'cjs'}, compilerOptions:{module:'CommonJS', moduleResolution:'node'}});
const {areaForStops, routeCountry, matchingPack, containsPoint, travelArea} = require('../mobile/src/lib/travelPack.ts');
const {languagePair} = require('../mobile/src/lib/offlineTranslation.ts');
const validation = require('../mobile/src/lib/routeCockpitIntent.ts');
const journey = require('../mobile/src/lib/mapJourney.ts');
const source = ts.transpileModule(readFileSync('mobile/src/lib/offlineTrips.ts','utf8'), {
  compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS},
}).outputText;
const center = {latitude:48.85, longitude:2.35};
const iso = '2026-12-15T07:00:00.000Z';
function fixture() {
  const records = new Map(), api = {};
  const work = { routes: 0, writes: 0, removes: 0 };
  let blocked = false;
  let now = Date.parse(iso);
  class Clock extends Date { static now() { return now; } }
  const localStorage = {
    getItem: key => records.get(key) ?? null,
    setItem(key, value) { work.writes++; if (blocked) throw new Error('quota'); records.set(key, value); },
    removeItem(key) { work.removes++; records.delete(key); },
  };
  vm.runInNewContext(source, {
    exports:api, Date:Clock, localStorage, require(id) {
      assert.equal(id,'./routeCockpitIntent');
      return { validateRouteCockpitIntent(value) { work.routes++; return validation.validateRouteCockpitIntent(value); } };
    },
  });
  return { ...api, records, work, expire() { now += 31 * 86400000; }, full() { blocked = true; } };
}
const trip = (id = 'trip', userId = 'anna') => ({
  id, userId, status:'active', startDate:'2026-12-14', endDate:'2027-02-01', createdAt:iso, updatedAt:iso,
  destinationCity:'Paris', destinationCode:'FR', destinationCountry:'France', appLanguage:'en',
  flightPnr:'SECRET', providerFlight:{id:'SECRET'}, airline:'SECRET', flightNumber:'SECRET',
  checklistItems:[{note:'SECRET'}], token:'SECRET',
});
const detail = (tripId = 'trip', ownerId = 'anna') => {
  const map = {
    id:'paris', version:1, title:'Paris', city:'Paris', dayCount:1, pace:'balanced', center, startDate:null,
    interests:[], budgetNote:'', accommodation:null, createdAt:iso, updatedAt:iso, stops:[
      {id:'stop', order:0, day:1, note:'', priority:'normal', sourceUrl:null, fixedTime:'10:30', durationMinutes:40,
        place:{...center, id:'node/1', category:'museum', address:'Place du Louvre', name:'Musée', sourceUrl:'https://www.openstreetmap.org/node/1',
          website:null, description:null, fetchedAt:iso, hours:null, free:null, accessible:null, representedCountry:null}},
    ],
  };
  return {ownerId, tripId, updatedAt:iso, budget:{text:'SECRET'},
    route:{ownerId, kind:'saved-route', sourceRouteId:map.id, sourceSavedAt:iso, routeIndex:0,
      route:journey.mapJourneyToSavedRoute(map,'en').plan.routes[0], input:{vibe:[], origin:'SECRET'}}};
};

test('Reopening preserves itinerary, time, coordinates and saved address, with no PNR, provider response or budget cache', () => {
  const h = fixture();
  assert.ok(h.cacheTripList('anna',[trip(), {...trip('provider'),flightLookupManaged:true}, {...trip('done'),status:'completed'}]));
  assert.ok(h.cacheTripDetails('anna','trip',detail()));
  assert.equal(h.readOfflineTrips('anna').length,1);
  assert.equal(h.readOfflineTrips('anna')[0].destinationCity,'Paris');
  const saved = h.readOfflineTripDetails('anna','trip');
  assert.equal(h.readOfflineItineraries('anna')[0].route.mapJourney.id, 'paris');
  assert.equal(h.readOfflineItineraries(null).length, 0);
  assert.equal(h.readOfflineItineraries('bob').length, 0);
  assert.equal(saved.budget,null);
  assert.equal(saved.route.input,null);
  const stop = journey.journeyDayStops(saved.route.route.mapJourney,1)[0];
  assert.equal(stop.place.address,'Place du Louvre');
  assert.equal(stop.fixedTime,'10:30');
  assert.equal(stop.place.longitude,center.longitude);
  assert.doesNotMatch([...h.records.values()].join(), /SECRET/);
  h.expire();
  assert.equal(h.readOfflineTrips('anna').length,0);
  assert.equal(h.readOfflineTripDetails('anna','trip'),null);
});

test('A wrong owner, late conflicting detail, disabled storage or missing authenticated user cannot expose or overwrite another trip', () => {
  const h = fixture();
  assert.ok(h.cacheTripList('anna',[trip()]));
  assert.ok(h.cacheTripDetails('anna','trip',detail()));
  assert.equal(h.cacheTripList('bob',[trip()]),false);
  assert.equal(h.cacheTripDetails('anna','trip',detail('trip','bob')),false);
  assert.equal(h.cacheTripDetails('anna','trip',detail('wrong')),false);
  assert.equal(h.cacheTripDetails('anna','trip',{...detail(),updatedAt:'2020-01-01'}),false);
  assert.equal(h.readOfflineTrips('bob').length,0);
  assert.equal(h.readOfflineTrips(null).length,0);
  assert.equal(h.readOfflineTripDetails('bob','trip'),null);
  h.full();
  assert.equal(h.cacheTripDetails('anna','trip',detail()),false);
  assert.equal(h.readOfflineTripDetails('anna','trip').ownerId,'anna');
  h.clearOfflineTrips('anna');
  assert.equal(h.records.size,0);
});

test('Successful online removals invalidate cached trips and plans; corrupted rows stay inaccessible', () => {
  const h = fixture();
  h.cacheTripList('anna',[trip()]);
  h.cacheTripDetails('anna','trip',detail());
  const [key] = h.records.keys();
  const snapshot = JSON.parse(h.records.get(key));
  snapshot.details[0].route.route.mapJourney.stops[0].place.sourceUrl = 'https://unsafe.invalid/route';
  h.records.set(key,JSON.stringify(snapshot));
  assert.equal(h.readOfflineTripDetails('anna','trip'),null);
  assert.ok(h.cacheTripDetails('anna','trip',detail()));
  assert.ok(h.cacheTripDetails('anna','trip',null));
  assert.equal(h.readOfflineTripDetails('anna','trip'),null);
  h.cacheTripDetails('anna','trip',detail());
  h.forgetOfflineTrip('anna','trip');
  assert.equal(h.cacheTripDetails('anna','trip',detail()),false);
  assert.equal(h.records.size,0);
  h.cacheTripList('anna',[trip()]);
  h.cacheTripList('anna',[]);
  assert.equal(h.records.size,0);
});

test('Snapshot stays bounded, prioritizes active itineraries and rejects malformed calendar dates', () => {
  const h = fixture();
  h.cacheTripList('anna',[...Array.from({length:12},(_,i)=>({...trip('future'+i),status:'upcoming'})),
    {...trip('bad'),startDate:'2026-02-30'},trip()]);
  const rows = h.readOfflineTrips('anna');
  assert.equal(rows.length,8);
  assert.equal(rows[0].id,'trip');
  for (const row of rows) assert.ok(h.cacheTripDetails('anna',row.id,detail(row.id)));
  assert.equal(rows.filter(row=>h.readOfflineTripDetails('anna',row.id)).length,3);
});

test('Offline Home validates only the requested route, while Travel Pack checks every retained route', () => {
  const h = fixture();
  const trips = ['a','b','c','d'].map(id=>trip(id));
  h.cacheTripList('anna',trips);
  for (const {id} of trips.slice(0,3)) assert.ok(h.cacheTripDetails('anna',id,detail(id)));
  const before = h.work.routes;
  assert.equal(h.readOfflineTrips('anna').length,4);
  assert.equal(h.readOfflineTripDetails('anna','d'),null);
  assert.equal(h.work.routes,before);
  assert.equal(h.readOfflineTripDetails('anna','a').tripId,'a');
  assert.equal(h.work.routes,before+1);
  assert.equal(h.readOfflineItineraries('anna').filter(info=>info.route).length,3);
  assert.equal(h.work.routes,before+4);
  h.cacheTripList('anna',trips.slice(0,1));
  assert.equal(h.work.routes,before+5);
  assert.equal(h.readOfflineTripDetails('anna','b'),null);
});

test('Older or malformed updates cannot drop a new route or force unrelated maps to be checked', () => {
  const h = fixture();
  h.cacheTripList('anna',[trip(),trip('other')]);
  h.cacheTripDetails('anna','other',detail('other'));
  h.cacheTripDetails('anna','trip',detail());
  const before = {...h.work};
  const late = {...detail(),updatedAt:'2026-12-15T06:59:59.000Z'};
  assert.equal(h.cacheTripDetails('anna','trip',late),false);
  assert.equal(h.cacheTripDetails('anna','trip',{...late,route:null}),false);
  assert.equal(h.cacheTripDetails('anna','trip',{...late,route:null,updatedAt:'invalid'}),false);
  assert.equal(h.work.writes,before.writes);
  assert.equal(h.work.routes,before.routes+2);
  assert.equal(h.readOfflineTripDetails('anna','trip').updatedAt,iso);
  assert.equal(h.readOfflineItineraries('anna').filter(info=>info.route).length,2);
});

test('An empty itinerary response or a deletion outside the cache cannot evict other trips on a full device', () => {
  const h = fixture();
  h.cacheTripList('anna',[trip(),trip('unlinked')]);
  h.cacheTripDetails('anna','trip',detail());
  const before = {...h.work};
  h.full();
  assert.ok(h.cacheTripDetails('anna','unlinked',null));
  assert.ok(h.cacheTripDetails('anna','unlinked',{...detail('unlinked'),route:null}));
  h.forgetOfflineTrip('anna','not-cached');
  assert.deepEqual(h.work,before);
  assert.equal(h.readOfflineTrips('anna').length,2);
  assert.equal(h.readOfflineTripDetails('anna','trip').tripId,'trip');
  // Actual removals still fail closed if the reduced snapshot cannot be written.
  assert.equal(h.cacheTripDetails('anna','trip',null),false);
  assert.equal(h.records.size,0);
});

test('Explicit removals also purge malformed stored details and respect other owners', () => {
  const h = fixture();
  for (const owner of ['anna','bob']) {
    assert.ok(h.cacheTripList(owner,[trip('trip',owner),trip('next',owner)]));
    assert.ok(h.cacheTripDetails(owner,'trip',detail('trip',owner)));
  }
  const [key,other] = h.records.keys();
  const backup = h.records.get(other);
  const data = JSON.parse(h.records.get(key));
  data.details[0].ownerId = 'bob';
  h.records.set(key,JSON.stringify(data));
  assert.equal(h.readOfflineTripDetails('anna','trip'),null);
  assert.ok(h.cacheTripDetails('anna','trip',null));
  assert.equal(JSON.parse(h.records.get(key)).details.length,0);
  assert.equal(h.readOfflineTrips('anna').length,2);
  h.full();
  h.forgetOfflineTrip('anna','next');
  assert.equal(h.records.has(key),false);
  assert.equal(h.records.get(other),backup);
});

test('Minimal single-region download size and partial coverage are determined by actual stop coordinates', () => {
  const close = [center,{latitude:48.855,longitude:2.364}];
  const area = areaForStops(close);
  assert.equal(area.radiusKm,1);
  assert.equal(area.count,2);
  assert.ok(close.every(p => containsPoint(area.bounds,p)));
  const pack = {id:'here',bounds:area.bounds};
  assert.equal(matchingPack(close,[pack]),pack);
  const wide = [...close,{latitude:48.98,longitude:2.65}];
  const partial = areaForStops(wide);
  assert.equal(travelArea([center], close).wholeTrip, true);
  assert.equal(travelArea(close, wide).wholeTrip, false);
  assert.equal(travelArea(close, wide).area.count, 2);
  assert.equal(partial.count,2);
  assert.equal(partial.radiusKm,3);
  assert.equal(matchingPack(wide,[pack]),undefined);
  assert.equal(matchingPack([], [pack]),undefined);
  assert.equal(areaForStops([]),undefined);
  assert.equal(areaForStops([{latitude:90,longitude:0}]),undefined);
  const dateline = areaForStops([{latitude:0,longitude:179},{latitude:0,longitude:-179}]);
  assert.equal(dateline.center.longitude,179);
  assert.equal(dateline.count,1);
});

test('Shared maps snap single stops, grouped stops and partial starts before sizing and counting coverage', () => {
  const { regionBounds } = require('../lib/maps/open-map-resources.ts');
  const stop = {latitude:41.01234567, longitude:28.90345217, name:'Private address'};
  const snapped = { latitude:41.01, longitude:28.9 };
  const one = areaForStops([stop]);
  assert.deepEqual(one.center, snapped);
  assert.deepEqual(one.bounds, regionBounds(41.01,28.9,1));
  assert.equal(one.count,1);
  const grouped = [{latitude:41.0001,longitude:28.903},{latitude:41.0174,longitude:28.904}];
  const two = areaForStops(grouped);
  assert.deepEqual(two.center, snapped);
  assert.equal(two.radiusKm,2, 'The snapped center requires a larger square to cover both stops');
  assert.ok(grouped.every(p => containsPoint(two.bounds,p)));
  const distant = {latitude:41.038, longitude:28.903};
  const partial = areaForStops([stop,distant,{latitude:42.1,longitude:29.1}]);
  assert.deepEqual(partial.center,snapped);
  assert.equal(partial.count,1);
  assert.equal(containsPoint(partial.bounds,distant),false);
});

test('The actual Travel Pack action submits only a generic title and a coarse area to device-wide maps', async () => {
  const text = readFileSync('mobile/src/components/TravelPackDownloads.tsx','utf8');
  const file = ts.createSourceFile('TravelPackDownloads.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let prepare;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'prepare') prepare = node.getText(file);
    ts.forEachChild(node, visit);
  }
  visit(file);
  assert.ok(prepare);
  const stop = {latitude:41.01234567, longitude:28.90345217, name:'Private address'};
  const plan = {city:'Private trip name', stops:[{place:stop}]};
  const area = travelArea([stop],[stop]).area;
  const downloads = [];
  await vm.runInNewContext(prepare + '\nprepare()', {
    request:{current:null}, busy:false, online:true, needsMap:true, area, plan, rate:{}, AbortController,
    copy:(_tr,en)=>en, setProgress(){}, setProblem(){}, setBusy(){}, listOpenMapPacks(){},
    downloadOpenMapRegion:input=>downloads.push(input),
  });
  assert.equal(downloads.length,1);
  const [request] = downloads;
  assert.equal(request.name,'Trip map');
  assert.deepEqual(request.center, {latitude:41.01, longitude:28.9});
  assert.equal(request.places.length,0);
  assert.doesNotMatch(JSON.stringify(request), /Private|41\.01234567|28\.90345217/);
  assert.match(text,/All accounts on this device can see the downloaded area\.[\s\S]*onClick=\{\(\) => void prepare\(\)\}/);
});

test('Country matching needs both a known name in any supported language and nearby coordinates; device language support is respected', () => {
  const city = {names:['Paris','Parisi'], center, countryCode:'FR'};
  assert.equal(routeCountry({city:'Paris',center}, [city]),'FR');
  assert.equal(routeCountry({city:'Parisi',center}, [city]),'FR');
  assert.equal(routeCountry({city:'Unknown',center}, [city]),'');
  assert.equal(routeCountry({city:'Paris',center}, [city,{...city,countryCode:'XX'}]),'');
  assert.equal(routeCountry({city:'Paris',center:{latitude:34,longitude:99}}, [city]),'');
  const languages = [['tr','Türkçe'],['fr','Français']];
  assert.equal(languagePair('FR','tr',languages).target,'fr');
  assert.equal(languagePair('FR','fr',languages),undefined);
  assert.equal(languagePair('FR','sq',languages),undefined);
  assert.equal(languagePair('XX','tr',languages),undefined);
});
