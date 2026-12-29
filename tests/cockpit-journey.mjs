import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';
const require = createRequire(import.meta.url);
const owner = '10000000-0000-4000-8000-000000000001', other = '10000000-0000-4000-8000-000000000002', tripId = '20000000-0000-4000-8000-000000000001';
class ApiError extends Error { constructor(message, status, code = "") { super(message); this.status = status; this.code = code; } }
function harness(request) {
  const calls = [], cache = new Map(); let rows = [], failure = null;
  const load = filename => {
    let file = path.resolve(filename);
    if (!existsSync(file)) file += '.ts';
    if (cache.has(file)) return cache.get(file).exports;
    const fixtureModule = { exports: {} }; cache.set(file, fixtureModule);
    if (file.endsWith('.json')) return fixtureModule.exports = JSON.parse(readFileSync(file, 'utf8'));
    const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { URL, URLSearchParams, Date, Intl, console })(name => {
      if (name === './api') return { ApiError, requestJson: async (url, options) => { calls.push({ url, options }); if (failure) throw failure; return request ? request(url, options) : structuredClone(rows); } };
      if (name === './config') return { config: { supabaseUrl: 'https://fixture.supabase.co', supabaseAnonKey: 'PUBLIC_KEY' } };
      return name.startsWith('.') ? load(path.resolve(path.dirname(file), name)) : require(name);
    }, fixtureModule, fixtureModule.exports);
    return fixtureModule.exports;
  };
  return { calls, load, reply: value => { rows = value; }, fail: value => { failure = value; } };
}
const intent = () => ({ kind: 'saved-route', ownerId: owner, sourceRouteId: 'saved-route-1', sourceSavedAt: '2026-10-01T00:00:00Z', routeIndex: 0, input: null, dates: { startDate: '2026-10-01', endDate: '2026-10-04' },
  route: { name: 'Istanbul to Bodrum', country: 'Türkiye', destinationCode: 'TR', cityOrRegion: 'Bodrum', why: 'A coastal trip', dailyPlan: ['Old town', 'Coast'] } });
const row = () => ({ trip_id: tripId, owner_id: owner, route_snapshot: intent(), budget_snapshot: null, updated_at: '2026-10-01T10:00:00Z' });

function comparisonFixture(h) {
  const api = h.load('mobile/src/lib/budgetCockpitIntent.ts');
  const { CITY_BENCHMARKS } = h.load('lib/country-intelligence/city-benchmarks.ts');
  const { DEFAULT_PERSONAL_BUDGET } = h.load('lib/country-intelligence/personal-budget.ts');
  const comparison = h.load('mobile/src/lib/budgetComparison.ts');
  const stays = ['FR-paris','IT-rome'].map((id, i) => {
    const row = CITY_BENCHMARKS.find(city => city.id === id);
    return {row, label:row.city.en, nights:i + 1};
  });
  const prefs = {...DEFAULT_PERSONAL_BUDGET, startDate:'2026-10-01', endDate:'2026-10-04', adults:'2', children:'1', roomType:'family'};
  const manual = {target:'2000', flight:'111,35', visa:'17.50', transfer:'15', other:'0.01'};
  const fx = {date:'2026-10-01', base:'GBP', quote:'EUR', rate:1.137};
  const save = (selected = stays, extras = manual, quote = fx) =>
    api.createComparisonBudgetIntent(selected, extras, prefs, 'EUR', quote, owner, Date.parse('2026-10-01T12:00:00Z'));
  return {api, comparison, stays, manual, prefs, fx, save};
}

test('Multi-city quotes bind the exact party, manual costs, selected destinations, saved FX and dates', () => {
  const h = harness();
  const {api, comparison, stays, manual, fx, save} = comparisonFixture(h);
  const saved = save();
  assert.ok(saved && api.validateBudgetCockpitIntent(saved));
  assert.equal(saved.comparison.extras,401.56);
  assert.deepEqual(Array.from(saved.comparison.legs, leg => [leg.days,leg.nights]), [[1,1],[3,2]]);
  assert.equal(Math.round(saved.comparison.amount * 100), 40156 + saved.comparison.legs.reduce((sum, leg) => sum + Math.round(leg.amount * 100), 0));
  const context = h.load('mobile/src/lib/budgetTripContext.ts');
  const trip = {destinationCode:'IT',destinationCity:'Roma',startDate:'2026-10-01',endDate:'2026-10-04'};
  assert.equal(context.budgetTripContext(saved, trip).differs,false);
  assert.equal(context.budgetTripContext(saved, {...trip,destinationCity:'Paris'}).differs,true);
  const single = save([{...stays[1],nights:3}], comparison.cityBudgetFields(manual,{visa:'0',flight:'90',other:''}));
  assert.equal(single.comparison.extras,285.01);
  assert.equal(single.comparison.amount,comparison.comparisonTotal(single.estimate,fx.rate,285.01).amount);
  assert.equal(save([stays[0],{...stays[0],nights:2}]),null);
  assert.equal(save([{...stays[1],nights:2}]),null);
  assert.equal(save(stays, manual, {...fx,date:'2025-09-30'}),null);
  assert.equal(save(stays, manual, {...fx,quote:'TRY'}),null);
  for(const change of [
    item=>item.comparison.amount+=.01, item=>item.comparison.legs[0].nights++,
    item=>item.comparison.legs[0].row.hotel++, item=>item.comparison.legs[1].amount++,
    item=>item.comparison.legs[1].id='FR-paris', item=>item.comparison.legs.reverse(),
    item=>item.comparison.manual.flight='0', item=>item.personalPreferences.adults='1',
    item=>item.exchangeRate.rate++, item=>item.displayCurrency='USD',
    item=>item.comparison.currency='TRY', item=>item.comparison.legs[0]=null,
  ]){
    const next = structuredClone(saved);
    change(next);
    assert.equal(api.validateBudgetCockpitIntent(next),false,String(change));
  }
});

test('A failed multi-city save can be retried unchanged, reopened and never read by a second account', async () => {
  const h=harness(), api=h.load('mobile/src/lib/cockpitJourney.ts');
  const budget=comparisonFixture(h).save(), copy=structuredClone(budget);
  h.fail(new Error('offline'));
  await assert.rejects(api.saveCockpitJourney(owner,tripId,'FIXTURE',budget,null),/offline/);
  assert.deepEqual(structuredClone(budget),copy);
  h.fail(null);
  const stored={...row(),budget_snapshot:copy};
  h.reply([stored]);
  await api.saveCockpitJourney(owner,tripId,'FIXTURE',budget,null);
  assert.deepEqual(structuredClone(h.calls[1].options.body.budget_snapshot),copy);
  const fresh=harness(), next=fresh.load('mobile/src/lib/cockpitJourney.ts');
  fresh.reply([stored]);
  const reopened=await next.readCockpitJourney(owner,tripId,'FIXTURE');
  assert.deepEqual(reopened.budget,copy);
  await assert.rejects(next.readCockpitJourney(other,tripId,'OTHER'),e=>e.status===502);
  await assert.rejects(next.saveCockpitJourney(other,tripId,'OTHER',budget,null),e=>e.status===400);
  assert.equal(fresh.calls.length,2,'The other account cannot send the previous budget');
});

test('A backend returning only the original city fields cannot report a saved multi-city budget', async () => {
  const h=harness(), api=h.load('mobile/src/lib/cockpitJourney.ts');
  const budget=comparisonFixture(h).save();
  const partial=structuredClone(budget);
  delete partial.comparison;
  h.reply([{...row(),budget_snapshot:partial}]);
  await assert.rejects(()=>api.saveCockpitJourney(owner,tripId,'FIXTURE',budget,null),e=>e.status===409);
});

test('Journey writes are owner bound, preserve selected snapshot and use optimistic concurrency', async () => {
  const h = harness(), api = h.load('mobile/src/lib/cockpitJourney.ts');
  h.reply([row()]);
  const saved = await api.saveCockpitJourney(owner, tripId, 'SESSION', intent(), null);
  assert.equal(h.calls[0].options.method, 'POST'); assert.equal(h.calls[0].options.body.route_snapshot.route.dailyPlan.length, 2);
  assert.equal(h.calls[0].options.body.budget_snapshot, undefined);
  await api.saveCockpitJourney(owner, tripId, 'SESSION', intent(), saved);
  assert.equal(h.calls[1].options.method, 'PATCH'); assert.equal(new URL(h.calls[1].url).searchParams.get('updated_at'), `eq.${saved.updatedAt}`);
  await assert.rejects(() => api.saveCockpitJourney(other, tripId, 'SESSION', intent(), saved), error => error.status === 400);
  assert.equal(h.calls.length, 2);
  h.reply([]); await assert.rejects(() => api.saveCockpitJourney(owner, tripId, 'SESSION', intent(), saved), error => error.status === 409);
});

test('Invalid or cross-account saved snapshots fail visibly rather than being shown or overwritten', async () => {
  const h = harness(), api = h.load('mobile/src/lib/cockpitJourney.ts');
  h.reply([{ ...row(), owner_id: other }]);
  await assert.rejects(() => api.readCockpitJourney(owner, tripId, 'SESSION'), error => error.status === 502);
  h.reply([{ ...row(), route_snapshot: { ...intent(), route: { dailyPlan: [] } } }]);
  await assert.rejects(() => api.readCockpitJourney(owner, tripId, 'SESSION'), error => error.status === 502);
});

test('Cockpit persists build72-readable snapshots and restores precise new details without changing owner, budget or compare-and-swap version', async () => {
  const h = harness(), api = h.load('mobile/src/lib/cockpitJourney.ts'), model = h.load('mobile/src/lib/mapJourney.ts');
  const old = h.load('tests/fixtures/map-journey-build72.ts'), handoff = h.load('mobile/src/lib/routeCockpitIntent.ts');
  const budgetApi = h.load('mobile/src/lib/budgetCockpitIntent.ts');
  const benchmark = h.load('lib/country-intelligence/city-benchmarks.ts').CITY_BENCHMARKS[0];
  const budget = budgetApi.createBudgetCockpitIntent(benchmark, 2, 1, 'GBP', null, owner);
  assert.equal(budgetApi.validateBudgetCockpitIntent(budget), true);
  let journey = model.createMapJourney({ city: 'Coastal town', center: { latitude: 41.9, longitude: 12.5 }, dayCount: 2, firstDayStartTime: '14:30', interests: ['sea', 'adventure'] });
  journey = model.addJourneyStop(journey, { id: 'node/901', name: 'Real coast', latitude: 41.9, longitude: 12.5, category: 'beach', group: 'nature', kind: 'beach',
    description: null, hours: null, free: null, accessible: null, website: null, representedCountry: null, fetchedAt: journey.createdAt, sourceUrl: 'https://www.openstreetmap.org/node/901' }, 1);
  journey.planning = { preferences: { party: 'solo', budget: 'moderate', pace: 'balanced', walking: 'standard', interests: ['sea', 'adventure'], notes: '' },
    locale: 'en', summary: 'Real coastal places', limitations: [], fetchedAt: journey.createdAt, attribution: 'OpenStreetMap', generatedBy: 'ai',
    days: [{ day: 1, theme: 'Coast', explanation: 'Beach visit' }, { day: 2, theme: 'Trail', explanation: 'Outdoor visit' }] };
  const selected = handoff.createRouteCockpitIntent(model.mapJourneyToSavedRoute(journey), 0, owner);
  selected.dates = intent().dates;
  selected.route.mapJourney = journey; // Runtime callers are allowed to pass the decoded editor value.
  assert.equal(old.validateRouteCockpitIntent(selected), false);
  const initialRow = { ...row(), budget_snapshot: budget };
  h.reply([initialRow]);
  const previous = await api.readCockpitJourney(owner, tripId, 'SESSION');
  const encoded = { ...selected, route: { ...selected.route, mapJourney: model.encodeStoredMapJourney(journey) } };
  const nextRow = { ...initialRow, route_snapshot: encoded, updated_at: '2026-10-16T12:00:00.000Z' };
  h.reply([nextRow]);
  const updated = await api.saveCockpitJourney(owner, tripId, 'SESSION', selected, previous);
  const write = h.calls[1];
  assert.equal(write.options.method, 'PATCH');
  assert.equal(new URL(write.url).searchParams.get('owner_id'), `eq.${owner}`);
  assert.equal(new URL(write.url).searchParams.get('trip_id'), `eq.${tripId}`);
  assert.equal(new URL(write.url).searchParams.get('updated_at'), `eq.${previous.updatedAt}`);
  assert.equal(write.options.body.budget_snapshot, undefined);
  assert.equal(old.validateRouteCockpitIntent(write.options.body.route_snapshot), true);
  assert.equal(write.options.body.route_snapshot.sourceRouteId, journey.id);
  assert.equal(write.options.body.route_snapshot.ownerId, owner);
  assert.deepEqual(JSON.parse(JSON.stringify(updated.route.route.mapJourney)), JSON.parse(JSON.stringify(journey)));
  assert.deepEqual(JSON.parse(JSON.stringify(updated.budget)), JSON.parse(JSON.stringify(budget)));
  assert.equal(updated.updatedAt, nextRow.updated_at);
  assert.equal(selected.route.mapJourney.stops[0].place.category, 'beach', 'The caller keeps its decoded editor');
  const reread = await api.readCockpitJourney(owner, tripId, 'SESSION');
  assert.deepEqual(reread, updated);
  await assert.rejects(() => api.saveCockpitJourney(other, tripId, 'SESSION', selected, updated), error => error.status === 400);
  assert.equal(h.calls.length, 3);
  h.reply([]);
  await assert.rejects(() => api.saveCockpitJourney(owner, tripId, 'SESSION', selected, updated), error => error.status === 409);
});

test('Manual trip edits preserve airport-local times and managed edits cannot alter provider identity', () => {
  const h = harness(), api = h.load('mobile/src/lib/cockpitEdit.ts');
  const trip = { id: tripId, destinationCountry: 'Türkiye', destinationCode: 'TR', destinationCity: 'Bodrum', startDate: '2026-09-01', endDate: '2026-09-05',
    originIata: 'IST', destinationIata: 'BJV', departureAt: '2026-09-01T07:00:00Z', arrivalAt: '2026-09-01T08:20:00Z', flightPnr: 'OLD123', flightNumber: 'TK2500', airline: 'Airline' };
  const form = api.cockpitEditForm(trip);
  assert.equal(form.departureTime, '10:00'); assert.equal(form.arrivalTime, '11:20');
  form.flightPnr = 'NEW123';
  const result = api.cockpitEditInput(trip, form, 'en', new Date('2026-10-01'));
  assert.equal(result.error, ''); assert.equal(result.update.departureAt, '2026-09-01T07:00:00.000Z');
  assert.equal(result.update.checklistItems, undefined);
  const managed = api.cockpitEditInput({ ...trip, flightLookupManaged: true }, form, 'en');
  assert.deepEqual(Object.keys(managed.update).sort(), ['endDate', 'flightPnr']);
  form.endDate = '2026-08-31'; assert.ok(api.cockpitEditInput(trip, form, 'en').error);
});

test('Journey storage enforces ownership, protects concurrent changes, and cascades only with its trip', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth,public to authenticated; grant execute on function auth.uid() to authenticated;
      create table public.trips(id uuid primary key,user_id uuid not null references auth.users(id),start_date date not null default '2026-10-01',end_date date not null default '2026-10-04'); grant select,update on public.trips to authenticated;`);
    await db.exec(readFileSync('supabase/migrations/20261001090000_cockpit_journey_details.sql', 'utf8'));
    await db.query('insert into auth.users values($1),($2)', [owner, other]);
    await db.query('insert into trips(id,user_id) values($1,$2)', [tripId, owner]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]); await db.exec('set role authenticated');
    await db.query('insert into trip_journey_details(trip_id,owner_id,route_snapshot) values($1,$2,$3)', [tripId, owner, JSON.stringify(intent())]);
    const initial = (await db.query('select * from trip_journey_details')).rows[0];
    const h = harness(async (url, options) => {
      const params = new URL(url).searchParams;
      assert.equal(params.get('owner_id'),'eq.'+owner);
      assert.equal(params.get('trip_id'),'eq.'+tripId);
      let rows;
      if (options.method === 'PATCH') {
        assert.deepEqual(Object.keys(options.body),['budget_snapshot']);
        rows = (await db.query('update trip_journey_details set budget_snapshot=$1 where owner_id=$2 and trip_id=$3 and updated_at=$4 returning *',
          [JSON.stringify(options.body.budget_snapshot), owner, tripId, params.get('updated_at').slice(3)])).rows;
      } else {
        rows = (await db.query('select * from trip_journey_details where owner_id=$1 and trip_id=$2',[owner,tripId])).rows;
      }
      return JSON.parse(JSON.stringify(rows));
    });
    const { save, api, prefs, manual, fx } = comparisonFixture(h);
    const journeys = h.load('mobile/src/lib/cockpitJourney.ts');
    const originalJourney = await journeys.readCockpitJourney(owner, tripId, 'FIXTURE');
    const selected = save();
    const attached = await journeys.saveCockpitJourney(owner,tripId,'FIXTURE',selected,originalJourney);
    const reopened = await journeys.readCockpitJourney(owner,tripId,'FIXTURE');
    assert.deepEqual(reopened.budget, JSON.parse(JSON.stringify(selected)));
    assert.equal(attached.budget.comparison.amount, reopened.budget.comparison.amount);
    assert.deepEqual(reopened.route, originalJourney.route);
    assert.ok((await db.query('select octet_length(budget_snapshot::text) as size from trip_journey_details')).rows[0].size<20000);
    await assert.rejects(()=>journeys.saveCockpitJourney(owner,tripId,'FIXTURE',selected,originalJourney),e=>e.status===409);
    const { CITY_BENCHMARKS } = h.load('lib/country-intelligence/city-benchmarks.ts');
    const stays = CITY_BENCHMARKS.slice(0,29).map(row=>({row, label:row.city.tr, nights:1}));
    const longQuote = api.createComparisonBudgetIntent(stays,manual,{...prefs,endDate:'2026-10-30'},'EUR',fx,owner,Date.parse('2026-10-01T12:00:00Z'));
    assert.equal(longQuote?.comparison.legs.length,29);
    const maximum = await journeys.saveCockpitJourney(owner,tripId,'FIXTURE',longQuote,reopened);
    assert.deepEqual(maximum.budget,JSON.parse(JSON.stringify(longQuote)));
    assert.ok((await db.query('select octet_length(budget_snapshot::text) as size from trip_journey_details')).rows[0].size<20000);
    initial.updated_at = maximum.updatedAt;
    await db.query("update trip_journey_details set route_snapshot=jsonb_set(route_snapshot,'{route,name}','\"Changed copy\"') where trip_id=$1 and updated_at=$2", [tripId, initial.updated_at]);
    const stale = await db.query('update trip_journey_details set route_snapshot=null where trip_id=$1 and updated_at=$2 returning *', [tripId, initial.updated_at]);
    assert.equal(stale.rows.length, 0);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [other]);
    assert.equal((await db.query('select * from trip_journey_details')).rows.length, 0);
    await assert.rejects(() => db.query('insert into trip_journey_details(trip_id,owner_id) values($1,$2)', [tripId, other]), /row-level security/);
    await db.exec('reset role');
    const saved = (await db.query('select route_snapshot from trip_journey_details')).rows[0].route_snapshot;
    assert.equal(saved.route.name, 'Changed copy');
    const model = harness().load('mobile/src/lib/mapJourney.ts');
    const map = model.createMapJourney({ city: 'Roma', center: { latitude: 41.9, longitude: 12.5 }, dayCount: 3 });
    const source = model.mapJourneyToSavedRoute(map);
    const structured = harness().load('mobile/src/lib/routeCockpitIntent.ts').createRouteCockpitIntent(source, 0, owner);
    structured.dates = intent().dates;
    await db.exec('set role authenticated'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
    await db.query('update trip_journey_details set route_snapshot=$1 where trip_id=$2', [JSON.stringify(structured), tripId]);
    const roundTrip = (await db.query('select route_snapshot from trip_journey_details')).rows[0].route_snapshot;
    assert.equal(roundTrip.route.country, '', 'Unknown country must remain empty; the trip form collects it');
    assert.deepEqual(roundTrip.route.mapJourney, JSON.parse(JSON.stringify(map)));
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [other]);
    assert.equal((await db.query('select route_snapshot from trip_journey_details')).rows.length, 0);
    await db.exec('reset role');
    await db.query('delete from trips where id=$1', [tripId]);
    assert.equal((await db.query('select * from trip_journey_details')).rows.length, 0);
  } finally { await db.close(); }
});

test('Stale parent dates and concurrent first writes normalize to a reloadable409 without masking auth or service errors',async()=>{
 const h=harness(),api=h.load('mobile/src/lib/cockpitJourney.ts');
 for(const [status,code] of [[500,'40001'],[500,'40P01'],[409,'23505']]){
  h.fail(new ApiError('database conflict',status,code));
  await assert.rejects(()=>api.saveCockpitJourney(owner,tripId,'SESSION',intent(),null),error=>error.status===409&&error.code==='journey_conflict');
 }
 h.fail(new ApiError('Permission denied',403,'42501'));
 await assert.rejects(()=>api.saveCockpitJourney(owner,tripId,'SESSION',intent(),null),error=>error.status===403);
 h.fail(new ApiError('Missing migration',404,'42P01'));
 await assert.rejects(()=>api.saveCockpitJourney(owner,tripId,'SESSION',intent(),null),error=>error.status===404);
});
test('Saving a route requires explicit target dates and a previous attachment requires its valid CAS version',async()=>{
 const h=harness(),api=h.load('mobile/src/lib/cockpitJourney.ts');
 await assert.rejects(()=>api.saveCockpitJourney(owner,tripId,'SESSION',{...intent(),dates:undefined},null),error=>error.status===400);
 await assert.rejects(()=>api.saveCockpitJourney(owner,tripId,'SESSION',intent(),{ownerId:owner,tripId,updatedAt:''}),error=>error.status===400);
 await assert.rejects(()=>api.saveCockpitJourney(owner,tripId,'',intent(),null),error=>error.status===401);
 assert.equal(h.calls.length,0);
});
test('Database rejects a route attached after parent dates change and preserves later day-based copies without blocking budget edits',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,public to authenticated;
    create table public.trips(id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,start_date date not null,end_date date not null);
    alter table trips enable row level security;create policy own_trip on trips for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
    grant select,insert,update,delete on trips to authenticated;
    insert into auth.users values('${owner}'),('${other}');insert into trips values('${tripId}','${owner}','2026-10-01','2026-10-04');`);
  await db.exec(readFileSync('supabase/migrations/20261001090000_cockpit_journey_details.sql','utf8'));
  await db.exec(`set role authenticated;set request.jwt.claim.sub='${owner}';`);
  await db.query('update trips set end_date=$1 where id=$2',['2026-10-01',tripId]);
  await assert.rejects(()=>db.query('insert into trip_journey_details(trip_id,owner_id,route_snapshot) values($1,$2,$3)',[tripId,owner,JSON.stringify(intent())]),error=>error.code==='40001');
  assert.equal((await db.query('select * from trip_journey_details')).rows.length,0);
  const dated={...intent(),dates:{startDate:'2026-10-01',endDate:'2026-10-01'}};
  await assert.rejects(()=>db.query('insert into trip_journey_details(trip_id,owner_id,route_snapshot) values($1,$2,$3)',[tripId,owner,JSON.stringify(dated)]),error=>error.code==='40001','Updated dates alone cannot fit two days into a one-day trip');
  const valid={...dated,route:{...dated.route,dailyPlan:['Old town']}};
  await db.query('insert into trip_journey_details(trip_id,owner_id,route_snapshot) values($1,$2,$3)',[tripId,owner,JSON.stringify(valid)]);
  await assert.rejects(()=>db.query('insert into trip_journey_details(trip_id,owner_id,route_snapshot) values($1,$2,$3)',[tripId,owner,JSON.stringify(valid)]),error=>error.code==='23505');
  await db.query('update trips set start_date=$1,end_date=$1 where id=$2',['2026-10-02',tripId]);
  await assert.rejects(()=>db.query('update trip_journey_details set route_snapshot=$1 where trip_id=$2',[JSON.stringify(valid),tripId]),error=>error.code==='40001','Even an identical route UPDATE must revalidate target dates');
  await db.query('update trip_journey_details set budget_snapshot=$1 where trip_id=$2',[JSON.stringify({kind:'city-budget',ownerId:owner}),tripId]);
  const saved=(await db.query('select * from trip_journey_details')).rows[0];
  assert.equal(saved.route_snapshot.route.dailyPlan[0],'Old town');assert.equal(saved.route_snapshot.dates.startDate,'2026-10-01','Later date edits preserve the original snapshot for the UI warning');
  assert.equal(saved.budget_snapshot.kind,'city-budget');
  await db.exec('reset role');await db.exec(readFileSync('supabase/migrations/20261001090000_cockpit_journey_details.sql','utf8'));
  assert.equal((await db.query('select * from trip_journey_details')).rows[0].route_snapshot.dates.startDate,'2026-10-01','Reapplying migration is non-destructive');
  await db.query('delete from auth.users where id=$1',[owner]);assert.equal((await db.query('select * from trip_journey_details')).rows.length,0);
 }finally{await db.close();}
});
