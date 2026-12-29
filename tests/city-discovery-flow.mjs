import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const plain = value => JSON.parse(JSON.stringify(value));
const jsx = (type, props) => ({ type, props });
function evaluate(expression, globals = {}) {
  const code = ts.transpileModule(`module.exports = (${expression});`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const fixtureModule = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, globals)(id => {
    if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    throw Error(`Unexpected expression dependency: ${id}`);
  }, fixtureModule, fixtureModule.exports);
  return fixtureModule.exports;
}
function modules(overrides = {}, globals = {}) {
  const cache = new Map();
  const load = filename => {
    const full = path.resolve(filename);
    if (Object.hasOwn(overrides, full)) return overrides[full];
    if (cache.has(full)) return cache.get(full).exports;
    if (/\.(webp|png|svg)$/.test(full)) return { __esModule: true, default: full };
    if (full.endsWith('.json')) return JSON.parse(readFileSync(full, 'utf8'));
    const fixtureModule = { exports: {} }; cache.set(full, fixtureModule);
    const source = ts.transpileModule(readFileSync(full, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, {
      Date, Intl, URL, fetch() { throw Error('No network in city-flow tests'); }, ...globals,
    })(id => {
      if (!id.startsWith('.')) throw Error(`Unexpected module dependency: ${id}`);
      const base = path.resolve(path.dirname(full), id);
      const target = [base, `${base}.ts`, `${base}.tsx`].find(existsSync);
      if (!target) throw Error(`Missing city-flow dependency: ${id}`);
      return load(target);
    }, fixtureModule, fixtureModule.exports);
    return fixtureModule.exports;
  };
  return load;
}
const catalog = modules()('mobile/src/data/cityDestinations.ts');
test('Every displayed city is searchable by its localized name with the same destination and photo', () => {
  const search = modules()('mobile/src/lib/globalSearch.ts').searchApp;
  for (const locale of ['tr', 'en', 'sq', 'ro']) {
    for (const city of catalog.cityDestinations(locale)) {
      const results = search(city.name, locale, [], 'city');
      const match = results.find(result => result.destinationCode === city.code);
      assert.ok(match, `${locale}: ${city.name} must be found in app search`);
      assert.equal(match.title, city.name);
      assert.equal(match.photo, city.photo);
      assert.equal(results.filter(result => result.destinationCode === city.code).length, 1);
      assert.equal(results.filter(result => result.title === city.name && result.subtitle === city.country).length, 1, 'A legacy airport alias must not duplicate the same city');
    }
  }
});
const navigation = modules()('mobile/src/lib/cityNavigation.ts');
function ast(file) { return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); }
function locate(source, predicate) {
  let match;
  const visit = node => { if (!match && predicate(node)) match = node; if (!match) ts.forEachChild(node, visit); };
  visit(source); assert.ok(match, 'The production expression under test must exist'); return match;
}
function variable(source, name) {
  return locate(source, node => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name).initializer;
}
const app = ast('mobile/src/App.tsx');
function appFunction(name, globals) {
  const declaration = variable(app, name);
  return evaluate((ts.isCallExpression(declaration) ? declaration.arguments[0] : declaration).getText(app), globals);
}

function pinsHarness(storage = new Map()) {
  let serial = 0;
  const state = { writes: 0, removes: 0, failRead: false, failWrite: false, writtenKeys: [] };
  const window = new EventTarget();
  const localStorage = {
    getItem(key) { if (state.failRead) throw Error('Blocked'); return storage.get(key) ?? null; },
    setItem(key, value) { if (state.failWrite) throw Error('Quota'); storage.set(key, value); state.writes++; state.writtenKeys.push(key); },
    removeItem(key) { state.removes++; storage.delete(key); },
  };
  class CustomEvent extends Event { constructor(name, options = {}) { super(name); this.detail = options.detail; } }
  const load = modules({ [path.resolve('mobile/src/lib/id.ts')]: { createId: () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}` } }, { localStorage, window, Event, CustomEvent, Error });
  return { api: load('mobile/src/lib/personalMapPins.ts'), state, storage, window };
}

// Run the actual App navigation/handlers in memory. Unrelated React, network,
// device and account effects never run; the browser history model is synthetic.
function appHarness({ href = 'https://local.test/#home', historyState = null, historyEntries, historyIndex = 0, locale = 'en' } = {}) {
  const state = { activeView: 'home', cityCode: navigation.cityCodeFromUrl(href), cityDiscoveryCountry: navigation.cityCountryFromUrl(href), cityDiscoveryQuery: '', cityDiscoverySavedOnly: false, savedCityRefresh: 0, cityBudgetRequest: null, visitedViews: ['home'], scrollPositions: {}, exploreSearch: { query: '', requestId: 0 }, routeResetToken: 0, mapRequestId: 0, toolRequest: null, notices: [], events: [], readyRoutes: [], countryChoices: [], savedCityRequests: [] };
  const location = { href, origin: 'https://local.test' }, listeners = new Map();
  const entries = historyEntries ? plain(historyEntries) : [{ url: href, state: historyState }]; let position = historyEntries ? historyIndex : 0;
  const window = {
    location, scrollY: 0, scrollTo() {}, requestAnimationFrame: fn => fn(), matchMedia: () => ({ matches: true }),
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
    history: {
      scrollRestoration: 'auto', get state() { return entries[position].state; },
      pushState(value, _title, url) { entries.splice(position + 1); entries.push({ url: new URL(url, location.href).href, state: plain(value) }); position++; location.href = entries[position].url; },
      replaceState(value, _title, url) { entries[position] = { url: new URL(url, location.href).href, state: plain(value) }; location.href = entries[position].url; },
      back() { if (!position) return; position--; location.href = entries[position].url; listeners.get('popstate')?.({ state: plain(entries[position].state) }); },
    },
  };
  const context = { Date, URL, window, locale, ownerId: 'owner-a', cityCode: state.cityCode, cityDiscoveryCountry: state.cityDiscoveryCountry, cityDiscoveryQuery: '', cityDiscoverySavedOnly: false, savedCities: { owner: 'owner-a', codes: [] }, CityDestinationScreen: 'CityDestinationScreen', CityDiscoveryScreen: 'CityDiscoveryScreen',
    online: true, toggleCitySaved: code => state.savedCityRequests.push(code),
    ...navigation, ...catalog, copy: (_tr, en) => en, activeViewRef: { current: 'home' }, activeTabRef: { current: 'home' }, historyDepth: modules()('mobile/src/lib/pageHistory.ts').createPageHistory(window), mainRef: { current: null }, toolRequestCounter: { current: 0 },
    pendingNavigationRef: { current: null }, cityFilterOwner: 'owner-a',
    startTransition: work => {
      work();
      // The synchronous fixture renders every transition immediately.
      const pending = context.pendingNavigationRef.current;
      if (pending?.view === state.activeView) {
        context.pendingNavigationRef.current = null;
        pending.commit(pending.top);
      }
    },
    scrollKeyRef: { get current() { return state.activeView === 'cities' && !state.cityDiscoveryCountry ? 'cityCatalogue' : state.activeView; } },
    tabDefinitions: ['home', 'trips', 'community', 'companion', 'profile'].map(id => ({ id })), impact: async () => {},
    selectTravelCountry: code => state.countryChoices.push(code), openNearbyEvents: value => state.events.push(plain(value)), openSeededRoute: (route, kind) => state.readyRoutes.push({ route, kind }), showNotice: value => state.notices.push(value),
    localIsoDate: offset => { const date = new Date('2030-07-10T12:00:00Z'); date.setUTCDate(date.getUTCDate() + offset); return date.toISOString().slice(0, 10); },
  };
  for (const key of ['ActiveView', 'CityCode', 'CityDiscoveryCountry', 'CityDiscoveryQuery', 'CityDiscoverySavedOnly', 'SavedCityRefresh', 'CityBudgetRequest', 'VisitedViews', 'ScrollPositions', 'ExploreSearch', 'OpenTransfer', 'ExploreCode', 'NavigationDirection', 'ActiveTab', 'CommunityCountryCode', 'RoutePlaceName', 'RouteArea', 'SurpriseRoute', 'RouteResetToken', 'MapRequestId', 'ToolRequest']) {
    const field = key[0].toLowerCase() + key.slice(1);
    context[`set${key}`] = value => { state[field] = typeof value === 'function' ? value(state[field]) : value; context[field] = state[field]; };
  }
  for (const name of ['rootTabFor', 'navigationTabFor', 'viewFromUrl', 'readPagePosition']) {
    const declaration = locate(app, node => ts.isFunctionDeclaration(node) && node.name?.text === name);
    context[name] = evaluate(declaration.getText(app), context);
  }
  context.validViews = evaluate(variable(app, 'validViews').getText(app), context);
  state.activeView = context.viewFromUrl(href) || 'home'; context.activeView = state.activeView; context.activeViewRef.current = state.activeView;
  context.activeTabRef.current = context.rootTabFor(state.activeView);
  const budget = locate(app, node => ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && node.name.elements[0]?.name?.getText(app) === 'cityBudgetRequest');
  state.cityBudgetRequest = evaluate(budget.initializer.arguments[0].getText(app), context)();
  const effect = locate(app, node => ts.isCallExpression(node) && node.expression.getText(app) === 'useEffect' && node.arguments[0]?.getText(app).includes('const initialCityCode = cityCodeFromUrl'));
  evaluate(effect.arguments[0].getText(app), context)();
  for (const name of ['navigate', 'searchDestinations', 'openCity', 'openCityCountry', 'searchAllCityCountries', 'planCity', 'mapCity', 'searchCityPlace', 'goBack', 'renderView']) context[name] = appFunction(name, context);
  return { state, context, window, entries, get position() { return position; }, destination: () => context.renderView('city') };
}

test('An open city follows native network changes without losing the current destination', () => {
  const h = appHarness({ href: 'https://local.test/#city/CDG' });
  for (const online of [true, false, true]) {
    h.context.online = online;
    const { props } = h.destination();
    assert.equal(props.online, online);
    assert.equal(props.destination.code, 'CDG');
  }
});

// Exercise the actual rendered recovery button with App's actual link handlers.
// Only decorative children and React state plumbing are synthetic.
function countryRecoveryScreen(h, locale) {
  const source = ast('mobile/src/screens/CityDiscoveryScreen.tsx');
  const declaration = locate(source, node => ts.isFunctionDeclaration(node) && node.name?.text === 'CityDiscoveryScreen');
  const slots = []; let cursor = 0;
  const component = evaluate(declaration.getText(source).replace(/^export\s+/, ''), {
    ...catalog, ...modules()('mobile/src/lib/searchText.ts'),
    useI18n: () => ({ locale, copy: (tr, en, sq) => locale === 'tr' ? tr : locale === 'sq' ? sq || en : en }),
    useState(initial) { const index = cursor++; if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial }; return [slots[index].value, next => { slots[index].value = typeof next === 'function' ? next(slots[index].value) : next; }]; },
    useMemo: fn => fn(), useRef: () => ({ current: null }),
    CityHeartButton: 'CityHeartButton', CityPhotoCredits: 'CityPhotoCredits', CountryFlag: 'CountryFlag', DestinationPhoto: 'DestinationPhoto', Icon: 'Icon', CountryGallery: 'CountryGallery',
  });
  const props = h.context.renderView('cities').props;
  return () => { cursor = 0; return component(props); };
}

const recoveryNodes = tree => Array.isArray(tree) ? tree.flatMap(recoveryNodes) : tree && typeof tree === 'object'
  ? [tree, ...recoveryNodes(tree.props?.children)] : [];
const recoveryText = tree => Array.isArray(tree) ? tree.map(recoveryText).join('') : typeof tree === 'string' || typeof tree === 'number'
  ? String(tree) : tree?.props ? recoveryText(tree.props.children) : '';

function countryLinkHandler(h, cold = false) {
  const effect = locate(app, node => ts.isCallExpression(node) && node.expression.getText(app) === 'useEffect'
    && node.arguments[0].getText(app).includes('app.getLaunchUrl()')).arguments[0];
  let launch, warm;
  const start = evaluate(effect.getText(app), {
    ...h.context, ...modules({}, { URLSearchParams })('mobile/src/lib/deepLink.ts'),
    isNativePlatform: () => true, profileOwnerRef: {current:h.context.ownerId}, journeyGuideGuard: {current:null},
    isJourneyGuideUrl: () => false, tripInviteFromUrl: () => '', setPendingJourneyGuideLink() {}, setJourneyGuideMap() {},
    plugin: () => ({getLaunchUrl: () => ({then(fn) { launch=fn; }})}),
    addPluginListener: async (_,name,fn) => { if(name === 'appUrlOpen') warm=fn; },
  });
  const stop = start();
  return event => { (cold ? launch : warm)(event); stop(); };
}

for (const [locale, label] of Object.entries({ tr: 'Tüm ülkeler', en: 'All countries', sq: 'Të gjitha shtetet', ro: 'Toate țările' })) {
  for (const entry of ['cold web', 'cold native', 'warm Home', 'warm Profile', 'warm country']) {
    test(`${locale}: unsupported-country recovery reaches the unfiltered catalogue from ${entry}`, () => {
      const url = 'https://local.test/#/cities/ZZ';
      const h = appHarness({ locale, ...(entry === 'cold web' ? { href: url } : {}) });
      if (entry === 'warm Profile') h.context.navigate('profile');
      if (entry === 'warm country') h.context.openCityCountry('FR');
      if (entry !== 'cold web') countryLinkHandler(h, entry === 'cold native')({ url });
      assert.equal(h.state.activeView, 'cities'); assert.equal(h.state.cityDiscoveryCountry, 'ZZ');
      const incoming = h.context.renderView('cities').props;
      incoming.onQueryChange('no-such-city'); incoming.onSavedOnlyChange(true);
      h.context.savedCities = { owner: 'owner-a', codes: ['FCO'] };
      const render = countryRecoveryScreen(h, locale), tree = render();
      const recovery = recoveryNodes(tree).find(node => node.type === 'button' && recoveryText(node) === label);
      assert.ok(recovery, 'The labelled empty-state action is visible');
      recovery.props.onClick();
      assert.equal(new URL(h.window.location.href).hash, '#cities', 'Explicit All countries never resolves to the previous screen');
      assert.equal(h.state.activeView, 'cities'); assert.equal(h.state.cityDiscoveryCountry, null);
      assert.equal(h.state.cityDiscoveryQuery, ''); assert.equal(h.state.cityDiscoverySavedOnly, false);
      const local = render();
      assert.equal(recoveryNodes(local).find(node => node.type === 'input').props.value, '');
      assert.equal(recoveryNodes(local).filter(node => node.type === 'button' && node.props['aria-pressed'] === true).length, 1);
      assert.deepEqual(plain(h.context.savedCities), { owner: 'owner-a', codes: ['FCO'] });
      for (const key of ['savedCityRequests', 'events', 'readyRoutes', 'countryChoices']) assert.equal(h.state[key].length, 0, `${key}: recovery makes no provider, account or record mutation`);
      assert.equal(h.state.toolRequest, null); assert.equal(h.state.mapRequestId, 0);
    });
  }
}

test('City URLs survive refresh and Back, including switching cities without leaving the city view', () => {
  const h = appHarness();
  h.context.openCity('CDG'); assert.equal(h.window.location.href, 'https://local.test/#city/CDG');
  h.context.openCity('FCO'); assert.equal(h.window.location.href, 'https://local.test/#city/FCO'); assert.equal(h.state.cityCode, 'FCO');
  const depth = h.entries.length; h.context.openCity('FCO'); assert.equal(h.entries.length, depth, 'Reopening the current city does not add a duplicate history entry');
  const refreshed = appHarness({ href: h.window.location.href, historyEntries: h.entries, historyIndex: h.position });
  assert.equal(refreshed.state.cityCode, 'FCO'); assert.equal(refreshed.destination().props.destination.name, 'Rome');
  refreshed.context.goBack(); assert.equal(refreshed.state.cityCode, 'CDG'); assert.equal(refreshed.window.location.href, 'https://local.test/#city/CDG');
  h.window.history.back(); assert.equal(h.state.cityCode, 'CDG'); assert.equal(h.window.location.href, 'https://local.test/#city/CDG');
  h.window.history.back(); assert.equal(h.state.activeView, 'home'); assert.equal(h.window.location.href, 'https://local.test/#home');
});

test('All destinations retain the Home tab, exact city entry and account-scoped hearts across refresh and Back', () => {
  const h = appHarness();
  h.context.navigate('cities');
  assert.equal(h.state.activeView, 'cities');
  assert.equal(h.context.activeTabRef.current, 'home');
  assert.equal(h.window.location.href, 'https://local.test/#cities');
  h.context.savedCities = { owner: 'owner-a', codes: ['FCO'] };
  const screen = h.context.renderView('cities');
  assert.equal(screen.type, 'CityDiscoveryScreen');
  assert.deepEqual(plain(screen.props.savedCityCodes), ['FCO']);
  screen.props.onToggleCitySaved('CDG');
  assert.deepEqual(h.state.savedCityRequests, ['CDG']);
  screen.props.onQueryChange('Sırbistan');
  assert.equal(h.context.renderView('cities').props.initialQuery, 'Sırbistan');
  h.context.savedCities = { owner: 'another-owner', codes: ['FCO'] };
  assert.deepEqual(plain(h.context.renderView('cities').props.savedCityCodes), []);
  screen.props.onOpenCity('FCO');
  assert.equal(h.state.cityCode, 'FCO');
  h.context.goBack();
  assert.equal(h.state.activeView, 'cities');
  const refreshed = appHarness({ href: h.window.location.href, historyEntries: h.entries, historyIndex: h.position });
  assert.equal(refreshed.state.activeView, 'cities');
  refreshed.context.renderView('cities').props.onBack();
  assert.equal(refreshed.state.activeView, 'home');
});

test('Country catalogue history survives city entry, refresh, same-view country changes and a direct-link Back', () => {
  const h = appHarness(); h.context.navigate('cities');
  h.context.renderView('cities').props.onOpenCountry('FR');
  assert.equal(h.window.location.href, 'https://local.test/#cities/FR');
  assert.equal(h.context.renderView('cities').props.countryCode, 'FR');
  assert.equal(h.context.activeTabRef.current, 'home');
  h.context.openCity('CDG'); h.context.goBack();
  assert.equal(h.state.activeView, 'cities'); assert.equal(h.state.cityDiscoveryCountry, 'FR');
  const refreshed = appHarness({ href: h.window.location.href, historyEntries: h.entries, historyIndex: h.position });
  assert.equal(refreshed.context.renderView('cities').props.countryCode, 'FR');
  assert.equal(refreshed.window.location.href, 'https://local.test/#cities/FR');
  refreshed.context.goBack(); assert.equal(refreshed.state.cityDiscoveryCountry, null);
  assert.equal(refreshed.window.location.href, 'https://local.test/#cities');
  h.context.openCityCountry('IT');
  assert.equal(h.context.renderView('cities').props.countryCode, 'IT');
  const depth = h.entries.length; h.context.openCityCountry('IT'); assert.equal(h.entries.length, depth);
  h.context.openCityCountry('ZZ'); assert.equal(h.entries.length, depth);
  const deep = appHarness({ href: 'https://local.test/#cities/FR' });
  deep.context.goBack(); assert.equal(deep.state.activeView, 'cities'); assert.equal(deep.state.cityDiscoveryCountry, null);
  assert.equal(deep.window.location.href, 'https://local.test/#cities');
  for (const value of ['#cities/FR/extra', '#cities/F', '#cities/%46R', '#cities/FR?x', '#city/FCO']) assert.equal(navigation.cityCountryFromUrl(`https://local.test/${value}`), null);
  assert.equal(navigation.cityCountryFromUrl('https://local.test/#/cities/fr'), 'FR');
  for (const value of ['fr', ' FRA', '../FR', 'FR?x']) assert.throws(() => navigation.cityCatalogueHash(value), /invalid_country/);
});

test('Malformed city links cannot pick another destination, and unknown canonical-shaped codes have an explicit empty result', () => {
  for (const code of ['CDG', 'DPS', 'HND', 'FCO']) assert.equal(navigation.cityCodeFromUrl(`https://local.test/${navigation.cityHash(code)}`), code);
  assert.equal(navigation.cityCodeFromUrl('https://local.test/?from=home#/city/fco'), 'FCO');
  for (const hash of ['#city/', '#city/FCO/extra', '#city/%46CO', '#city/FC', '#city/FCO?next=home', '#city/<x>', '#profile']) assert.equal(navigation.cityCodeFromUrl(`https://local.test/${hash}`), null);
  for (const code of ['', 'fco', '../FCO', 'FCO?x', ' FCO']) assert.throws(() => navigation.cityHash(code), /invalid_destination/);
  const h = appHarness(); h.context.openCity('ZZZ'); assert.equal(h.state.activeView, 'home'); assert.equal(h.entries.length, 1);
  const invalid = appHarness({ href: 'https://local.test/#city/ZZZ' }); assert.equal(catalog.cityDestination('ZZZ', 'en'), null); assert.equal(invalid.destination().type, 'section');
});

test('Budget history preserves the canonical city across Back and refresh while ignoring unrelated or unbounded state', () => {
  const h = appHarness({ locale: 'sq' }); h.context.openCity('FCO'); h.destination().props.onBudget();
  assert.equal(h.state.cityBudgetRequest.query, 'Rome'); assert.equal(h.window.history.state.budgetCityQuery, 'Rome');
  h.context.navigate('costs', { budgetCityQuery: 'Paris' }); assert.equal(h.state.cityBudgetRequest.query, 'Paris');
  h.window.history.back(); assert.equal(h.state.cityBudgetRequest.query, 'Rome');
  const refreshed = appHarness({ href: h.window.location.href, historyEntries: h.entries, historyIndex: h.position });
  assert.equal(refreshed.state.cityBudgetRequest.query, 'Rome'); assert.equal(refreshed.window.history.state.budgetCityQuery, 'Rome');
  refreshed.context.goBack(); assert.equal(refreshed.state.activeView, 'city'); assert.equal(refreshed.state.cityCode, 'FCO');
  refreshed.context.goBack(); assert.equal(refreshed.state.activeView, 'home');
  const long = appHarness({ href: 'https://local.test/#costs', historyState: { budgetCityQuery: `  ${'a'.repeat(150)}  ` } });
  assert.equal(long.state.cityBudgetRequest.query.length, 120); assert.equal(long.window.history.state.budgetCityQuery.length, 120);
  for (const [href, budgetCityQuery] of [['#home', 'Rome'], ['#costs', 7], ['#costs', '   ']]) assert.equal(appHarness({ href: `https://local.test/${href}`, historyState: { budgetCityQuery } }).state.cityBudgetRequest, null);
  assert.equal(appHarness({ href: 'https://local.test/#city/FCO', historyState: { view: 'city', depth: 4000 } }).context.historyDepth.current, 1000);
  assert.equal(appHarness({ href: 'https://local.test/#city/FCO', historyState: { view: 'city', depth: -3 } }).context.historyDepth.current, 0);
  assert.equal(appHarness({ href: 'https://local.test/#home', historyState: { view: 'home', depth: 10 } }).context.historyDepth.current, 0);
});

test('City save uses one existing personal-pin document write and owner-filtered events, with no route or provider record', () => {
  const h = pinsHarness(), city = catalog.cityDestination('FCO', 'en'); let ownerChanges = 0, otherChanges = 0;
  const stop = h.api.subscribePersonalMapPins(() => ownerChanges++, 'owner-a'), other = h.api.subscribePersonalMapPins(() => otherChanges++, 'owner-b');
  assert.equal(h.api.toggleCityMapPin(city, 'owner-a'), true); assert.equal(h.state.writes, 1); assert.equal(h.state.removes, 0); assert.equal(h.storage.size, 1);
  const item = h.api.readPersonalMapPins('owner-a').items[0]; assert.equal(item.destinationCode, 'FCO'); assert.equal(item.name, 'Rome'); assert.equal(item.latitude, city.center.latitude);
  assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'destinationCode', 'id', 'inDay', 'latitude', 'longitude', 'name', 'note']);
  assert.match(item.id, /^personal\//); assert.equal(item.inDay, false); assert.equal(h.api.personalPinPlace(item).id, item.id);
  assert.equal(ownerChanges, 1); assert.equal(otherChanges, 0); assert.equal(h.api.readPersonalMapPins().items.length, 0); assert.equal(h.api.readPersonalMapPins('owner-b').items.length, 0);
  h.api.toggleCityMapPin(city); assert.equal(h.state.writes, 2); assert.equal(h.api.readPersonalMapPins().items.length, 1); assert.equal(h.api.readPersonalMapPins('owner-a').items.length, 1); stop(); other();
});

test('City un-save is code-based after rename and never deletes a user pin at exactly the same coordinates', () => {
  const h = pinsHarness(), city = catalog.cityDestination('FCO', 'en');
  const manual = h.api.savePersonalMapPin(city.center, 'My meeting spot', 'owner-a'); h.api.updatePersonalMapPin(manual.id, { note: 'Meet at noon', inDay: true }, 'owner-a');
  const keep = plain(h.api.readPersonalMapPins('owner-a').items[0]); h.api.toggleCityMapPin(city, 'owner-a');
  const saved = h.api.readPersonalMapPins('owner-a').items.find(item => item.destinationCode === 'FCO');
  h.api.updatePersonalMapPin(saved.id, { name: 'My renamed base', note: 'Private note', inDay: true }, 'owner-a');
  assert.equal(h.api.readPersonalMapPins('owner-a').items.find(item => item.id === saved.id).destinationCode, 'FCO');
  assert.equal(h.api.toggleCityMapPin({ ...city, name: 'Roma' }, 'owner-a'), false); assert.deepEqual(plain(h.api.readPersonalMapPins('owner-a').items), [keep]);
  assert.equal(h.api.toggleCityMapPin(city, 'owner-a'), true); const again = h.api.readPersonalMapPins('owner-a').items.find(item => item.destinationCode === 'FCO');
  assert.notEqual(again.id, saved.id); assert.equal(again.note, ''); assert.equal(again.inDay, false); assert.deepEqual(plain(h.api.readPersonalMapPins('owner-a').items.find(item => item.id === manual.id)), keep);
});

test('A stale city heart cannot erase a note when saving, or recreate a city when removing', () => {
  const h = pinsHarness(), city = catalog.cityDestination('CDG', 'tr');
  const ownerId = 'owner-a';
  h.api.toggleCityMapPin(city, ownerId);
  const item = h.api.readPersonalMapPins(ownerId).items[0];
  h.api.updatePersonalMapPin(item.id, { name: 'Base', note: 'At noon', inDay: true }, ownerId);
  for (const visible of [false, true]) {
    const before = plain(h.api.readPersonalMapPins(ownerId));
    const writes = h.state.writes;
    const notices = [];
    let refreshes = 0;
    const toggle = appFunction('toggleCitySaved', {
      ...catalog, ...h.api, Error, ownerId, locale: 'en', lastUiOwnerRef:{current:ownerId}, impact() {},
      savedCities: { owner: ownerId, codes: visible ? ['CDG'] : [], error: true },
      copy: (_tr, en) => en, showNotice: (...notice) => notices.push(notice),
      setSavedCityRefresh: fn => { refreshes = fn(refreshes); },
    });
    toggle(city.code);
    assert.deepEqual(plain(h.api.readPersonalMapPins(ownerId)), before);
    assert.equal(h.state.writes, writes);
    assert.equal(refreshes, 1);
    assert.equal(notices.length, 1);
    assert.match(notices[0][0], /already/i);
    if (!visible) h.api.removePersonalMapPin(item.id, ownerId);
  }
});

test('City undo keeps a renamed pin, note and day flag, supports retry, and cannot follow account switches', () => {
  for (const [locale, undo] of Object.entries({ tr:'Geri al', en:'Undo', sq:'Zhbëj', ro:'Anulează' })) {
    const h = pinsHarness(), city = catalog.cityDestination('CDG', locale), ownerId = 'owner-a';
    h.api.toggleCityMapPin(city, ownerId);
    const item = h.api.readPersonalMapPins(ownerId).items[0];
    h.api.updatePersonalMapPin(item.id, { name: 'Base', note: 'At noon', inDay: true }, ownerId);
    const before = plain(h.api.readPersonalMapPins(ownerId));
    const notices = [], lastUiOwnerRef = { current: ownerId };
    const toggle = appFunction('toggleCitySaved', {
      ...catalog, ...h.api, Error, ownerId, locale, lastUiOwnerRef, impact() {},
      savedCities: { owner: ownerId, codes: ['CDG'] }, copy: (...args) => args[{tr:0,en:1,sq:2}[locale] ?? 1],
      showNotice: (text, action) => notices.push({text, action}), setSavedCityRefresh() {},
    });
    toggle(city.code);
    assert.equal(h.api.readPersonalMapPins(ownerId).items.length, 0);
    assert.equal(notices.at(-1).action.label, undo);
    h.state.failWrite = true;
    notices.at(-1).action.onClick();
    assert.equal(notices.length, 2);
    assert.equal(h.api.readPersonalMapPins(ownerId).items.length, 0);
    h.state.failWrite = false;
    lastUiOwnerRef.current = 'owner-b';
    notices.at(-1).action.onClick();
    assert.equal(h.api.readPersonalMapPins(ownerId).items.length, 0);
    assert.equal(h.api.readPersonalMapPins('owner-b').items.length, 0);
    lastUiOwnerRef.current = ownerId;
    notices.at(-1).action.onClick();
    assert.deepEqual(plain(h.api.readPersonalMapPins(ownerId)), before);
    assert.equal(notices.at(-1).action, undefined);
  }
});

test('Undo after saving the same city elsewhere never duplicates its heart or overwrites the newer note', () => {
  const h = pinsHarness(), city = catalog.cityDestination('CDG', 'en');
  h.api.toggleCityMapPin(city);
  const removed = h.api.removePersonalMapPin(h.api.readPersonalMapPins().items[0].id);
  h.api.toggleCityMapPin(city);
  h.api.updatePersonalMapPin(h.api.readPersonalMapPins().items[0].id, { note: 'Second tab' });
  const before = plain(h.api.readPersonalMapPins());
  assert.throws(() => h.api.restorePersonalMapPin(removed), /city-exists/);
  assert.deepEqual(plain(h.api.readPersonalMapPins()), before);
});

test('All 50 city hearts fit the existing saved collection and removing one preserves every other city', () => {
  const h = pinsHarness(), cities = catalog.cityDestinations('tr');
  assert.equal(cities.length, 50);
  for (const city of cities) assert.equal(h.api.toggleCityMapPin(city, 'owner-a'), true);
  const saved = h.api.readPersonalMapPins('owner-a');
  assert.equal(saved.error, null);
  assert.equal(saved.items.length, 50);
  assert.equal(new Set(saved.items.map(item => item.destinationCode)).size, 50);
  assert.equal(h.api.readPersonalMapPins('owner-b').items.length, 0);
  const removed = cities[25];
  const preserved = plain(saved.items.filter(item => item.destinationCode !== removed.code));
  assert.equal(h.api.toggleCityMapPin(removed, 'owner-a'), false);
  assert.deepEqual(plain(h.api.readPersonalMapPins('owner-a').items), preserved);
});

test('Storage failures, copied owners and malformed destination metadata never overwrite prior city bookmarks', () => {
  const h = pinsHarness(), rome = catalog.cityDestination('FCO', 'en'), paris = catalog.cityDestination('CDG', 'en'); h.api.toggleCityMapPin(rome, 'owner-a');
  const key = h.state.writtenKeys[0], before = h.storage.get(key); let changes = 0; h.api.subscribePersonalMapPins(() => changes++, 'owner-a');
  h.state.failWrite = true; assert.throws(() => h.api.toggleCityMapPin(rome, 'owner-a'), /unavailable/); assert.throws(() => h.api.toggleCityMapPin(paris, 'owner-a'), /unavailable/);
  assert.equal(h.storage.get(key), before); assert.equal(h.state.writes, 1); assert.equal(h.state.removes, 0); assert.equal(changes, 0);
  h.state.failWrite = false; h.state.failRead = true; assert.throws(() => h.api.toggleCityMapPin(paris, 'owner-a'), /unavailable/); assert.equal(h.storage.get(key), before); h.state.failRead = false;
  h.api.toggleCityMapPin(paris, 'owner-b'); const otherKey = h.state.writtenKeys.at(-1); h.storage.set(otherKey, before);
  assert.equal(h.api.readPersonalMapPins('owner-b').error, 'corrupt'); assert.throws(() => h.api.toggleCityMapPin(paris, 'owner-b'), /corrupt/); assert.equal(h.storage.get(otherKey), before);
  const corrupt = JSON.parse(before); corrupt.items[0].destinationCode = 'fco'; h.storage.set(key, JSON.stringify(corrupt)); const raw = h.storage.get(key);
  assert.equal(h.api.readPersonalMapPins('owner-a').error, 'corrupt'); assert.throws(() => h.api.toggleCityMapPin(rome, 'owner-a'), /corrupt/); assert.equal(h.storage.get(key), raw);
});

test('The existing Places library count includes city bookmarks once and capacity never evicts earlier pins', () => {
  const h = pinsHarness(), rome = catalog.cityDestination('FCO', 'en'), paris = catalog.cityDestination('CDG', 'en');
  h.api.toggleCityMapPin(rome, 'owner-a'); h.api.savePersonalMapPin(rome.center, 'Another pin', 'owner-a');
  const plans = ast('mobile/src/screens/PlansScreen.tsx');
  const tripsBody = locate(plans, node => ts.isFunctionDeclaration(node) && node.name?.text === 'TripsScreen').body;
  const knownRoutesIndex = tripsBody.statements.findIndex(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(declaration => declaration.name.getText(plans) === 'knownRoutes'));
  assert.ok(knownRoutesIndex >= 0, 'Production known-route projection declaration exists');
  const knownRoutesProjection = tripsBody.statements.slice(knownRoutesIndex, knownRoutesIndex + 2);
  assert.ok(ts.isIfStatement(knownRoutesProjection[1]), 'Production queue projection remains part of the fixture boundary');
  const knownRoutesExpression = `(() => { ${knownRoutesProjection.map(node => node.getText(plans)).join('\n')} return knownRoutes; })()`;
  const count = () => {
    const context = { copy: (_tr, en) => en, ownerId: 'owner-a', routes: [], routeQueue: {}, cloudRoutes: [], savedEvents: [], favorites: [], savedPlaces: { items: [{ id: 'provider-a' }, { id: 'provider-b' }] }, personalPins: h.api.readPersonalMapPins('owner-a') };
    context.knownRoutes = evaluate(knownRoutesExpression, context);
    return evaluate(variable(plans, 'categories').getText(plans), context);
  };
  assert.equal(count().find(item => item.id === 'places').count, 4); assert.equal(count().find(item => item.id === 'routes').count, 0);
  h.api.toggleCityMapPin(rome, 'owner-a'); assert.equal(count().find(item => item.id === 'places').count, 3);
  h.api.toggleCityMapPin(rome, 'owner-a'); for (let i = 2; i < h.api.MAX_PERSONAL_MAP_PINS; i++) h.api.savePersonalMapPin(rome.center, `Pin ${i}`, 'owner-a');
  const before = h.storage.get(h.state.writtenKeys.at(-1)); assert.throws(() => h.api.toggleCityMapPin(paris, 'owner-a'), /full/); assert.equal(h.storage.get(h.state.writtenKeys.at(-1)), before);
  assert.equal(h.api.toggleCityMapPin(rome, 'owner-a'), false); assert.equal(h.api.toggleCityMapPin(paris, 'owner-a'), true); assert.equal(h.api.readPersonalMapPins('owner-a').items.length, 100);
});

test('App city actions retain canonical budget/event context and exact map points without saving a fake route', () => {
  for (const locale of ['tr', 'en', 'sq', 'ro']) {
    const h = appHarness({ locale }); h.context.openCity('FCO'); const city = h.destination().props.destination, actions = h.destination().props;
    actions.onBudget(); assert.equal(h.state.cityBudgetRequest.query, locale === 'tr' ? 'Roma' : 'Rome');
    actions.onEvents(); assert.deepEqual(h.state.events[0], { source: 'city', countryCode: 'IT', cityName: 'Rome', startDate: '2030-07-10', endDate: '2030-07-17' });
    actions.onMap(city.highlights[1]); assert.deepEqual(h.state.countryChoices, ['IT']); assert.equal(h.state.toolRequest.tool, 'map'); assert.equal(h.state.toolRequest.country, 'IT');
    assert.deepEqual(plain(h.state.toolRequest.mapSearch.center), { latitude: city.highlights[1].latitude, longitude: city.highlights[1].longitude }); assert.equal(h.state.toolRequest.mapSearch.label, city.highlights[1].name);
    actions.onPlan(); assert.deepEqual(plain(h.state.routeArea), { ...plain(city.center), name: city.name }); assert.equal(h.state.activeView, 'route'); assert.equal(h.state.routeResetToken, 1); assert.equal(h.state.mapRequestId, 1); assert.equal(h.state.readyRoutes.length, 0);
    actions.onOpenReadyRoute(); assert.equal(h.state.readyRoutes.length, 1); assert.equal(h.state.readyRoutes[0].route.destinationCode, 'FCO'); assert.equal(h.state.readyRoutes[0].kind, 'explore');
    h.context.openCity('HND'); h.destination().props.onOpenReadyRoute(); assert.equal(h.state.readyRoutes.length, 1, 'A city without a real ready route does not fabricate one');
    h.context.savedCities = { owner: 'previous-owner', codes: ['HND'] }; assert.equal(h.destination().props.saved, false, 'Another owner cannot flash a saved city');
  }
});

test('City map intents pass through App, Companion and Assistant without restoring the removed panel or accepting stale acknowledgments', () => {
  // Reuse the real component hook hosts without importing/registering their
  // other suites. Only React plumbing and unrelated child tools are mocked.
  const fixturePath = 'tests/travel-assistant/tool-navigation.mjs';
  const fixture = ts.createSourceFile(fixturePath, readFileSync(fixturePath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const firstTest = fixture.statements.findIndex(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(fixture) === 'test');
  assert.ok(firstTest > 0, 'Existing component fixture declarations are available');
  const setup = fixture.statements.slice(0, firstTest).filter(node => !ts.isImportDeclaration(node)).map(node => node.getText(fixture)).join('\n');
  const tools = vm.runInNewContext(`${setup}\n({ harness, companionHarness, nodes, find })`, {
    assert, existsSync, readFileSync, dirname: path.dirname, resolve: path.resolve, vm, ts,
  });
  const companionElement = locate(app, node => ts.isJsxSelfClosingElement(node) && node.tagName.getText(app) === 'TravelCompanionScreen');
  const remountKey = companionElement.attributes.properties.find(node => ts.isJsxAttribute(node) && node.name.text === 'key').initializer.expression;
  const pipe = (props, incoming = props.initialMapSearch) => {
    const companion = tools.companionHarness({ ...props, initialMapSearch: incoming });
    const assistant = tools.harness();
    const map = () => {
      assert.equal(tools.nodes(companion.render()).some(node => node.type === 'MapNearbyIdeas'), false);
      const child = companion.assistant();
      assert.ok(child, 'The real Companion exposes its Assistant');
      assert.equal(Object.hasOwn(child.props, 'nearbyIdeas'), false);
      assistant.render(child.props);
      // The shared host runs effects after commit; render their state update.
      const view = assistant.render(child.props);
      assert.equal(tools.nodes(view).some(node => node.type === 'MapNearbyIdeas'), false);
      const result = tools.find(view, 'TravelMap');
      assert.ok(result, 'The real Assistant keeps the unified map available');
      assert.equal(Object.hasOwn(result.props, 'nearbyIdeas'), false);
      return result;
    };
    return { companion, map, render: () => companion.render() };
  };
  for (const locale of ['tr', 'en', 'sq', 'ro']) {
    const h = appHarness({ locale });
    Object.assign(h.context, { TravelCompanionScreen: 'TravelCompanionScreen', activeTrip: null, auth: { accessToken: '' } });
    h.context.openCity('OTP');
    const actions = h.destination().props, city = actions.destination;
    actions.onSearchPlace('Palatul Parlamentului');
    const first = h.state.toolRequest.mapSearch, firstKey = evaluate(remountKey.getText(app), h.context);
    assert.equal(h.state.activeView, 'companion');
    assert.deepEqual(plain(first), { id: first.id, query: 'Palatul Parlamentului, Bucharest', center: plain(city.center), label: city.name });
    assert.ok(Number.isInteger(first.id) && first.id > 0);
    const firstAppChild = h.context.renderView('companion');
    assert.equal(firstAppChild.props.initialMapSearch, first, 'App forwards its exact incoming city intent');
    assert.equal(firstAppChild.props.initialCountry, 'RO');
    const old = pipe(firstAppChild.props);
    assert.equal(old.map().props.nearbySearch, first);
    old.map().props.onNearbySearchHandled(first.id + 1); old.render();
    assert.equal(old.map().props.nearbySearch, first, 'An unrelated acknowledgment cannot discard the current city request');

    actions.onSearchPlace('Romanian Athenaeum');
    const next = h.state.toolRequest.mapSearch, nextKey = evaluate(remountKey.getText(app), h.context);
    assert.equal(next.id, first.id + 1, 'New city requests retain the App-owned monotonic id sequence');
    assert.notEqual(nextKey, firstKey, 'App remounts the Companion for the new request');
    const nextAppChild = h.context.renderView('companion'), current = pipe(nextAppChild.props);
    assert.equal(current.map().props.nearbySearch, next);
    assert.deepEqual(plain(next), { id: next.id, query: 'Romanian Athenaeum, Bucharest', center: plain(city.center), label: city.name });
    current.map().props.onNearbySearchHandled(first.id); current.render();
    assert.equal(current.map().props.nearbySearch, next, 'An old completion cannot consume the newer city intent');
    current.map().props.onNearbySearchHandled(next.id); current.render();
    assert.equal(current.map().props.nearbySearch, undefined, 'Only the matching completion consumes the current request');
    current.render(); assert.equal(current.map().props.nearbySearch, undefined, 'A consumed request does not replay');

    const categorized = { ...next, category: 'museum' }, typed = pipe(nextAppChild.props, categorized);
    assert.equal(typed.map().props.nearbySearch, categorized, 'Optional provider category, query, coordinates, label and id pass through unchanged');
    assert.equal(typed.map().props.nearbySearch.category, 'museum');
    typed.map().props.onNearbySearchHandled(categorized.id); typed.render();
    assert.equal(typed.map().props.nearbySearch, undefined);
  }
});

test('Country-wide search exits country and saved-only scopes while keeping the actual query', () => {
  const h = appHarness(); h.context.openCityCountry('RO');
  const view = h.context.renderView('cities');
  view.props.onQueryChange('Fransa'); view.props.onSavedOnlyChange(true);
  assert.equal(h.context.renderView('cities').props.initialSavedOnly, true);
  view.props.onSearchAllCountries('  Fransa  ');
  assert.equal(new URL(h.window.location.href).hash, '#cities');
  const all = h.context.renderView('cities');
  assert.equal(all.props.countryCode, null);
  assert.equal(all.props.initialQuery, 'Fransa');
  assert.equal(all.props.initialSavedOnly, false);
  assert.deepEqual(h.state.savedCityRequests, [], 'Changing catalogue scope never modifies bookmarks');
});

test('Saved-city view preference follows the actual App city roundtrip without becoming a second collection', () => {
  const h = appHarness(); h.context.openCityCountry('RO');
  h.context.renderView('cities').props.onSavedOnlyChange(true);
  h.context.renderView('cities').props.onOpenCity('OTP');
  h.destination().props.onBack();
  assert.equal(new URL(h.window.location.href).hash, '#cities/RO');
  assert.equal(h.context.renderView('cities').props.initialSavedOnly, true);
  assert.deepEqual(h.state.savedCityRequests, []);
});

test('Unlocated editorial places search around the city without inventing precise venue coordinates', () => {
  for (const locale of ['tr', 'en', 'sq', 'ro']) {
    const h = appHarness({ locale }); h.context.openCity('OTP');
    const view = h.destination();
    view.props.onSearchPlace('Palatul Parlamentului');
    assert.equal(h.state.activeView, 'companion');
    const search = h.state.toolRequest.mapSearch;
    assert.equal(h.state.toolRequest.country, 'RO');
    assert.deepEqual(plain(search.center), plain(view.props.destination.center));
    assert.equal(search.label, view.props.destination.name, 'The map context identifies the city, not a false venue pin');
    assert.equal(search.query, 'Palatul Parlamentului, Bucharest', 'The map provider receives an international city name in every UI language');
    assert.deepEqual(h.state.savedCityRequests, []);
  }
});

test('App keeps failed bookmark reads distinct from a real empty result without leaking an old owner', () => {
  const effect = locate(app, node => ts.isCallExpression(node) && node.expression.getText(app) === 'useEffect' && node.arguments[0]?.getText(app).includes('const state = readPersonalMapPins(ownerId)'));
  for (const owner of ['owner-a', 'owner-b']) {
    let saved = { owner: 'owner-a', codes: ['FCO'] }, result = { items: [], error: 'storage_unavailable' }, refresh;
    const reads = [], globals = { ownerId: owner,
      readPersonalMapPins: id => { reads.push(id); return result; },
      setSavedCities: value => { saved = typeof value === 'function' ? value(saved) : value; },
      subscribePersonalMapPins: (callback, id) => { assert.equal(id, owner); refresh = callback; return () => {}; },
    };
    evaluate(effect.arguments[0].getText(app), globals)();
    assert.equal(saved.error, true); assert.equal(saved.owner, owner);
    assert.deepEqual(plain(saved.codes), owner === 'owner-a' ? ['FCO'] : [], 'An unavailable read can retain only the same owner’s last known view');
    result = { items: [{ destinationCode: 'OTP' }], error: null }; refresh();
    assert.equal(saved.error, false); assert.deepEqual(plain(saved.codes), ['OTP']);
    result = { items: [], error: null }; refresh();
    assert.equal(saved.error, false); assert.deepEqual(plain(saved.codes), [], 'A successful empty document is really empty');
    assert.deepEqual(reads, [owner, owner, owner]);
  }
  const h = appHarness(); h.context.navigate('cities');
  h.context.savedCities = { owner: 'owner-a', codes: ['FCO'], error: true };
  assert.equal(h.context.renderView('cities').props.savedUnavailable, true);
  h.context.renderView('cities').props.onRetrySaved();
  assert.equal(h.state.savedCityRefresh, 1); assert.deepEqual(h.state.savedCityRequests, []);
  h.context.savedCities = { owner: 'other-owner', codes: ['FCO'], error: true };
  assert.equal(h.context.renderView('cities').props.savedUnavailable, false);
  assert.deepEqual(plain(h.context.renderView('cities').props.savedCityCodes), []);
});
