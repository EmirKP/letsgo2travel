import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', moduleResolution: 'node', resolveJsonModule: true, esModuleInterop: true } });
const zones = require('../lib/zoned-time.ts');
const airportZones = require('../lib/airport-time-zones.ts');
let now = Date.parse('2026-09-27T08:00:00Z');
class ClockDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const jsx = (type, props) => ({ type, props });
const jsxRuntime = { jsx, jsxs: jsx, Fragment: 'fragment' };
function load(path, imports, extra = {}) {
  const source = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const testModule = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { Date: ClockDate, Intl, AbortController, setTimeout, clearTimeout, document: { addEventListener() {}, removeEventListener() {} }, ...extra })(name => {
    if (Object.hasOwn(imports, name)) return imports[name];
    if (name === '../lib/activeTripContext') return {readActiveTripContext:()=>null,activeTripContextFromTrip:()=>null,writeActiveTripContext:()=>false,clearActiveTripContext:()=>{}};
    if (name === '../lib/accountResume') return { onAccountResume: () => () => {} };
    if (name === '../lib/localeFormatting') return load('mobile/src/lib/localeFormatting.ts', {}, extra);
    if (name === './locales/sq-regions') return load('mobile/src/lib/locales/sq-regions.ts', {}, extra);
    if (name === './locale' || name === '../lib/locale') return { translateCopy: (locale, tr, en, sq) => locale === 'tr' ? tr : locale === 'sq' && sq ? sq : en, DATE_LOCALES: { tr: 'tr-TR', en: 'en-GB', sq: 'sq-AL' } };
    if (name.endsWith('.css')) return {};
    throw Error(`Unstubbed test import: ${name}`);
  }, testModule, testModule.exports);
  return testModule.exports;
}

// Execute the real component and its event closures. Only React hooks/effects and
// external services are controlled, without copying component state transitions.
function hookHost() {
  const slots = [];
  let cursor = 0, dirty = false, component, props, view, effects = [];
  const changed = (left, right) => !left || !right || left.length !== right.length || right.some((value, i) => !Object.is(value, left[i]));
  const useEffect = (effect, deps) => {
    const i = cursor++, old = slots[i];
    if (changed(old?.deps, deps)) { slots[i] = { ...old, deps }; effects.push(() => { old?.cleanup?.(); slots[i].cleanup = effect(); }); }
  };
  const memoHook = (factory, deps) => { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { value: factory(), deps }; return slots[i].value; };
  const react = {
    lazy: () => 'LazyComponent', Suspense: 'Suspense',
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === 'function' ? initial() : initial }; return [slots[i].value, next => { const value = typeof next === 'function' ? next(slots[i].value) : next; if (!Object.is(slots[i].value, value)) { slots[i].value = value; dirty = true; } }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { current: initial }; return slots[i]; },
    useMemo: memoHook, useCallback: (fn, deps) => memoHook(() => fn, deps), useEffect, useLayoutEffect: useEffect,
  };
  return {
    react,
    start(fn, initial) { component = fn; props = initial; return this.render(); },
    render(next) { if (next) props = { ...props, ...next }; for (let pass = 0; pass < 15; pass++) { cursor = 0; dirty = false; effects = []; view = component(props); effects.forEach(fn => fn()); if (!dirty) return view; } throw Error('Test render did not settle'); },
    dispose() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}
function nodes(value) {
  if (!value || typeof value !== 'object') return [];
  return [value, ...[value.props?.children].flat(Infinity).flatMap(nodes)];
}
function text(value) {
  if (Array.isArray(value)) return value.map(text).join('');
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return value?.props ? text(value.props.children) : '';
}
const find = (tree, type, predicate = () => true) => nodes(tree).find(node => node.type === type && predicate(node.props));
const button = (tree, label) => find(tree, 'button', props => text(props.children).trim() === label);
const results = tree => nodes(tree).filter(node => node.props?.className === 'flight-lookup-result');
const i18n = {
  en: { copy: (tr, en) => en, locale: 'en', dateLocale: 'en-GB', countryName: (_, fallback) => fallback },
  tr: { copy: tr => tr, locale: 'tr', dateLocale: 'tr-TR', countryName: (_, fallback) => fallback },
};
const airport = (iata, city, countryCode, timeZone) => ({ iata, name: `${city} Airport`, city, country: countryCode === 'TR' ? 'Türkiye' : countryCode === 'GB' ? 'United Kingdom' : 'United States', countryCode, timeZone });
function flight() {
  return { id: 'TK1985:IST:LHR:2026-09-28T19:00:00.000Z', flightNumber: 'TK1985', airline: 'Turkish Airlines', source: 'AeroDataBox', fetchedAt: new ClockDate().toISOString(), expiresAt: new ClockDate(now + 5 * 86400000).toISOString(), receipt: 'TEST_RECEIPT', maySave: true,
    origin: airport('IST', 'Istanbul', 'TR', 'Europe/Istanbul'), destination: airport('LHR', 'London', 'GB', 'Europe/London'),
    departureAt: '2026-09-28T19:00:00.000Z', arrivalAt: '2026-09-28T23:30:00.000Z', departureDate: '2026-09-28', departureTime: '22:00', arrivalDate: '2026-09-29', arrivalTime: '00:30' };
}
const dates = load('mobile/src/lib/dates.ts', {});

test('Lost flight preference replies never leave a stale enable action or silently repeat a write', async () => {
  const host = hookHost(), calls = [];
  let stored = false, readFails = true;
  const component = load('mobile/src/components/FlightChangeAlerts.tsx', {
    react: host.react, 'react/jsx-runtime': jsxRuntime,
    '../lib/i18n': { useI18n: () => ({ locale: 'en' }) },
    '../lib/capacitor': { isIOSNative: () => true },
    '../lib/api': { requestJson: async (_, {body}) => {
      calls.push(body.enabled);
      if (body.enabled !== undefined) {
        stored = body.enabled;
        throw Error('response lost after commit');
      }
      if (readFails) throw Error('offline');
      return { protocol: 3, enabled: stored, available: true };
    } },
  }).default;
  host.start(component, { tripId:'fixture', accessToken:'test' });
  const action = () => find(host.render(), 'button');
  await tick();
  assert.match(text(action()), /Check flight alerts/);
  readFails = false;
  await action().props.onClick();
  assert.match(text(action()), /Notify me/);
  await action().props.onClick();
  assert.match(text(action()), /Turn off/);
  readFails = true;
  await action().props.onClick();
  assert.match(text(action()), /Check flight alerts/);
  readFails = false;
  await action().props.onClick();
  assert.match(text(action()), /Notify me/);
  assert.deepEqual(calls, [undefined, undefined, true, undefined, false, undefined, undefined]);
  host.dispose();
});

test('Unavailable flight checks can be refreshed without opting in, and an old preference can still be revoked',async()=>{
  const host=hookHost(), calls=[];
  let enabled=false;
  const component=load('mobile/src/components/FlightChangeAlerts.tsx',{
    react:host.react, 'react/jsx-runtime':jsxRuntime,
    '../lib/i18n':{useI18n:()=>({locale:'en'})},'../lib/capacitor':{isIOSNative:()=>true},
    '../lib/api':{requestJson:async(_,options)=>{
      calls.push(options.body.enabled);
      return {protocol:3,enabled:options.body.enabled??enabled,available:false};
    }},
  }).default;
  host.start(component,{tripId:'fixture',accessToken:'session'});await tick();
  const action=()=>find(host.render(),'button');
  assert.match(text(host.render()),/Background checks are currently unavailable/);
  assert.match(text(action()),/Check flight alerts/);
  enabled=true;
  const refresh=action().props.onClick;
  await Promise.all([refresh(),refresh()]);
  assert.match(text(host.render()),/delivery is unconfirmed/);
  assert.match(text(action()),/Turn off/);
  await action().props.onClick();
  assert.deepEqual(calls,[undefined,undefined,false]);
  host.dispose();
});

test('Flight change permission is private to the selected trip, explicit, revocable and iOS only',async()=>{
  for(const ios of [true,false]){
    const host=hookHost(), calls=[];
    const component=load('mobile/src/components/FlightChangeAlerts.tsx',{
      react:host.react, 'react/jsx-runtime':jsxRuntime,
      '../lib/i18n':{useI18n:()=>({locale:'tr'})},'../lib/capacitor':{isIOSNative:()=>ios},
      '../lib/api':{requestJson:async(path,options)=>{
        calls.push({path,...options});
        return {protocol:3,enabled:options.body.enabled??false,available:true};
      }},
    }).default;
    host.start(component,{tripId:'fixture',accessToken:'session'});
    await tick();
    if(!ios){assert.equal(host.render(),null);assert.equal(calls.length,0);host.dispose();continue;}
    assert.equal(calls.length,1);assert.equal(calls[0].body.tripId,'fixture');assert.equal('enabled' in calls[0].body,false);
    assert.equal(calls[0].headers.Authorization,'Bearer session');
    const action=()=>nodes(host.render()).find(node=>node.type==='button');
    assert.match(text(action()),/bildir/);await action().props.onClick();
    assert.match(text(action()),/kapat/);await action().props.onClick();
    assert.deepEqual(calls.map(c=>c.body.enabled),[undefined,true,false]);
    host.dispose();assert.ok(calls[0].signal.aborted);
  }
});
const cockpitForm = load('mobile/src/lib/cockpitForm.ts', { './dates': dates, '../../../lib/airport-time-zones': airportZones, '../../../lib/zoned-time': zones });
const countryData = load('mobile/src/data/countries.ts', { './iso3166.json': { default: JSON.parse(readFileSync('mobile/src/data/iso3166.json', 'utf8')) } });
const countryIso = load('mobile/src/data/countryIso.ts', { './countries': countryData });
const journeyCountries = load('mobile/src/lib/journeyCountry.ts', {
  '../data/airportPicks': load('mobile/src/data/airportPicks.ts', {}), '../data/countries': countryData,
  '../data/countryIso': countryIso, './locales/sq-regions': load('mobile/src/lib/locales/sq-regions.ts', {}),
});
const progress = load('lib/flight-progress.ts', {});
const flightSelection = load('mobile/src/lib/flightSelection.ts', { '../../../lib/zoned-time': zones, '../../../lib/flight-progress': progress });
function lookupHarness(extra = {}) {
  const host = hookHost(), calls = [], selections = [];
  let locale = 'en', manual = 0;
  const testModule = load('mobile/src/components/CockpitFlightLookup.tsx', {
    react: host.react, 'react/jsx-runtime': jsxRuntime,
    '../lib/flightSelection': flightSelection, '../lib/config': { config: { apiBaseUrl: 'https://test.invalid' } },
    '../lib/i18n': { useI18n: () => i18n[locale] }, '../lib/dates': dates, '../lib/cockpitForm': cockpitForm,
    './CockpitFlightDetails': { CockpitFlightDetails: 'CockpitFlightDetails' }, './DateTimeField': { DateTimeField: 'DateTimeField' }, './Icon': { Icon: 'Icon' }, './TravelToolArtwork': { TravelToolArtwork: 'TravelToolArtwork' },
  }, { ...extra, fetch: (url, options = {}) => { const wait = deferred(); calls.push({ url, options, ...wait }); return wait.promise; } });
  host.start(testModule.CockpitFlightLookup, { accessToken: 'UNIT_TEST_SESSION_A', flightNumber: 'TK1985', date: '2026-09-28', onQueryChange: () => {}, onSelect: value => selections.push(value), onManual: () => manual++ });
  return { host, calls, selections, manual: () => manual, language: next => { locale = next; }, async enable(value = true, mode = 'commercial') { calls[0].resolve({ ok: true, json: async () => ({ available: value, protocol: 3, mode }) }); await tick(); return host.render(); } };
}

test('Flight lookup blocks duplicate clicks and offers overnight results only after explicit selection', async () => {
  const h = lookupHarness();
  try {
    const view = await h.enable(); const search = button(view, 'Find flight details');
    search.props.onClick(); search.props.onClick();
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].options.headers.Authorization, 'Bearer UNIT_TEST_SESSION_A');
    assert.equal(h.calls[0].options.headers.Authorization, 'Bearer UNIT_TEST_SESSION_A');
    assert.equal(h.calls[0].options.headers['X-Flight-Lookup-Version'], '3');
    assert.equal(h.calls[1].options.headers['X-Flight-Lookup-Version'], '3');
    assert.deepEqual(JSON.parse(h.calls[1].options.body), { flightNumber: 'TK1985', date: '2026-09-28' });
    h.calls[1].resolve({ ok: true, json: async () => ({ protocol: 3, flights: [flight()], reason: null }) }); await tick();
    assert.equal(h.selections.length, 0);
    assert.equal(results(h.host.render()).length, 1);
    results(h.host.render())[0].props.onClick();
    assert.equal(h.selections[0].arrivalDate, '2026-09-29');
    assert.equal(results(h.host.render()).length, 0);
  } finally { h.host.dispose(); }
});

const lookupResult = (...flights) => ({ ok: true, json: async () => ({ protocol: 3, flights }) });
function timedLookup() {
  const timers = new Map();
  return { timers, ...lookupHarness({
    setTimeout(callback, delay) { timers.set(delay, callback); return delay; },
    clearTimeout(id) { timers.delete(id); },
  }) };
}

test('Lookup guard releases the form on timeout even when the transport ignores abort and later replies', async () => {
  const h = timedLookup();
  try {
    h.timers.get(6000)();
    assert.ok(button(h.host.render(), 'Check again'));
    button(h.host.render(), 'Check again').props.onClick();
    h.host.render();
    h.calls[0].resolve({ ok: true, json: async () => ({ available: true, protocol: 3, mode: 'trial' }) });
    await tick();
    assert.ok(button(h.host.render(), 'Checking flight search…'));
    h.calls[1].resolve({ ok: true, json: async () => ({ available: true, protocol: 3, mode: 'commercial' }) });
    await tick();
    button(h.host.render(), 'Find flight details').props.onClick();
    const body = deferred();
    h.calls[2].resolve({ ok: true, json: () => body.promise }); await tick();
    h.timers.get(22000)();
    assert.equal(h.calls[2].options.signal.aborted, true);
    assert.match(text(h.host.render()), /search timed out/);
    button(h.host.render(), 'Find flight details').props.onClick();
    body.resolve({ protocol: 3, flights: [flight()] }); await tick();
    assert.equal(results(h.host.render()).length, 0);
    assert.ok(button(h.host.render(), 'Finding flight…'));
    h.calls[3].resolve(lookupResult(flight())); await tick();
    assert.equal(results(h.host.render()).length, 1);
  } finally { h.host.dispose(); }
});

test('Lookup guard accepts a result once, and never after a new query, manual mode or account change', async () => {
  for (const change of [null, 'search', 'manual', { date:'2026-09-30' }, { accessToken:'UNIT_TEST_SESSION_B' }]) {
    const h = lookupHarness();
    try {
      button(await h.enable(), 'Find flight details').props.onClick();
      h.calls[1].resolve(lookupResult(flight())); await tick();
      const original = results(h.host.render())[0].props.onClick;
      if (change === 'manual') button(h.host.render(), "I'll enter the details myself").props.onClick();
      else if (change === 'search') {
        button(h.host.render(), 'Find flight details').props.onClick();
        h.calls[2].resolve(lookupResult(flight())); await tick();
      } else if (change) h.host.render(change);
      original(); original();
      assert.equal(h.selections.length, change ? 0 : 1);
      if (change === 'search') {
        results(h.host.render())[0].props.onClick();
        assert.equal(h.selections.length, 1);
      }
    } finally { h.host.dispose(); }
  }
});

test('Lookup guard does not open a commercial result past its ten-minute save window', async () => {
  const before = now, h = lookupHarness();
  try {
    button(await h.enable(), 'Find flight details').props.onClick();
    h.calls[1].resolve(lookupResult(flight())); await tick();
    const choose = results(h.host.render())[0].props.onClick;
    now += 600000;
    choose();
    assert.equal(h.selections.length, 0);
    assert.match(text(h.host.render()), /expired/);
  } finally { now = before; h.host.dispose(); }
});

test('Lookup guard cannot extend an issued selection when a delayed flight crosses its original departure', () => {
  const pending = ongoingFlight();
  const departure = now + 120000;
  const local = zones.zonedParts(departure,pending.origin.timeZone);
  const delayed = {
    ...pending, departureAt:new ClockDate(departure).toISOString(),
    departureDate:local.date, departureTime:local.time.slice(0,5),
    progress:progress.flightProgress('Delayed',pending.fetchedAt,new ClockDate(departure+360000).toISOString(),null,new ClockDate()),
  };
  const result = flightSelection.parseFlightSelection(delayed,delayed.flightNumber,delayed.departureDate);
  assert.equal(progress.flightSelectionDeadline(result,new ClockDate()),departure);
  assert.equal(flightSelection.canSaveFlightSelection(result,departure-1),true);
  assert.equal(flightSelection.canSaveFlightSelection(result,departure),false);
  assert.equal(flightSelection.lookupResultDeadline(result,departure),departure);
  const later = {...result,fetchedAt:new ClockDate(departure+1).toISOString()};
  assert.equal(flightSelection.canSaveFlightSelection(later,departure+1),true);
});

test('Lookup guard expires only the affected commercial rows while trial results remain previews', async () => {
  const before = now, h = timedLookup();
  try {
    button(await h.enable(), 'Find flight details').props.onClick();
    const soon = { ...flight(), expiresAt: new ClockDate(now + 60000).toISOString() };
    const later = { ...flight(), id: 'other-leg' };
    h.calls[1].resolve(lookupResult(soon,later)); await tick();
    assert.equal(results(h.host.render()).length,2);
    now += 60000;
    h.timers.get(60000)();
    const rows = results(h.host.render());
    assert.equal(rows.length,1);
    assert.equal(find(rows[0],'CockpitFlightDetails').props.flight.id,'other-leg');
    now += 540000;
    h.timers.get(540000)();
    assert.equal(results(h.host.render()).length,0);
    assert.match(text(h.host.render()), /expired/);
    assert.equal(h.calls.length,2);
  } finally { now = before; h.host.dispose(); }

  const trial = timedLookup();
  try {
    button(await trial.enable(true,'trial'), 'Find flight details').props.onClick();
    trial.calls[1].resolve(lookupResult({...flight(),maySave:false,receipt:null})); await tick();
    const row = results(trial.host.render())[0];
    now += 16 * 60000;
    row.props.onClick();
    assert.equal(trial.selections[0].maySave,false);
    assert.equal(trial.selections[0].receipt,null);
  } finally { now = before; trial.host.dispose(); }
});

test('Lookup guard keeps duplicate identifiers and wrong protocol replies out of the chooser', async () => {
  const h = lookupHarness();
  try {
    button(await h.enable(), 'Find flight details').props.onClick();
    h.calls[1].resolve(lookupResult(flight(),{...flight(),receipt:'CONFLICTING_TEST_RECEIPT'})); await tick();
    assert.equal(results(h.host.render()).length,0);
    assert.ok(button(h.host.render(), "I'll enter the details myself"));
    button(h.host.render(), 'Find flight details').props.onClick();
    h.calls[2].resolve({ok:true,json:async()=>({protocol:2,flights:[flight()]})}); await tick();
    assert.equal(results(h.host.render()).length,0);
    assert.equal(h.selections.length,0);
  } finally { h.host.dispose(); }
});

test('Lookup guard rejects malformed number or impossible calendar date without querying, and keeps non-JSON status feedback', async () => {
  const h = lookupHarness();
  try {
    await h.enable();
    for (const [flightNumber,date] of [['X','2026-09-28'], ['TK1985','2026-09-31']]) {
      button(h.host.render({flightNumber,date}), 'Find flight details').props.onClick();
      assert.equal(h.calls.length,1);
      assert.match(text(h.host.render()), /Check the flight number/);
    }
    button(h.host.render({flightNumber:'ABC1234Z',date:'2026-09-28'}), 'Find flight details').props.onClick();
    h.calls[1].resolve({ok:false,status:429,json:async()=>{throw Error('no JSON');}}); await tick();
    assert.match(text(h.host.render()), /Search limit reached/);
    button(h.host.render(), 'Find flight details').props.onClick();
    h.calls[2].resolve({ok:true,json:async()=>({protocol:3,flights:[],reason:'__proto__'})}); await tick();
    assert.match(text(h.host.render()), /not enough information/);
  } finally { h.host.dispose(); }
});

test('Lookup guard rejects ambiguous timestamps, coerced codes and invalid revised dates without dropping a valid overnight flight', () => {
  const f = flight();
  const parse = change => flightSelection.parseFlightSelection({...f,...change},f.flightNumber,f.departureDate);
  assert.equal(parse({}).arrivalDate,'2026-09-29');
  assert.equal(parse({departureAt:'2026-09-28T19:00:00Z'}).departureTime,'22:00');
  const updated = progress.flightProgress('Expected',f.fetchedAt,null,null,new ClockDate());
  for (const invalid of [
    {arrivalAt:[f.arrivalAt]}, {origin:{...f.origin,iata:['IST']}}, {destination:{...f.destination,countryCode:['GB']}},
    {expiresAt:f.expiresAt.slice(0,-1)}, {receipt:'   '}, {progress:{...updated,freshUntil:''}},
    {progress:{...updated,arrival:{revisedKind:'estimated',revisedAt:'2026-09-31T00:00:00.000Z'}}},
    {progress:{...updated,arrival:{revisedKind:'estimated',revisedAt:'2026-10-20T00:00:00.000Z'}}},
  ]) assert.equal(parse(invalid),null,JSON.stringify(invalid));
});

test('Query, session and language changes invalidate delayed flight lookup responses', async () => {
  for (const change of [{ flightNumber: 'TK1986' }, { date: '2026-09-29' }, { accessToken: 'UNIT_TEST_SESSION_B' }, 'language']) {
    const h = lookupHarness();
    try {
      button(await h.enable(), 'Find flight details').props.onClick();
      if (change === 'language') { h.language('tr'); h.host.render(); } else h.host.render(change);
      assert.equal(h.calls[1].options.signal.aborted, true);
      h.calls[1].resolve({ ok: true, json: async () => ({ protocol: 3, flights: [flight()], reason: null }) }); await tick();
      assert.equal(results(h.host.render()).length, 0);
      assert.equal(h.selections.length, 0);
    } finally { h.host.dispose(); }
  }
});

test('Unavailable lookup and canceled searches leave the manual path usable', async () => {
  const h = lookupHarness();
  try {
    assert.equal(button(await h.enable(false), 'Find flight details'), undefined);
    button(h.host.render(), "I'll enter the details myself").props.onClick(); assert.equal(h.manual(), 1);
  } finally { h.host.dispose(); }
  const active = lookupHarness();
  try {
    button(await active.enable(), 'Find flight details').props.onClick();
    button(active.host.render(), "I'll enter the details myself").props.onClick();
    assert.equal(active.calls[1].options.signal.aborted, true);
    active.calls[1].resolve({ ok: true, json: async () => ({ protocol: 3, flights: [flight()], reason: null }) }); await tick();
    assert.equal(results(active.host.render()).length, 0);
    assert.equal(active.manual(), 1);
  } finally { active.host.dispose(); }
});

test('Malformed and mismatched flight responses never render selectable routes', async () => {
  for (const item of [null, {}, { ...flight(), origin: null }, { ...flight(), flightNumber: 'TK9999' }, { ...flight(), arrivalTime: '21:00' }, { ...flight(), fetchedAt: 'invalid' }, { ...flight(), receipt: null }, { ...flight(), maySave: false }, { ...flight(), expiresAt: new ClockDate(now - 1).toISOString() }, { ...flight(), expiresAt: new ClockDate(now + 8 * 86400000).toISOString() }]) {
    const h = lookupHarness();
    try {
      button(await h.enable(), 'Find flight details').props.onClick();
      h.calls[1].resolve({ ok: true, json: async () => ({ protocol: 3, flights: [item], reason: null }) }); await tick();
      assert.equal(results(h.host.render()).length, 0);
      assert.ok(button(h.host.render(), "I'll enter the details myself"));
    } finally { h.host.dispose(); }
  }
});

function cockpitHarness(initialTrips = [], missingAirportZone = "", initialContexts = [], listService, language = i18n.en, intl = Intl) {
  const forgotten=[];
  const host = hookHost(), timeCalls = [], creates = [], updates = [], deletes = [], notices = [], reminders = [], loadArgs = [], timers = [], refreshes = [];
  const contexts=new Map(initialContexts),contextWrites=[],contextClears=[];
  const contextModel=load('mobile/src/lib/activeTripContext.ts',{react:{},'./dates':dates,'../data/countryIso':countryIso});
  let interval;
  let id = 0, timerId = 0;
  const jobs = new Map(), events = new Map();
  const on = (name, fn) => { if (!events.has(name)) events.set(name, new Set()); events.get(name).add(fn); };
  const off = (name, fn) => events.get(name)?.delete(fn);
  const fire = name => [...(events.get(name) || [])].forEach(fn => fn());
  const document = { visibilityState: 'visible', addEventListener: on, removeEventListener: off, getElementById: () => null };
  const navigator = { onLine: true };
  const testModule = load('mobile/src/screens/CockpitScreen.tsx', {
    '../lib/accountResume': { onAccountResume(fn) { host.resumeAccount = fn; return () => { delete host.resumeAccount; }; } },
    '../lib/offlineTrips':{cacheTripList:()=>true,forgetOfflineTrip:(owner,id)=>forgotten.push([owner,id])},
    '../lib/activeTripContext':{...contextModel,readActiveTripContext:owner=>contexts.get(owner)||null,writeActiveTripContext:(owner,value)=>{const normalized=contextModel.normalizeActiveTripContext(value);contextWrites.push({owner,value:normalized});if(normalized)contexts.set(owner,normalized);return !!normalized;},clearActiveTripContext:(owner,id)=>{contextClears.push({owner,id});if(!id||contexts.get(owner)?.tripId===id)contexts.delete(owner);}},
    react: host.react, 'react/jsx-runtime': jsxRuntime, '../../../lib/event-time': require('../lib/event-time.ts'),
    '../components/AirportField': { AirportField: 'AirportField' }, '../components/CountryPicker': { CountryPicker: 'CountryPicker' },
    '../components/DateTimeField': { DateTimeField: 'DateTimeField' }, '../components/Icon': { Icon: 'Icon' }, '../components/TravelToolArtwork': { TravelToolArtwork: 'TravelToolArtwork' },
    '../components/CockpitTripEditor': { CockpitTripEditor: 'CockpitTripEditor' }, '../components/Sheet': { Sheet: 'Sheet' }, '../lib/journeyCountry': journeyCountries,
    '../components/CockpitJourneySection': { CockpitJourneySection: 'CockpitJourneySection' }, '../lib/eventTripIntent': load('mobile/src/lib/eventTripIntent.ts', { '../../../lib/event-time': require('../lib/event-time.ts'), './dates': dates, './id': { createId: () => `event-${++id}` } }), '../lib/cockpitJourney': { validJourneyIntent: (intent, owner) => intent?.ownerId === owner },
    '../components/PersonalTravelCards': { PersonalTravelCards: 'PersonalTravelCards' }, '../components/CockpitTicketImport': { CockpitTicketImport: 'CockpitTicketImport' }, '../components/CockpitFlightDetails': { CockpitFlightDetails: 'CockpitFlightDetails' }, '../components/PageHero': { PageHero: 'PageHero' }, '../components/CockpitFlightLookup': { CockpitFlightLookup: 'CockpitFlightLookup' },
    '../data/countries': countryData,
    '../data/countryIso': countryIso,
    '../lib/airports': { searchAirports: async query => [flight().origin, flight().destination].filter(a => a.iata === query) }, '../../../lib/flight-progress': progress, '../lib/flightSelection': flightSelection, '../../../lib/airport-time-zones': { ...airportZones, airportTimeZone: (iata, fallback) => iata === missingAirportZone ? fallback : airportZones.airportTimeZone(iata, fallback) }, '../../../lib/zoned-time': zones, '../lib/dates': dates, '../lib/cockpitForm': { ...cockpitForm, flightTimes(form) { timeCalls.push(form.startDate); return cockpitForm.flightTimes(form); } },
    '../lib/liveActivity': { PROVIDER_ACTIVITY_MIN_RETENTION_MS: 13 * 3600000, syncFlightReminders: async trips => { reminders.push(trips); }, endAllFlightActivities: async () => {} },
    '../lib/id': { createId: () => `test-item-${++id}` }, '../lib/i18n': { useI18n: () => language }, '../lib/native': { openExternal: async () => true },
    '../lib/supabaseData': { refreshCockpitFlight: (user, tripId, token, signal) => { const wait = deferred(); refreshes.push({ user, tripId, token, signal, ...wait }); return wait.promise; }, listCockpitTrips: async (...args) => { loadArgs.push(args); return listService ? listService(...args) : initialTrips; }, areFlightFieldsSupported: () => true, getSupabaseDataErrorMessage: (_, fallback) => fallback,
      deleteCockpitTrip: (user, tripId, token, version) => { const wait = deferred(); deletes.push({ user, tripId, token, version, ...wait }); return wait.promise; },
      updateCockpitTrip: (user, tripId, payload, token, version) => { const wait = deferred(); updates.push({ user, tripId, payload, token, version, ...wait }); return wait.promise; },
      updateCockpitChecklist: (user, trip, checklistItems, token) => { const wait = deferred(); updates.push({ user, tripId: trip.id, payload: { checklistItems }, token, version: trip.updatedAt, ...wait }); return wait.promise; },
      createCockpitTrip: (user, payload, token) => { const wait = deferred(); creates.push({ user, payload, token, ...wait }); return wait.promise; } },
  }, { Intl: intl, navigator, setTimeout: (fn, delay) => { timers.push(delay); jobs.set(++timerId, { fn, delay }); return timerId; }, clearTimeout: key => jobs.delete(key), window: { addEventListener: on, removeEventListener: off, setInterval: fn => { interval = fn; return 1; }, clearInterval: () => {}, requestAnimationFrame: fn => fn(), confirm: () => { throw new Error('Native popup unavailable'); } }, document });
  host.start(testModule.CockpitScreen, { user: { id: 'test-user-a' }, accessToken: 'UNIT_TEST_SESSION_A', onOpenAccount: () => {}, onNotice: value => notices.push(value) });
  return { host, timeCalls, forgotten, creates, updates, deletes, notices, reminders, loadArgs, timers, refreshes, jobs, contexts,contextWrites,contextClears, runTimer(delay) { const job = [...jobs].find(([, job]) => job.delay === delay); assert.ok(job, `No timer for ${delay}`); jobs.delete(job[0]); job[1].fn(); }, visibility(value) { document.visibilityState = value; fire('visibilitychange'); }, online(value) { navigator.onLine = value; fire(value ? 'online' : 'offline'); }, advance(milliseconds) { now += milliseconds; interval?.(); fire('visibilitychange'); return host.render(); }, async open() { await tick(); button(host.render(), 'Add trip').props.onClick(); return host.render(); } };
}
const lookup = tree => find(tree, 'CockpitFlightLookup');

test('Flightless trip progress uses destination and date steps and restores flight steps when switching back', async () => {
  const h = cockpitHarness();
  try {
    let view = await h.open();
    const steps = tree => text(find(tree, 'ol', props => props.className === 'cockpit-journey-steps'));
    assert.match(steps(view), /Find your flight/);
    button(view, 'No flight').props.onClick(); view = h.host.render();
    assert.match(steps(view), /Choose destination/); assert.match(steps(view), /Choose your dates/); assert.match(steps(view), /Save your trip/);
    assert.doesNotMatch(steps(view), /flight|Review and complete/);
    assert.equal(lookup(view), undefined); assert.equal(h.creates.length, 0);
    button(view, 'Flight').props.onClick(); view = h.host.render();
    assert.match(steps(view), /Find your flight/); assert.ok(lookup(view));
  } finally { h.host.dispose(); }
});
const tripForm = tree => find(tree, 'form', props => props.id === 'cockpit-trip-form');
const dateField = (tree, label) => find(tree, 'DateTimeField', props => props.label === label);

test('An unavailable personal trip list stays unavailable through opening, editing and closing an unrelated creation draft', async () => {
  const reads = [], h = cockpitHarness([], '', [], () => { const wait = deferred(); reads.push(wait); return wait.promise; });
  const empty = () => find(h.host.render(), 'div', props => props.className === 'empty-state cockpit-native-empty');
  try {
    assert.equal(empty(), undefined);
    reads[0].reject(Error('Fictional offline failure')); await tick();
    assert.match(text(h.host.render()), /Your trips could not be loaded/); assert.equal(empty(), undefined);
    button(h.host.render(), 'Add trip').props.onClick();
    let view = h.host.render(); button(view, 'No flight').props.onClick();
    view = h.host.render(); find(view, 'CountryPicker').props.onChange('TUR');
    dateField(h.host.render(), 'Start').props.onChange('2026-10-05');
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-10-08');
    assert.match(text(h.host.render()), /Your trips could not be loaded/); assert.equal(empty(), undefined);
    button(h.host.render(), 'Close').props.onClick();
    assert.match(text(h.host.render()), /Your trips could not be loaded/); assert.equal(empty(), undefined); assert.equal(reads.length, 1);
    button(h.host.render(), 'Add trip').props.onClick();
    view = h.host.render(); assert.equal(find(view, 'CountryPicker').props.value, 'TUR'); assert.equal(dateField(view, 'Start').props.value, '2026-10-05');
    const retry = button(view, 'Try again'); assert.ok(retry, 'An open draft keeps the independent list retry available');
    retry.props.onClick(); view = h.host.render(); assert.equal(reads.length, 2); assert.equal(empty(), undefined);
    assert.equal(find(view, 'CountryPicker').props.value, 'TUR'); assert.equal(dateField(view, 'When does your trip end?').props.value, '2026-10-08');
    reads[1].resolve([]); await tick();
    assert.doesNotMatch(text(h.host.render()), /Your trips could not be loaded/); assert.ok(empty());
    assert.equal(find(h.host.render(), 'CountryPicker').props.value, 'TUR');
    assert.equal(h.creates.length + h.updates.length + h.deletes.length, 0);
  } finally { h.host.dispose(); }
});

test('A rescan refreshes a mounted cockpit before selecting a newly attached trip, without opening the first result', async () => {
  const reads = [], base = managedTrip(), second = {...base,id:'new-trip'};
  const h = cockpitHarness([], '', [], () => { const wait = deferred(); reads.push(wait); return wait.promise; });
  try {
    reads[0].resolve([base]); await tick(); h.host.render();
    let handled = 0;
    const scan = {tripId:second.id, open:'itinerary', requestId:3};
    const props = {journeyGuideRequest:scan,focusTripId:second.id,onJourneyGuideHandled:()=>{handled++;}};
    const section = extra => find(h.host.render(extra),'CockpitJourneySection').props;
    assert.equal(section(props).journeyGuideRequest,null);
    assert.equal(h.loadArgs[0][4],undefined);
    assert.equal(h.loadArgs[1][4],second.id);
    assert.equal(handled,0);
    reads[1].resolve([base,second]); await tick();
    const selected = section();
    assert.equal(selected.selectedTrip.id,second.id);
    assert.equal(selected.journeyGuideRequest,scan);
    assert.equal(selected.scanId,3);
    assert.equal(section({journeyGuideRequest:null,focusTripId:''}).selectedTrip.id,second.id);
    assert.equal(reads.length,2);
    const missing = {...scan,tripId:'not-in-this-account',requestId:4};
    section({...props,journeyGuideRequest:missing,focusTripId:missing.tripId});
    assert.equal(h.loadArgs[2][4],missing.tripId);
    reads[2].resolve([base,second]); await tick();
    assert.equal(section().selectedTrip,null);
    assert.equal(handled,1);
    assert.match(h.notices.at(-1), /unavailable in this account/);
    assert.match(h.notices.at(-1), /same account on the website and in the app/);
    assert.equal(h.creates.length + h.updates.length + h.deletes.length,0);
  } finally { h.host.dispose(); }
});

test('A failed legacy QR read keeps the exact target for retry and clears it on acknowledgement', async () => {
  const reads = [], trip = managedTrip(), h = cockpitHarness([], '', [], () => {
    const wait = deferred(); reads.push(wait); return wait.promise;
  });
  try {
    reads[0].resolve([]); await tick(); h.host.render();
    const scan = {tripId:trip.id, open:'legacy', requestId:1};
    let handled = 0;
    h.host.render({journeyGuideRequest:scan,focusTripId:trip.id,onJourneyGuideHandled:()=>{handled++;}});
    reads[1].reject(Error('Offline')); await tick();
    assert.match(text(h.host.render()), /Your trips could not be loaded/);
    assert.equal(handled,0);
    assert.equal(h.notices.length,0);
    button(h.host.render(), 'Try again').props.onClick(); h.host.render();
    assert.equal(h.loadArgs[2][4],trip.id);
    reads[2].resolve([trip]); await tick();
    const section = find(h.host.render(),'CockpitJourneySection').props;
    assert.equal(section.selectedTrip.id,trip.id);
    assert.equal(section.journeyGuideRequest,scan);
    h.host.render({journeyGuideRequest:null,focusTripId:''});
    assert.equal(reads.length,3);
    find(h.host.render(), 'button', props => props['aria-label'] === 'Refresh list').props.onClick();
    assert.equal(h.loadArgs[3][4],undefined);
    reads[3].resolve([trip]); await tick();
    assert.equal(h.creates.length+h.updates.length+h.deletes.length,0);
  } finally { h.host.dispose(); }
});

test('A reconnect during a pending QR load survives the failed offline reply, once and only for the current user', async () => {
  const reads = [], trip = managedTrip();
  const h = cockpitHarness([], '', [], () => {
    const wait = deferred(); reads.push(wait); return wait.promise;
  });
  try {
    reads[0].resolve([]); await tick(); h.host.render();
    const scan = {tripId: trip.id, open:'legacy', requestId:1};
    h.host.render({journeyGuideRequest: scan, focusTripId: trip.id});
    const resume = h.host.resumeAccount;
    resume(); resume();
    assert.equal(reads.length, 2, 'No overlapping revalidations');
    reads[1].reject(Error('Offline reply after reconnect')); await tick();
    h.host.render();
    assert.equal(reads.length, 3);
    assert.equal(h.loadArgs[2][4], trip.id);
    reads[2].resolve([trip]); await tick();
    assert.equal(find(h.host.render(), 'CockpitJourneySection').props.selectedTrip.id, trip.id);
    assert.equal(h.host.resumeAccount, resume, 'Loading transitions cannot cancel a scheduled resume');
    h.host.render({journeyGuideRequest:null, focusTripId:''});
    h.host.resumeAccount(); h.host.render();
    h.host.resumeAccount();
    h.host.render({user:{id:'test-user-b'},accessToken:'UNIT_TEST_SESSION_B'});
    reads[3].reject(Error('Previous owner')); await tick(); h.host.render();
    assert.equal(reads.length,5);
    assert.equal(h.loadArgs[4][4],undefined);
    reads[4].resolve([]); await tick(); h.host.render();
    assert.equal(reads.length,5);
    assert.equal(h.creates.length+h.updates.length+h.deletes.length,0);
  } finally { h.host.dispose(); }
});

test('Returning to a scanned trip revalidates that selection against an incomplete list without reopening its sheet', async () => {
  const trip = managedTrip();
  let exists = true;
  const h = cockpitHarness([], '', [], (_owner, _token, _all, _fresh, id) => exists && id === trip.id ? [trip] : []);
  try {
    await tick(); h.host.render();
    h.host.render({ journeyGuideRequest: { tripId: trip.id, open: 'legacy', requestId: 1 }, focusTripId: trip.id });
    await tick(); h.host.render();
    h.host.render({ journeyGuideRequest: null, focusTripId: '' });
    h.host.resumeAccount();
    await tick();
    assert.equal(h.loadArgs.at(-1)[4], trip.id);
    const section = find(h.host.render(), 'CockpitJourneySection').props;
    assert.equal(section.selectedTrip.id, trip.id);
    assert.ok(!section.journeyGuideRequest);
    exists = false;
    h.host.resumeAccount();
    await tick();
    const empty = h.host.render();
    assert.ok(!find(empty, 'CockpitJourneySection').props.selectedTrip);
    assert.match(text(empty), /No trips added yet/);
    h.host.render({user: { id: 'test-user-b' }, accessToken: 'UNIT_TEST_SESSION_B'});
    await tick(); h.host.render();
    h.host.resumeAccount();
    assert.equal(h.loadArgs.at(-1)[4], undefined);
    assert.equal(h.creates.length + h.updates.length + h.deletes.length, 0);
  } finally { h.host.dispose(); }
});

test('Token renewal revalidates the selected trip without carrying it to another account', async () => {
  const trip = managedTrip();
  const h = cockpitHarness([], '', [], (owner, _token, _all, _fresh, id) => owner === trip.userId && id === trip.id ? [trip] : []);
  try {
    await tick(); h.host.render();
    h.host.render({ journeyGuideRequest: { tripId: trip.id, open: 'itinerary', requestId: 2 }, focusTripId: trip.id });
    await tick(); h.host.render();
    h.host.render({ journeyGuideRequest: null, focusTripId: '' });
    assert.equal(h.loadArgs.length, 2);
    h.host.render({ accessToken: 'UNIT_TEST_SESSION_A_ROTATED' });
    await tick();
    const section = find(h.host.render(), 'CockpitJourneySection').props;
    assert.equal(h.loadArgs.length, 3);
    assert.deepEqual(h.loadArgs.at(-1), [trip.userId, 'UNIT_TEST_SESSION_A_ROTATED', true, true, trip.id]);
    assert.equal(section.selectedTrip.id, trip.id);
    assert.ok(!section.journeyGuideRequest);
    h.host.render({ user: { id: 'test-user-b' }, accessToken: 'UNIT_TEST_SESSION_B' });
    await tick();
    const other = h.host.render();
    assert.deepEqual(h.loadArgs.at(-1), ['test-user-b', 'UNIT_TEST_SESSION_B', true, true, undefined]);
    assert.ok(!find(other, 'CockpitJourneySection').props.selectedTrip);
    assert.equal(h.creates.length + h.updates.length + h.deletes.length, 0);
  } finally { h.host.dispose(); }
});

test('List retry preserves usable trips, selected identity and an independent checklist draft', async () => {
  const reads = [], base = managedTrip(), h = cockpitHarness([], '', [], () => { const wait = deferred(); reads.push(wait); return wait.promise; });
  try {
    reads[0].resolve([base]); await tick();
    const editor = () => find(h.host.render(), 'input', props => props['aria-label'] === 'New checklist item');
    editor().props.onChange({ target: { value: 'Keep my packing note' } });
    find(h.host.render(), 'button', props => props['aria-label'] === 'Refresh list').props.onClick(); h.host.render();
    reads[1].reject(Error('Fictional offline failure')); await tick();
    assert.match(text(h.host.render()), /Your trips could not be loaded/); assert.equal(editor().props.value, 'Keep my packing note');
    assert.equal(find(h.host.render(), 'CockpitJourneySection').props.selectedTrip.id, base.id);
    button(h.host.render(), 'Edit trip').props.onClick();
    assert.equal(find(h.host.render(), 'CockpitTripEditor').props.trip.id, base.id); assert.match(text(h.host.render()), /Your trips could not be loaded/);
    find(h.host.render(), 'CockpitTripEditor').props.onClose();
    button(h.host.render(), 'Try again').props.onClick(); h.host.render(); reads[2].resolve([base]); await tick();
    assert.doesNotMatch(text(h.host.render()), /Your trips could not be loaded/); assert.equal(editor().props.value, 'Keep my packing note');
    assert.equal(h.creates.length + h.updates.length + h.deletes.length, 0);
  } finally { h.host.dispose(); }
});

test('Personal list recovery fences late failures and successes after token renewal and owner change', async () => {
  const reads = [], h = cockpitHarness([], '', [], (...args) => { const wait = deferred(); reads.push({ ...wait, args }); return wait.promise; });
  try {
    const oldToken = reads[0]; h.host.render({ accessToken: 'UNIT_TEST_REFRESHED' });
    oldToken.reject(Error('Old token failure')); await tick();
    assert.doesNotMatch(text(h.host.render()), /Your trips could not be loaded/);
    reads[1].reject(Error('Current token failure')); await tick(); assert.match(text(h.host.render()), /Your trips could not be loaded/);
    button(h.host.render(), 'Try again').props.onClick(); h.host.render(); const oldOwner = reads[2];
    h.host.render({ user: { id: 'test-user-b' }, accessToken: 'UNIT_TEST_OWNER_B' });
    assert.doesNotMatch(text(h.host.render()), /Your trips could not be loaded/);
    oldOwner.resolve([managedTrip()]); await tick();
    assert.equal(find(h.host.render(), 'CockpitJourneySection').props.selectedTrip, null);
    reads[3].resolve([]); await tick();
    assert.ok(find(h.host.render(), 'div', props => props.className === 'empty-state cockpit-native-empty'));
    assert.equal(h.creates.length + h.updates.length + h.deletes.length, 0);
  } finally { h.host.dispose(); }
});

test('Retrying an unavailable list does not clear an independent creation validation error or its draft', async () => {
  const reads = [], h = cockpitHarness([], '', [], () => { const wait = deferred(); reads.push(wait); return wait.promise; });
  try {
    reads[0].reject(Error('Fictional offline failure')); await tick();
    button(h.host.render(), 'Add trip').props.onClick(); button(h.host.render(), 'No flight').props.onClick();
    await tripForm(h.host.render()).props.onSubmit({ preventDefault() {} });
    assert.match(text(h.host.render()), /Choose your destination country from the list/);
    assert.match(text(h.host.render()), /Your trips could not be loaded/);
    button(h.host.render(), 'Try again').props.onClick(); h.host.render(); reads[1].resolve([]); await tick();
    assert.doesNotMatch(text(h.host.render()), /Your trips could not be loaded/);
    assert.match(text(h.host.render()), /Choose your destination country from the list/);
    assert.ok(tripForm(h.host.render())); assert.equal(h.creates.length, 0);
  } finally { h.host.dispose(); }
});

test('An unavailable list can retain a newly saved personal trip without allowing a list retry during creation', async () => {
  const reads = [], h = cockpitHarness([], '', [], () => { const wait = deferred(); reads.push(wait); return wait.promise; });
  try {
    reads[0].reject(Error('Fictional offline failure')); await tick();
    button(h.host.render(), 'Add trip').props.onClick(); button(h.host.render(), 'No flight').props.onClick();
    find(h.host.render(), 'CountryPicker').props.onChange('TUR');
    dateField(h.host.render(), 'Start').props.onChange('2026-10-05');
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-10-08');
    const saving = tripForm(h.host.render()).props.onSubmit({ preventDefault() {} });
    assert.equal(h.creates.length, 1); assert.equal(button(h.host.render(), 'Try again').props.disabled, true); assert.equal(reads.length, 1);
    h.creates[0].resolve({ ...h.creates[0].payload, id: 'fictional-created-trip', userId: 'test-user-a', status: 'upcoming' }); await saving;
    assert.equal(tripForm(h.host.render()), undefined); assert.match(text(h.host.render()), /Your trip was saved/);
    assert.equal(find(h.host.render(), 'CockpitJourneySection').props.selectedTrip.id, 'fictional-created-trip');
    assert.match(text(h.host.render()), /Your trips could not be loaded/); assert.equal(button(h.host.render(), 'Try again').props.disabled, false);
    assert.equal(h.updates.length + h.deletes.length, 0);
  } finally { h.host.dispose(); }
});

test('Personal save Open in Plans opens the existing overview without hijacking the separate shared entry', () => {
  const source = readFileSync('mobile/src/App.tsx', 'utf8');
  const parsed = ts.createSourceFile('mobile/src/App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback;
  const visit = node => {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'CockpitScreen') {
      const attribute = node.attributes.properties.find(property => ts.isJsxAttribute(property) && property.name.getText(parsed) === 'onOpenPlans');
      callback = attribute.initializer.expression.getText(parsed);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed); assert.ok(callback);
  const actions = [], testModule = { exports: {} };
  const code = ts.transpileModule(`module.exports=${callback};`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(`(function(module){${code}})`, {
    setSavedSection: value => actions.push(['section', value]),
    setSavedSectionRequest: next => actions.push(['request', next(8)]),
    navigate: view => actions.push(['navigate', view]),
    setScrollPositions: next => actions.push(['scroll', next({ home: 120, trips: 350 })]),
  })(testModule);
  testModule.exports();
  assert.deepEqual(JSON.parse(JSON.stringify(actions)), [['section', 'all'], ['request', 9], ['navigate', 'trips'], ['scroll', { home: 120, trips: 0 }]]);
  const plansSource = readFileSync('mobile/src/screens/PlansScreen.tsx', 'utf8');
  assert.match(plansSource, /setSharedEntry\(undefined\); chooseSection\("shared"\)/, 'The explicit Shared plans entry remains separate');
});

test('Route country import treats IATA separately and accepts only matching destination metadata or exact country names', () => {
  const route = (destinationCode, country = 'Unknown', input = null) => ({ kind: 'saved-route', ownerId: 'test-user-a', route: { name: 'A beautiful coast', cityOrRegion: 'Bodrum', destinationCode, country }, input });
  const fixed = { mode: 'fixed', destination: { code: 'BJV', name: 'Bodrum', country: 'Türkiye', countryCode: 'TR' } };
  assert.equal(journeyCountries.journeyCountry(route('BJV', 'Unknown', fixed)).alpha3, 'TUR');
  assert.equal(journeyCountries.journeyCountry(route('', 'Unknown', fixed)).alpha3, 'TUR');
  assert.equal(journeyCountries.journeyCountry(route('FCO', 'Unknown', fixed)).alpha3, 'ITA');
  assert.equal(journeyCountries.journeyCountry(route('CAN')), null, 'IATA CAN must not silently become Canada');
  assert.equal(journeyCountries.journeyCountry(route('BJV')), null, 'Unknown country requires selection rather than guessing from an unbundled IATA code');
  for (const name of ['Türkiye', 'Turkey', 'Turqi']) assert.equal(journeyCountries.journeyCountry(route('BJV', name)).alpha3, 'TUR');
  assert.equal(journeyCountries.journeyCountry(route('ZZZ', 'Shqipëri')).alpha3, 'ALB');
  assert.equal(journeyCountries.journeyCountry(route('ZZZ', 'North Turkey coast')), null);
  assert.equal(journeyCountries.journeyCountry({ kind: 'city-budget', countryCode: 'BA' }).alpha3, 'BIH');
});

test('A fixed Bodrum route prefills Turkey and dates; an unresolved country stays user-selectable', async () => {
  const h = cockpitHarness();
  const intent = { kind: 'saved-route', ownerId: 'test-user-a', route: { name: 'A beautiful coast', cityOrRegion: 'Bodrum', destinationCode: 'BJV', country: 'Unknown' }, input: { mode: 'fixed', destination: { code: 'BJV', name: 'Bodrum', countryCode: 'TR' } }, dates: { startDate: '2026-10-08', endDate: '2026-10-11' } };
  try {
    await tick();
    find(h.host.render(), 'CockpitJourneySection').props.onCreateTrip(intent);
    let view = h.host.render();
    assert.equal(find(view, 'CountryPicker').props.value, 'TUR');
    assert.equal(dateField(view, 'Start').props.value, '2026-10-08');
    find(view, 'CockpitJourneySection').props.onCreateTrip({ ...intent, input: null });
    view = h.host.render(); assert.equal(find(view, 'CountryPicker').props.value, '');
    find(view, 'CountryPicker').props.onChange('ITA');
    assert.equal(find(h.host.render(), 'CountryPicker').props.value, 'ITA');
  } finally { h.host.dispose(); }
});

test('Trip deletion uses explicit in-app confirmation and submits only once without a native popup', async () => {
  const base = managedTrip(), h = cockpitHarness([base]);
  const open = () => find(h.host.render(), 'button', props => props['aria-label'] === 'Delete trip').props.onClick();
  const sheet = () => find(h.host.render(), 'Sheet', props => props.title === 'Delete trip');
  try {
    await tick(); open();
    assert.equal(sheet().props.open, true); assert.equal(h.deletes.length, 0);
    button(sheet(), 'Cancel').props.onClick(); assert.equal(sheet().props.open, false); assert.equal(h.deletes.length, 0);
    open();const confirm = button(sheet(), 'Yes, delete trip'); confirm.props.onClick();confirm.props.onClick();
    assert.equal(h.deletes.length, 1);assert.equal(h.deletes[0].tripId, base.id);assert.equal(h.deletes[0].version, base.updatedAt);
    assert.equal(sheet().props.dismissible, false);assert.equal(button(sheet(), 'Deleting…').props.disabled, true);
    assert.deepEqual(h.forgotten,[]);
    h.deletes[0].resolve();await tick();
    assert.deepEqual(h.forgotten,[[base.userId,base.id]]);
    assert.equal(sheet().props.open, false);assert.ok(h.notices.some(value => /The trip was removed\./.test(value)));
    assert.ok(h.reminders.at(-1).some(trip => trip.id === base.id && trip.status === 'cancelled'));
  } finally { h.host.dispose(); }
});

test('Trip deletion confirmation is invalidated by session changes and failed deletes preserve the trip', async () => {
  for (const beforeSubmit of [true, false]) {
    const h = cockpitHarness([managedTrip()]);
    try {
      await tick();find(h.host.render(), 'button', props => props['aria-label'] === 'Delete trip').props.onClick();
      const confirm = button(find(h.host.render(), 'Sheet'), 'Yes, delete trip');
      if (!beforeSubmit) confirm.props.onClick();
      h.host.render({ accessToken: 'UNIT_TEST_SESSION_B' });
      assert.equal(find(h.host.render(), 'Sheet').props.open, false);
      if (beforeSubmit) { confirm.props.onClick(); assert.equal(h.deletes.length, 0); }
      else { h.deletes[0].resolve();await tick();assert.equal(h.notices.length, 0); }
    } finally { h.host.dispose(); }
  }
  const h = cockpitHarness([managedTrip()]);
  try {
    await tick();find(h.host.render(), 'button', props => props['aria-label'] === 'Delete trip').props.onClick();
    button(find(h.host.render(), 'Sheet'), 'Yes, delete trip').props.onClick();h.deletes[0].reject(new Error('network failed'));await tick();await tick();
    const view = h.host.render();assert.equal(find(view, 'Sheet').props.open, false);assert.match(text(view), /trip could not be deleted/);
    assert.ok(find(view, 'button', props => props['aria-label'] === 'Delete trip'));assert.equal(h.notices.length, 0);
  } finally { h.host.dispose(); }
});

test('Failed checklist save retains the draft; successful save does not clear newer typing', async () => {
  const base = managedTrip(), h = cockpitHarness([base]);
  try {
    await tick();
    const editor = () => find(h.host.render(), 'input', props => props['aria-label'] === 'New checklist item');
    editor().props.onChange({ target: { value: 'Pack medication' } });
    find(h.host.render(), 'form', props => props.className === 'cockpit-checklist-form').props.onSubmit({ preventDefault() {} });
    assert.equal(h.updates.length, 1); assert.equal(editor().props.value, 'Pack medication');
    h.updates[0].reject(new Error('503')); await tick(); await tick();
    assert.equal(editor().props.value, 'Pack medication');
    find(h.host.render(), 'form', props => props.className === 'cockpit-checklist-form').props.onSubmit({ preventDefault() {} });
    editor().props.onChange({ target: { value: 'Next item while saving' } });
    h.updates[1].resolve({ ...base, checklistItems: h.updates[1].payload.checklistItems }); await tick();
    assert.equal(editor().props.value, 'Next item while saving');
  } finally { h.host.dispose(); }
});

test('Trip edits update the same identity with a version guard and keep personal attachments', async () => {
  const base = managedTrip(), h = cockpitHarness([base]);
  try {
    await tick(); button(h.host.render(), 'Edit trip').props.onClick();
    const editor = find(h.host.render(), 'CockpitTripEditor');
    const saving = editor.props.onSave(base, { flightPnr: 'NEW123', endDate: '2026-10-11' });
    assert.equal(h.updates[0].tripId, base.id); assert.equal(h.updates[0].version, base.updatedAt);
    assert.equal(h.creates.length, 0); assert.equal(h.updates[0].payload.checklistItems, undefined);
    h.updates[0].reject(new Error('Conflict')); assert.equal(await saving, false);
    assert.equal(find(h.host.render(), 'CockpitTripEditor').props.trip.id, base.id);
    assert.match(find(h.host.render(), 'CockpitTripEditor').props.error, /draft is kept/);
  } finally { h.host.dispose(); }
});

test('Albanian ticket labels and accents extract explicit dates without guessing ambiguous itineraries', () => {
  const parser = load('mobile/src/lib/ticketText.ts', { './dates': dates });
  const text = 'Fluturimi: TK2500\nIST -> BJV\nNisja: 05 tetor 2026 10:00\nMbërritja: 05 tetor 2026 11:20\nKodi i rezervimit: SQTEST';
  const result = parser.parseTicketText(text);
  assert.equal(result.fields.departureDate, '2026-10-05'); assert.equal(result.fields.arrivalTime, '11:20');
  assert.equal(result.fields.flightNumber, 'TK2500'); assert.equal(result.fields.flightPnr, 'SQTEST');
  assert.equal(parser.parseTicketText(text + '\nNisja: 06 tetor 2026 10:00').fields.departureDate, '');
});

test('Successful overnight flight save is optional-PNR, single-submit, and clears the previous match on reopen', async () => {
  const h = cockpitHarness();
  try {
    lookup(await h.open()).props.onSelect(flight());
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-09-30');
    const submit = tripForm(h.host.render()).props.onSubmit;
    const first = submit({ preventDefault() {} }); const duplicate = submit({ preventDefault() {} });
    assert.equal(h.creates.length, 1);
    assert.equal(h.creates[0].payload.flightPnr, '');
    assert.equal(h.creates[0].payload.flightSelectionReceipt, 'TEST_RECEIPT');
    assert.equal(h.creates[0].payload.departureAt, null, 'Receipt saves never copy provider timestamps to the manual payload');
    assert.equal(h.creates[0].payload.arrivalAt, null);
    h.creates[0].resolve({ ...h.creates[0].payload, id: 'created-trip', status: 'upcoming', updatedAt: new ClockDate().toISOString() }); await Promise.all([first, duplicate]); await tick();
    button(h.host.render(), 'Add trip').props.onClick();
    const reopened = h.host.render();
    assert.equal(lookup(reopened).props.flightNumber, '');
    assert.equal(lookup(reopened).props.date, '');
    assert.equal(find(reopened, 'section', props => props['aria-label'] === 'Flight summary'), undefined);
    assert.equal(find(reopened, 'AirportField'), undefined);
    assert.equal(button(reopened, 'Add to My trips'), undefined);
  } finally { h.host.dispose(); }
});

test('Active mode taps preserve a matched flight, while a changed lookup query clears the stale match', async () => {
  const h = cockpitHarness();
  try {
    lookup(await h.open()).props.onSelect(flight());
    button(h.host.render(), 'Flight').props.onClick();
    assert.equal(lookup(h.host.render()).props.flightNumber, 'TK1985');
    assert.ok(find(h.host.render(), 'section', props => props['aria-label'] === 'Flight summary'));
    lookup(h.host.render()).props.onQueryChange('TK1986', '2026-09-28');
    const changed = h.host.render();
    assert.equal(find(changed, 'section', props => props['aria-label'] === 'Flight summary'), undefined);
    assert.equal(button(changed, 'Add to My trips'), undefined);
    lookup(changed).props.onManual();
    assert.ok(find(h.host.render(), 'AirportField'));
  } finally { h.host.dispose(); }
});

test('A new ticket replaces all previous flight details, including blank fields, and keeps only a compatible trip end date', async () => {
  const h = cockpitHarness();
  try {
    lookup(await h.open()).props.onSelect(flight());
    const view = () => h.host.render();
    const pnr = () => find(view(), 'input', props => props.placeholder === 'ABC123').props;
    const end = () => dateField(view(), 'When does your trip end?').props;
    const apply = fields => find(view(), 'CockpitTicketImport').props.onConfirm({ ...tickets.EMPTY_TICKET, ...fields });
    end().onChange('2026-10-26');
    pnr().onChange({target:{value:'OLD111'}});
    await apply({flightNumber:'PC123',departureDate:'2026-10-02'});
    assert.equal(pnr().value,'');
    assert.equal(lookup(view()).props.flightNumber,'PC123');
    assert.equal(lookup(view()).props.date,'2026-10-02');
    assert.equal(end().value,'2026-10-26');
    assert.ok(nodes(view()).filter(n => n.type === 'AirportField').every(n => n.props.value === null));
    assert.equal(dateField(view(), 'Departure · airport local time').props.value,'');
    assert.equal(dateField(view(), 'Arrival · airport local time').props.value,'');
    await apply({flightPnr:'NEW456'});
    assert.equal(pnr().value,'NEW456');
    assert.equal(lookup(view()).props.flightNumber,'');
    assert.equal(lookup(view()).props.date,'');
    assert.equal(end().value,'2026-10-26');
    await apply({departureDate:'2026-10-26',arrivalDate:'2026-10-27'});
    assert.equal(end().value,'');
    assert.equal(h.creates.length,0);
  } finally { h.host.dispose(); }
});

test('Manual entry clears imported fields while keeping the user query, PNR and end date', async () => {
  const h = cockpitHarness();
  try {
    lookup(await h.open()).props.onSelect(flight());
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-10-26');
    find(h.host.render(), 'input', props => props.placeholder === 'ABC123').props.onChange({ target: { value: 'USERPNR' } });
    button(h.host.render(), "I'll enter my ticket details manually").props.onClick();
    const manual = h.host.render();
    assert.equal(lookup(manual).props.flightNumber, 'TK1985');
    assert.equal(lookup(manual).props.date, '2026-09-28');
    assert.equal(find(manual, 'input', props => props.placeholder === 'ABC123').props.value, 'USERPNR');
    assert.equal(dateField(manual, 'When does your trip end?').props.value, '2026-10-26');
    assert.ok(nodes(manual).filter(n => n.type === 'AirportField').every(n => n.props.value === null));
    assert.equal(dateField(manual, 'Departure · airport local time').props.value, '');
    assert.equal(dateField(manual, 'Arrival · airport local time').props.value, '');
    await tripForm(manual).props.onSubmit({ preventDefault() {} });
    assert.equal(h.creates.length, 0);
  } finally { h.host.dispose(); }
});

test('Trial selection previews attribution but cannot save or escape through manual autofill', async () => {
  const h = cockpitHarness();
  try {
    lookup(await h.open()).props.onSelect({ ...flight(), receipt: null, maySave: false }, 'trial');
    assert.equal(dateField(h.host.render(), 'When does your trip end?'), undefined);
    assert.equal(button(h.host.render(), 'Add to My trips'), undefined);
    assert.match(text(h.host.render()), /Flight lookup trial/);
    assert.equal(find(h.host.render(), 'CockpitFlightDetails').props.flight.source, 'AeroDataBox');
    await tripForm(h.host.render()).props.onSubmit({ preventDefault() {} });
    assert.equal(h.creates.length, 0);
    lookup(h.host.render()).props.onManual();
    assert.ok(nodes(h.host.render()).filter(n => n.type === 'AirportField').every(n => n.props.value === null));
    assert.equal(find(h.host.render(), 'section', props => props['aria-label'] === 'Flight summary'), undefined);
  } finally { h.host.dispose(); }
});

test('Server empty reasons produce specific guidance and old protocol results are rejected', async () => {
  for (const [reason, phrase] of [['past-departure', 'departure time has passed'], ['incomplete', 'not enough information to fill this flight automatically'], ['not-found', 'No flight was found'], ['status-unavailable', 'cannot be added automatically']]) {
    const h = lookupHarness();
    try {
      button(await h.enable(), 'Find flight details').props.onClick();
      h.calls[1].resolve({ ok: true, json: async () => ({ protocol: 3, flights: [], reason }) }); await tick();
      assert.ok(text(h.host.render()).includes(phrase));
    } finally { h.host.dispose(); }
  }
  const h = lookupHarness();
  try {
    button(await h.enable(), 'Find flight details').props.onClick();
    h.calls[1].resolve({ ok: true, json: async () => ({ flights: [flight()] }) }); await tick();
    assert.equal(results(h.host.render()).length, 0);
  } finally { h.host.dispose(); }
});

test('Managed detail expiry clears only the memory overlay and never reaches reminders', async () => {
  const savedNow = now;
  const providerFlight = flight();
  const base = { id: 'managed-trip', userId: 'test-user-a', destinationCountry: '', destinationCode: '', destinationCity: null,
    startDate: '2026-09-28', endDate: '2026-10-10', departureAt: null, arrivalAt: null, appLanguage: 'en', flightPnr: 'USERPNR',
    originIata: null, destinationIata: null, airline: null, flightNumber: 'TK1985', checklistItems: [{ id: 'keep', label: 'Pack medication', completed: false, category: 'health', createdAt: new ClockDate().toISOString() }],
    status: 'upcoming', createdAt: new ClockDate().toISOString(), updatedAt: new ClockDate().toISOString(), flightLookupManaged: true,
    flightLookupExpiresAt: providerFlight.expiresAt, providerFlight };
  const h = cockpitHarness([base]);
  try {
    await tick(); let view = h.host.render(); await tick();
    assert.equal(h.loadArgs[0][3], true);
    assert.match(text(view), /London/);
    const payload = h.reminders.flat().find(item => item.id === 'managed-trip');
    assert.equal(payload.departureAt, null); assert.equal(payload.arrivalAt, null);
    assert.equal(payload.originIata, null); assert.equal(payload.destinationIata, null);
    assert.ok(!JSON.stringify(payload).includes('London')); assert.equal(Object.hasOwn(payload, 'providerFlight'), false);
    view = h.advance(5 * 86400000 + 1);
    assert.ok(!text(view).includes('London'));
    assert.match(text(view), /USERPNR/); assert.match(text(view), /Pack medication/);
    assert.match(text(view), /Your PNR and checklist are kept/);
  } finally { now = savedNow; h.host.dispose(); }
});

test('Receipt expiry prevents a late save and data expiry clears a selected form without losing PNR', async () => {
  const savedNow = now, h = cockpitHarness();
  try {
    lookup(await h.open()).props.onSelect(flight());
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-10-10');
    find(h.host.render(), 'input', props => props.placeholder === 'ABC123').props.onChange({ target: { value: 'USERPNR' } });
    let view = h.advance(600001);
    assert.equal(button(view, 'Add to My trips').props.disabled, true);
    await tripForm(view).props.onSubmit({ preventDefault() {} }); assert.equal(h.creates.length, 0);
    view = h.advance(5 * 86400000);
    assert.equal(find(view, 'section', props => props['aria-label'] === 'Flight summary'), undefined);
    assert.equal(lookup(view).props.flightNumber, 'TK1985');
    lookup(view).props.onManual(); view = h.host.render();
    assert.equal(find(view, 'input', props => props.placeholder === 'ABC123').props.value, 'USERPNR');
    assert.equal(dateField(view, 'When does your trip end?').props.value, '2026-10-10');
    assert.ok(nodes(view).filter(n => n.type === 'AirportField').every(n => n.props.value === null));
  } finally { now = savedNow; h.host.dispose(); }
});


test('A preview whose departure passes cannot be saved and reports the specific time issue', async () => {
  const savedNow = now, h = cockpitHarness();
  try {
    const selected = flight();
    lookup(await h.open()).props.onSelect(selected);
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-10-10');
    const view = h.advance(Date.parse(selected.departureAt) - now + 1);
    assert.equal(button(view, 'Add to My trips').props.disabled, true);
    await tripForm(view).props.onSubmit({ preventDefault() {} });
    assert.equal(h.creates.length, 0);
    assert.match(text(h.host.render()), /scheduled departure time has passed/);
    assert.match(text(h.host.render()), /ongoing flight details could not be verified/);
  } finally { now = savedNow; h.host.dispose(); }
});


test('Completing or cancelling a managed trip removes provider data even if the update response includes it', async () => {
  for (const status of ['completed', 'cancelled']) for (const responseIncludesProvider of [false, true]) {
    const providerFlight = flight();
    const base = { id: 'managed-trip', userId: 'test-user-a', destinationCountry: '', destinationCode: '', destinationCity: null,
      startDate: '2026-09-28', endDate: '2026-10-10', departureAt: null, arrivalAt: null, appLanguage: 'en', flightPnr: 'USERPNR',
      originIata: null, destinationIata: null, airline: null, flightNumber: 'TK1985', checklistItems: [{ id: 'keep', label: 'Pack medication', completed: false, category: 'health', createdAt: new ClockDate().toISOString() }],
      status: 'upcoming', createdAt: new ClockDate().toISOString(), updatedAt: new ClockDate().toISOString(), flightLookupManaged: true,
      flightLookupExpiresAt: providerFlight.expiresAt };
    const h = cockpitHarness([{ ...base, providerFlight }]);
    try {
      await tick(); assert.match(text(h.host.render()), /London/);
      find(h.host.render(), 'select', props => props.value === 'upcoming').props.onChange({ target: { value: status } });
      assert.equal(h.updates.length, 1); assert.equal(h.updates[0].payload.status, status);
      h.updates[0].resolve({ ...base, status, ...(responseIncludesProvider ? { providerFlight } : {}) }); await tick();
      let view = h.host.render();
      assert.ok(!text(view).includes('London')); assert.ok(!text(view).includes('Turkish Airlines'));
      assert.match(text(view), /USERPNR/); assert.match(text(view), /Pack medication/);
      assert.match(text(view), /Flight details were removed because the trip is closed/);
      assert.ok(!text(view).includes('Check your flight details again'));
      assert.equal(h.reminders.at(-1)[0].departureAt, null);
      find(view, 'select', props => props.value === status).props.onChange({ target: { value: 'upcoming' } });
      h.updates[1].resolve(base); await tick(); view = h.host.render();
      assert.ok(!text(view).includes('London'), 'Reopening must not resurrect the discarded provider snapshot');
      assert.match(text(view), /Your PNR and checklist are kept/);
    } finally { h.host.dispose(); }
  }
});


test('Selection expiry deadlines use current time even between clock ticks', async () => {
  const savedNow = now, h = cockpitHarness();
  try {
    await h.open();
    now += 50000;
    lookup(h.host.render()).props.onSelect(flight()); h.host.render();
    assert.equal(h.timers.at(-1), 600000, 'Receipt deadline must not drift by the stale screen clock');
  } finally { now = savedNow; h.host.dispose(); }
});

test('Saved provider arrivals use the verified airport timezone when the bundled lookup has no entry', async () => {
  const providerFlight = flight();
  const base = { id: 'managed-trip', userId: 'test-user-a', destinationCountry: '', destinationCode: '', destinationCity: null,
    startDate: '2026-09-28', endDate: '2026-10-10', departureAt: null, arrivalAt: null, appLanguage: 'en', flightPnr: 'USERPNR',
    originIata: null, destinationIata: null, airline: null, flightNumber: 'TK1985', checklistItems: [], status: 'upcoming',
    createdAt: new ClockDate().toISOString(), updatedAt: new ClockDate().toISOString(), flightLookupManaged: true,
    flightLookupExpiresAt: providerFlight.expiresAt, providerFlight };
  const h = cockpitHarness([base], 'LHR');
  try {
    await tick();
    const expected = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London', timeZoneName: 'short' }).format(new Date(providerFlight.arrivalAt));
    const arrival = nodes(h.host.render()).find(node => node.type === 'div' && text(node).startsWith('Scheduled arrival'));
    assert.equal(text(arrival), 'Scheduled arrival' + expected);
  } finally { h.host.dispose(); }
});
test('Managed flights expose airport guides from the authorized display only and remove them on expiry without persisting provider fields',async()=>{
  const previousNow=now,providerFlight=flight();
  const base={id:'managed-trip',userId:'test-user-a',destinationCountry:'',destinationCode:'',destinationCity:null,startDate:'2026-09-28',endDate:'2026-10-10',departureAt:null,arrivalAt:null,appLanguage:'en',flightPnr:'USERPNR',originIata:null,destinationIata:null,airline:null,flightNumber:'TK1985',checklistItems:[],status:'upcoming',createdAt:new ClockDate().toISOString(),updatedAt:new ClockDate().toISOString(),flightLookupManaged:true,flightLookupExpiresAt:providerFlight.expiresAt,providerFlight};
  const before=JSON.stringify(base),h=cockpitHarness([base]);
  try{
    await tick();let tree=h.host.render(),airports=find(tree,'section',p=>p.className==='cockpit-airport-info');assert.ok(airports);assert.match(text(airports),/IST/);assert.match(text(airports),/LHR/);
    find(airports,'button').props.onClick();tree=h.host.render();assert.ok(find(tree,'LazyComponent',p=>p.initialAirportCode==='IST'),'The actual guide receives the selected display airport');
    assert.equal(JSON.stringify(base),before);assert.equal(h.contextWrites.length,0);assert.equal(h.updates.length,0);assert.equal(h.creates.length,0);
    tree=h.advance(Date.parse(providerFlight.expiresAt)-now+1);assert.equal(find(tree,'section',p=>p.className==='cockpit-airport-info'),undefined);assert.equal(h.contextWrites.length,0);
  }finally{now=previousNow;h.host.dispose();}
});
test('Transfer follows a changed or cleared airport in the passenger guide without reusing the flight arrival',async()=>{
  const providerFlight=flight();
  const trip={id:'transfer-fixture',userId:'test-user-a',destinationCountry:'',destinationCode:'',destinationCity:null,startDate:'2026-09-28',endDate:'2026-10-10',departureAt:null,arrivalAt:null,appLanguage:'en',originIata:null,destinationIata:null,flightNumber:'TK1985',checklistItems:[],status:'upcoming',createdAt:new ClockDate().toISOString(),updatedAt:new ClockDate().toISOString(),flightLookupManaged:true,flightLookupExpiresAt:providerFlight.expiresAt,providerFlight};
  for(const choice of [{iata:'SAW',city:'Istanbul',countryCode:'TR',country:'Türkiye',name:'Sabiha Gökçen'},undefined]){
    const h=cockpitHarness([trip]);
    try{
      await tick();
      const airports=find(h.host.render(),'section',p=>p.className==='cockpit-airport-info');
      const destination=nodes(airports).find(n=>n.type==='button'&&text(n).includes('LHR'));
      destination.props.onClick();
      find(h.host.render(),'LazyComponent',p=>p.initialAirportCode==='LHR').props.onOpenTransfer(choice);
      const hub=find(h.host.render(),'LazyComponent',p=>p.initialTool==='airport');
      assert.equal(hub.props.initialAirport,choice);
      assert.equal(hub.props.arrivalUpdate,null);
      assert.equal(h.contextWrites.length+h.updates.length+h.creates.length,0);
    }finally{h.host.dispose();}
  }
});
test('Selecting a managed trip with no saved destination clears an unrelated active trip only for the current owner',async()=>{
  const manual={id:'manual-trip',userId:'test-user-a',destinationCountry:'France',destinationCode:'FR',destinationCity:'Paris',startDate:'2026-09-28',endDate:'2026-10-10',departureAt:null,arrivalAt:null,appLanguage:'en',flightPnr:null,originIata:null,destinationIata:null,airline:null,flightNumber:null,checklistItems:[],status:'upcoming',createdAt:new ClockDate().toISOString(),updatedAt:new ClockDate().toISOString()};
  const providerFlight=flight(),managed={...manual,id:'managed-trip',destinationCountry:'',destinationCode:'',destinationCity:null,flightNumber:'TK1985',flightLookupManaged:true,flightLookupExpiresAt:providerFlight.expiresAt,providerFlight};
  const context={tripId:manual.id,title:'Paris, France',countryCode:'FR',startDate:manual.startDate,endDate:manual.endDate},other={...context,tripId:'other-owner-trip'};
  const h=cockpitHarness([manual,managed],'',[['test-user-a',context],['test-user-b',other]]);
  try{
    await tick();let tree=h.host.render();assert.equal(h.contexts.get('test-user-a').tripId,manual.id);
    const selector=find(tree,'div',p=>p.className?.includes('cockpit-trip-selector'));nodes(selector).filter(n=>n.type==='button')[1].props.onClick();tree=h.host.render();
    assert.equal(h.contexts.has('test-user-a'),false,'An unrelated previous trip must not remain the default for Tools, Events or Budget');assert.equal(h.contexts.get('test-user-b').tripId,'other-owner-trip');
    assert.deepEqual(h.contextClears,[{owner:'test-user-a',id:'manual-trip'}]);assert.ok(h.contextWrites.every(write=>write.value?.tripId==='manual-trip'),'Managed provider destination never enters context storage');assert.equal(managed.destinationCode,'');
  }finally{h.host.dispose();}
});


test('Lookup explains unverified ongoing details and feature trial limits in Turkish and English without blaming the ticket date', async () => {
  for (const locale of ['tr', 'en']) {
    const h = lookupHarness();
    try {
      h.language(locale); h.host.render();
      let view = await h.enable(true, 'trial');
      const trialCopy = locale === 'tr' ? 'Uçuş arama denemesi:' : 'Flight lookup trial:';
      const noSaveCopy = locale === 'tr' ? 'bu denemede seyahat kaydı oluşturulmaz' : 'without creating a saved trip';
      assert.ok(text(view).includes(trialCopy)); assert.ok(text(view).includes(noSaveCopy));
      assert.ok(!text(view).includes(locale === 'tr' ? 'Deneme uçuşu' : 'Trial flight preview'));
      button(view, locale === 'tr' ? 'Uçuş bilgilerini getir' : 'Find flight details').props.onClick();
      h.calls[1].resolve({ ok: true, json: async () => ({ protocol: 3, flights: [], reason: 'past-departure' }) }); await tick();
      view = h.host.render();
      assert.ok(text(view).includes(locale === 'tr' ? 'devam eden uçuş bilgisi doğrulanamadı' : 'ongoing flight details could not be verified'));
      assert.ok(text(view).includes(locale === 'tr' ? 'elle devam edebilirsin' : 'continue manually'));
      assert.ok(!text(view).includes(locale === 'tr' ? 'Biletindeki tarihi kontrol et.' : 'Check the date on your ticket.'));
      assert.equal(results(view).length, 0);
      button(view, locale === 'tr' ? 'Bilgileri kendim gireceğim' : "I'll enter the details myself").props.onClick();
      assert.equal(h.manual(), 1);
    } finally { h.host.dispose(); }
  }
});

test('A result that passes its scheduled departure before selection keeps the same coverage explanation and remains blocked', async () => {
  const savedNow = now, h = lookupHarness();
  try {
    button(await h.enable(), 'Find flight details').props.onClick();
    const result = flight();
    h.calls[1].resolve({ ok: true, json: async () => ({ protocol: 3, flights: [result], reason: null }) }); await tick();
    const choose = results(h.host.render())[0];
    now = Date.parse(result.departureAt) + 1;
    choose.props.onClick();
    const view = h.host.render();
    assert.equal(h.selections.length, 0); assert.equal(results(view).length, 0);
    assert.match(text(view), /ongoing flight details could not be verified/);
    assert.ok(button(view, "I'll enter the details myself"));
  } finally { now = savedNow; h.host.dispose(); }
});

function ongoingFlight() {
  const f = flight(), departure = now - 3600000, arrival = now + 7200000;
  const dep = zones.zonedParts(departure, f.origin.timeZone), arr = zones.zonedParts(arrival, f.destination.timeZone);
  return { ...f, departureAt: new ClockDate(departure).toISOString(), arrivalAt: new ClockDate(arrival).toISOString(),
    departureDate: dep.date, departureTime: dep.time.slice(0, 5), arrivalDate: arr.date, arrivalTime: arr.time.slice(0, 5),
    progress: progress.flightProgress('EnRoute', new ClockDate(now - 60000).toISOString(), new ClockDate(now - 3000000).toISOString(), new ClockDate(arrival + 600000).toISOString()) };
}
test('Transfer estimate only uses a fresh, authorized arrival at the selected airport and drops stale data',()=>{
  const f = {...ongoingFlight(),nativeDisplayAllowed:true}, trip=managedTrip(f);
  const airport=f.destination.iata;
  const result=flightSelection.transferArrival(trip,airport,now);
  assert.equal(result?.minutes,10);
  assert.equal(result.actual,false);
  assert.equal(flightSelection.transferArrival(trip,f.origin.iata,now),null);
  assert.equal(flightSelection.transferArrival(trip,airport,Date.parse(f.progress.freshUntil)),null);
  for (const override of [{flightLookupManaged:false},{status:'completed'},{flightNumber:'PC1245'},
    {providerFlight:{...f,nativeDisplayAllowed:false}},{providerFlight:{...f,progress:undefined}},
    {providerFlight:{...f,progress:{...f.progress,arrival:{revisedAt:null,revisedKind:null}}}},
    {flightLookupExpiresAt:new ClockDate(now-1).toISOString()}]){
    assert.equal(flightSelection.transferArrival({...trip,...override},airport,now),null);
  }
});
function managedTrip(providerFlight = flight()) {
  return { id: 'managed-trip', userId: 'test-user-a', destinationCountry: '', destinationCode: '', destinationCity: null,
    startDate: providerFlight.departureDate, endDate: '2026-10-10', departureAt: null, arrivalAt: null, appLanguage: 'en', flightPnr: 'USERPNR',
    originIata: null, destinationIata: null, airline: null, flightNumber: providerFlight.flightNumber,
    checklistItems: [{ id: 'pack', label: 'Pack charger', category: 'technology', kind: 'checklist', completed: false }], status: 'upcoming',
    createdAt: new ClockDate().toISOString(), updatedAt: new ClockDate().toISOString(), flightLookupManaged: true,
    flightLookupExpiresAt: providerFlight.expiresAt, providerFlight };
}

test('Fresh ongoing flights can be saved commercially; trial and stale source selections remain previews', async () => {
  const f = ongoingFlight();
  const parsed = flightSelection.parseFlightSelection(f, f.flightNumber, f.departureDate);
  assert.ok(parsed); assert.equal(flightSelection.canSaveFlightSelection(parsed), true);
  const h = cockpitHarness();
  try {
    lookup(await h.open()).props.onSelect(parsed, 'commercial');
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-10-01');
    const saving = tripForm(h.host.render()).props.onSubmit({ preventDefault() {} });
    assert.equal(h.creates.length, 1); assert.equal(h.creates[0].payload.flightSelectionReceipt, 'TEST_RECEIPT');
    h.creates[0].resolve(managedTrip(f)); await saving;
  } finally { h.host.dispose(); }
  assert.equal(flightSelection.canSaveFlightSelection({ ...parsed, maySave: false, receipt: null }), false);
  const savedNow = now;
  try {
    now += 16 * 60000;
    const stale = flightSelection.parseFlightSelection(f, f.flightNumber, f.departureDate);
    assert.equal(stale.progress.freshness, 'stale'); assert.equal(flightSelection.canSaveFlightSelection(stale), false);
  } finally { now = savedNow; }
});

test('Source timing semantics remain frozen at retrieval; current freshness expires without inventing actual times', () => {
  const savedNow = now, f = ongoingFlight();
  f.progress = progress.flightProgress('Arrived', new ClockDate(now).toISOString(), f.departureAt, new ClockDate(now + 60000).toISOString());
  assert.equal(f.progress.arrival.revisedKind, 'unknown');
  try {
    now += 120000;
    const parsed = flightSelection.parseFlightMatch(f);
    assert.ok(parsed); assert.equal(parsed.progress.arrival.revisedKind, 'unknown');
    const details = load('mobile/src/components/CockpitFlightDetails.tsx', { 'react/jsx-runtime': jsxRuntime, '../lib/i18n': { useI18n: () => i18n.en } });
    const view = details.CockpitFlightDetails({ flight: parsed, now });
    assert.match(text(view), /Scheduled/); assert.doesNotMatch(text(view), /Estimated/);
    assert.equal(find(view, 'a').props.rel, 'noopener');
  } finally { now = savedNow; }
});

test('Flight display separates source actual departure, estimated arrival and original schedule', () => {
  const details = load('mobile/src/components/CockpitFlightDetails.tsx', { 'react/jsx-runtime': jsxRuntime, '../lib/i18n': { useI18n: () => i18n.en } });
  const f = ongoingFlight(), view = details.CockpitFlightDetails({ flight: f, now });
  assert.match(text(view), /Reported airborne/); assert.match(text(view), /Actual · reported by source/);
  assert.match(text(view), /Estimated · may change/); assert.match(text(view), /Scheduled/);
  assert.match(text(details.CockpitFlightDetails({ flight: f, now: now + 16 * 60000 })), /last known.*Freshness unconfirmed/);
  assert.doesNotMatch(text(details.CockpitFlightDetails({ flight: flight(), now })), /Reported airborne/);
});

test('Refresh is single-submit, terminal responses discard the overlay and preserve checklist, PNR and trip-specific notes', async () => {
  const base = managedTrip(), h = cockpitHarness([base]);
  try {
    await tick(); const refresh = button(h.host.render(), 'Refresh flight details');
    refresh.props.onClick(); refresh.props.onClick(); assert.equal(h.refreshes.length, 1);
    h.refreshes[0].resolve({ trip: { ...base, providerFlight: undefined, flightLookupExpiresAt: null }, refreshAfterSeconds: 300 });
    await tick(); const view = h.host.render();
    assert.equal(find(view, 'CockpitFlightDetails'), undefined); assert.match(text(view), /USERPNR/); assert.match(text(view), /Pack charger/);
    assert.equal(find(view, 'PersonalTravelCards').props.tripId, base.id); assert.equal(find(view, 'PersonalTravelCards').props.ownerId, base.userId);
    assert.equal(h.reminders.at(-1)[0].departureAt, null); assert.equal(h.reminders.at(-1)[0].provider, undefined);
  } finally { h.host.dispose(); }
});

test('Foreground updates require provider native permission, pause offline/hidden, discard aborted results and stop at quota', async () => {
  const base = managedTrip({ ...ongoingFlight(), nativeDisplayAllowed: true, fetchedAt: new ClockDate(now - 6 * 60000).toISOString() });
  base.flightLookupExpiresAt = new ClockDate(now + 4 * 86400000).toISOString();
  base.providerFlight.progress = progress.flightProgress('EnRoute', new ClockDate(now - 7 * 60000).toISOString(), base.providerFlight.departureAt, base.providerFlight.arrivalAt, new ClockDate(now - 6 * 60000));
  const h = cockpitHarness([base]);
  try {
    await tick(); h.host.render();
    assert.ok(h.reminders.at(-1)[0].provider); assert.equal(h.reminders.at(-1)[0].provider.status, 'EnRoute');
    h.visibility('hidden'); assert.equal([...h.jobs.values()].some(j => j.delay === 0), false);
    h.visibility('visible'); h.runTimer(0); assert.equal(h.refreshes.length, 1);
    h.online(false); assert.equal(h.refreshes[0].signal.aborted, true);
    h.refreshes[0].resolve({ trip: { ...base, providerFlight: undefined }, refreshAfterSeconds: 300 }); await tick();
    assert.ok(find(h.host.render(), 'CockpitFlightDetails'), 'A late cancelled result cannot replace the visible snapshot');
    h.online(true); h.runTimer(0); assert.equal(h.refreshes.length, 2);
    h.refreshes[1].reject({ status: 429 }); await tick();
    assert.match(text(h.host.render()), /Automatic updates stopped/);
    h.visibility('hidden'); h.visibility('visible'); assert.equal([...h.jobs.values()].some(j => j.delay === 0 || j.delay === 600000), false);
  } finally { h.host.dispose(); }
  const trial = cockpitHarness([managedTrip()]);
  try { await tick(); trial.host.render(); assert.equal(trial.refreshes.length, 0); assert.equal([...trial.jobs.values()].some(j => j.delay === 0 || j.delay === 600000), false); }
  finally { trial.host.dispose(); }
});

test('Native permission alone cannot move missing or malformed progress into reminders or automatic updates', async () => {
  for (const providerFlight of [{ ...flight(), nativeDisplayAllowed: true }, { ...ongoingFlight(), nativeDisplayAllowed: true, progress: { ...ongoingFlight().progress, freshUntil: '2099-01-01T00:00:00Z' } }]) {
    const h = cockpitHarness([managedTrip(providerFlight)]);
    try {
      await tick(); h.host.render();
      const reminder = h.reminders.at(-1)[0];
      assert.equal(reminder.departureAt, null); assert.equal(reminder.arrivalAt, null);
      assert.equal(reminder.originIata, null); assert.equal(reminder.destinationIata, null); assert.equal(reminder.provider, undefined);
      assert.equal([...h.jobs.values()].some(job => job.delay === 0 || job.delay === 300000), false);
    } finally { h.host.dispose(); }
  }
});

test('Cockpit keeps near-expiry provider fields out of native display until a refresh restores the retention buffer', async () => {
  for (const [minutes, allowed] of [[779, false], [781, true]]) {
    const base = managedTrip({ ...ongoingFlight(), nativeDisplayAllowed: true });
    base.flightLookupExpiresAt = new ClockDate(now + minutes * 60000).toISOString();
    const h = cockpitHarness([base]);
    try {
      await tick(); h.host.render();
      const reminder = h.reminders.at(-1)[0];
      assert.equal(Boolean(reminder.provider), allowed);
      assert.equal(reminder.departureAt, allowed ? base.providerFlight.departureAt : null);
      assert.ok(find(h.host.render(), 'CockpitFlightDetails'), 'Still-valid details remain available in the app');
      assert.ok([...h.jobs.values()].some(job => job.delay === 300000), 'Foreground refresh can restore the buffer without starting an unsafe native activity');
    } finally { h.host.dispose(); }
  }
});

const tickets = load('mobile/src/lib/ticketText.ts', { './dates': dates });
const ticketText = 'Flight: TK1985\nIST → LHR\nDeparture: 28 SEP 2026 22:00\nArrival: 29 SEP 2026 00:30\nPNR: USER123';
test('Ticket parser suggests explicit local dates and times; conflicting flights and ambiguous numeric dates stay blank', () => {
  const parsed = tickets.parseTicketText(ticketText);
  assert.equal(parsed.fields.flightNumber, 'TK1985'); assert.equal(parsed.fields.departureDate, '2026-09-28');
  assert.equal(parsed.fields.arrivalDate, '2026-09-29'); assert.equal(parsed.fields.departureTime, '22:00');
  assert.equal(parsed.fields.originIata, 'IST'); assert.equal(parsed.fields.flightPnr, 'USER123');
  const ambiguous = tickets.parseTicketText('Flight: TK1985\nFlight: PC651\nDeparture: 04/11/2026 12:00');
  assert.equal(ambiguous.fields.flightNumber, ''); assert.equal(ambiguous.fields.departureDate, '');
  assert.ok(ambiguous.ambiguous.includes('flightNumber'));
  assert.equal(tickets.parseTicketText('Uçuş: PC438\nKalkış: 4 Kasım 2026 15:40').fields.departureDate, '2026-11-04');
  assert.equal(tickets.parseTicketText('Uçuş: PC438\nKalkış: 04.11.2026 15:40').fields.departureDate, '2026-11-04');
  assert.equal(tickets.parseTicketText('Kalkış: 31.02.2026 15:40').fields.departureDate, '');
  assert.equal(tickets.parseTicketText('Kalkış: 04.11.2026\nKalkış: 05.11.2026').fields.departureDate, '');
});

const reservation = load('mobile/src/lib/reservationEmail.ts', {}, {TextDecoder,atob});
test('Email import isolates a single message body and ignores attachments, HTML, headers and tracking URLs', async()=>{
  const body = 'Zbor: RO264\r\nIST → OTP\r\nPlecare: 21 decembrie 2027 09:30\r\nSosire: 21 decembrie 2027 10:45\r\nCod de rezervare: TEST42';
  const source = ['From: TK9876@example.test', 'Date: 20 Jan 2026', 'Content-Type: multipart/mixed; boundary="a"', '',
    '--a', 'Content-Type: multipart/alternative; boundary=b', '', '--b', 'Content-Type: text/html', '', '<img src="https://example.test">Flight: PC555',
    '--b', 'Content-Type: text/plain; charset="utf-8"','Content-Transfer-Encoding: base64','',Buffer.from(body).toString('base64'),'--b--',
    '--a', 'Content-Type: text/plain', 'Content-Disposition: attachment; filename="other.txt"', '', 'Flight: TK123', '--a--'].join('\r\n');
  const text=await reservation.readReservationText(new File([source],'trip.eml'));
  assert.equal(text,body);
  const {fields}=tickets.parseTicketText(text);
  assert.equal(fields.flightNumber,'RO264');assert.equal(fields.flightPnr,'TEST42');
  assert.equal(fields.departureDate,'2027-12-21');assert.equal(fields.arrivalTime,'10:45');
  const qp='Content-Type: text/plain; charset=UTF-8\nContent-Transfer-Encoding: quoted-printable\n\nU=C3=A7u=C5=9F: TK=\n123';
  assert.equal(await reservation.readReservationText(new File([qp],'ticket.EML')),'Uçuş: TK123');
  for(const invalid of ['Content-Type: text/html\n\n<b>Flight: TK100</b>',source.replace('--a--',''),source.replace('attachment; filename="other.txt"','inline'),'Content-Type: text/plain\n\n'+'a'.repeat(24001)]){
    await assert.rejects(reservation.readReservationText(new File([invalid],'trip.eml')));
  }
  await assert.rejects(reservation.readReservationText({size:1048577,name:'trip.eml',arrayBuffer:()=>assert.fail()}),/Unsupported/);
});

test('Opted-in HTML extraction ignores document metadata, URLs and invisible content and keeps table rows separate', async()=>{
  const html = '<html><head><title>PC888</title><style>PNR: PRIVATE</style></head><body>'+
    '<script>Flight: BAD123</script><!-- TK666 --><div style="display: none">Uçuş: PC444</div>'+
    '<img src="https://example.test/SAW/DEL" alt="PC4321"><a href="https://example.test/PC22">https://example.test/PC222</a>'+
    '<table><tr><td>Uçuş:</td><td>TK123</td></tr><tr><td>IST&nbsp;&rarr;&nbsp;OTP</td></tr>'+
    '<tr><td>Kalkış</td><td>15 Mayıs 2027 09:00</td></tr><tr><td>Varış</td><td>15 Mayıs 2027 11:30</td></tr>'+
    '<tr><td>PNR</td><td>DEMO42</td></tr></table></body></html>';
  const eml = 'Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n'+Buffer.from(html).toString('base64');
  for (const file of [new File([eml],'trip.eml'), new File([html],'trip.html')]) {
    const text = await reservation.readReservationText(file,true);
    assert.doesNotMatch(text,/BAD|PRIVATE|PC|TK666|SAW|http|[<>]/);
    const {fields}=tickets.parseTicketText(text);
    assert.deepEqual({...fields},{flightNumber:'TK123',originIata:'IST',destinationIata:'OTP',departureDate:'2027-05-15',
      departureTime:'09:00',arrivalDate:'2027-05-15',arrivalTime:'11:30',flightPnr:'DEMO42'});
  }
  await assert.rejects(reservation.readReservationText(new File(['<script>Flight: TK888</script>'],'empty.html'),true));
  await assert.rejects(reservation.readReservationText(new File(['<p>Flight: TK100</p>'],'wrong.pdf'),true));
});

test('Ticket rows keep local AM/PM clocks distinct, ignoring unrelated issue dates and references', () => {
  const result=tickets.parseTicketText('Flight: TK123\nPNR: ABC-DEF\nBooking date: 2027-05-11\nDeparture: 12 May 2027 9:15 PM  Arrival: 13 May 2027 12:05 AM');
  assert.equal(result.fields.departureTime,'21:15');
  assert.equal(result.fields.arrivalTime,'00:05');
  assert.equal(result.fields.departureDate,'2027-05-12');
  assert.equal(result.fields.arrivalDate,'2027-05-13');
  assert.equal(result.fields.flightPnr,'ABC-DEF');
  assert.equal(result.fields.originIata,'');
  assert.equal(result.fields.destinationIata,'');
  assert.equal(tickets.parseTicketText('Departure: 12:10 p.m.\nArrival: 1:20 p.m.').fields.arrivalTime,'13:20');
  assert.equal(tickets.parseTicketText('Departure: 23:45 PM').fields.departureTime,'');
  assert.equal(tickets.parseTicketText('Flight: TK123\nTicket issued: 2027-05-11').fields.departureDate,'');
  assert.equal(tickets.parseTicketText('PNR:\nFlight: TK981').fields.flightPnr,'');
  assert.equal(tickets.parseTicketText('From:\nPNR: TK981').fields.originIata,'');
  assert.equal(tickets.parseTicketText('Departure: 09:00  Arrival: 13:45').fields.arrivalTime,'13:45');
});
test('Paired airport labels in one row are read together and connections are never shortened to a direct flight', () => {
  for (const row of ['From: IST  To: OTP','Nereden: IST | Nereye: OTP','Nga: IST Destinacioni: OTP','Origin: IST Destinație: OTP']) {
    const {fields}=tickets.parseTicketText(row);
    assert.equal(fields.originIata,'IST');
    assert.equal(fields.destinationIata,'OTP');
  }
  const {fields,ambiguous}=tickets.parseTicketText('IST → OTP → LHR');
  for (const key of ['originIata','destinationIata']) {
    assert.equal(fields[key],'');
    assert.ok(ambiguous.includes(key));
  }
});

const returnTicket = 'PNR: SAFE42\nFlight: TK1985\nIST → LHR\nDeparture: 15 May 2027 09:30\nArrival: 15 May 2027 11:20\nFlight: TK1986\nLHR → IST\nDeparture: 21 May 2027 09:30\nArrival: 21 May 2027 03:45 PM';
test('A round trip offers separate flights, keeping only reliable fields from each section', () => {
  const options=tickets.parseTicketItinerary(returnTicket,[7],true);
  assert.equal(options.length,2);
  const [outbound,inbound]=options;
  assert.deepEqual({...outbound.fields},{flightNumber:'TK1985',departureDate:'2027-05-15',departureTime:'09:30',arrivalDate:'2027-05-15',arrivalTime:'11:20',flightPnr:'SAFE42',originIata:'IST',destinationIata:'LHR'});
  assert.equal(inbound.fields.flightNumber,'TK1986');
  assert.equal(inbound.fields.departureDate,'');
  assert.ok(inbound.ambiguous.includes('departureDate'));
  assert.equal(inbound.fields.arrivalTime,'15:45');
  assert.equal(inbound.fields.originIata,'LHR');
  assert.equal(inbound.fields.destinationIata,'IST');
  assert.equal(inbound.fields.flightPnr,'SAFE42');
  const separate=tickets.parseTicketItinerary(returnTicket.replace('PNR: SAFE42','').replace('Flight: TK1986','PNR: FIRST2\nFlight: TK1986'));
  assert.equal(separate[0].fields.flightPnr,'FIRST2');
  assert.equal(separate[1].fields.flightPnr,'');
  assert.equal(tickets.parseTicketItinerary(returnTicket,[0],true)[1].fields.flightPnr,'');
  const confused=tickets.parseTicketItinerary(returnTicket.replace('SAFE42','C0DE42'),[],true);
  assert.ok(confused.every(leg=>leg.ambiguous.includes('flightPnr') && !leg.fields.flightPnr));
  for (const title of ['Uçuş No.', 'Flight Number', 'Fluturimi', 'Numărul zborului']) {
    const legs=tickets.parseTicketItinerary(returnTicket.replaceAll('Flight: ',title+'\r\n'));
    assert.equal(legs.length,2);
    assert.equal(legs[1].fields.flightNumber,'TK1986');
  }
  assert.equal(tickets.parseTicketItinerary('Flight: TK981\nFlight: PC281').length,1);
  const mixed=tickets.parseTicketText('Flight: TK981\nDeparture: 18 May 2027 09:00\nFlight: PC281\nArrival: 19 May 2027 19:00');
  assert.equal(mixed.fields.departureDate,'');
  assert.equal(mixed.fields.arrivalDate,'');
});

function ticketHarness(platform = 'web') {
  const host = hookHost(), reads = [], confirms = [];
  const bridge = { pickAndRead: options => { const wait = deferred(); reads.push({ options, ...wait }); return wait.promise; } };
  const component = load('mobile/src/components/CockpitTicketImport.tsx', {
    react: host.react, 'react/jsx-runtime': jsxRuntime, '../lib/capacitor': { isNativePlatform: () => platform !== 'web', plugin: () => bridge },
    '../lib/i18n': { useI18n: () => i18n.en }, '../lib/ticketText': tickets, '../lib/cockpitForm': cockpitForm,
    '../lib/reservationEmail': reservation,
    './DateTimeField': { DateTimeField: 'DateTimeField' }, './Sheet': { Sheet: 'Sheet' }, './Icon': { Icon: 'Icon' },
  });
  host.start(component.CockpitTicketImport, { onConfirm: value => { const wait = deferred(); confirms.push({ value, ...wait }); return wait.promise; } });
  button(host.render(), 'Fill from my ticket').props.onClick(); host.render();
  return { host, reads, confirms };
}
test('A flight choice is required before review and changing it never mixes edits or stale dates',async()=>{
  const h=ticketHarness('ios');
  try {
    button(h.host.render(),'Choose photo').props.onClick();
    h.reads[0].resolve({text:returnTicket});
    await tick();
    const select=code=>find(h.host.render(),'button',p=>text(p.children).includes(code)).props.onClick();
    assert.match(text(h.host.render()),/Choose the flight to import/);
    assert.doesNotMatch(text(h.host.render()),/SAFE42/);
    assert.equal(button(h.host.render(),'Confirm and use these details'),undefined);
    select('TK1985');
    find(h.host.render(),'input',p=>p.value==='SAFE42').props.onChange({target:{value:'EDIT42'}});
    button(h.host.render(),'Choose another flight').props.onClick();
    select('TK1986');
    assert.equal(h.confirms.length,0);
    button(h.host.render(),'Confirm and use these details').props.onClick();
    assert.deepEqual({...h.confirms[0].value},{flightNumber:'TK1986',originIata:'LHR',destinationIata:'IST',flightPnr:'SAFE42',departureDate:'2027-05-21',arrivalDate:'2027-05-21',departureTime:'09:30',arrivalTime:'15:45'});
    h.confirms[0].resolve(); await tick();
    button(h.host.render(),'Fill from my ticket').props.onClick();
    assert.doesNotMatch(text(h.host.render()),/TK1985|TK1986|SAFE42/);
    assert.ok(find(h.host.render(),'textarea'));
  } finally { h.host.dispose(); }
});

test('iOS PDF text with labels split over lines and HTML-only email both stop at editable review',async()=>{
  const h=ticketHarness('ios');
  try {
    button(h.host.render(),'Choose PDF or file').props.onClick();
    h.reads[0].resolve({text:'Flight: TK1985\nFrom\nIST\nTo\nLHR\nDeparture\n2027-04-28 13:15\nPNR\nTEST42'});
    await tick();
    for (const code of ['IST','LHR','TK1985','TEST42']) assert.ok(find(h.host.render(),'input',p=>p.value===code));
    assert.ok(find(h.host.render(),'DateTimeField',p=>p.value==='2027-04-28'));
    button(h.host.render(),'Read another ticket').props.onClick();
    const email = new File(['Content-Type: text/html\n\n<p>Flight: PC123</p><p>SAW &rarr; OTP</p>'],'ticket.eml');
    find(h.host.render(),'input',p=>p.type==='file').props.onChange({currentTarget:{files:[email]}});
    await tick();
    assert.ok(find(h.host.render(),'input',p=>p.value==='PC123'));
    assert.equal(find(h.host.render(),'input',p=>p.value==='TEST42'),undefined);
    assert.equal(h.confirms.length,0);
  } finally {h.host.dispose();}
});

test('Vision flags only fields that depend on uncertain lines and does not turn the PNR or arrival into a flight', () => {
  const { fields, ambiguous } = tickets.parseTicketText(
    'Uçuş\nPC 3663\nSAW\n→\nOTP\nKalkış\n27 Kasım 2027 09:30\nVarış: 27 Kasım 2027 10:00\nPNR: TK1234', [4, 6, 8]);
  assert.equal(fields.flightNumber, 'PC3663');
  assert.equal(fields.arrivalTime, '10:00');
  assert.equal(fields.arrivalDate, '2027-11-27');
  for (const key of ['originIata', 'destinationIata', 'departureDate', 'departureTime', 'flightPnr']) {
    assert.equal(fields[key], '');
    assert.ok(ambiguous.includes(key), key);
  }
  const clean = tickets.parseTicketText('SAW\n→\nOTP\nArrival: 27 Nov 2027\nPNR: TK1234');
  assert.equal(clean.fields.originIata, 'SAW');
  assert.equal(clean.fields.destinationIata, 'OTP');
  assert.equal(clean.fields.flightNumber, '');
  assert.equal(clean.fields.departureDate, '');
  assert.equal(clean.fields.arrivalDate, '2027-11-27');
  assert.deepEqual([...tickets.parseTicketText('Departure: 03/04/2027').ambiguous], ['departureDate']);
  assert.equal(tickets.parseTicketText('Flight: TK234\nFlight: PC234', [1]).fields.flightNumber, '');
  assert.equal(tickets.parseTicketText('Flight: TK234\nFlight: TK234', [1]).fields.flightNumber, 'TK234');
});

test('Selected image flags editable blanks and waits for explicit confirmation without sending OCR text or weak values', async () => {
  const h = ticketHarness('ios');
  try {
    button(h.host.render(), 'Choose photo').props.onClick();
    h.reads[0].resolve({text: 'Flight: TK123\nFrom\nIST\nTo\nLHR\nDeparture: 04/05/2027\nPNR: PRIVATE', uncertainLines: [0,4,6]});
    await tick();
    const view = h.host.render();
    assert.match(text(view), /Flight number · Check/);
    assert.match(text(view), /Arrival code · 3 letters on ticket · Check/);
    assert.match(text(view), /PNR · Check/);
    assert.ok(find(view,'DateTimeField',p=>p.label==='Departure date · Check' && !p.value));
    assert.equal(h.confirms.length,0);
    assert.equal(find(view,'input',p=>p.value==='PRIVATE'), undefined);
    find(view,'input',p=>p.maxLength===8).props.onChange({target:{value:'tk321'}});
    assert.doesNotMatch(text(h.host.render()),/Flight number · Check/);
    button(h.host.render(), 'Confirm and use these details').props.onClick();
    assert.equal(h.confirms.length,1);
    assert.deepEqual({...h.confirms[0].value}, {...tickets.EMPTY_TICKET, originIata:'IST',flightNumber:'TK321'});
    h.confirms[0].resolve(); await tick();
  } finally { h.host.dispose(); }
});

test('Scanned labels with ambiguous codes stay editable without rewriting supplied references or guessing IATA', () => {
  const sample = 'Flight: PC3663\nFrom: SAVU\nTo: OTP\nDeparture: 27 Nov 2027 09:30\nArrivaı: 27 Nov 2027 10:30\nPNR: DEM042';
  const {fields, ambiguous} = tickets.parseTicketText(sample, [], true);
  assert.equal(fields.arrivalTime,'10:30');
  assert.equal(fields.destinationIata,'OTP');
  assert.equal(fields.originIata,'');
  assert.equal(fields.flightPnr,'');
  assert.ok(ambiguous.includes('originIata'));
  assert.ok(ambiguous.includes('flightPnr'));
  assert.equal(tickets.parseTicketText(sample).fields.flightPnr,'DEM042');
  assert.equal(tickets.parseTicketText('PNR: QA764X', [], true).fields.flightPnr,'QA764X');
});

test('Reading a chosen file clears the file field, shows review only and discards late results after close',async()=>{
  const h=ticketHarness();
  try {
    const field=find(h.host.render(),'input',p=>p.type==='file');
    const el={files:[new File([ticketText],'bilet.txt')],value:'private.txt'};
    field.props.onChange({currentTarget:el});await tick();
    assert.equal(el.value,''); assert.ok(find(h.host.render(),'input',p=>p.value==='TK1985')); assert.equal(h.confirms.length,0);
    find(h.host.render(),'Sheet').props.onClose();
    button(h.host.render(),'Fill from my ticket').props.onClick();
    const wait=deferred(), bytes=new TextEncoder().encode(ticketText);
    find(h.host.render(),'input',p=>p.type==='file').props.onChange({currentTarget:{files:[{name:'ticket.txt',size:bytes.length,arrayBuffer:()=>wait.promise}]}});
    find(h.host.render(),'Sheet').props.onClose();wait.resolve(bytes.buffer);await tick();
    button(h.host.render(),'Fill from my ticket').props.onClick();
    assert.equal(find(h.host.render(),'textarea').props.value,'');assert.equal(h.confirms.length,0);
  } finally {h.host.dispose();}
});
test('Ticket text stays temporary and requires editable explicit confirmation, with duplicate confirmation blocked', async () => {
  const h = ticketHarness();
  try {
    assert.equal(button(h.host.render(), 'Choose photo'), undefined);
    find(h.host.render(), 'textarea').props.onChange({ target: { value: ticketText } });
    button(h.host.render(), 'Review details').props.onClick(); let view = h.host.render();
    assert.equal(h.confirms.length, 0); assert.equal(find(view, 'textarea'), undefined);
    find(view, 'input', p => p.value === 'USER123').props.onChange({ target: { value: 'FIXEDPNR' } });
    view = h.host.render(); const confirm = button(view, 'Confirm and use these details');
    confirm.props.onClick(); confirm.props.onClick(); assert.equal(h.confirms.length, 1);
    assert.equal(h.confirms[0].value.flightPnr, 'FIXEDPNR'); assert.equal(Object.hasOwn(h.confirms[0].value, 'text'), false);
    h.confirms[0].resolve(); await tick(); view = h.host.render();
    assert.equal(find(view, 'Sheet').props.open, false); assert.equal(find(view, 'textarea').props.value, '');
  } finally { h.host.dispose(); }
});

for (const platform of ['ios', 'android']) test(`${platform} ticket picker uses the selected source and ignores cancellation or a result after closing`, async () => {
  const h = ticketHarness(platform);
  try {
    button(h.host.render(), 'Choose photo').props.onClick(); assert.equal(h.reads[0].options.source, 'photos');
    h.reads[0].resolve({ cancelled: true, text: '' }); await tick();
    assert.equal(button(h.host.render(), 'Confirm and use these details'), undefined);
    button(h.host.render(), 'Choose PDF or file').props.onClick(); assert.equal(h.reads[1].options.source, 'files');
    find(h.host.render(), 'Sheet').props.onClose();
    h.reads[1].resolve({ text: ticketText }); await tick();
    assert.equal(find(h.host.render(), 'Sheet').props.open, false); assert.equal(h.confirms.length, 0);
    assert.equal(button(h.host.render(), 'Confirm and use these details'), undefined);
  } finally { h.host.dispose(); }
});

test('Confirmed ticket fields fill the manual flow once and leave only missing details visible', async () => {
  const h = cockpitHarness();
  try {
    await h.open(); await find(h.host.render(), 'CockpitTicketImport').props.onConfirm(tickets.parseTicketText(ticketText).fields);
    const view = h.host.render();
    assert.equal(lookup(view).props.flightNumber, 'TK1985'); assert.equal(lookup(view).props.compact, true);
    assert.match(text(view), /Imported from your ticket/); assert.equal(find(view, 'AirportField'), undefined);
    assert.equal(dateField(view, 'Departure · airport local time'), undefined);
    assert.ok(dateField(view, 'When does your trip end?'));
    assert.equal(find(view, 'CockpitFlightDetails'), undefined, 'Ticket data is personal input, not provider verification');
  } finally { h.host.dispose(); }
});

test('Reading a second ticket discards old route fields if its airport cannot be verified', async () => {
  const h = cockpitHarness();
  try {
    await h.open();
    await find(h.host.render(), 'CockpitTicketImport').props.onConfirm(tickets.parseTicketText(ticketText).fields);
    await find(h.host.render(), 'CockpitTicketImport').props.onConfirm({ ...tickets.EMPTY_TICKET, flightNumber: 'PC438', originIata: 'ZZZ' });
    const view = h.host.render();
    assert.equal(lookup(view).props.flightNumber, 'PC438');
    const airports = nodes(view).filter(n => n.type === 'AirportField');
    assert.equal(airports.length, 2); assert.ok(airports.every(node => node.props.value === null));
    assert.match(text(view), /airport could not be verified/);
    assert.equal(dateField(view, 'Departure · airport local time').props.value, '');
  } finally { h.host.dispose(); }
});

test('Request cancellation aborts web transport and discards a native bridge result without another request', async () => {
  for (const native of [false, true]) {
    const calls = [], wait = deferred();
    const api = load('mobile/src/lib/api.ts', {
      './capacitor': { isNativePlatform: () => native, plugin: () => ({ request: options => { calls.push(options); return wait.promise; } }) },
      './config': { config: { apiBaseUrl: 'https://example.test' } }, './i18n': { localeFromStorage: () => 'en' },
    }, { DOMException, window: { setTimeout, clearTimeout }, fetch: (url, options) => { calls.push(options); options.signal.addEventListener('abort', () => wait.reject(new DOMException('Cancelled', 'AbortError'))); return wait.promise; } });
    const controller = new AbortController();
    const pending = api.requestJson('/flight', { signal: controller.signal });
    assert.equal(calls.length, 1); controller.abort();
    if (native) wait.resolve({ status: 200, data: { privateFlight: true } });
    else assert.equal(calls[0].signal.aborted, true);
    await assert.rejects(pending, error => error.code === 'aborted');
    await assert.rejects(api.requestJson('/flight', { signal: controller.signal }), error => error.code === 'aborted');
    assert.equal(calls.length, 1);
  }
});


test('An event opens a prefilled no-flight form and is saved atomically with its trip; duplicate taps cannot duplicate it', async () => {
  const h = cockpitHarness();
  const event = { id: 'event-one', title: 'Istanbul festival', city: 'Istanbul', countryCode: 'TR', status: 'scheduled', startsAt: '2026-10-20T17:00:00Z', localDate: '2026-10-20', timeZone: 'Europe/Istanbul', timePrecision: 'exact', venue: 'Park', sourceUrl: 'https://example.com/event', ticketUrl: null };
  let handled = 0;
  try {
    await tick();
    let view = h.host.render({ eventIntent: { ownerId: 'test-user-a', event }, onEventHandled: () => handled++ });
    assert.ok(tripForm(view));
    assert.equal(find(view, 'CountryPicker').props.value, 'TUR');
    assert.equal(dateField(view, 'Start').props.value, '2026-10-20');
    assert.equal(dateField(view, 'When does your trip end?').props.value, '2026-10-20');
    assert.ok(text(view).includes('This event will be saved with your trip.'));
    const submit = tripForm(view).props.onSubmit;
    const first = submit({ preventDefault() {} }); submit({ preventDefault() {} });
    assert.equal(h.creates.length, 1);
    const payload = h.creates[0].payload;
    assert.equal(payload.destinationCity, 'Istanbul');
    assert.equal(payload.checklistItems.filter(item => item.kind === 'event').length, 1);
    assert.equal(payload.checklistItems.at(-1).eventId, event.id);
    h.creates[0].resolve({ ...payload, id: 'created', userId: 'test-user-a', status: 'upcoming' });
    await first;
    assert.equal(handled, 1); assert.equal(tripForm(h.host.render()), undefined);
  } finally { h.host.dispose(); }
});

test('Event handoff rejects another account and preserves event and form on a failed save', async () => {
  const h = cockpitHarness();
  const event = { id: 'event-two', title: 'Festival', city: 'Istanbul', countryCode: 'TR', status: 'scheduled', startsAt: '2026-10-20T17:00:00Z', localDate: '2026-10-20', sourceUrl: 'https://example.com/event' };
  let handled = 0;
  try {
    await tick();
    assert.equal(tripForm(h.host.render({ eventIntent: { ownerId: 'other', event } })), undefined);
    let view = h.host.render({ eventIntent: { ownerId: 'test-user-a', event }, onEventHandled: () => handled++ });
    const saving = tripForm(view).props.onSubmit({ preventDefault() {} });
    h.creates[0].reject(new Error('offline')); await saving;
    view = h.host.render(); assert.ok(tripForm(view)); assert.ok(text(view).includes('Festival')); assert.equal(handled, 0);
    dateField(view, 'When does your trip end?').props.onChange('2026-10-19');
    await tripForm(h.host.render()).props.onSubmit({ preventDefault() {} });
    assert.equal(h.creates.length, 1);
  } finally { h.host.dispose(); }
});

test('Event transport changes retain edited trip dates and destination while discarding flight data, and cannot alter a pending create', async () => {
  const h = cockpitHarness();
  const event = { id: 'event-mode', title: 'Festival', city: 'Istanbul', countryCode: 'TR', status: 'scheduled', startsAt: '2026-10-20T17:00:00Z', localDate: '2026-10-20', sourceUrl: 'https://example.com/event' };
  let handled = 0;
  try {
    await tick();
    let view = h.host.render({ eventIntent: { ownerId: 'test-user-a', event }, onEventHandled: () => handled++ });
    dateField(view, 'Start').props.onChange('2026-10-19');
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-10-21');
    button(h.host.render(), 'Flight').props.onClick(); view = h.host.render();
    assert.equal(lookup(view).props.date, '2026-10-19');
    assert.equal(lookup(view).props.flightNumber, '');
    lookup(view).props.onQueryChange('TK1985', '2026-10-19');
    button(h.host.render(), 'No flight').props.onClick(); view = h.host.render();
    assert.equal(find(view, 'CountryPicker').props.value, 'TUR');
    assert.ok(find(view, 'input', props => props.value === 'Istanbul'));
    assert.equal(dateField(view, 'Start').props.value, '2026-10-19');
    assert.equal(dateField(view, 'When does your trip end?').props.value, '2026-10-21');
    const remove = button(view, 'Remove event'), mode = button(view, 'Flight');
    const saving = tripForm(view).props.onSubmit({ preventDefault() {} });
    remove.props.onClick(); mode.props.onClick();
    assert.equal(handled, 0, 'An old event handler cannot remove an event already being saved');
    view = h.host.render(); assert.equal(button(view, 'Remove event').props.disabled, true); assert.equal(button(view, 'Flight').props.disabled, true);
    assert.equal(h.creates[0].payload.flightNumber, '');
    assert.equal(h.creates[0].payload.checklistItems.at(-1).eventId, 'event-mode');
    h.creates[0].reject(new Error('offline')); await saving;
    view = h.host.render(); assert.equal(button(view, 'Remove event').props.disabled, false);
    button(view, 'Remove event').props.onClick(); assert.equal(handled, 1);
  } finally { h.host.dispose(); }
});

test('Event trip creation persists the same destination-local date used by its form across UTC midnight', async () => {
  const h = cockpitHarness();
  const event = { id: 'midnight-event', title: 'Midnight Istanbul festival', city: 'Istanbul', countryCode: 'TR', status: 'scheduled', startsAt: '2026-10-19T22:30:00Z', timeZone: 'Europe/Istanbul', timePrecision: 'exact', sourceUrl: 'https://example.com/event' };
  try {
    await tick();
    const view = h.host.render({ eventIntent: { ownerId: 'test-user-a', event } });
    assert.equal(dateField(view, 'Start').props.value, '2026-10-20');
    assert.equal(dateField(view, 'When does your trip end?').props.value, '2026-10-20');
    const saving = tripForm(view).props.onSubmit({ preventDefault() {} });
    assert.equal(h.creates.length, 1);
    const payload = h.creates[0].payload, attached = payload.checklistItems.find(item => item.eventId === event.id);
    assert.equal(attached.eventLocalDate, '2026-10-20');
    assert.equal(attached.eventTimeZone, 'Europe/Istanbul');
    assert.equal(attached.eventStartsAt, event.startsAt);
    h.creates[0].resolve({ ...payload, id: 'midnight-trip', userId: 'test-user-a', status: 'upcoming' });
    await saving;
  } finally { h.host.dispose(); }
});

test('Manual flight arrival opens on the selected departure day and changing flight dates removes stale arrival limits', async () => {
  const h = cockpitHarness();
  try {
    await h.open();
    lookup(h.host.render()).props.onQueryChange('PC3663', '2026-11-27');
    lookup(h.host.render()).props.onManual();
    let view = h.host.render();
    assert.equal(dateField(view, 'Scheduled arrival date').props.value, '2026-11-27');
    dateField(view, 'Scheduled arrival date').props.onChange('2026-11-28');
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-11-29');
    lookup(h.host.render()).props.onExpand();
    lookup(h.host.render()).props.onQueryChange('PC3663', '2026-12-03');
    lookup(h.host.render()).props.onManual();
    view = h.host.render();
    const arrival = dateField(view, 'Scheduled arrival date');
    assert.equal(arrival.props.value, '2026-12-03');
    assert.equal(arrival.props.min, '2026-12-02');
    assert.ok(arrival.props.max >= arrival.props.min);
    assert.equal(dateField(view, 'When does your trip end?').props.value, '');
    arrival.props.onChange('2026-12-04');
    assert.equal(dateField(h.host.render(), 'Scheduled arrival date').props.value, '2026-12-04');
    assert.equal(h.creates.length, 0, 'Picking dates never submits a real trip');
  } finally { h.host.dispose(); }
});

test('Compact flight summary shows a readable selected-language date instead of an ISO string', () => {
  const h = lookupHarness();
  try {
    const view = h.host.render({ date: '2026-11-27', compact: true });
    assert.match(text(view), /27 November 2026/);
    assert.doesNotMatch(text(view), /2026-11-27/);
    h.language('tr');
    assert.match(text(h.host.render()), /27 Kasım 2026/);
  } finally { h.host.dispose(); }
});

function tripSwitch(h, index) {
  const group = find(h.host.render(), 'div', props => props.className?.includes('cockpit-trip-selector'));
  nodes(group).filter(node => node.type === 'button')[index].props.onClick();
  return h.host.render();
}

test('The add form and selector precede delayed programme content and a save notice belongs only to the new trip', async () => {
  const h = cockpitHarness([managedTrip()]);
  try {
    const view = await h.open(), order = nodes(view);
    const selector = find(view, 'div', props => props.className?.includes('cockpit-trip-selector'));
    assert.ok(order.indexOf(tripForm(view)) < order.indexOf(selector));
    assert.ok(order.indexOf(selector) < order.indexOf(find(view, 'CockpitJourneySection')));
    lookup(view).props.onSelect(flight());
    dateField(h.host.render(), 'When does your trip end?').props.onChange('2026-09-30');
    const work = tripForm(h.host.render()).props.onSubmit({ preventDefault() {} });
    h.creates[0].resolve({ ...h.creates[0].payload, id: 'new-trip', userId: 'test-user-a', status: 'upcoming' });
    await work;
    const saved = h.host.render();
    assert.match(text(saved), /Your trip was saved/);
    assert.equal(h.notices.length, 0, 'Do not obscure the new selection with a second floating message');
    const buttons = nodes(find(saved, 'div', p => p.className?.includes('cockpit-trip-selector'))).filter(node => node.type === 'button');
    const other = buttons.findIndex(node => !node.props['aria-pressed']);
    assert.notEqual(other, -1);
    assert.doesNotMatch(text(tripSwitch(h, other)), /Your trip was saved/);
    assert.doesNotMatch(text(tripSwitch(h, 1 - other)), /Your trip was saved/);
  } finally { h.host.dispose(); }
});

test('Checklist drafts stay with the chosen trip even when another save resolves with the same typed text', async () => {
  const a = managedTrip(), b = { ...a, id: 'other-trip' }, h = cockpitHarness([a,b]);
  try {
    await tick();
    const draft = () => find(h.host.render(), 'input', p => p['aria-label'] === 'New checklist item');
    const category = () => find(h.host.render(), 'select', p => p['aria-label'] === 'Checklist category');
    draft().props.onChange({ target: { value: 'Same reminder' } });
    category().props.onChange({ target: { value: 'documents' } });
    find(h.host.render(), 'form', p => p.className === 'cockpit-checklist-form').props.onSubmit({ preventDefault() {} });
    tripSwitch(h, 1);
    assert.equal(draft().props.value, '');
    assert.equal(category().props.value, 'other');
    draft().props.onChange({ target: { value: 'Same reminder' } });
    category().props.onChange({ target: { value: 'health' } });
    h.updates[0].resolve({ ...a, checklistItems: h.updates[0].payload.checklistItems }); await tick();
    assert.equal(draft().props.value, 'Same reminder');
    assert.equal(category().props.value, 'health');
    tripSwitch(h, 0);
    assert.equal(draft().props.value, '');
    assert.equal(category().props.value, 'documents');
    tripSwitch(h, 1);
    assert.equal(draft().props.value, 'Same reminder');
    assert.equal(h.updates.length, 1);
    assert.equal(h.updates[0].tripId, a.id);
  } finally { h.host.dispose(); }
});

test('Replacing a destination with a cityless airport never submits the old city under the new country',async()=>{
  const h=cockpitHarness();
  try{
    lookup(await h.open()).props.onManual();
    lookup(h.host.render()).props.onQueryChange('EX123','2026-10-04');
    const airport=label=>find(h.host.render(),'AirportField',p=>p.label===label).props;
    airport('Departure airport').onChange(flight().origin);
    airport('Arrival airport').onChange(flight().destination);
    airport('Arrival airport').onChange(null);
    airport('Arrival airport').onChange({iata:'CDG',name:'Example Airport',city:'',country:'France',countryCode:'FR',timeZone:'Europe/Paris'});
    for(const [field,value] of [['Departure · airport local time','09:00'],['Scheduled arrival date','2026-10-04'],['Arrival · airport local time','13:00'],['When does your trip end?','2026-10-06']]){
      dateField(h.host.render(),field).props.onChange(value);
    }
    const saving=tripForm(h.host.render()).props.onSubmit({preventDefault(){}});
    assert.equal(h.creates.length,1);
    const {payload,resolve}=h.creates[0];
    resolve({...payload,id:'cityless-example',status:'upcoming',updatedAt:new ClockDate().toISOString()});
    await saving;
    assert.equal(payload.destinationIata,'CDG');
    assert.equal(payload.destinationCode,'FR');
    assert.equal(payload.destinationCity,'');
  }finally{h.host.dispose();}
});
test('Typing a booking code leaves the open unknown-airport time zone list stable',async()=>{
  const h=cockpitHarness();
  try{
    lookup(await h.open()).props.onManual();
    find(h.host.render(),'AirportField',p=>p.label==='Departure airport').props.onChange({...flight().origin,iata:'ZZZ',timeZone:'invalid'});
    const option=()=>find(h.host.render(),'option',p=>p.value==='Asia/Tokyo');
    const first=option();
    assert.ok(first);
    find(h.host.render(),'input',p=>p.placeholder==='ABC123').props.onChange({target:{value:'DEMO12'}});
    assert.equal(option(),first);
  }finally{h.host.dispose();}
});
test('A WebView without Intl.supportedValuesOf can open trips and begin a manual flight',async()=>{
  const limited=Object.create(Intl,{supportedValuesOf:{value:undefined}});
  const h=cockpitHarness([], '', [], undefined, i18n.en, limited);
  try{
    lookup(await h.open()).props.onManual();
    assert.equal(lookup(h.host.render()).props.manual,true);
  }finally{h.host.dispose();}
});
test('Submitting a flight with an invalid date exposes that field without creating the old trip',async()=>{
  const h=cockpitHarness();
  try{
    lookup(await h.open()).props.onSelect(flight());
    dateField(h.host.render(),'When does your trip end?').props.onChange('2026-09-30');
    let focused=false;
    const currentTarget={querySelector:selector=>selector.includes('aria-invalid')?{focus(){focused=true;},scrollIntoView(){}}:null};
    const saving=tripForm(h.host.render()).props.onSubmit({preventDefault(){},currentTarget});
    assert.equal(h.creates.length,0);
    await saving;
    assert.equal(focused,true);
  }finally{h.host.dispose();}
});
test('Typing a booking reference does not recompute airport wall times but a changed time still does', async () => {
  const h = cockpitHarness();
  try {
    lookup(await h.open()).props.onSelect(flight());h.host.render();
    const before = h.timeCalls.length;
    for (const value of ['T','TK','TK1','TK19','TK198','TK1985']) {
      find(h.host.render(), 'input', p => p.placeholder === 'ABC123').props.onChange({target:{value}});
    }
    h.host.render();
    assert.equal(h.timeCalls.length - before, 0);
    button(h.host.render(), "I'll enter my ticket details manually").props.onClick();
    const manual = h.host.render();
    assert.equal(lookup(manual).props.manual, true);
    const count = h.timeCalls.length;
    dateField(manual,'Departure · airport local time').props.onChange('12:15');
    h.host.render();
    assert.equal(h.timeCalls.length, count + 1);
  } finally { h.host.dispose(); }
});

test('Trip titles follow the current language and country sorting translates each option once without mutating trip data', async () => {
  const calls = [];
  const locale = { ...i18n.en, countryName: (code, fallback) => {
    calls.push(code);
    return code === 'FRA' ? 'France' : fallback;
  }};
  const trip = { ...managedTrip(), id:'trip-lyon', flightLookupManaged:false, providerFlight:null,
    destinationCity:'Lyon', destinationCountry:'Fransa', destinationCode:'FR' };
  const h = cockpitHarness([trip], '', [], undefined, locale);
  try {
    await tick();
    const screen = h.host.render();
    assert.equal(calls.length, countryData.COUNTRY_LIST.length);
    assert.equal(new Set(calls).size, countryData.COUNTRY_LIST.length);
    assert.ok(button(screen,'Lyon, France'));
    assert.ok(find(screen,'h2', p => text(p.children) === 'Lyon, France'));
    assert.equal(trip.destinationCountry, 'Fransa');
    assert.equal(h.updates.length, 0);
  } finally { h.host.dispose(); }
});

test('A trip-specific packing suggestion requires a tap, preserves saved items and never duplicates', async()=>{
  const base={...managedTrip(),startDate:'2026-10-01',endDate:'2026-10-09'};
  const h=cockpitHarness([base]);
  try {
    await tick();const view=h.host.render();
    assert.equal(h.updates.length,0);
    button(view,'Plan a laundry stop').props.onClick();
    const next=h.updates[0].payload.checklistItems;
    assert.equal(next.length,base.checklistItems.length+1);
    assert.equal(next[0].id,'pack');
    assert.equal(next.at(-1).completed,false);
    h.updates[0].resolve({...base,checklistItems:next});await tick();
    const fresh=h.host.render();
    assert.equal((text(fresh).match(/Plan a laundry stop/g)||[]).length,1);
    assert.equal(h.updates.length,1);
  } finally { h.host.dispose(); }
});
