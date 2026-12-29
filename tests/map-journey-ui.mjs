import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import postcss from 'postcss';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
const clone = value => JSON.parse(JSON.stringify(value));
const jsx = (type, props, key) => ({ type, props, key });
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...[tree.props?.children].flat(Infinity).flatMap(nodes)] : [];
const text = tree => Array.isArray(tree) ? tree.map(text).join('') : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : tree?.props ? text(tree.props.children) : '';
const find = (tree, type, predicate = () => true) => nodes(tree).find(node => node.type === type && predicate(node.props));
const button = (tree, name) => find(tree, 'button', props => text(props.children).trim() === name || props['aria-label'] === name);
const field = (tree, name, type = 'input') => {
  const label = find(tree, 'label', props => props.children === name || typeof props.children?.[0] === 'string' && props.children[0] === name);
  assert.ok(label, `Missing field label: ${name}`);
  return label.props.htmlFor ? find(tree, type, props => props.id === label.props.htmlFor) : find(label, type);
};
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const quotaValue=(changes={})=>{const reset=new Date();reset.setUTCHours(24,0,0,0);return {limit:3,used:0,remaining:3,pending:false,resetAt:reset.toISOString(),timeZone:'UTC',...changes};};

function load(path, imports = {}, environment = {}) {
  const source = ts.transpileModule(readFileSync(path, 'utf8'), { fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const fixtureModule = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, {
    Error, Date, Intl, URL, AbortController, setTimeout, clearTimeout, requestAnimationFrame: fn => fn(), window:{addEventListener(){},removeEventListener(){}}, ...environment,
  })(name => {
    if (Object.hasOwn(imports, name)) return imports[name];
    if (name === './RouteAllowance') return load('mobile/src/components/RouteAllowance.tsx', { 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, '../lib/i18n': imports['../lib/i18n'], './Icon': { Icon: 'Icon' } });
    if (name === '../lib/routeAllowance') return load('mobile/src/lib/routeAllowance.ts');
    const localeModule=realLocaleModule(name);if(localeModule)return localeModule;
    if (name.endsWith('.css')) return {};
    throw Error(`Missing fixture import: ${name}`);
  }, fixtureModule, fixtureModule.exports);
  return fixtureModule.exports;
}
const placeData = load('lib/travel-assistant/places.ts');
const areas = load('mobile/src/lib/travelAreas.ts');
const searchText = load('mobile/src/lib/searchText.ts');
let nextId = 0;
const model = load('mobile/src/lib/mapJourney.ts', {
  '../../../lib/travel-assistant/places': placeData, './id': { createId: () => `fixture-${++nextId}` },
});
const client = load('mobile/src/lib/mapJourneyClient.ts', {
  './journeyMapRequest': { usesOpenJourneyMap: () => false },
  './api': { requestJson() { throw Error('Unexpected real request in UI fixture'); } },
  './travelAreas': areas, './searchText': searchText, '../../../lib/travel-assistant/places': placeData,
});
const planClient = load('mobile/src/lib/journeyPlanClient.ts', {
  './journeyMapRequest': { usesOpenJourneyMap: () => false },
  './api': { requestJson() { throw Error('Unexpected real plan request in UI fixture'); } },
  '../../../lib/travel-assistant/places': placeData, './mapJourney': model,
});
const place = (id, name, category = 'museum', extra = {}) => ({
  id: `node/${id}`, name, category, latitude: 41.9 + id / 100_000, longitude: 12.5 + id / 100_000,
  description: null, hours: null, website: null, free: null, accessible: null, representedCountry: null,
  sourceUrl: `https://www.openstreetmap.org/node/${id}`, fetchedAt: new Date().toISOString(),
  group: category === 'hospital' ? 'essentials' : category === 'cafe' ? 'food' : category === 'boutique' ? 'shopping' : 'culture', ...extra,
});
function journey() {
  let plan = model.createMapJourney({ city: 'Roma', center: { latitude: 41.9, longitude: 12.5 }, dayCount: 2, interests: ['culture', 'food'] });
  plan = model.addJourneyStop(plan, place(1, 'Museum A'), 1);
  plan = model.addJourneyStop(plan, place(2, 'Museum B'), 1);
  return model.addJourneyStop(plan, place(3, 'Museum C'), 2);
}
const response = places => ({ places, center: { latitude: 41.9, longitude: 12.5 }, radius: 2500, limited: false, stale: false, fetchedAt: new Date().toISOString(), attribution: 'OpenStreetMap' });
const route = (stops, seconds = 300) => ({ profile: 'foot-walking', geometry: { type: 'LineString', coordinates: stops.map(p => [p.longitude, p.latitude]) }, legs: stops.slice(1).map(() => ({ distanceMeters: 400, durationSeconds: seconds })), distanceMeters: 400 * (stops.length - 1), durationSeconds: seconds * (stops.length - 1), fetchedAt: new Date().toISOString(), sourceUrl: 'https://openrouteservice.org/', attribution: 'OpenRouteService' });
const generated = request => ({
  destination: request.destination, dayCount: request.dayCount, startDate: request.startDate || null, firstDayStartTime: request.firstDayStartTime || null,
  preferences: Object.fromEntries(['party', 'budget', 'pace', 'walking', 'interests', 'notes'].map(key => [key, request[key]])),
  locale: request.locale, summary: `A personal itinerary for ${request.destination.name}.`,
  generatedBy: 'ai', fetchedAt: new Date().toISOString(), attribution: 'Apple Maps', limitations: ['Check visiting hours before travelling.'],
  days: Array.from({ length: request.dayCount }, (_, index) => ({ day: index + 1, theme: `Explore ${request.destination.name}: day ${index + 1}`, explanation: 'Nearby places with time for a break.',
    stops: [0, 1].map(number => ({ place: place(1000 + index * 2 + number, `${request.destination.name} place ${index * 2 + number + 1}`, number ? 'cafe' : 'museum', { latitude: request.destination.latitude + number / 10000, longitude: request.destination.longitude + index / 10000 }), reason: number ? 'A local food break.' : 'Start with a cultural stop.', durationMinutes: number ? 45 : 75 })),
  })),
});

function fixture(options = {}) {
  let active, dirty = false, effects = [], root, props, output, frames = [];
  const fibers = new Map();
  const changed = (a, b) => !a || !b || a.length !== b.length || b.some((value, i) => !Object.is(value, a[i]));
  const react = {
    useState(initial) { const fiber = active, i = fiber.cursor++; if (!fiber.slots[i]) { if(options.strict&&typeof initial==='function')initial(); fiber.slots[i] = { value: typeof initial === 'function' ? initial() : initial }; } return [fiber.slots[i].value, next => { const value = typeof next === 'function' ? next(fiber.slots[i].value) : next; if (!Object.is(value, fiber.slots[i].value)) { fiber.slots[i].value = value; dirty = true; } }]; },
    useRef(initial) { const i = active.cursor++; if (!active.slots[i]) active.slots[i] = { current: initial }; return active.slots[i]; },
    useMemo(fn, dependencies) { const i = active.cursor++; if (!active.slots[i] || changed(active.slots[i].dependencies, dependencies)) active.slots[i] = { value: fn(), dependencies }; return active.slots[i].value; },
    useEffect(fn, dependencies) { const fiber = active, i = fiber.cursor++, old = fiber.slots[i]; if (!old || changed(old.dependencies, dependencies)) { fiber.slots[i] = { ...old, dependencies }; effects.push(() => { old?.cleanup?.(); fiber.slots[i].cleanup = fn(); if(options.strict&&!old){fiber.slots[i].cleanup?.();fiber.slots[i].cleanup=fn();} }); } },
  };
  react.useLayoutEffect = react.useEffect;
  const calls = { draftClears: [], discovery: [], gps: 0, saved: [], synced: [], notices: [], route: [], generation: [], photos: [], placeSaves: [], quota:[], signIn:0 };
  let locale = options.locale || 'en';
  let savedItems = options.savedItems || [];
  const localStorageData = options.storage || new Map();
  const localStorage = { getItem:key=>localStorageData.get(key)??null, setItem:(key,value)=>localStorageData.set(key,value), removeItem:key=>localStorageData.delete(key) };
  const draftLib = load('mobile/src/lib/journeySurveyDraft.ts', {}, {window:{localStorage}});
  const stepCounts = load('mobile/src/lib/localStepCounts.ts', {}, {window:{localStorage}});
  const suggestions = load('mobile/src/lib/journeyAreaSuggestions.ts', {'./mapJourneyClient':client, './searchText':searchText, './travelAreas':areas});
  const survey = load('mobile/src/components/JourneySetupSurvey.tsx', {
    '../lib/localStepCounts': stepCounts,
    '../lib/surveyKeyboard': {observeSurveyKeyboard:()=>()=>{}},
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, './Icon': { Icon: 'Icon' },
    './WelcomeArtwork': {WelcomeArtwork:'WelcomeArtwork'}, '../lib/journeySurveyDraft':draftLib, '../lib/journeyAreaSuggestions':suggestions,
    '../lib/onboardingPreferences': {readWelcomePreferences:()=>({interests:options.welcomeInterests || ['Kültür','Yeme-içme']})},
    '../lib/i18n': { useI18n: () => ({ locale, copy: (tr, en, sq) => locale === 'tr' ? tr : locale === 'sq' ? sq : en }) },
    '../lib/mapJourneyClient': { ...client, searchJourneyArea: options.search || (async query => client.knownJourneyArea(query) ? [client.knownJourneyArea(query)] : []) },
  }, {queueMicrotask});
  const dayStrip = load('mobile/src/components/useJourneyDayStrip.ts', { react });
  const Main = load('mobile/src/components/MapJourneyPlanner.tsx', {
    './useJourneyDayStrip': dayStrip,
    '../lib/homeWalking':load('mobile/src/lib/homeWalking.ts'),
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    '../lib/activeTripContext': { useActiveTripContext: () => options.activeTrip || null },
    '../lib/i18n': { useI18n: () => ({ locale, copy: (tr, en, sq) => locale === 'tr' ? tr : locale === 'sq' ? sq : en }) },
    '../lib/localeFormatting':{formatAppDate:(date,locale,options)=>new Intl.DateTimeFormat(locale,options).format(date)},
    './Icon': { Icon: 'Icon' }, './JourneyMap': { JourneyMap: 'JourneyMap' }, './JourneySetupSurvey': survey,
    './RouteTranslation': { RouteTranslation: ({text}) => text },
    '../lib/journeyMapRequest': {usesOpenJourneyMap:()=>!!options.android},
    '../lib/journeyProgress':{resumeJourneyDay:options.resumeJourneyDay||(()=>1)},
    './JourneyTour':load('mobile/src/components/JourneyTour.tsx',{
      './TourExtras':{TourExtras:'TourExtras'},
      './useJourneyDayStrip': dayStrip,
      './JourneyAdapt':{__esModule:true,default:'JourneyAdapt'},'./JourneyRecap':{__esModule:true,default:'JourneyRecap'},
      './JourneyCompany':{JourneyCompany:'JourneyCompany'},'./JourneyLandmarkCard':{JourneyLandmarkCard:'JourneyLandmarkCard'},
      './journeyLandmarks':{landmarkById:()=>undefined},'../lib/journeyStamps':{recordJourneyStamp(){}},
      '../lib/useJourneyParty':{useJourneyParty:()=>({})},
      '../lib/useTourSignals':{useTourSignals:()=>({}),useTourVoice:()=>({cancel(){},speak(){}})},
      react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
      './Icon':{Icon:'Icon'},'./JourneyMap':{JourneyMap:'JourneyMap'},'./JourneyPlacePhoto':{JourneyPlacePhoto:'JourneyPlacePhoto'},
      '../lib/native':{openExternal:async()=>true},'../lib/mapJourney':model,'../../../lib/travel-assistant/places':placeData,'../lib/capacitor':{isNativePlatform:()=>!!options.android},
      '../lib/i18n':{useI18n:()=>({locale,copy:(tr,en,sq)=>locale==='tr'?tr:locale==='sq'?sq:en})},
      '../lib/journeyTour':{useTourPlayback:()=>({running:false,visible:true}),useTourLocation:()=>({}),useWalkToStop:()=>({})},
    },{navigator:{}}),
    './JourneyLiveGuide': {JourneyLiveGuide:props=>jsx('JourneyLiveGuide',{...props,children:props.tour&&jsx(props.tour.view,{...props.tour.props,guide:options.tourGuide?.(props)??{
      progress:{completedStopIds:[]},active:false,preparing:false,start:props.beforeStart,
    }})})},
    './JourneyPlacePhoto': {JourneyPlacePhoto:'JourneyPlacePhoto'},
    './SocialPlaceImport': {SocialPlaceImport:'SocialPlaceImport'},
    '../lib/journeyPhotoClient': {journeyPhotoKey:place=>JSON.stringify([place.id,place.name,place.latitude,place.longitude,place.sourceUrl]),loadJourneyPhotos:(...args)=>{calls.photos.push(args);return options.photos?options.photos(...args):Promise.resolve(new Map());}},
    '../lib/journeyPlanClient': { ...planClient, hasPendingJourneyPlan:()=>!!options.recovery,hasJourneyPlanRecovery:async (...args)=>typeof options.recovery==='function'?options.recovery(...args):!!options.recovery,
      loadJourneyPlanQuota:(...args)=>{calls.quota.push(args);if(options.quota)return options.quota(...args);const reset=new Date();reset.setUTCHours(24,0,0,0);return {then(fn){fn({limit:3,used:0,remaining:3,pending:false,resetAt:reset.toISOString(),timeZone:'UTC'});return {catch(){}};}};},
      generateJourneyPlan: (...args) => { calls.generation.push(args); return options.generate ? options.generate(...args) : Promise.resolve(generated(args[0])); } },
    '../../../lib/travel-assistant/places': placeData, '../lib/travelAreas': areas,
    '../lib/travelAssistant': { locateForTravel: () => { calls.gps++; return options.gps ? options.gps() : Promise.reject(Error('denied')); }, directionsUrl: value => `https://maps.example/${value}` },
    '../lib/native': { openExternal: async () => true },
    '../lib/savedPlaces': { readSavedPlaces: () => ({ items: options.bookmarks || [], dayIds: [], error: null }), subscribeSavedPlaces: () => () => {}, saveTravelPlace(...args) {calls.placeSaves.push(args);} },
    '../lib/routeSync': { syncSavedRoutes: async (...args) => { calls.synced.push(args); return options.sync ? options.sync(...args) : undefined; } },
    '../lib/mapJourneyStorage': {
      readMapJourneys: () => ({ items: savedItems, error: null }),
      saveMapJourney: (...args) => { calls.saved.push(args); const result = options.save ? options.save(...args) : { journey: args[0], status: args[1] ? 'queued' : 'device' }; savedItems = [result.journey]; return result; },
    },
    '../lib/mapJourney': model, '../lib/id': {createId:()=>`fixture-copy-${++nextId}`},
    '../lib/journeySurveyDraft':{...draftLib,clearJourneySurveyDraft:(...args)=>{calls.draftClears.push(args);return draftLib.clearJourneySurveyDraft(...args);}},
    '../lib/mapJourneyClient': {
      ...client,
      searchJourneyArea: options.search || (async query => client.knownJourneyArea(query) ? [client.knownJourneyArea(query)] : []),
      discoverJourneyPlaces: (...args) => { calls.discovery.push(args); return options.discover ? options.discover(...args) : Promise.resolve(response([place(11, 'Real museum')])); },
      loadWalkingRoute: (...args) => { calls.route.push(args); return options.route ? options.route(...args) : Promise.reject(Object.assign(Error('Unavailable'), { code: 'routing_unavailable' })); },
    },
  }, options.panelEnvironment).MapJourneyPlanner;
  root = Main; props = { ownerId: Object.hasOwn(options,'ownerId')?options.ownerId:'fixture-owner', accessToken: Object.hasOwn(options,'token')?options.token:'fixture-token', initialCity: options.initialCity ?? 'Roma', initialArea:options.initialArea, initialJourney: options.initialJourney, initialDay:options.initialDay,initialDayRequestId:options.initialDayRequestId,tripId:options.tripId,onUpdateTrip: options.updateTrip,onOpenAccount:()=>calls.signIn++, onNotice: value => calls.notices.push(value) };
  function resolve(node, path, visited) {
    if (Array.isArray(node)) return node.map((child, index) => resolve(child, `${path}/${child?.key ?? index}`, visited));
    if (!node || typeof node !== 'object') return node;
    if (typeof node.type === 'function') {
      const key = `${path}:${node.type.name}:${node.key ?? ''}`;
      visited.add(key);
      let fiber = fibers.get(key);
      if (!fiber) { fiber = { slots: [], cursor: 0 }; fibers.set(key, fiber); }
      fiber.cursor = 0; active = fiber;
      return resolve(node.type(node.props), `${key}/render`, visited);
    }
    if (node.props?.ref && !node.props.ref.current) node.props.ref.current = { focus() {}, closest: () => options.sheet || null, scrollTop: 0, scrollIntoView() {}, clientHeight: 800, getBoundingClientRect(){return {top:0,left:0,right:390,bottom:800,width:390,height:800};}, querySelector(){return null;}, querySelectorAll(){return [];} };
    return { ...node, props: { ...node.props, children: resolve(node.props?.children, `${path}/children`, visited) } };
  }
  const app = {
    calls, stepCounts,
    render(next) {
      props = { ...props, ...next };
      frames = [];
      for (let pass = 0; pass < 20; pass++) {
        dirty = false; effects = [];
        const visited = new Set();
        output = resolve(jsx(root, props), 'root', visited);
        frames.push(output);
        for (const [key, fiber] of fibers) if (!visited.has(key)) { fiber.slots.forEach(slot => slot?.cleanup?.()); fibers.delete(key); }
        effects.forEach(fn => fn());
        if (!dirty) return output;
      }
      throw Error('Unstable journey editor render');
    },
    get tree() { return output; },
    get frames() { return frames; },
    get map() { return find(output, 'JourneyMap')?.props; },
    click(name) { const found = button(output, name); assert.ok(found, `Missing button: ${name}`); assert.equal(Boolean(found.props.disabled), false, `Disabled button: ${name}`); if(found.props.type === 'submit') find(output, 'form').props.onSubmit({preventDefault(){}}); else found.props.onClick(); return this.render(); },
    submit() { find(output, 'form').props.onSubmit({preventDefault(){}}); return this.render(); },
    choice(name,value) { const found=find(output,'input',props=>props.name===name&&props.value===value);assert.ok(found,`Missing choice ${name}: ${value}`);found.props.onChange();return this.render(); },
    interest(value) { const found=find(output,'input',props=>props.type==='checkbox'&&props.value===value);assert.ok(found);found.props.onChange();return this.render(); },
    input(name, value, type = 'input') { const found = field(output, name, type); assert.ok(found, `Missing ${type}: ${name}`); found.props.onChange({ target: { value, checked: value } }); return this.render(); },
    locale(value) { locale = value; return this.render(); },
    dispose() { fibers.forEach(fiber => fiber.slots.forEach(slot => slot?.cleanup?.())); },
  };
  app.render();
  return app;
}

test('Only an accepted close of an unfinished survey counts as a planner exit',async()=>{
  const sheet=new EventTarget(), app=fixture({sheet,strict:true});
  const close=()=>sheet.dispatchEvent(new Event('sheet:before-close',{cancelable:true}));
  const exits=()=>clone(app.stepCounts.readStepCounts().planner.map(row=>row.exit));
  try{
    app.stepCounts.setStepCountsEnabled(true);
    app.submit();app.submit();app.click('Back');
    sheet.addEventListener('sheet:before-close',event=>event.preventDefault(),{once:true});
    assert.equal(close(),false);
    await tick();
    assert.deepEqual(exits(),[0,0,0,0]);
    assert.equal(close(),true);
  }finally{app.dispose();}
  await tick();
  assert.deepEqual(exits(),[0,1,0,0]);
});

test('Generating an itinerary and closing the resulting map never count as survey exits',async()=>{
  const sheet=new EventTarget(), app=fixture({sheet});
  try{
    app.stepCounts.setStepCountsEnabled(true);
    app.submit();app.submit();app.submit();app.submit();
    await tick();app.render();
    assert.ok(find(app.tree,'JourneyLiveGuide'));
    sheet.dispatchEvent(new Event('sheet:before-close',{cancelable:true}));
    await tick();
    assert.equal(app.stepCounts.readStepCounts().planner.some(row=>row.exit),false);
  }finally{app.dispose();}
});

test('A saved manual itinerary resumes the active day unless an explicit deep link selects another day',()=>{
  const plan=journey();
  const resumeJourneyDay=(owner,item)=>{
    assert.equal(owner,'fixture-owner');
    assert.equal(item.id,plan.id);
    return 2;
  };
  const resumed=fixture({initialJourney:plan,resumeJourneyDay});
  try{
    assert.equal(resumed.map.activeDay,2);
    assert.equal(find(resumed.tree,'JourneyLiveGuide').props.day,2);
  }finally{resumed.dispose();}
  const explicit=fixture({initialJourney:plan,initialDay:1,resumeJourneyDay});
  try{assert.equal(explicit.map.activeDay,1);}finally{explicit.dispose();}
});

test('An unchanged manual guide can resume offline without rewriting its saved route or queuing another sync',async()=>{
  const plan=journey();
  const app=fixture({initialJourney:plan,savedItems:[plan],save:()=>{throw Error('Offline write denied');}});
  try{
    assert.equal(await find(app.tree,'JourneyLiveGuide').props.beforeStart(),true);
    assert.equal(app.calls.saved.length,0);
    assert.equal(app.calls.synced.length,0);
  }finally{app.dispose();}
});

test('Selecting stops replaces the list, resets detail scroll and reuses the same map and photo batch', async () => {
  const app = fixture({initialJourney:journey(),photos:async()=>new Map()});
  try {
    await tick(); app.render();
    const {stops,routes}=app.map;
    const scroll=()=>find(app.tree,'div',props=>props.className==='mj-panel-scroll').props.ref.current;
    const list=()=>find(app.tree,'div',props=>props.className==='mj-day-list');
    const detail=()=>find(app.tree,'article',props=>props.className==='mj-place-detail');
    const originalCalls=app.calls.photos.length;
    assert.ok(originalCalls>0);
    assert.ok(list());
    scroll().scrollTop=188;
    for(const stop of stops.filter(s=>s.day===1)){
      app.map.onSelectPlace(stop); app.render();
      assert.equal(app.map.selectedPlaceId,stop.id);
      assert.equal(app.map.searchEnabled,false);
      assert.equal(button(app.tree,'Search this area'),undefined);
      assert.equal(list(),undefined);
      assert.equal(scroll().scrollTop,0);
      assert.equal(text(find(detail(),'h3')),stop.name);
      assert.ok(button(detail(),'Directions') && button(detail(),'Save'));
      assert.equal(nodes(detail()).filter(n=>n.type==='details'&&n.props.className==='mj-place-options').length,2);
      assert.equal(app.map.stops,stops);
      assert.equal(app.map.routes,routes);
      scroll().scrollTop=340;
    }
    app.click('Close place details');
    assert.equal(scroll().scrollTop,188);
    assert.equal(detail(),undefined);
    assert.ok(list() && button(app.tree,'Search this area'));
    assert.equal(app.calls.photos.length,originalCalls);
    assert.equal(app.calls.discovery.length,0);
  } finally { app.dispose(); }
});

test('Back from a stop opened in Overview restores the exact edit action and leaves the outer sheet open', () => {
  const sheet = new EventTarget(), app = fixture({ initialJourney: journey(), sheet });
  try {
    app.click('Overview');
    const panel = find(app.tree, 'div', p => p.className === 'mj-panel-scroll').props.ref.current;
    const opener = { getBoundingClientRect: () => ({ top: 145 }) };
    let focused;
    const edit = { focus: options => { focused = options; } };
    const row = { dataset: { journeyPlace: 'node/3' }, closest: () => ({ querySelector: () => edit }) };
    panel.querySelectorAll = selector => selector === '[data-journey-place]' ? [row] : [];
    panel.scrollTop = 730;
    const third = nodes(app.tree).filter(n => n.props?.className === 'mj-stop-actions')[2];
    button(third, 'Edit / move to another day').props.onClick({ currentTarget: opener });
    app.render();
    assert.equal(app.map.activeDay, 2);
    assert.equal(app.map.selectedPlaceId, 'node/3');
    assert.equal(sheet.dispatchEvent(new Event('sheet:before-close', { cancelable: true })), false);
    app.render();
    assert.equal(app.map.selectedPlaceId, null);
    assert.equal(app.map.activeDay, null);
    assert.equal(panel.scrollTop, 730);
    assert.equal(focused.preventScroll, true);
    assert.equal(sheet.dispatchEvent(new Event('sheet:before-close', { cancelable: true })), true);
    assert.equal(app.calls.saved.length, 0);
  } finally { app.dispose(); }
});

test('Switching between itinerary and discovery remembers each position for the current day only', () => {
  const app = fixture({ initialJourney: journey() });
  try {
    const panel = find(app.tree, 'div', p => p.className === 'mj-panel-scroll').props.ref.current;
    panel.scrollTop = 480;
    app.click('Discover places');
    panel.scrollTop = 122;
    app.click('My itinerary');
    assert.equal(panel.scrollTop, 480);
    app.click('Discover places');
    assert.equal(panel.scrollTop, 122);
    app.click('Day 2');
    panel.scrollTop = 0;
    app.click('My itinerary');
    assert.equal(panel.scrollTop, 0);
    assert.equal(app.map.activeDay, 2);
    assert.equal(app.calls.discovery.length, 0);
  } finally { app.dispose(); }
});

test('A late keyboard resize reveals the active stop field without resetting manual scrolling or the map', () => {
  const observers = new Map(), document = { activeElement: null };
  class ResizeObserver {
    constructor(callback) { this.callback = callback; }
    observe(node) { observers.set(node, this); }
    disconnect() { for (const [node, owner] of observers) if (owner === this) observers.delete(node); }
  }
  const app = fixture({ initialJourney: journey(), panelEnvironment: { ResizeObserver, document } });
  try {
    const stops = app.map.stops;
    app.map.onSelectPlace(stops[0]); app.render();
    const panel = find(app.tree, 'div', p => p.className === 'mj-panel-scroll').props.ref.current;
    const field = { matches: selector => selector.includes('.mj-stop-editor input'),
      getBoundingClientRect: () => ({ top: 340 - panel.scrollTop, bottom: 380 - panel.scrollTop, height: 40 }) };
    panel.contains = el => el === field;
    panel.getBoundingClientRect = () => ({ top: 80, bottom: 240, height: 160 });
    const observer = observers.get(panel);
    document.activeElement = field;
    observer.callback();
    assert.equal(panel.scrollTop, 200);
    panel.scrollTop = 195;
    observer.callback();
    assert.equal(panel.scrollTop, 195);
    document.activeElement = null;
    panel.scrollTop = 0;
    observer.callback();
    assert.equal(panel.scrollTop, 0);
    assert.equal(app.map.stops, stops);
    app.click('Close place details');
    assert.equal(observers.has(panel), false);
  } finally { app.dispose(); }
});

test('Map and day list share selected place identity, and moving the selected stop follows its new day', async () => {
  const app = fixture({ initialJourney: journey() });
  try {
    assert.equal(app.map.activeDay, 1);
    app.click('Overview');
    assert.equal(app.map.activeDay, null);
    app.map.onSelectPlace(app.map.stops.find(stop => stop.name === 'Museum C'));
    app.render();
    assert.equal(app.map.activeDay, 2);
    assert.equal(app.map.selectedPlaceId, 'node/3');
    app.input('Move to another day', '1', 'select');
    assert.equal(app.map.activeDay, 1);
    assert.equal(app.map.stops.find(stop => stop.id === 'node/3').day, 1);
    app.click('Undo last change');
    assert.equal(app.map.stops.find(stop => stop.id === 'node/3').day, 2);
    assert.equal(app.map.selectedPlaceId, null);
    app.click('Day 2');
    assert.equal(app.map.activeDay, 2);
  } finally { app.dispose(); }
});

test('A live-guide link opens the exact initial day and repeat explicit requests select that day without replacing open edits',()=>{
  const plan=journey(),app=fixture({initialJourney:plan,initialDay:2,initialDayRequestId:1,tripId:'trip-a'});
  try{
    assert.equal(app.map.activeDay,2);let guide=find(app.tree,'JourneyLiveGuide');assert.equal(guide.props.day,2);assert.equal(guide.props.tripId,'trip-a');assert.equal(guide.props.journey.id,plan.id);
    const picker=find(app.tree,'select',props=>props['aria-label']==='Choose day');picker.props.onChange({target:{value:'1'}});app.render();assert.equal(app.map.activeDay,1);
    app.render({initialDay:2,initialDayRequestId:2});assert.equal(app.map.activeDay,2);guide=find(app.tree,'JourneyLiveGuide');assert.equal(guide.props.journey.id,plan.id);assert.equal(app.calls.saved.length,0);assert.equal(app.calls.generation.length,0);
  }finally{app.dispose();}
});
test('The map guide saves its exact durable journey before start and refuses failed or reidentified saves',async()=>{
  const plan=journey(),app=fixture({initialJourney:plan,initialDay:2});
  try{const allowed=await find(app.tree,'JourneyLiveGuide').props.beforeStart();assert.equal(allowed,true);assert.equal(app.calls.saved.length,1);assert.equal(app.calls.saved[0][0].id,plan.id);assert.equal(app.calls.saved[0][1],'fixture-owner');assert.equal(app.calls.generation.length,0);assert.equal(app.calls.gps,0);}finally{app.dispose();}
  const failed=fixture({initialJourney:plan,save:()=>{throw Error('storage blocked');}});
  try{assert.equal(await find(failed.tree,'JourneyLiveGuide').props.beforeStart(),false);failed.render();assert.match(text(failed.tree),/Plan could not save/);}finally{failed.dispose();}
  const renamed=fixture({initialJourney:plan,save:next=>({journey:{...next,id:'reidentified-plan'},status:'queued'})});
  try{assert.equal(await find(renamed.tree,'JourneyLiveGuide').props.beforeStart(),false);renamed.render();assert.equal(find(renamed.tree,'JourneyLiveGuide').props.journey.id,'reidentified-plan');assert.match(text(renamed.tree),/Tap Start again/);}finally{renamed.dispose();}
});
test('A pending pre-start save cannot authorize a guide after its owner editor unmounts',async()=>{
  const wait=deferred(),app=fixture({initialJourney:journey(),sync:()=>wait.promise});
  try{const saving=find(app.tree,'JourneyLiveGuide').props.beforeStart();app.render({ownerId:'different-owner'});wait.resolve();assert.equal(await saving,false);}finally{app.dispose();}
});
test('An explicit new area never inherits another city memory or stored survey, while reopening the same area restores its exact draft',async()=>{
  const storage=new Map(),tokyo=client.knownJourneyArea('Tokyo'),paris=client.knownJourneyArea('Paris');
  const app=fixture({storage,initialCity:'Tokyo',initialArea:tokyo});let originalId;
  try{
    app.submit();app.submit();app.submit();app.input('Anything else you would like?','Tokyo draft for this precise area','textarea');app.click('Create my AI itinerary');await tick();app.render();
    originalId=find(app.tree,'JourneyLiveGuide').props.journey.id;assert.equal(app.map.center.latitude,tokyo.latitude);
    app.render({initialCity:'Paris',initialArea:paris});assert.equal(app.map,undefined);assert.match(text(app.tree),/Where would you like to go/);assert.doesNotMatch(text(app.tree),/Tokyo draft|Return to my open plan/);
    app.submit();app.submit();app.submit();assert.equal(field(app.tree,'Anything else you would like?','textarea').props.value,'','The old city notes are not prefilled into the new area');
    app.render({initialCity:'Tokyo',initialArea:tokyo});assert.equal(field(app.tree,'Anything else you would like?','textarea').props.value,'Tokyo draft for this precise area');
    app.click('Return to my open plan · Tokyo');assert.equal(find(app.tree,'JourneyLiveGuide').props.journey.id,originalId);assert.equal(app.calls.generation.length,1,'Reopening its draft never generates again');
  }finally{app.dispose();}
  const freshOther=fixture({storage,initialCity:'Paris',initialArea:paris});try{assert.doesNotMatch(text(freshOther.tree),/Tokyo draft|Return to my open plan/);assert.equal(field(freshOther.tree,'Anything else you would like?','textarea').props.value,'');}finally{freshOther.dispose();}
  const freshSame=fixture({storage,initialCity:'Tokyo',initialArea:tokyo});try{assert.equal(field(freshSame.tree,'Anything else you would like?','textarea').props.value,'Tokyo draft for this precise area');assert.equal(freshSame.calls.generation.length,0);}finally{freshSame.dispose();}
});

test('Optional venue photos enrich the active map and cards without delaying editing, changing the plan or marking it dirty', async () => {
  const waiting = deferred(), original = journey();
  const app = fixture({ initialJourney: original, photos: () => waiting.promise });
  const metadata = {imageUrl:'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Museum.jpg/640px-Museum.jpg',imageSourceUrl:'https://commons.wikimedia.org/wiki/File:Museum.jpg',imageAttribution:'Photographer',imageLicenseLabel:'CC BY-SA 4.0',imageLicenseUrl:'https://creativecommons.org/licenses/by-sa/4.0/'};
  const photoKey = p=>JSON.stringify([p.id,p.name,p.latitude,p.longitude,p.sourceUrl]);
  try {
    assert.ok(app.map, 'Map is already usable while photo lookup is unfinished');
    assert.deepEqual(clone(app.calls.photos[0][0].map(p=>p.id)), ['node/1','node/2']);
    assert.doesNotMatch(text(app.tree), /Unsaved changes/);
    waiting.resolve(new Map([[photoKey(original.stops[0].place),metadata]]));await tick();app.render();
    assert.equal(app.map.stops.find(p=>p.id==='node/1').imageUrl,metadata.imageUrl);
    assert.equal(find(app.tree,'JourneyPlacePhoto',p=>p.compact&&p.place.id==='node/1').props.place.imageAttribution,'Photographer');
    assert.doesNotMatch(text(app.tree), /Unsaved changes/);assert.equal(original.stops[0].place.imageUrl,undefined);
    app.click('Save');await tick();app.render();
    assert.deepEqual(clone(app.calls.saved[0][0].stops),clone(original.stops));
  } finally {app.dispose();}
});

test('An abandoned photo response cannot populate a different account or reopen a departed map', async () => {
  const waiting = deferred(), original = journey();const app=fixture({initialJourney:original,ownerId:'photo-owner-a',photos:()=>waiting.promise});
  try {
    app.render({ownerId:'photo-owner-b',initialJourney:undefined});assert.equal(app.map,undefined);
    const p=original.stops[0].place;
    waiting.resolve(new Map([[JSON.stringify([p.id,p.name,p.latitude,p.longitude,p.sourceUrl]),{imageUrl:'old-owner-photo'}]]));await tick();app.render();
    assert.equal(app.map,undefined);assert.equal(app.calls.saved.length,0);
  } finally {app.dispose();}
});

test('Saving or adding a photo-enriched discovered place keeps the original provider snapshot compatible with stored trips', async()=>{
  const metadata={imageUrl:'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Museum.jpg/960px-Museum.jpg',imageSourceUrl:'https://commons.wikimedia.org/wiki/File:Museum.jpg',imageAttribution:'Photographer',imageLicenseLabel:'CC BY-SA 4.0',imageLicenseUrl:'https://creativecommons.org/licenses/by-sa/4.0/'};
  const app=fixture({initialJourney:journey(),photos:async requested=>new Map(requested.map(p=>[JSON.stringify([p.id,p.name,p.latitude,p.longitude,p.sourceUrl]),metadata]))});
  try {
    app.click('＋ Add a place');await tick();app.render();app.map.onSelectPlace(app.map.discoveredPlaces[0]);app.render();await tick();app.render();
    const detail=find(app.tree,'article',p=>p.className==='mj-place-detail');assert.equal(find(detail,'JourneyPlacePhoto').props.place.imageUrl,metadata.imageUrl);
    button(detail,'Save').props.onClick();app.render();assert.equal(app.calls.placeSaves[0][0].imageUrl,undefined);
    app.click('Add to my plan');app.click('Save');await tick();app.render();
    const added=app.calls.saved[0][0].stops.find(stop=>stop.place.id==='node/11');assert.ok(added);assert.equal(added.place.imageUrl,undefined);
  }finally{app.dispose();}
});

test('A socially shared place only opens the existing review step. Adding and saving still require separate actions', async()=>{
  const app=fixture({initialJourney:journey()});
  try {
    app.click('Discover places');
    const candidate=place(110,'Trevi Fountain');
    find(app.tree,'SocialPlaceImport').props.onPick(candidate);
    app.render();
    assert.equal(app.map.selectedPlaceId,candidate.id);
    assert.equal(app.map.stops.some(stop=>stop.id===candidate.id),false);
    assert.equal(app.calls.saved.length,0);
    assert.equal(app.calls.placeSaves.length,0);
    assert.equal(app.calls.gps,0);
    assert.ok(button(app.tree,'Add to my plan'));
    app.click('Add to my plan');
    assert.equal(app.calls.saved.length,0);
    app.click('Save');await tick();app.render();
    const added=app.calls.saved[0][0].stops.filter(stop=>stop.place.id===candidate.id);
    assert.equal(added.length,1);
    assert.equal(added[0].note,'');
    assert.equal(added[0].place.sourceUrl,candidate.sourceUrl);
  }finally{app.dispose();}
});

test('Opening the planner asks for a destination without requesting GPS or providers, and all survey preferences reach actual generation', async () => {
  const app = fixture({ ownerId:'traveller-a',token:'fixture-token' });
  try {
    assert.match(text(app.tree), /Where would you like to go/);
    assert.equal(app.map,undefined);assert.equal(app.calls.gps,0);assert.equal(app.calls.generation.length,0);assert.equal(app.calls.discovery.length,0);
    app.click('Tokyo');app.submit();
    app.input('How many days?','2');app.click('Specific dates');app.input('Start date','2027-04-15');app.input('Start exploring at','14:30');app.submit();
    app.choice('jsv-party','family');app.choice('jsv-budget','economical');app.choice('jsv-pace','relaxed');app.choice('jsv-walking','light');app.submit();
    app.interest('nature');app.input('Anything else you would like?','Quiet mornings and a sunset view.','textarea');
    app.click('Create my AI itinerary');await tick();app.render();
    assert.equal(app.calls.generation.length,1);
    assert.deepEqual(app.calls.draftClears,[],'Keep exact survey input for recovery before the user saves');
    const [request,token]=app.calls.generation[0];
    assert.deepEqual(clone(request),{destination:clone(client.knownJourneyArea('Tokyo')),dayCount:2,startDate:'2027-04-15',firstDayStartTime:'14:30',party:'family',budget:'economical',pace:'relaxed',walking:'light',interests:['culture','food','nature'],notes:'Quiet mornings and a sunset view.',locale:'en'});
    assert.equal(token,'fixture-token');assert.equal(app.map.center.latitude,35.68);assert.equal(app.map.stops.length,4);
    assert.equal(app.map.tour.mode,'ready');assert.ok(button(app.tree,'Start route'));
    assert.doesNotMatch(text(app.tree),/Search this area|PLANNED FOR YOU/);
    app.click('Edit itinerary');
    assert.match(text(app.tree),/Explore Tokyo: day 1|Nearby places with time for a break/);
    assert.equal(app.calls.saved.length,0,'Generation is a draft until Save is explicitly chosen');
    app.click('Save');await tick();app.render();
    assert.equal(app.calls.saved[0][0].planning.preferences.walking,'light');
    assert.equal(app.calls.saved[0][0].firstDayStartTime,'14:30');
    assert.equal(app.calls.saved[0][0].stops[0].note,'Start with a cultural stop.');
  }finally{app.dispose();}
});

async function completedDayFixture(){
  const calls={completed:[],restarts:0};
  const app=fixture({tourGuide:({journey,day})=>{
    const stops=journey.stops.filter(s=>s.day===day);
    const next=stops.find(s=>!calls.completed.includes(s.id));
    return {
      active:!!next,nextId:next?.id,progress:{completedStopIds:calls.completed.slice()},
      complete:()=>calls.completed.push(next.id),start:()=>{calls.restarts++;},
    };
  }});
  app.click('Tokyo');app.submit();app.input('How many days?','1');app.submit();app.submit();
  app.click('Create my AI itinerary');await tick();app.render();
  return {app,calls};
}

test('The tour grip opens the itinerary only for a tap, keyboard activation or a deliberate upward swipe',async()=>{
  const {app}=await completedDayFixture();
  try {
    const grip=find(app.tree,'button',p=>p.className==='jt-handle').props;
    let captures=0;
    const start={pointerId:2,isPrimary:true,button:0,clientX:100,clientY:400,currentTarget:{setPointerCapture(){captures++;}}};
    for(const [dx,dy] of [[0,45],[82,-2],[95,-44],[0,-16]]) {
      grip.onPointerDown(start);
      grip.onPointerUp({...start,clientX:start.clientX+dx,clientY:start.clientY+dy});
      grip.onClick({detail:1});app.render();
      assert.ok(app.map.tour,'the synthetic click after a swipe cannot open Edit');
    }
    grip.onPointerDown({...start,button:2});
    grip.onPointerDown({...start,isPrimary:false});
    assert.equal(captures,4,'secondary contacts do not take over the grip');
    grip.onPointerDown(start);
    grip.onPointerUp({...start,pointerId:4,clientY:170});app.render();
    assert.ok(app.map.tour,'another finger cannot release the original pointer');
    grip.onLostPointerCapture(start);
    grip.onPointerUp({...start,clientY:120});app.render();
    assert.ok(app.map.tour,'interrupted gestures cannot trigger a stale edit');
    grip.onClick({detail:0});app.render();
    assert.ok(button(app.tree,'Expand or collapse itinerary panel'));
  }finally{app.dispose();}
});

test('A second tap at the same point cannot check off the next stop or restart a just-finished day',async()=>{
  const {app,calls}=await completedDayFixture();
  try{
    const press=(timeStamp,clientX=145,detail=1)=>{
      find(app.tree,'button',p=>p.className==='jt-primary').props.onClick({timeStamp,clientX,clientY:448,detail});
      app.render();
    };
    press(1200);press(1330,147);
    assert.equal(calls.completed.length,1);
    press(1650);
    assert.equal(calls.completed.length,2);
    assert.ok(button(app.tree,'Restart'));
    press(1780,143);
    assert.equal(calls.restarts,0);
    press(1800,145,0);
    assert.equal(calls.restarts,1,'Keyboard activation stays immediate');
    press(2100);
    assert.equal(calls.restarts,2,'Intentional restart stays available');
  }finally{app.dispose();}
});

test('The recap opens at the top and Back restores the completed-day panel position and keyboard target',async()=>{
  const {app}=await completedDayFixture();
  try{
    app.click('Complete stop');app.click('Complete stop');
    const panel=find(app.tree,'section',p=>p.className.includes('jt-panel')).props.ref.current;
    let focus='',position;
    const content={scrollTop:41,querySelector:()=>({focus:()=>{focus='back';}})};
    panel.querySelector=()=>content;
    panel.scrollTop=78;
    const trigger=button(app.tree,'Trip recap').props.ref.current;
    trigger.focus=()=>{focus='recap';};
    trigger.scrollIntoView=options=>{position=options.block;};
    app.click('Trip recap');
    assert.equal(panel.scrollTop,0);assert.equal(content.scrollTop,0);
    assert.equal(focus,'back');
    find(app.tree,'JourneyRecap').props.onClose();app.render();
    assert.equal(panel.scrollTop,78);assert.equal(content.scrollTop,41);
    assert.equal(focus,'recap');assert.equal(position,'nearest');
    assert.ok(button(app.tree,'Trip recap'));
  }finally{app.dispose();}
});

test('Reduced motion settles the tour panel height before restoring recap scroll',()=>{
  const css=postcss.parse(readFileSync('mobile/src/components/journey-tour.css','utf8'));
  let immediate=false;
  css.walkAtRules('media',media=>{
    if(!/prefers-reduced-motion:\s*reduce\b/.test(media.params))return;
    media.walkRules('.jt-stage .jt-panel',rule=>{
      rule.walkDecls(/^transition(-property)?$/,decl=>{if(decl.value==='none')immediate=true;});
    });
  });
  assert.ok(immediate,'Even a .01ms height transition can clamp the restored scroll to zero');
});

test('Reduced motion prevents the global transition from delaying the editor panel transform',()=>{
  const css=postcss.parse(readFileSync('mobile/src/components/map-journey-planner.css','utf8'));
  let immediate=false;
  css.walkAtRules('media',media=>{
    if(!/prefers-reduced-motion:\s*reduce\b/.test(media.params))return;
    media.walkRules(rule=>{
      if(!rule.selectors.includes('.mj-panel'))return;
      rule.walkDecls(/^transition(-property)?$/,decl=>{if(decl.value==='none' && decl.important)immediate=true;});
    });
  });
  assert.ok(immediate,'A .01ms global transition still paints the previous pointer sample');
});

test('Android tour fetches only the selected walking day, reuses it and starts without generating a second plan',async()=>{
  const app=fixture({android:true,route:async stops=>route(stops),generate:async request=>({...generated(request),attribution:'© OpenStreetMap contributors'})});
  try {
    app.click('Tokyo');app.submit();app.input('How many days?','3');app.submit();app.submit();
    app.click('Create my AI itinerary');await tick();app.render();await tick();app.render();
    assert.equal(app.map.tour.mode,'ready');assert.equal(app.map.activeDay,1);
    assert.equal(app.calls.saved.length,0);assert.equal(app.calls.route.length,1);
    assert.deepEqual(clone(app.calls.route[0][0].map(p=>p.name)),['Tokyo place 1','Tokyo place 2']);
    app.click('Day 2');await tick();app.render();
    assert.equal(app.map.activeDay,2);assert.equal(app.calls.route.length,2);
    assert.deepEqual(clone(app.calls.route[1][0].map(p=>p.name)),['Tokyo place 3','Tokyo place 4']);
    app.click('Day 1');await tick();app.render();
    assert.equal(app.calls.route.length,2);assert.equal(app.calls.gps,0);assert.equal(app.calls.saved.length,0);
    app.click('Start route');await tick();app.render();
    assert.equal(app.calls.saved.length,1);assert.equal(app.calls.saved[0][0].stops.length,6);
    assert.equal(app.calls.generation.length,1);assert.equal(app.calls.discovery.length,0);
    await find(app.tree,'JourneyLiveGuide').props.beforeStart();app.render();
    assert.equal(app.calls.saved.length,1,'A verified local copy is not rewritten on resume');
    assert.equal(app.calls.synced.length,1);
  }finally{app.dispose();}
});
test('Guest AI creation opens real sign-in and the next account receives the exact survey once without an automatic paid request',async()=>{
  const app=fixture({ownerId:null,token:'',strict:true});
  try{
    assert.equal(app.calls.quota.length,0);app.click('Tokyo');app.submit();app.input('How many days?','2');app.submit();app.submit();
    app.input('Anything else you would like?','Quiet mornings','textarea');app.click('Sign in to continue');
    assert.equal(app.calls.signIn,1);assert.equal(app.calls.generation.length,0);
    app.render({ownerId:'signed-owner',accessToken:'signed-token'});
    assert.equal(field(app.tree,'Anything else you would like?','textarea').props.value,'Quiet mornings');
    assert.equal(app.calls.generation.length,0);assert.equal(app.calls.quota.length,2);
    app.click('Create my AI itinerary');await tick();app.render();
    assert.equal(app.calls.generation[0][0].destination.name,'Tokyo');assert.equal(app.calls.generation[0][0].notes,'Quiet mornings');
    app.render({ownerId:'different-owner',accessToken:'other-token'});assert.equal(app.map,undefined);assert.doesNotMatch(text(app.tree),/Quiet mornings/);
  }finally{app.dispose();}
});

test('The signed-in owner can resume a claimed guest survey after a second committed remount; another account cannot',()=>{
  const storage=new Map(),guest=fixture({ownerId:null,token:'',storage,strict:true});
  try{guest.click('Tokyo');guest.submit();guest.submit();guest.submit();guest.input('Anything else you would like?','Persist across committed remount','textarea');guest.click('Sign in to continue');}finally{guest.dispose();}
  for(let mount=0;mount<2;mount++){
    const signed=fixture({ownerId:'same-claim-owner',token:'signed-token',storage,strict:true});
    try{assert.equal(field(signed.tree,'Anything else you would like?','textarea').props.value,'Persist across committed remount');assert.equal(signed.calls.generation.length,0);}finally{signed.dispose();}
  }
  const other=fixture({ownerId:'other-claim-owner',token:'other-token',storage,strict:true});
  try{assert.doesNotMatch(text(other.tree),/Persist across committed remount/);assert.match(text(other.tree),/Where would you like to go/);}finally{other.dispose();}
});

test('Used allowance disables a new AI plan but existing itineraries still open, edit and save without quota requests',async()=>{
  const app=fixture({quota:async()=>quotaValue({used:3,remaining:0})});
  try{
    await tick();app.render();app.submit();app.submit();app.submit();
    assert.equal(button(app.tree,'Create my AI itinerary').props.disabled,true);app.submit();assert.equal(app.calls.generation.length,0);
    assert.match(text(app.tree),/allowance is used/);assert.ok(find(app.tree,'time').props.dateTime);
  }finally{app.dispose();}
  const saved=fixture({initialJourney:journey(),quota:async()=>{throw Error('Should never request allowance for saved plan');}});
  try{saved.click('Save');await tick();saved.render();assert.equal(saved.calls.saved.length,1);assert.equal(saved.calls.quota.length,0);assert.equal(saved.calls.generation.length,0);}finally{saved.dispose();}
});

test('Map allowance follows three successful distinct plans from 3 to 2 to 1 to 0 and a failure keeps the remaining rights',async()=>{
  let used=0,fail=false;
  const app=fixture({quota:async()=>quotaValue({used,remaining:3-used}),generate:async request=>{if(fail)throw Object.assign(Error('busy'),{code:'plan_busy'});used++;return generated(request);}});
  const header=()=>text(find(find(app.tree,'aside',p=>p.className?.split(' ').includes('route-allowance')),'strong'));
  try{
    await tick();app.render();assert.equal(header(),'3 routes available today');
    for(let attempt=1;attempt<=3;attempt++){
      app.submit();app.submit();app.submit();app.input('Anything else you would like?',`Distinct itinerary ${attempt}`,'textarea');
      if(attempt===2){
        fail=true;app.submit();await tick();app.render();await tick();app.render();
        assert.equal(used,1);assert.equal(header(),'2 routes available today');
        assert.equal(field(app.tree,'Anything else you would like?','textarea').props.value,'Distinct itinerary 2');
        fail=false;
      }
      app.submit();await tick();app.render();assert.ok(app.map);assert.equal(used,attempt);
      app.click('Edit itinerary');app.click('Change my preferences');await tick();app.render();
      assert.equal(header(),attempt===3?'Today’s AI itinerary allowance is used (0 remaining)':`${3-attempt} ${attempt===2?'route':'routes'} available today`);
    }
    app.submit();app.submit();app.submit();
    assert.equal(button(app.tree,'Create my AI itinerary').props.disabled,true);app.submit();
    assert.equal(app.calls.generation.length,4,'Three successes and one failed attempt; exhausted UI cannot send a fourth new plan');
  }finally{app.dispose();}
});

test('Map allowance numbers are localized, pending stays distinct, and a legacy one-right snapshot remains accurate',async()=>{
  for(const locale of ['tr','en','sq']){
    let current=quotaValue();const app=fixture({locale,quota:async()=>current});
    const refresh={tr:'Hakkımı kontrol et',en:'Refresh allowance',sq:'Rifresko të drejtën'}[locale];
    const header=()=>text(find(find(app.tree,'aside',p=>p.className?.split(' ').includes('route-allowance')),'strong'));
    const remainingLabel=n=>locale==='tr'?`Bugün ${n} rota hakkın var`:locale==='en'?`${n} ${n===1?'route':'routes'} available today`:`Sot ke ${n} ${n===1?'itinerar të mbetur':'itinerare të mbetura'}`;
    try{
      await tick();app.render();assert.equal(header(),remainingLabel(3));
      const reset=find(app.tree,'time').props.dateTime;
      for(const remaining of [2,1]){current=quotaValue({used:3-remaining,remaining});app.click(refresh);await tick();app.render();assert.equal(header(),remainingLabel(remaining));assert.equal(find(app.tree,'time').props.dateTime,reset);}
      current=quotaValue({used:3,remaining:0});app.click(refresh);await tick();app.render();assert.match(header(),/0/);
      current=quotaValue({used:1,remaining:0,pending:true});app.click(refresh);await tick();app.render();assert.equal(header(),{tr:'Önceki rota isteğin kontrol ediliyor',en:'Your previous itinerary request is pending',sq:'Kërkesa e mëparshme është në pritje'}[locale]);
      current=quotaValue({limit:1,used:0,remaining:1});app.click(refresh);await tick();app.render();assert.equal(header(),remainingLabel(1));
    }finally{app.dispose();}
    const guest=fixture({locale,ownerId:null,token:''});
    try{assert.match(text(guest.tree),locale==='tr'?/günde 3 yeni AI rota/:locale==='en'?/3 new AI itineraries per account each day/:/3 itinerare të reja me AI në ditë/);assert.equal(guest.calls.quota.length,0);}finally{guest.dispose();}
  }
});

test('Rotated tokens discard stale quota replies and generation results without replacing the current account plan',async()=>{
  const old=deferred(),current=deferred(),calls=[];
  const app=fixture({token:'old',quota:(token,signal)=>{calls.push({token,signal});return token==='old'?old.promise:current.promise;}});
  try{
    app.render({accessToken:'rotated'});assert.equal(calls[0].signal.aborted,true);
    current.resolve(quotaValue({used:3,remaining:0}));await tick();app.render();
    old.resolve(quotaValue());await tick();app.render();assert.match(text(app.tree),/allowance is used/);assert.doesNotMatch(text(app.tree),/3 routes available today/);
    app.render({ownerId:'another',accessToken:'another'});assert.doesNotMatch(text(app.frames[0]),/allowance is used/);
  }finally{app.dispose();}
});

test('Quota exhaustion still permits exact receipt recovery but rejects an edited intent before another POST',async()=>{
  let expected='same notes';const app=fixture({quota:async()=>quotaValue({used:3,remaining:0}),recovery:input=>input.notes===expected});
  try{
    await tick();app.render();app.submit();app.submit();app.submit();app.input('Anything else you would like?','changed notes','textarea');
    app.click('Open previous itinerary / result');await tick();app.render();assert.equal(app.calls.generation.length,0);assert.match(text(app.tree),/allowance is currently unavailable/);
    app.input('Anything else you would like?',expected,'textarea');app.click('Open previous itinerary / result');await tick();app.render();
    assert.equal(app.calls.generation.length,1);assert.ok(app.map);
  }finally{app.dispose();}
});

test('Immutable submitted answers survive later edits and reload; restoring them recovers the original request language',async()=>{
  const storage=new Map();let used=false;
  const settings={ownerId:'recovery-owner',storage,recovery:input=>input.notes==='Original wishes',quota:async()=>quotaValue(used?{used:3,remaining:0}:{})};
  const app=fixture(settings);
  try{
    await tick();app.render();app.click('Tokyo');app.submit();app.submit();app.submit();app.input('Anything else you would like?','Original wishes','textarea');app.submit();await tick();app.render();
    used=true;app.click('Edit itinerary');app.click('Change my preferences');await tick();app.render();app.submit();app.submit();app.submit();app.input('Anything else you would like?','Edited after success','textarea');
    app.click('Restore previous choices');assert.equal(field(app.tree,'Anything else you would like?','textarea').props.value,'Original wishes');
    app.input('Anything else you would like?','Another unsent edit','textarea');
  }finally{app.dispose();}
  const reopened=fixture({...settings,locale:'tr'});
  try{
    await tick();reopened.render();
    assert.ok(nodes(reopened.tree).find(node=>node.type==='textarea'&&node.props.value==='Original wishes'));
    reopened.submit();await tick();reopened.render();assert.equal(reopened.calls.generation.length,1);
    assert.equal(reopened.calls.generation[0][0].notes,'Original wishes');assert.equal(reopened.calls.generation[0][0].locale,'en');assert.ok(reopened.map);
  }finally{reopened.dispose();}
});

test('An oversized free-capacity request retains preferences and tells all three locales that allowance was not spent',async()=>{
  for(const [locale,expected] of [['en',/daily allowance was not used/],['tr',/günlük hakkın kullanılmadı/],['sq',/e drejta ditore nuk u përdor/]]){
    const app=fixture({locale,generate:async()=>{throw Object.assign(Error('too large'),{code:'plan_request_too_large'});}});
    try{app.submit();app.submit();app.submit();app.submit();await tick();app.render();assert.match(text(app.tree),expected);assert.equal(app.map,undefined);assert.equal(app.calls.generation.length,1);}finally{app.dispose();}
  }
});

test('Cancelling generation allows a different city, fences its late result, and preserves the newer generated plan', async () => {
  const pending=deferred();let attempt=0;
  const app=fixture({generate:request=>attempt++?Promise.resolve(generated(request)):pending.promise});
  try{
    app.submit();app.submit();app.submit();app.submit();
    const oldRequest=app.calls.generation[0][0];
    app.click('Stop and edit my choices');assert.equal(app.calls.generation[0][2].aborted,true);
    app.click('Back');app.click('Back');app.click('Back');app.click('Paris');
    app.submit();app.submit();app.submit();app.submit();await tick();app.render();
    assert.equal(app.calls.generation.length,2);assert.equal(app.map.center.latitude,48.86);
    const current=clone(app.map.stops);
    pending.resolve(generated(oldRequest));await tick();app.render();
    assert.equal(app.map.center.latitude,48.86);assert.deepEqual(clone(app.map.stops),current);assert.doesNotMatch(text(app.tree),/Roma place/);
  }finally{app.dispose();}
});

test('AI planning sends only chosen preferences and never silently injects saved emergencies or unrelated places', async () => {
  const bookmarks=[place(90,'Saved hospital','hospital'),place(91,'Saved cafe','cafe'),place(92,'Saved museum')].map(p=>({place:p,note:'',savedAt:p.fetchedAt}));
  const app=fixture({bookmarks});
  try{
    app.submit();app.submit();app.submit();app.interest('food');app.submit();await tick();app.render();
    assert.deepEqual(clone(app.calls.generation[0][0].interests),['culture']);
    assert.equal(app.calls.discovery.length,0,'Place discovery belongs to the bounded AI planning service, not the client');
    assert.doesNotMatch(text(app.tree),/Saved hospital|Saved cafe|Saved museum/);
    assert.equal(app.map.stops.length,6);
  }finally{app.dispose();}
});

test('A failed AI replacement preserves the existing plan and survey choices; explicit retry keeps the same intent', async () => {
  const initial=journey(),before=clone(initial);let attempts=0;
  const app=fixture({initialJourney:initial,generate:async request=>{if(!attempts++)throw Object.assign(Error('unavailable'),{code:'plan_places_unavailable'});return generated(request);}});
  try{
    app.click('Create or open another plan');app.click('Paris');app.submit();app.input('How many days?','2');app.submit();
    app.choice('jsv-party','friends');app.choice('jsv-budget','comfortable');app.submit();app.input('Anything else you would like?','Art museums and a quiet afternoon.','textarea');app.submit();
    await tick();app.render();
    assert.equal(app.map,undefined);assert.match(text(app.tree),/Your choices are kept/);
    assert.ok(button(app.tree,'Return to my open plan · Roma'));
    assert.equal(field(app.tree,'Anything else you would like?','textarea').props.value,'Art museums and a quiet afternoon.');
    assert.deepEqual(clone(initial),before,'A failed replacement must not mutate existing stops');
    assert.equal(app.calls.saved.length,0);
    app.submit();await tick();app.render();
    assert.equal(app.calls.generation.length,2);
    assert.deepEqual(clone(app.calls.generation[1][0]),clone(app.calls.generation[0][0]));
    assert.equal(app.map.center.latitude,48.86);assert.equal(app.map.stops.length,4);
    app.click('Edit itinerary');app.click('Change my preferences');
    assert.equal(field(app.tree,'Destination').props.value,'Paris');
    app.submit();assert.equal(field(app.tree,'How many days?').props.value,'2');app.submit();
    assert.equal(find(app.tree,'input',p=>p.name==='jsv-party'&&p.value==='friends').props.checked,true);
  }finally{app.dispose();}
  const failed=fixture({initialJourney:initial,generate:async()=>{throw Error('temporary');}});
  try{
    failed.click('Create or open another plan');failed.submit();failed.submit();failed.submit();failed.submit();await tick();failed.render();
    failed.click('Return to my open plan · Roma');failed.click('Save');await tick();failed.render();
    assert.deepEqual(clone(failed.calls.saved[0][0]),before,'The retained plan is still editable and saveable after generation fails');
  }finally{failed.dispose();}
});

test('Provider busy and unknown service errors preserve the open plan and survey without automatic retries or false quota claims', async () => {
  for (const code of ['plan_busy', 'future_service_error']) {
    const initial = journey(), before = clone(initial);
    const app = fixture({ initialJourney: initial, generate: async () => { throw Object.assign(Error('private-provider-message'), { code }); } });
    try {
      app.click('Create or open another plan'); app.click('Paris'); app.submit(); app.submit(); app.submit();
      app.input('Anything else you would like?', 'A quiet museum morning.', 'textarea'); app.submit();
      await tick(); app.render(); await tick(); app.render();
      assert.match(text(app.tree), code === 'plan_busy' ? /cannot accept another request right now/ : /Your itinerary could not be prepared/);
      assert.doesNotMatch(text(app.tree), /reached the planning limit|private-provider-message/);
      assert.equal(field(app.tree, 'Anything else you would like?', 'textarea').props.value, 'A quiet museum morning.');
      assert.equal(app.calls.generation.length, 1); assert.equal(app.calls.saved.length, 0);
      assert.deepEqual(clone(initial), before);
      app.click('Return to my open plan · Roma');
      assert.equal(app.map.stops.length, before.stops.length);
    } finally { app.dispose(); }
  }
});

test('Daily provider capacity explains service availability in every locale without blaming the user or promising a reset', async () => {
  const messages = {
    tr: 'AI rota servisi günlük kapasite sınırı nedeniyle şu anda yeni plan oluşturamıyor. Tercihlerin ve önceki planın korundu.',
    en: 'The AI planning service cannot create new plans because its daily capacity limit has been reached. Your preferences and previous plan are kept.',
    sq: 'Shërbimi AI nuk mund të krijojë plane të reja për shkak të kufirit të kapacitetit ditor. Preferencat dhe plani i mëparshëm ruhen.',
  };
  for (const [locale, expected] of Object.entries(messages)) {
    const initial = journey(), before = clone(initial);
    const app = fixture({ initialJourney: initial, generate: async () => { throw Object.assign(Error('private-provider-message'), { code: 'plan_daily_capacity' }); } });
    try {
      app.click('Create or open another plan'); app.click('Paris'); app.submit(); app.submit(); app.submit();
      app.input('Anything else you would like?', 'A quiet museum morning.', 'textarea'); app.locale(locale); app.submit();
      await tick(); app.render();
      assert.equal(text(find(app.tree, 'p', props => props.role === 'alert')), expected);
      assert.equal(find(app.tree, 'textarea').props.value, 'A quiet museum morning.');
      assert.equal(app.calls.generation.length, 1); assert.equal(app.calls.saved.length, 0);
      assert.deepEqual(clone(initial), before);
      app.locale('en'); app.click('Return to my open plan · Roma');
      assert.equal(app.map.stops.length, before.stops.length);
    } finally { app.dispose(); }
  }
});

test('Locale and token changes cancel old AI work, preserve answers, and reject old success or failure before a fresh retry', async () => {
  for(const mode of ['locale','token']){
    const pending=deferred();let attempt=0;
    const app=fixture({ownerId:`generation-${mode}`,token:'old-token',generate:request=>attempt++?Promise.resolve(generated(request)):pending.promise});
    try{
      app.click('Tokyo');app.submit();app.input('How many days?','2');app.submit();app.choice('jsv-party','couple');app.submit();app.input('Anything else you would like?','A quiet evening.','textarea');app.submit();
      const old=app.calls.generation[0][0];
      if(mode==='locale')app.locale('sq');else app.render({accessToken:'new-token'});
      assert.equal(app.calls.generation[0][2].aborted,true);
      if(mode==='locale')pending.resolve(generated(old));else pending.reject(Error('obsolete failure'));
      await tick();app.render();assert.equal(app.map,undefined);
      assert.doesNotMatch(text(app.tree),/Your itinerary could not be prepared/);
      assert.equal(find(app.tree,'textarea').props.value,'A quiet evening.');
      app.submit();await tick();app.render();
      assert.equal(app.map.center.latitude,35.68);assert.equal(app.calls.generation[1][0].party,'couple');
      assert.equal(app.calls.generation[1][0].locale,mode==='locale'?'sq':'en');
      assert.equal(app.calls.generation[1][1],mode==='token'?'new-token':'old-token');
    }finally{app.dispose();}
  }
});

test('Account switches and unmount abort AI work; the previous account cannot populate the new survey or map', async () => {
  const pending=deferred();const app=fixture({ownerId:'ai-account-a',token:'token-a',generate:()=>pending.promise});
  try{
    app.click('Tokyo');app.submit();app.submit();app.choice('jsv-party','family');app.submit();app.input('Anything else you would like?','Private family preferences','textarea');app.submit();
    const old=app.calls.generation[0][0];
    app.render({ownerId:'ai-account-b',accessToken:'token-b'});
    assert.equal(app.calls.generation[0][2].aborted,true);
    pending.resolve(generated(old));await tick();app.render();
    assert.equal(app.map,undefined);assert.match(text(app.tree),/Where would you like to go/);
    assert.doesNotMatch(text(app.tree),/Private family preferences|Tokyo place/);
    assert.equal(field(app.tree,'Destination').props.value,'Roma');
  }finally{app.dispose();}
  const hanging=deferred();const departed=fixture({generate:()=>hanging.promise});
  departed.submit();departed.submit();departed.submit();departed.submit();
  departed.dispose();assert.equal(departed.calls.generation[0][2].aborted,true);
  hanging.resolve(generated(departed.calls.generation[0][0]));await tick();
  assert.equal(departed.calls.saved.length,0);assert.equal(departed.calls.notices.length,0);
});

test('An invalid initial journey falls back to the destination survey rather than a blank editor', () => {
  const app=fixture({initialJourney:{...journey(),dayCount:99}});
  try{
    assert.equal(app.map,undefined);
    assert.match(text(app.tree),/Where would you like to go/);
    assert.equal(app.calls.route.length,0);
  }finally{app.dispose();}
});

test('Stop reservation edits persist, Undo restores their visible fields, and duration errors do not alter the plan', async () => {
  const original = journey();
  const app = fixture({ initialJourney: original });
  try {
    app.map.onSelectPlace(app.map.stops.find(stop => stop.name === 'Museum A')); app.render();
    app.input('Fixed booking time', '11:30');
    app.input('Visit (min)', '90');
    app.input('Note', 'Timed ticket');
    app.click('Apply changes');
    app.click('Save'); await tick(); app.render();
    const saved = app.calls.saved[0][0].stops.find(stop => stop.place.id === 'node/1');
    assert.equal(saved.fixedTime, '11:30'); assert.equal(saved.durationMinutes, 90); assert.equal(saved.note, 'Timed ticket');
    app.click('Undo last change');
    app.map.onSelectPlace(app.map.stops.find(stop => stop.name === 'Museum A')); app.render();
    assert.equal(field(app.tree, 'Fixed booking time').props.value, '');
    assert.equal(field(app.tree, 'Visit (min)').props.value, 60);
    app.input('Visit (min)', '0');
    assert.equal(button(app.tree, 'Apply changes').props.disabled, true);
  } finally { app.dispose(); }
});

test('Save reports storage failures and queued sync honestly, preserves locale, and adopts a replacement identity', async () => {
  const broken = fixture({ initialJourney: journey(), save: () => { throw Error('quota'); } });
  try { broken.click('Save'); await tick(); broken.render(); assert.match(text(broken.tree), /could not save/); assert.equal(broken.calls.notices.length, 0); } finally { broken.dispose(); }
  const app = fixture({ initialJourney: journey(), ownerId: 'fixture-owner', token: 'fixture-token', sync: async () => { throw Error('offline'); }, save: value => ({ journey: { ...value, id: 'journey-replacement' }, status: 'queued' }) });
  try {
    app.click('Save'); await tick(); app.render();
    assert.match(text(app.tree), /Saved on this device; waiting to sync/);
    assert.doesNotMatch(text(app.tree), /Plan saved to your account/);
    assert.equal(app.calls.saved[0][2], 'en');
    app.click('Save'); await tick(); app.render();
    assert.equal(app.calls.saved[1][0].id, 'journey-replacement');
  } finally { app.dispose(); }
});

test('An edited plan cannot receive a stale save success; a departed account cannot receive old discovery or route data', async () => {
  const sync = deferred(), road = deferred();
  const initialJourney = journey();
  const app = fixture({ initialJourney, ownerId: 'account-a', token: 'fixture', sync: () => sync.promise, route: () => road.promise });
  try {
    app.click('Save');
    app.click('Museum A: Move down');
    sync.resolve(); await tick(); app.render();
    assert.equal(app.calls.notices.length, 0);
    assert.doesNotMatch(text(app.tree), /Plan saved to your account/);
    app.render({ ownerId: 'account-b', initialJourney: undefined });
    road.resolve(route(initialJourney.stops.filter(s => s.day === 1).map(s => s.place)));
    await tick(); app.render();
    assert.equal(app.map, undefined);
    assert.doesNotMatch(text(app.tree), /Museum A|Museum B/);
  } finally { app.dispose(); }
});

test('Discovery is explicit and abandoning the editor cannot reopen it from old results', async () => {
  const discoveries = [], roads = [];
  const app = fixture({ initialJourney: journey(), discover: () => { const pending = deferred(); discoveries.push(pending); return pending.promise; }, route: stops => { const pending = deferred(); roads.push({ ...pending, stops }); return pending.promise; } });
  try {
    app.map.onViewportChange({ center: { latitude: 48.86, longitude: 2.35 } }); app.render();
    assert.equal(app.calls.discovery.length, 0);
    app.click('Search this area');
    assert.deepEqual(clone(app.calls.discovery[0][0]), { latitude: 48.86, longitude: 2.35 });
    app.click('My itinerary');
    app.click('Create or open another plan');
    discoveries[0].resolve(response([place(99, 'Obsolete discovery')]));
    roads[0].resolve(route(roads[0].stops));
    await tick(); app.render();
    assert.doesNotMatch(text(app.tree), /Obsolete discovery/);
    assert.equal(app.map, undefined);
  } finally { app.dispose(); }
});

test('Returning to setup aborts walking and discovery batches and never starts hidden follow-up provider work', async () => {
  const pendingDiscovery=deferred(),pendingRoad=deferred();
  const initial=model.addJourneyStop(spreadJourney(),place(251,'Second-day companion','museum',{latitude:48.8601,longitude:2.3501}),2);
  const app=fixture({initialJourney:initial,discover:()=>pendingDiscovery.promise,route:()=>pendingRoad.promise});
  try{
    app.click('Discover places');app.click('Around my route');
    assert.equal(app.calls.discovery.length,1);assert.equal(app.calls.route.length,2);
    app.click('My itinerary');app.click('Create or open another plan');
    assert.equal(app.calls.discovery[0][2].aborted,true);assert.equal(app.calls.route[0][1].aborted,true);
    pendingDiscovery.resolve(response([place(922,'Obsolete hidden shop','boutique')]));pendingRoad.resolve(route(app.calls.route[0][0]));
    await tick();app.render();
    assert.equal(app.calls.discovery.length,1,'A cancelled discovery batch must not query its next area');
    assert.equal(app.calls.route.length,2,'A hidden map must not request another day');
    assert.ok(app.calls.route.every(([,signal])=>signal.aborted));
    assert.equal(app.map,undefined);assert.doesNotMatch(text(app.tree),/Obsolete hidden shop/);
  }finally{app.dispose();}
});

test('Route suggestions are reversible previews, measure only on request and reuse the compared walk', async()=>{
  const plan = journey();
  const reversed = model.reorderJourneyStop(plan,model.journeyDayStops(plan,1)[0].id,1);
  const app = fixture({initialJourney:reversed,route:stops=>Promise.resolve(route(stops,stops[0].name==='Museum B'?540:300))});
  const first = () => app.map.stops.find(place=>place.day===1 && place.order===1).name;
  try {
    await tick(); app.render();
    app.click('Improve route');
    assert.match(text(app.tree),/Current · Museum B → Museum A/);
    assert.match(text(app.tree),/Suggested · Museum A → Museum B/);
    assert.equal(first(),'Museum B');
    app.click('Close preview');
    assert.equal(app.calls.route.length,1);
    assert.equal(first(),'Museum B');
    app.click('Improve route');
    app.click('Compare walking time');
    await tick();app.render();
    assert.match(text(app.tree),/Walk vs\. previous order · -4 min/);
    assert.equal(first(),'Museum B');
    app.click('Apply new order');
    await tick();app.render();
    assert.equal(first(),'Museum A');
    assert.equal(app.calls.route.length,2);
    app.click('Undo last change');
    assert.equal(first(),'Museum B');
  } finally {app.dispose();}
});

test('The measured alternative cannot be applied if it makes a reservation unreachable', async()=>{
  let plan = journey();
  for(const stop of model.journeyDayStops(plan,1)) plan = model.updateJourneyStop(plan,stop.id,{durationMinutes:30});
  plan = model.reorderJourneyStop(plan,model.journeyDayStops(plan,1)[0].id,1);
  plan = model.addJourneyStop(plan,place(4,'Booking'),1);
  plan = model.updateJourneyStop(plan,model.journeyDayStops(plan,1).at(-1).id,{fixedTime:'10:30'});
  const app = fixture({initialJourney:plan,route:async stops=>route(stops,stops[0].name==='Museum B'?60:2400)});
  try {
    await tick();app.render();
    app.click('Improve route');app.click('Compare walking time');
    await tick();app.render();
    assert.match(text(app.tree),/The new order creates a time conflict/);
    assert.equal(button(app.tree,'Apply new order'),undefined);
    assert.equal(app.map.stops.find(place=>place.day===1 && place.order===1).name,'Museum B');
  } finally {app.dispose();}
});

test('An obsolete comparison cannot change another day or present a different provider as savings',async()=>{
  for(const switched of [true,false]) {
    const plan = journey();
    const reversed = model.reorderJourneyStop(plan,model.journeyDayStops(plan,1)[0].id,1);
    const pending=deferred();
    const app = fixture({initialJourney:reversed,route:stops=>stops[0].name==='Museum B'?Promise.resolve(route(stops,540)):pending.promise});
    try {
      await tick(); app.render();
      app.click('Improve route');app.click('Compare walking time');
      if (switched) app.click('Day 2');
      const [stops, signal]=app.calls.route[1];
      pending.resolve({...route(stops,120),sourceUrl:'https://maps.apple.com/'});
      await tick();app.render();
      assert.doesNotMatch(text(app.tree),/Walk vs\. previous order/);
      if (switched) {assert.equal(signal.aborted,true);assert.equal(button(app.tree,'Apply new order'),undefined);}
      else assert.match(text(app.tree),/Walking time difference unknown/);
    } finally {app.dispose();}
  }
});

test('Walking changes compare only the same provider and same stops, clear on undo and never trigger additional routes', async()=>{
  for(const variant of ['faster','longer','other-provider','expired','unavailable']){
    const response=deferred();
    const app=fixture({initialJourney:journey(),route:stops=>{
      if(stops[0].name==='Museum A'){
        const first=route(stops,540);
        if(variant==='expired')first.fetchedAt=new Date(Date.now()-16*60_000).toISOString();
        return Promise.resolve(first);
      }
      return response.promise;
    }});
    try{
      await tick();app.render();
      assert.doesNotMatch(text(app.tree),/Walk vs\./);
      app.click('Museum A: Move down');await tick();app.render();
      assert.doesNotMatch(text(app.tree),/Walk vs\./);
      const updated=route(app.calls.route[1][0],variant==='longer'?660:300);
      updated.legs[0].distanceMeters=updated.distanceMeters=variant==='longer'?455:275;
      if(variant==='other-provider')updated.sourceUrl='https://maps.apple.com/';
      if(variant==='unavailable')response.reject(Error('offline'));else response.resolve(updated);
      await tick();app.render();
      if(variant==='faster')assert.match(text(app.tree),/Walk vs\. previous order · -4 min · -125 m/);
      else if(variant==='longer')assert.match(text(app.tree),/Walk vs\. previous order · \+2 min · \+55 m/);
      else assert.doesNotMatch(text(app.tree),/Walk vs\./);
      assert.equal(app.calls.route.length,2);
      app.click('Undo last change');await tick();app.render();
      assert.doesNotMatch(text(app.tree),/Walk vs\./);
    }finally{app.dispose()}
  }
});

test('A reordered itinerary ignores old route geometry and displays only the matching new walking legs', async () => {
  const requests = [];
  const app = fixture({ initialJourney: journey(), route: stops => { const pending = deferred(); requests.push({ ...pending, stops }); return pending.promise; } });
  try {
    assert.equal(requests.length, 1);
    app.click('Museum A: Move down');
    assert.equal(requests.length, 2);
    requests[0].resolve(route(requests[0].stops, 300));
    await tick(); app.render();
    assert.equal(app.map.routes.length, 0);
    assert.doesNotMatch(text(app.tree), /5 min walk/);
    requests[1].resolve(route(requests[1].stops, 660));
    await tick(); app.render();
    assert.deepEqual(clone(app.map.routes[0].coordinates), clone(requests[1].stops.map(stop => [stop.latitude, stop.longitude])));
    assert.match(text(app.tree), /11 min walk/);
    app.render();
    assert.equal(requests.length, 2, 'Unrelated rerenders must not consume another route request');
  } finally { app.dispose(); }
});

function routedDays(count = 4) {
  let plan = model.createMapJourney({ city: 'Roma', center: { latitude: 41.9, longitude: 12.5 }, dayCount: count });
  for (let day = 1; day <= count; day++) {
    for (let stop = 0; stop < 2; stop++) plan = model.addJourneyStop(plan, place(300 + day * 2 + stop, `Day ${day} place ${stop + 1}`), day);
  }
  return plan;
}

test('Walking routes run at most two requests and a day switch prioritizes queued work without restarting requests', async () => {
  const requests = [];
  const app = fixture({ initialJourney: routedDays(), route: (stops, signal) => {
    const pending = deferred(); requests.push({ ...pending, stops, signal }); return pending.promise;
  } });
  try {
    assert.deepEqual(requests.map(item => item.stops[0].name), ['Day 1 place 1', 'Day 2 place 1']);
    app.click('Day 4');
    assert.equal(requests.length, 2, 'Tab changes must not duplicate in-flight requests');
    assert.ok(requests.every(item => !item.signal.aborted));
    requests[0].resolve(route(requests[0].stops)); await tick(); app.render();
    assert.equal(requests.length, 3);
    assert.equal(requests[2].stops[0].name, 'Day 4 place 1');
    requests[2].resolve(route(requests[2].stops)); await tick(); app.render();
    assert.equal(requests.length, 4);
    assert.equal(requests[3].stops[0].name, 'Day 3 place 1');
    assert.ok(app.map.routes.some(item => item.day === 4), 'Visible day renders before a slow earlier day finishes');
    requests[1].reject(Error('slow day failed')); requests[3].resolve(route(requests[3].stops));
    await tick(); app.render();
    assert.deepEqual(clone(app.map.routes.map(item => item.day)), [1, 3, 4]);
  } finally { app.dispose(); }
});

test('Editing one day keeps unchanged cached routes visible while the changed day reloads', async () => {
  const requests = [];
  const app = fixture({ initialJourney: routedDays(3), route: stops => {
    const pending = deferred(); requests.push({ ...pending, stops }); return pending.promise;
  } });
  try {
    requests[0].resolve(route(requests[0].stops)); requests[1].resolve(route(requests[1].stops));
    await tick(); requests[2].resolve(route(requests[2].stops)); await tick(); app.render();
    assert.equal(app.map.routes.length, 3);
    app.click('Day 2'); app.click('Day 2 place 1: Move down');
    assert.equal(requests.length, 4);
    for (const frame of app.frames) assert.deepEqual(clone(find(frame, 'JourneyMap').props.routes.map(item => item.day)), [1, 3]);
    requests[3].resolve(route(requests[3].stops)); await tick(); app.render();
    assert.equal(app.map.routes.length, 3);
    app.click('Day 3');
    assert.equal(requests.length, 4);
  } finally { app.dispose(); }
});

test('Cancelling a route queue aborts both workers and never launches a pending day after late completion', async () => {
  const requests = [];
  const app = fixture({ initialJourney: routedDays(), route: (stops, signal) => {
    const pending = deferred(); requests.push({ ...pending, stops, signal }); return pending.promise;
  } });
  try {
    app.click('Create or open another plan');
    assert.ok(requests.every(item => item.signal.aborted));
    requests.forEach(item => item.resolve(route(item.stops))); await tick(); app.render();
    assert.equal(requests.length, 2);
    assert.equal(app.map, undefined);
  } finally { app.dispose(); }
});

test('Apple walking legs keep separate paths and show only the selected day totals with real attribution', async () => {
  let plan=journey();
  plan=model.moveJourneyStop(plan,plan.stops.find(stop=>stop.day===2).id,1);
  const app=fixture({initialJourney:plan,route:async stops=>({...route(stops,360),
    sourceUrl:'https://maps.apple.com/',attribution:'Apple Maps',
    geometry:{type:'MultiLineString',coordinates:stops.slice(1).map((stop,index)=>[
      [stops[index].longitude+0.00001,stops[index].latitude],[stop.longitude,stop.latitude]])}})});
  try {
    await tick();app.render();
    assert.equal(app.map.routes.length,2,'Adjacent legs must not gain a made-up connecting path');
    assert.equal(app.map.routes[0].coordinates.length,2);
    assert.notDeepEqual(clone(app.map.routes[0].coordinates.at(-1)),clone(app.map.routes[1].coordinates[0]));
    assert.match(text(app.tree),/0.8 km · 12 min walk/);
    assert.match(text(app.tree),/6 min walk · Apple Maps/);
    assert.doesNotMatch(text(app.tree),/OpenRouteService/);
    app.click('Day 2');
    assert.doesNotMatch(text(app.tree),/0.8 km · 12 min walk/);
    assert.match(text(app.tree),/Add at least two places to the same day/);
    app.click('Overview');
    assert.match(text(app.tree),/0.8 km · 12 min walk/);
  } finally {app.dispose();}
});

test('A day with no walking route cannot prevent another day from showing its genuine route', async () => {
  const plan=model.addJourneyStop(journey(),place(4,'Museum D'),2);
  const app=fixture({initialJourney:plan,route:async stops=>{
    if(stops[0].id==='node/1')throw Object.assign(Error('No walking path'),{code:'routing_unavailable'});
    return route(stops,420);
  }});
  try {
    await tick();app.render();
    assert.equal(app.calls.route.length,2,'A different day is an independent request, not a retry of the failed path');
    assert.equal(app.map.routes.length,1);
    assert.equal(app.map.routes[0].day,2);
    assert.match(text(app.tree),/Some walking routes are unavailable/);
    app.click('Day 2');
    assert.match(text(app.tree),/0.4 km · 7 min walk/);
    assert.doesNotMatch(text(app.tree),/Some walking routes are unavailable/);
    app.click('Overview');
    assert.match(text(app.tree),/Calculated days/);
  }finally{app.dispose();}
});

test('Undo restores only the last change, preserving the preceding reorder and fixed reservation', async () => {
  let initial = journey();
  initial = model.updateJourneyStop(initial, initial.stops[0].id, { fixedTime: '10:00', note: 'Ticket' });
  const app = fixture({ initialJourney: initial });
  try {
    app.click('Museum A: Move down');
    app.map.onSelectPlace(app.map.stops.find(stop => stop.name === 'Museum B')); app.render();
    app.input('Note', 'Last edit'); app.click('Apply changes');
    app.click('Undo last change');
    app.click('Save'); await tick(); app.render();
    const saved = app.calls.saved[0][0];
    assert.deepEqual(clone(model.journeyDayStops(saved, 1).map(stop => stop.place.name)), ['Museum B', 'Museum A']);
    assert.equal(saved.stops.find(stop => stop.place.name === 'Museum B').note, '');
    assert.equal(saved.stops.find(stop => stop.place.name === 'Museum A').fixedTime, '10:00');
    assert.equal(saved.stops.find(stop => stop.place.name === 'Museum A').note, 'Ticket');
    assert.equal(button(app.tree, 'Undo last change').props.disabled, true);
  } finally { app.dispose(); }
});

test('A successful later discovery clears the previous empty-area notice', async () => {
  let attempt = 0;
  const app = fixture({ initialJourney: journey(), discover: async () => response(attempt++ ? [place(82, 'Actual boutique', 'boutique')] : []) });
  try {
    app.click('Search this area'); await tick(); app.render();
    assert.match(text(app.tree), /No results in this area/);
    app.click('Search this area'); await tick(); app.render();
    assert.match(text(app.tree), /Actual boutique/);
    assert.doesNotMatch(text(app.tree), /No results in this area/);
  } finally { app.dispose(); }
});

test('Undo after a deleted-plan replacement preserves the new saved identity', async () => {
  const initial = journey();
  const app = fixture({ initialJourney: initial, ownerId: 'fixture-owner', save: value => ({ journey: { ...value, id: 'journey-replacement' }, status: 'queued' }) });
  try {
    app.click('Museum A: Move down');
    app.click('Save'); await tick(); app.render();
    app.click('Undo last change');
    app.click('Save'); await tick(); app.render();
    assert.equal(app.calls.saved[1][0].id, 'journey-replacement');
    assert.deepEqual(clone(model.journeyDayStops(app.calls.saved[1][0], 1).map(stop => stop.place.name)), ['Museum A', 'Museum B']);
  } finally { app.dispose(); }
});

test('A saved empty plan opens without providers, then a discovered shop can be added, moved, undone, saved and reopened', async () => {
  const shop = place(133, 'Ceramics shop', 'boutique');
  const empty = model.createMapJourney({city:'Roma',center:{latitude:41.9,longitude:12.5},dayCount:3});
  const app = fixture({ initialJourney:empty,discover: async () => response([shop]) });
  try {
    assert.equal(app.map.stops.length, 0);
    assert.equal(app.map.activeDay, 1);
    assert.ok(button(app.tree, 'Day 3'));
    assert.equal(app.calls.discovery.length, 0);
    assert.equal(app.calls.gps, 0);
    assert.equal(app.calls.route.length, 0);
    assert.match(text(app.tree), /This day is empty/);

    app.map.onViewportChange({ center: { latitude: 41.9, longitude: 12.5 } });
    app.click('Search this area'); await tick(); app.render();
    assert.equal(app.calls.discovery.length, 1);
    app.map.onSelectPlace(app.map.discoveredPlaces[0]); app.render();
    app.input('Which day?', '2', 'select');
    app.input('Visit (min)', '30');
    app.input('Note (optional)', 'Look at pottery');
    app.click('Add to my plan');
    assert.equal(app.map.stops.length, 1);
    assert.equal(app.map.activeDay, 2);
    assert.equal(app.map.stops[0].id, shop.id);
    assert.equal(app.map.stops[0].order, 1);
    app.input('Move to another day', '3', 'select');
    assert.equal(app.map.activeDay, 3);
    assert.equal(app.map.stops[0].day, 3);
    app.click('Undo last change');
    assert.equal(app.map.stops[0].day, 2);
    app.click('Save'); await tick(); app.render();
    const saved = app.calls.saved[0][0];
    assert.equal(saved.city, 'Roma'); assert.equal(saved.dayCount, 3);
    assert.equal(saved.stops[0].note, 'Look at pottery');
    assert.equal(saved.stops[0].durationMinutes, 30);

    app.click('Create or open another plan');
    app.click('Roma3 days');
    app.click('Day 2');
    assert.equal(app.map.stops.length, 1);
    assert.equal(app.map.stops[0].id, shop.id);
    assert.equal(app.map.stops[0].day, 2);
    assert.equal(app.calls.discovery.length, 1, 'Reopening must reuse the genuine saved place snapshot');
    assert.equal(app.calls.route.length, 0, 'A single place has no travel leg to invent');
  } finally { app.dispose(); }
});

test('Generating a different city clears old discovery pins and opens only its genuine generated stops', async () => {
  const app = fixture({ initialJourney: journey(), discover: async () => response([place(144, 'Old Rome shop', 'boutique')]) });
  try {
    app.click('Search this area'); await tick(); app.render();
    assert.equal(app.map.discoveredPlaces.length, 1);
    app.click('My itinerary'); app.click('Create or open another plan');
    app.click('Paris');app.submit();app.submit();app.submit();app.submit();await tick();app.render();
    assert.equal(app.map.tour.mode,'ready');
    assert.equal(app.map.discoveredPlaces,undefined);
    app.click('Edit itinerary');
    assert.equal(app.map.discoveredPlaces.length, 0);
    assert.doesNotMatch(text(app.tree), /Old Rome shop/);
    assert.ok(app.map.stops.every(stop=>stop.name.startsWith('Paris place')));
    assert.equal(app.map.center.latitude, 48.86);
  } finally { app.dispose(); }
});

test('An immediate area search uses a newly generated or opened Kyoto center before the map reports its viewport', async () => {
  const kyoto={name:'Kyoto',latitude:35.0116,longitude:135.7681};
  const draft=model.createMapJourney({city:kyoto.name,center:{latitude:kyoto.latitude,longitude:kyoto.longitude},dayCount:2});
  for(const mode of ['generated','saved']){
    const app=fixture({initialJourney:journey(),savedItems:[draft],search:async()=>[kyoto]});
    try{
      assert.equal(app.map.center.latitude,41.9);
      app.click('Create or open another plan');
      if(mode==='saved')app.click('Kyoto2 days');
      else{
        app.input('Destination','Kyoto');await new Promise(resolve=>setTimeout(resolve,320));await tick();app.render();app.click('Kyoto');
        app.submit();app.input('How many days?','2');app.submit();app.submit();app.submit();await tick();app.render();
      }
      assert.equal(app.map.center.latitude,kyoto.latitude);
      assert.equal(app.map.center.longitude,kyoto.longitude);
      if(mode==='generated'){
        app.click('Edit itinerary');
        assert.equal(button(app.tree,'Search this area'),undefined);
        const panelHeight=()=>find(app.tree,'section',p=>p['aria-label']==='Daily itinerary panel').props.style.height;
        const openedHeight=panelHeight();
        app.click('Discover places');
        assert.equal(panelHeight(),openedHeight,'Switching tabs must keep both buttons under the finger');
        app.click('My itinerary');
        assert.equal(panelHeight(),openedHeight,'Returning to the plan keeps the same panel height');
        app.click('Discover places');
        assert.equal(app.calls.discovery.length,0);
      }
      app.click('Search this area');await tick();app.render();
      assert.equal(app.calls.discovery.length,1);
      assert.equal(app.calls.discovery[0][0].latitude,kyoto.latitude,`${mode} plan must replace the previous city's search latitude`);
      assert.equal(app.calls.discovery[0][0].longitude,kyoto.longitude,`${mode} plan must replace the previous city's search longitude`);
    }finally{app.dispose();}
  }
});

test('Editing already-loaded stops removes mismatched route lines and travel times before effect cleanup', async () => {
  const requests = [];
  const app = fixture({ initialJourney: journey(), route: stops => { const pending = deferred(); requests.push({ ...pending, stops }); return pending.promise; } });
  try {
    requests[0].resolve(route(requests[0].stops, 420));
    await tick(); app.render();
    assert.equal(app.map.routes.length, 1);
    assert.match(text(app.tree), /7 min walk/);
    app.click('Museum A: Move down');
    for (const frame of app.frames) {
      assert.equal(find(frame, 'JourneyMap').props.routes.length, 0);
      assert.doesNotMatch(text(frame), /7 min walk/);
    }
    requests[1].resolve(route(requests[1].stops, 540));
    await tick(); app.render();
    assert.equal(app.map.routes.length, 1);
    assert.match(text(app.tree), /9 min walk/);
  } finally { app.dispose(); }
});

test('Unavailable walking routes retain itinerary edits and recover only through an explicit retry', async () => {
  let attempt = 0;
  const app = fixture({ initialJourney: journey(), route: async stops => { if (!attempt++) throw Object.assign(Error('temporary'), { code: 'routing_unavailable' }); return route(stops, 360); } });
  try {
    await tick(); app.render();
    assert.equal(app.map.routes.length, 0);
    assert.match(text(app.tree), /Some walking routes are unavailable/);
    const before = clone(app.map.stops);
    app.render();
    assert.equal(attempt, 1);
    app.click('Retry walking route'); await tick(); app.render();
    assert.equal(attempt, 2);
    assert.equal(app.map.routes.length, 1);
    assert.match(text(app.tree), /6 min walk/);
    assert.deepEqual(clone(app.map.stops), before);
    assert.doesNotMatch(text(app.tree), /Some walking routes are unavailable/);
  } finally { app.dispose(); }
});

function spreadJourney() {
  let plan = model.createMapJourney({ city: 'Roma', center: { latitude: 41.9, longitude: 12.5 }, dayCount: 2 });
  for (let index = 0; index < 4; index++) plan = model.addJourneyStop(plan, place(200 + index, `Area ${index + 1}`, 'museum', { latitude: 41.7 + index * 0.15, longitude: 12.5 }), 1);
  return model.addJourneyStop(plan, place(250, 'Different-day stop', 'museum', { latitude: 48.86, longitude: 2.35 }), 2);
}

test('Around-route discovery uses only selected-day stops and searches at most three distinct areas sequentially', async () => {
  const initial = spreadJourney(), requests = [];
  const app = fixture({ initialJourney: initial, discover: center => { const pending = deferred(); requests.push({ ...pending, center }); return pending.promise; } });
  try {
    app.click('Discover places'); app.click('Around my route');
    assert.equal(requests.length, 1, 'The first area must finish before another provider request begins');
    for (let index = 0; index < 3; index++) {
      assert.equal(requests.length, index + 1);
      const { center } = requests[index];
      assert.ok(initial.stops.some(stop => stop.day === 1 && stop.place.latitude === center.latitude && stop.place.longitude === center.longitude));
      requests[index].resolve(response([place(700 + index, `Area shop ${index + 1}`, 'boutique', center)]));
      await tick(); app.render();
    }
    assert.equal(requests.length, 3);
    assert.equal(new Set(requests.map(request => JSON.stringify(clone(request.center)))).size, 3);
    assert.equal(app.map.discoveredPlaces.length, 3);
    assert.match(text(app.tree), /Only some stop areas were searched/);
    assert.match(text(app.tree), /3 stop areas/);
    app.click('Day 2'); app.click('Around my route');
    assert.equal(requests.length, 4);
    assert.deepEqual(clone(requests[3].center), { latitude: 48.86, longitude: 2.35 });
    requests[3].resolve(response([place(750, 'Second-day shop', 'boutique', requests[3].center)]));
    await tick(); app.render();
    assert.equal(requests.length, 4);
    assert.deepEqual(clone(app.map.discoveredPlaces.map(item => item.name)), ['Second-day shop']);
  } finally { app.dispose(); }
});

test('A failed middle route-area query preserves successful areas and still searches the remaining center', async () => {
  const requests = [];
  const app = fixture({ initialJourney: spreadJourney(), discover: center => { const pending = deferred(); requests.push({ ...pending, center }); return pending.promise; } });
  try {
    const before = clone(app.map.stops);
    app.click('Discover places'); app.click('Around my route');
    requests[0].resolve(response([place(800, 'Confirmed first-area shop', 'boutique', requests[0].center)]));
    await tick(); app.render();
    assert.equal(requests.length, 2);
    requests[1].reject(Error('temporary provider failure'));
    await tick(); app.render();
    assert.equal(requests.length, 3, 'An independent area must still be searched after a failure');
    requests[2].resolve(response([place(802, 'Confirmed third-area shop', 'boutique', requests[2].center)]));
    await tick(); app.render();
    assert.deepEqual(clone(app.map.discoveredPlaces.map(item => item.name)), ['Confirmed first-area shop', 'Confirmed third-area shop']);
    assert.match(text(app.tree), /Only some stop areas were searched/);
    assert.match(text(app.tree), /2 stop areas/);
    assert.doesNotMatch(text(app.tree), /Places service unavailable/);
    assert.deepEqual(clone(app.map.stops), before);
    assert.equal(button(app.tree, 'Around my route').props.disabled, false);
  } finally { app.dispose(); }
});

test('A first-area failure still returns later discoveries, while failure of every area shows an error', async () => {
  for (const allFail of [false, true]) {
    let attempted = 0;
    const app = fixture({ initialJourney: spreadJourney(), discover: async center => {
      if (++attempted === 1 || allFail) throw Error('temporary provider failure');
      return response([place(810 + attempted, `Later shop ${attempted}`, 'boutique', center)]);
    } });
    try {
      app.click('Discover places'); app.click('Around my route'); await tick(); app.render();
      assert.equal(attempted, 3);
      if (allFail) {
        assert.equal(app.map.discoveredPlaces.length, 0);
        assert.match(text(app.tree), /Places service unavailable/);
      } else {
        assert.equal(app.map.discoveredPlaces.length, 2);
        assert.match(text(app.tree), /Only some stop areas were searched/);
        assert.match(text(app.tree), /2 stop areas/);
        assert.doesNotMatch(text(app.tree), /Places service unavailable/);
      }
    } finally { app.dispose(); }
  }
});

test('Opening another saved journey fences an unfinished route-area batch and prevents its next query', async () => {
  const requests = [], replacement = model.createMapJourney({ city: 'Paris', center: { latitude: 48.86, longitude: 2.35 }, dayCount: 2 });
  const app = fixture({ initialJourney: spreadJourney(), savedItems: [replacement], discover: center => { const pending = deferred(); requests.push({ ...pending, center }); return pending.promise; } });
  try {
    app.click('Discover places'); app.click('Around my route');
    requests[0].resolve(response([place(850, 'First old area', 'boutique', requests[0].center)]));
    await tick(); app.render();
    assert.equal(requests.length, 2);
    app.click('My itinerary'); app.click('Create or open another plan');
    app.click('Paris2 days');
    requests[1].resolve(response([place(851, 'Late old area', 'boutique', requests[1].center)]));
    await tick(); app.render();
    assert.equal(requests.length, 2);
    assert.equal(app.map.discoveredPlaces.length, 0);
    assert.equal(app.map.stops.length, 0);
    assert.deepEqual(clone(app.map.center), { latitude: 48.86, longitude: 2.35 });
    assert.doesNotMatch(text(app.tree), /First old area|Late old area|Only some stop areas/);
    assert.equal(button(app.tree, 'Search this area').props.disabled, false);
  } finally { app.dispose(); }
});


test('Map opens with a compact dock, its expand button receives taps, and the visible exit closes the editor', async()=>{
  const app=fixture({initialJourney:journey()});let closed=0;
  app.render({onClose:()=>closed++});
  let panel=find(app.tree,'section',props=>props['aria-label']==='Daily itinerary panel');
  assert.ok(panel.props.className.includes('is-collapsed'));
  const expand=button(app.tree,'Expand or collapse itinerary panel');
  assert.equal(expand.props['aria-expanded'],false);
  let stopped=false;expand.props.onPointerDown({stopPropagation(){stopped=true;}});
  assert.equal(stopped,true,'the drag parent must not steal the button tap');
  await app.click('Expand or collapse itinerary panel');
  assert.equal(button(app.tree,'Expand or collapse itinerary panel').props['aria-expanded'],true);
  await app.click('Expand or collapse itinerary panel');
  assert.equal(button(app.tree,'Expand or collapse itinerary panel').props['aria-expanded'],false);
  await app.click('Close map');assert.equal(closed,1);
  app.dispose();
});


test('Itinerary dock glides to measured sizes, hands off to the finger and respects reduced motion',()=>{
  let reduced=false, next=0, time=0, reads=0;
  const frames=new Map(), classes=new Set(), styles=new Map();
  const step=ms=>{
    time+=ms;
    const batch=[...frames.values()];frames.clear();
    batch.forEach(callback=>callback(time));
  };
  const app=fixture({initialJourney:journey(),panelEnvironment:{
    performance:{now:()=>time},
    requestAnimationFrame:callback=>{frames.set(++next,callback);return next;},
    cancelAnimationFrame:id=>frames.delete(id),
    window:{addEventListener(){},removeEventListener(){},matchMedia:query=>({matches:query==='(prefers-reduced-motion: no-preference)'&&!reduced})},
  }});
  try{
    const toggle='Expand or collapse itinerary panel';
    const dock=()=>find(app.tree,'section',props=>props['aria-label']==='Daily itinerary panel');
    const panel={
      classList:{add:key=>classes.add(key),remove:key=>classes.delete(key),contains:key=>classes.has(key)},
      style:{setProperty:(key,value)=>styles.set(key,value),removeProperty:key=>styles.delete(key)},
      getBoundingClientRect(){
        reads++;
        const height=classes.has('is-dragging')?580:dock().props.style.height==='auto'?96:parseFloat(dock().props.style.height)*8;
        return {height,width:370,top:800-height};
      },
    };
    const shift=()=>parseFloat(styles.get('--mj-drag-y'));
    find(app.tree,'div',props=>props.className==='mj-workspace').props.ref.current.querySelector=selector=>selector.includes('.mj-panel')?panel:null;
    app.click(toggle);
    assert.equal(shift(),484,'start at the actual 96px collapsed height');
    const initialReads=reads;
    step(45);const first=shift();step(35);
    assert.ok(484>first && first>shift() && shift()>84);
    assert.equal(reads,initialReads,'no reflow during the animation');
    const previous=shift();
    app.click(toggle);
    assert.equal(shift(),previous,'a quick reversal starts where the previous animation was interrupted');
    step(55);
    const row={parentElement:panel,classList:{contains:()=>false},setPointerCapture(){}};
    const start={button:0,pointerId:1,isPrimary:true,clientY:600,currentTarget:row,target:{closest:()=>null}};
    const controls=find(app.tree,'div',props=>props.className==='mj-panel-tabs').props;
    const caught=shift();
    controls.onPointerDown(start);step(40);
    assert.equal(shift(),caught,'grabbing the panel holds its visual edge');
    controls.onPointerMove({...start,clientY:570});step(16);
    assert.ok(Math.abs(shift()-caught+30)<.01);
    controls.onPointerCancel({...start,type:'pointercancel'});step(300);app.render();
    assert.equal(frames.size,0);assert.equal(styles.size,0);assert.equal(classes.size,0);
    assert.equal(button(app.tree,toggle).props['aria-expanded'],false);

    // The collapsed CSS height is 96. A short drag can end below the open
    // threshold, leaving React's stored panel height unchanged.
    controls.onPointerDown(start);
    controls.onPointerMove({...start,clientY:586});step(16);
    assert.equal(shift(),470);
    controls.onPointerUp({...start,clientY:586,type:'pointerup'});app.render();
    assert.equal(shift(),470,'the return starts at the visible 110px edge');
    step(55);assert.ok(shift()>470&&shift()<484);
    step(200);assert.equal(styles.size,0);

    // Release before the first frame, then release with a newer sample still
    // queued. Neither case should jump directly to the final pointer position.
    controls.onPointerDown(start);
    controls.onPointerMove({...start,clientY:446});
    controls.onPointerUp({...start,clientY:446,type:'pointerup'});app.render();
    assert.equal(shift(),484);
    step(55);assert.ok(shift()>330&&shift()<484);
    step(200);assert.equal(styles.size,0);
    const expanded=find(app.tree,'div',props=>props.className==='mj-panel-tabs').props;
    expanded.onPointerDown(start);
    expanded.onPointerMove({...start,clientY:665});step(16);
    assert.equal(shift(),395);
    expanded.onPointerMove({...start,clientY:740});
    expanded.onPointerUp({...start,clientY:740,type:'pointerup'});app.render();
    assert.equal(shift(),395,'use the last painted edge, not the queued sample');
    step(250);
    assert.equal(button(app.tree,toggle).props['aria-expanded'],false);
    assert.equal(frames.size,0);assert.equal(styles.size,0);assert.equal(classes.size,0);
    reduced=true;app.click(toggle);
    assert.equal(frames.size,0);assert.equal(styles.size,0);assert.equal(classes.size,0);
    assert.equal(button(app.tree,toggle).props['aria-expanded'],true);
    reduced=false;app.click(toggle);assert.equal(frames.size,1);
  } finally {app.dispose();}
  assert.equal(frames.size,0);assert.equal(styles.size,0);assert.equal(classes.size,0);
});

test('A native text drag cannot steal the itinerary grip, tab or Back gesture', () => {
  const app=fixture({initialJourney:journey()});
  try {
    const styles=new Map(),classes=new Set();
    const panel={
      classList:{add:key=>classes.add(key),remove:key=>classes.delete(key)},
      style:{setProperty:(key,value)=>styles.set(key,value),removeProperty:key=>styles.delete(key)},
      getBoundingClientRect:()=>({height:classes.has('is-dragging')?620:170}),
    };
    for(const name of ['mj-drag','mj-panel-tabs','mj-back-row']){
      if(name==='mj-back-row'){app.map.onSelectPlace(app.map.stops[0]);app.render();}
      const controls=find(app.tree,'div',p=>p.className===name).props;
      const bar={parentElement:panel,classList:{contains:key=>key===name},setPointerCapture(){}};
      const first={currentTarget:bar,target:{closest:()=>null},pointerId:1,isPrimary:true,clientY:680,button:0};
      controls.onPointerDown(first);
      controls.onPointerMove({...first,clientY:626});
      // A selection left by the previous swipe can initiate HTML drag-and-drop
      // here in WebKit. If accepted, it swallows all remaining pointer events.
      const native=new Event('dragstart',{cancelable:true});
      controls.onDragStart?.(native);
      assert.ok(native.defaultPrevented,name);
      controls.onPointerMove({...first,clientY:250});
      assert.equal(styles.get('--mj-drag-y'),'20px');
      controls.onPointerUp({...first,type:'pointerup',clientY:250});
      app.render();
      assert.equal(styles.size+classes.size,0);
      assert.equal(find(app.tree,'section',p=>p['aria-label']==='Daily itinerary panel').props.style.height,'75%');
    }
    assert.equal(find(app.tree,'div',p=>p.className==='mj-panel-scroll').props.onDragStart,undefined);
  } finally {app.dispose();}
});

test('A sideways swipe on the itinerary grip or tab cannot toggle the dock or activate the other tab',()=>{
  const app=fixture({initialJourney:journey()});
  try {
    const panel={getBoundingClientRect:()=>({height:95}),classList:{remove(){}},style:{removeProperty(){}}};
    for(const name of ['mj-drag','mj-panel-tabs']){
      const bar=find(app.tree,'div',p=>p.className===name).props;
      const row={parentElement:panel,classList:{contains:key=>key===name},setPointerCapture(){}};
      const start={currentTarget:row,target:{closest:()=>null},pointerId:5,isPrimary:true,button:0,clientX:225,clientY:700};
      bar.onPointerDown(start);
      bar.onPointerMove({...start,clientX:150});
      bar.onPointerUp({...start,clientX:136,type:'pointerup'});app.render();
      assert.equal(button(app.tree,'Expand or collapse itinerary panel').props['aria-expanded'],false);
      if(name==='mj-panel-tabs'){
        let prevented=false;
        bar.onClickCapture({detail:1,preventDefault(){prevented=true;},stopPropagation(){}});
        assert.equal(prevented,true);
        bar.onClickCapture({detail:0});
      }
    }
  }finally{app.dispose();}
});

test('Only an active single-finger panel drag consumes native touch movement',()=>{
  const app=fixture({initialJourney:journey()});
  try {
    const tabs=find(app.tree,'div',p=>p.className==='mj-panel-tabs').props;
    const panel={getBoundingClientRect:()=>({height:95}),classList:{remove(){}},style:{removeProperty(){}}};
    const row=Object.assign(new EventTarget(),{parentElement:panel,classList:{contains:()=>false},setPointerCapture(){}});
    const start={currentTarget:row,target:{closest:()=>null},pointerId:5,pointerType:'touch',isPrimary:true,button:0,clientY:700};
    const consumed=(...ys)=>!row.dispatchEvent(Object.assign(new Event('touchmove',{cancelable:true}),{touches:ys.map(clientY=>({clientY}))}));
    assert.equal(consumed(640),false);
    tabs.onPointerDown(start);
    assert.equal(consumed(698),false,'a tap with a little drift can still click');
    assert.equal(consumed(645,590),false,'do not intercept multi-touch');
    assert.equal(consumed(645),true,'a browser fling can otherwise swallow the next tap');
    tabs.onPointerCancel({...start,type:'pointercancel'});
    assert.equal(consumed(645),false);
    tabs.onPointerDown(start);
    tabs.onPointerUp({...start,type:'pointerup'});
    assert.equal(consumed(645),false);
    tabs.onPointerDown({...start,pointerType:'mouse'});
    assert.equal(consumed(645),false);
    tabs.onPointerCancel({...start,type:'pointercancel'});
    tabs.onPointerDown(start);
    app.dispose();
    assert.equal(consumed(645),false);
  } finally {app.dispose();}
});

test('Dragging the editor tabs tracks only the primary finger, respects CSS limits and keeps taps separate',()=>{
  const app=fixture({initialJourney:journey()});
  try {
    app.render();
    const controls=find(app.tree,'div',props=>props.className==='mj-panel-tabs').props;
    const classes=new Set(),styles=new Map();
    let captures=0,reads=0;
    const panel={
      classList:{add:key=>classes.add(key),remove:key=>classes.delete(key)},
      style:{setProperty:(key,val)=>styles.set(key,val),removeProperty:key=>styles.delete(key)},
      getBoundingClientRect(){reads++;return {height:classes.has('is-dragging')?580:100};},
    };
    const row={parentElement:panel,classList:{contains:()=>false},setPointerCapture:()=>captures++};
    const start={button:0,pointerId:1,isPrimary:true,clientY:700,currentTarget:row,target:{closest:()=>null}};
    controls.onPointerDown({...start,isPrimary:false});
    assert.equal(captures,0);
    controls.onPointerDown(start);
    controls.onPointerMove({...start,clientY:698});
    assert.equal(classes.size,0);
    controls.onPointerMove({...start,pointerId:2,clientY:430});
    assert.equal(classes.size,0);
    controls.onPointerMove({...start,clientY:630});
    assert.equal(styles.get('--mj-drag-y'),'410px');
    controls.onPointerMove({...start,clientY:608});
    assert.equal(styles.get('--mj-drag-y'),'388px');
    assert.equal(reads,2);
    controls.onPointerCancel({...start,type:'pointercancel'});app.render();
    assert.equal(styles.size,0);assert.equal(classes.size,0);
    assert.equal(button(app.tree,'Expand or collapse itinerary panel').props['aria-expanded'],false);
    controls.onPointerDown(start);
    controls.onPointerMove({...start,clientY:10});
    assert.equal(styles.get('--mj-drag-y'),'0px');
    controls.onPointerUp({...start,type:'pointerup',clientY:10});app.render();
    assert.equal(find(app.tree,'section',props=>props['aria-label']==='Daily itinerary panel').props.style.height,'72.5%');
    let prevented=0;
    controls.onClickCapture({detail:1,preventDefault(){prevented++;},stopPropagation(){}});
    controls.onClickCapture({detail:0});
    assert.equal(prevented,1);
    controls.onPointerDown(start);controls.onPointerUp({...start,type:'pointerup'});
    controls.onClickCapture({detail:1});
  } finally {app.dispose();}
});

test('The itinerary panel follows a reversal immediately after either height limit without extra paints',()=>{
  const frames=new Map(), styles=new Map(), classes=new Set();
  let id=0, paints=0, reads=0;
  const app=fixture({initialJourney:journey(),panelEnvironment:{
    requestAnimationFrame:fn=>{frames.set(++id,fn);return id;},cancelAnimationFrame:key=>frames.delete(key),
  }});
  try {
    const panel={
      classList:{add:key=>classes.add(key),remove:key=>classes.delete(key),contains:key=>classes.has(key)},
      style:{setProperty:(key,value)=>{paints++;styles.set(key,value);},removeProperty:key=>styles.delete(key)},
      getBoundingClientRect(){reads++;return {height:classes.has('is-dragging')?580:100};},
    };
    const controls=find(app.tree,'div',props=>props.className==='mj-panel-tabs').props;
    const row={parentElement:panel,classList:{contains:()=>false},setPointerCapture(){}};
    const start={button:0,pointerId:2,isPrimary:true,clientY:700,currentTarget:row,target:{closest:()=>null}};
    const move=y=>controls.onPointerMove({...start,clientY:y});
    const paint=()=>{const batch=[...frames.values()];frames.clear();batch.forEach(fn=>fn());return parseFloat(styles.get('--mj-drag-y'));};
    controls.onPointerDown(start);
    move(140);move(150);assert.equal(paint(),10,'a reversal before the first layout should not be swallowed');
    move(120);assert.equal(paint(),0);
    move(132);assert.equal(paint(),12,'reverse from the top after overshooting');
    move(110);assert.equal(paint(),0);
    const edgePaints=paints;
    move(100);move(80);move(60);paint();
    assert.equal(paints,edgePaints,'an unchanged edge must not repaint or signal a bridge mutation');
    move(596);assert.equal(paint(),492);
    move(640);move(628);assert.equal(paint(),480,'reverse 12px at the bottom within a single sample frame');
    assert.equal(reads,2,'no extra layout reads during reversals');
    move(560);
    controls.onPointerUp({...start,clientY:548,type:'pointerup'});app.render();
    assert.equal(find(app.tree,'section',p=>p['aria-label']==='Daily itinerary panel').props.style.height,'22.5%');
    assert.equal(frames.size,0);assert.equal(styles.size,0);
  } finally {app.dispose();}
});

test('A trip map updates explicitly without writing a library copy, while copying remains an independent action', async () => {
  const writes = [], initial = journey(), app = fixture({ownerId:'trip-owner',initialJourney:initial,updateTrip:async value=>writes.push(value)});
  try {
    app.click('Update this trip'); await tick(); app.render();
    assert.equal(writes.length,1); assert.equal(writes[0].id,initial.id); assert.equal(app.calls.saved.length,0);
    assert.match(text(app.tree),/Your trip was updated/);
    assert.ok(nodes(app.tree).find(item=>item.props?.['data-guide']==='journey-saved'));
    app.click('Save a copy to my plans'); await tick(); app.render();
    assert.equal(writes.length,1); assert.equal(app.calls.saved.length,1); assert.notEqual(app.calls.saved[0][0].id,initial.id);
    assert.equal(app.map.stops.length,initial.stops.length);
    app.click('Update this trip'); await tick(); app.render();
    assert.equal(writes[1].id,initial.id,'Saving a copy never changes the trip editor target');
  } finally {app.dispose();}
});

test('Failed trip update leaves edits open and shows no saved confirmation', async () => {
  const app = fixture({ownerId:'trip-failure',initialJourney:journey(),updateTrip:async()=>{throw Error('Retry this trip update');}});
  try {
    app.click('Update this trip'); await tick(); app.render();
    assert.match(text(app.tree),/Retry this trip update/);
    assert.equal(nodes(app.tree).some(item=>item.props?.['data-guide']==='journey-saved'),false);
    assert.equal(app.calls.saved.length,0); assert.equal(app.map.stops.length,3);
  } finally {app.dispose();}
});

test('Opening the canonical saved snapshot restores its genuine beach category before map display and editing', async () => {
  let initial = model.createMapJourney({city:'Coast',center:{latitude:41.9,longitude:12.5},dayCount:1,firstDayStartTime:'14:30',interests:['sea']});
  initial = model.addJourneyStop(initial,place(999,'Actual beach','beach',{group:'nature',kind:'beach'}),1);
  const stored = model.mapJourneyToSavedRoute(initial).plan.routes[0].mapJourney;
  assert.equal(stored.stops[0].place.category,'attraction');
  const app = fixture({initialJourney:stored});
  try {
    assert.equal(app.map.stops[0].category,'beach');
    app.click('Save'); await tick(); app.render();
    assert.equal(app.calls.saved[0][0].stops[0].place.category,'beach');
    assert.equal(app.calls.saved[0][0].firstDayStartTime,'14:30');
    assert.equal(stored.stops[0].place.category,'attraction');
  } finally { app.dispose(); }
});

test('Unsaved reorders cannot disappear through Close, sheet back or opening another saved route; staying retains edits', async () => {
  const original=journey(), sheet=new EventTarget(); let closed=0;
  const app=fixture({initialJourney:original,sheet,savedItems:[original]});
  app.render({onClose:()=>closed++});
  try {
    app.click('Museum A: Move down');
    assert.match(text(app.tree),/Unsaved changes/);
    const edited=clone(app.map.stops);
    const back=new Event('sheet:before-close',{cancelable:true});
    assert.equal(sheet.dispatchEvent(back),false);
    app.render(); assert.ok(find(app.tree,'div',p=>p.role==='alertdialog'));
    assert.equal(closed,0); assert.equal(app.calls.saved.length,0);
    app.click('Keep editing');assert.deepEqual(clone(app.map.stops),edited);
    app.click('Close map');app.click('Continue without saving');
    assert.equal(closed,1);assert.equal(app.calls.saved.length,0);
    assert.equal(original.stops[0].place.name,'Museum A');
    assert.deepEqual(clone(app.map.stops),clone(original.stops.map(stop=>({...stop.place,day:stop.day,order:stop.order+1}))));
  } finally {app.dispose();}
});

test('Save-and-close confirms durable success; failed save keeps the exact edited plan and close prompt open', async () => {
  for(const fails of [false,true]){
    let closed=0;const app=fixture({initialJourney:journey(),save:fails?()=>{throw Error('quota');}:undefined});
    app.render({onClose:()=>closed++});
    try{
      app.click('Museum A: Move down');const edited=clone(app.map.stops);
      app.click('Close map');app.click('Save and continue');await tick();app.render();
      assert.equal(app.calls.saved.length,1);assert.equal(closed,fails?0:1);
      assert.deepEqual(clone(app.map.stops),edited);
      if(fails){assert.ok(find(app.tree,'div',p=>p.role==='alertdialog'));assert.match(text(app.tree),/Plan could not save/);}
      else {assert.ok(!find(app.tree,'div',p=>p.role==='alertdialog'));assert.doesNotMatch(text(app.tree),/Unsaved changes/);}
    }finally{app.dispose();}
  }
});

test('Saving a separate library copy does not mark the edited trip saved; failed trip updates remain guarded', async()=>{
  let closed=0;const app=fixture({initialJourney:journey(),updateTrip:async()=>{throw Error('Update unavailable');}});
  app.render({onClose:()=>closed++});
  try{
    app.click('Museum A: Move down');app.click('Save a copy to my plans');await tick();app.render();
    app.click('Close map');assert.ok(find(app.tree,'div',p=>p.role==='alertdialog'));
    app.click('Save and continue');await tick();app.render();
    assert.equal(closed,0);assert.match(text(app.tree),/Update unavailable/);assert.equal(app.calls.saved.length,1);
    app.click('Keep editing');assert.match(text(app.tree),/Unsaved changes/);
  }finally{app.dispose();}
});

test('The explicit day picker reaches the last day even when its horizontal tab is offscreen',()=>{
  const app=fixture({initialJourney:{...journey(),dayCount:14}});
  try{
    const picker=find(app.tree,'select',p=>p['aria-label']==='Choose day');assert.ok(picker);
    assert.ok(find(picker,'option',p=>p.value===14));
    picker.props.onChange({target:{value:'14'}});app.render();assert.equal(app.map.activeDay,14);assert.match(text(app.tree),/This day is empty/);
  }finally{app.dispose();}
});

test('Every Sheet dismissal path honors its scoped cancellable editor event',()=>{
 for(const customHeader of [false,true]){
  const effects=[],refs=[],keyHandlers=new Map();let registeredClose,closed=0;
  const sheet=new EventTarget();Object.assign(sheet,{contains:()=>false,querySelector:()=>null,querySelectorAll:()=>[]});
  const fakeDocument={activeElement:null,body:{classList:{add(){},remove(){}}},getElementById:id=>id==='sheet-title'?{closest:selector=>selector==='.sheet'?sheet:null}:null};
  const component=load('mobile/src/components/Sheet.tsx',{
    react:{useCallback:fn=>fn,useLayoutEffect:fn=>effects.push(fn),useRef:value=>{const ref={current:value};refs.push(ref);return ref;},useState:value=>[value,()=>{}],useId:()=> 'sheet-title'},
    'react/jsx-runtime':{jsx,jsxs:jsx},'react-dom':{createPortal:node=>node},'./Icon':{Icon:'Icon'},'../lib/i18n':{useI18n:()=>({copy:(_tr,en)=>en})},
    '../lib/sheetStack':{isTopSheet:()=>true,registerSheet:(_token,close)=>{registeredClose=close;},unregisterSheet(){},subscribeSheetStack:()=>()=>{}},
  },{document:fakeDocument,Event,HTMLElement:class{},window:{addEventListener:(name,fn)=>keyHandlers.set(name,fn),removeEventListener:name=>keyHandlers.delete(name),requestAnimationFrame:fn=>{fn();return 1;},cancelAnimationFrame(){}}}).Sheet;
  const tree=component({open:true,title:'Map',onClose:()=>closed++,children:'Editor',...(customHeader?{renderHeader:close=>jsx('button',{onClick:close,children:'Back'})}:{})});
  assert.equal(find(tree,'section').props['aria-labelledby'],'sheet-title');assert.equal(find(tree,'h2').props.id,'sheet-title');
  refs[0].current=sheet;const cleanup=effects.map(fn=>fn());
  const block=event=>event.preventDefault();sheet.addEventListener('sheet:before-close',block);
  find(tree,'button').props.onClick();registeredClose();keyHandlers.get('keydown')({key:'Escape',preventDefault(){}});
  tree.props.onMouseDown({currentTarget:sheet,target:sheet});assert.equal(closed,0);
  sheet.removeEventListener('sheet:before-close',block);registeredClose();assert.equal(closed,1);
  cleanup.forEach(fn=>fn?.());
 }
});
