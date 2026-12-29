import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

const jsx = (type, props, key) => ({ type, props, key });
function nodes(value) {
  if (!value || typeof value !== 'object') return [];
  return [value, ...[value.props?.children].flat(Infinity).flatMap(nodes)];
}
function text(value) {
  if (Array.isArray(value)) return value.map(text).join('');
  return value?.props ? text(value.props.children) : typeof value === 'string' ? value : '';
}
function sharedHeader(view) {
  const headers = nodes(view).filter(node => node.type === 'header' && node.props.className?.split(' ').includes('shared-topbar'));
  assert.equal(headers.length, 1, 'Every screen uses exactly one shared application header');
  return headers[0];
}
function headerButton(view, icon) {
  const button = nodes(sharedHeader(view)).find(node => node.type === 'button' && nodes(node).some(child => child.type === 'Icon' && child.props.name === icon));
  assert.ok(button, `The shared header exposes the ${icon} action`);
  return button;
}
function assertNoHeaderMenu(view) {
  assert.equal(nodes(sharedHeader(view)).some(node => node.type === 'Icon' && node.props.name === 'menu'), false, 'Navigation no longer exposes a hamburger action');
}
function notificationBadge(view) {
  return nodes(headerButton(view, 'bell')).find(node => node.props?.className === 'notification-badge');
}

function pureModules(globals = {}) {
  const cache = new Map();
  const load = filename => {
    const full = resolve(filename);
    if (cache.has(full)) return cache.get(full).exports;
    if (/\.(webp|png|svg)$/.test(full)) return full;
    if (full.endsWith('.json')) return JSON.parse(readFileSync(full, 'utf8'));
    const fixtureModule = { exports: {} }; cache.set(full, fixtureModule);
    const compiled = ts.transpileModule(readFileSync(full, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, { Date, Intl, URL, crypto: globalThis.crypto, ...globals })(id => {
      const actualLocale = realLocaleModule(id); if (actualLocale) return actualLocale;
      if (!id.startsWith('.')) throw Error(`Unexpected pure navigation dependency: ${id}`);
      const base = resolve(dirname(full), id);
      const target = [base, `${base}.ts`, `${base}.tsx`].find(existsSync);
      if (!target) throw Error(`Missing pure navigation dependency: ${id}`);
      return load(target);
    }, fixtureModule, fixtureModule.exports);
    return fixtureModule.exports;
  };
  return load;
}
const cityModules = pureModules();
const cityCatalog = cityModules('mobile/src/data/cityDestinations.ts');
const cityNavigation = cityModules('mobile/src/lib/cityNavigation.ts');

function appHarness({ releaseSeen = true, releasePersistence, initialView = 'route', locale = 'tr', nativeStatus = false, inAppNotifications = true, onboardingDone = true, runWelcomeEffects = false, runNavigationEffects = false, runOwnerEffects = false, pendingWelcome = null } = {}) {
  // Run the real App event handlers. Native services and effects are excluded;
  // React state/ref slots and JSX keys let this catch an accidental remount.
  const slots = []; let cursor = 0;
  const calls = { clearedTrips: [], history: [], scroll: [], focus: 0, releaseSeen: [], statusStyle: [], statusBackground: [], statusOverlay: [], identity: [], metadata: [] };
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, next => { slots[index].value = typeof next === 'function' ? next(slots[index].value) : next; }];
    },
    useRef(initial) { const index = cursor++; if (!slots[index]) slots[index] = { current: initial }; return slots[index]; },
    useMemo: factory => factory(), useCallback: callback => callback,
    useEffect(effect, deps) {
      const index = cursor++, previous = slots[index];
      const changed = !previous || !deps || deps.some((value, i) => !Object.is(value, previous.deps?.[i]));
      slots[index] = { deps };
      // Execute only the native status-bar effects with their real dependencies.
      // The rest of App's lifecycle would require unrelated native services.
      if (changed && ((nativeStatus && effect.toString().includes('"StatusBar"')) || (runWelcomeEffects && effect.toString().includes("auth.user.user_metadata")) || (runNavigationEffects && effect.toString().includes("previousRestoration")) || (runOwnerEffects && effect.toString().includes('const nextOwner')) || effect.toString().includes('scrollKeyRef.current = scrollKey') || effect.toString().includes('profileOwnerRef.current = ownerId'))) effect();
    },
    useLayoutEffect(effect, deps) { return react.useEffect(effect, deps); },
    startTransition: work => work(),
    lazy: loader => `Lazy:${loader.toString()}`, Suspense: 'Suspense', Activity: 'Activity',
  };
  const auth = { user: null, accessToken: '', updateProfile: async (name, username) => { calls.metadata.push({name, username}); } };
  const identityApi = { completeUserProfile: async (owner, username, token) => { calls.identity.push({owner, username, token}); }, getSupabaseDataErrorMessage: (failure, fallback) => failure?.message || fallback };
  const themeListeners = new Set();
  const theme = { resolved: 'light', preference: 'system', notify: () => themeListeners.forEach(update => update()) };
  const savedByOwner = new Map();
  const storage = {
    getMobilePreferences: () => ({ inAppNotifications }), getGuestDataSummary: () => ({ total: 0 }), hasCompletedOnboarding: () => onboardingDone, completeOnboarding: () => { onboardingDone = true; }, hasSeenRelease: () => releaseSeen,
    markReleaseSeen: id => { calls.releaseSeen.push(id); return releasePersistence; },
    getSavedRoutePlans: owner => savedByOwner.get(owner || 'guest') || [],
    saveRoutePlan: (item, owner) => savedByOwner.set(owner || 'guest', [item, ...storage.getSavedRoutePlans(owner).filter(saved => saved.id !== item.id)]),
    deleteRoutePlan: (id, owner) => savedByOwner.set(owner || 'guest', storage.getSavedRoutePlans(owner).filter(saved => saved.id !== id)),
  };
  const inspirationModule = { exports: {} };
  const inspirationCode = ts.transpileModule(readFileSync(new URL('../mobile/src/lib/inspirationRoutes.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${inspirationCode}\n})`, { Date })(name => name === './storage' ? storage : { createId: () => 'fixture-generation' }, inspirationModule, inspirationModule.exports);
  const guideStore = new Map();
  const guideStorage = { getItem: key => guideStore.get(key) || null, setItem: (key,value) => guideStore.set(key,value), removeItem: key => guideStore.delete(key) };
  const guideModule = { exports: {} };
  const guideCode = ts.transpileModule(readFileSync('mobile/src/lib/appGuide.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(`(function(require,module,exports){${guideCode}\n})`,{window:{localStorage:guideStorage,sessionStorage:guideStorage}})(()=>({}),guideModule,guideModule.exports);
  const welcomeModule = { exports: {} };
  const welcomeCode = ts.transpileModule(readFileSync('mobile/src/lib/onboardingPreferences.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(`(function(require,module,exports){${welcomeCode}\n})`,{window:{localStorage:guideStorage}})(()=>({}),welcomeModule,welcomeModule.exports);
  if (pendingWelcome) guideModule.exports.rememberWelcomeDestination(pendingWelcome);
  // This fixture is also evaluated in a restricted VM without DOM EventTarget.
  const pinListeners = new Map();
  const pinWindow = {
    addEventListener(name, listener) { if (!pinListeners.has(name)) pinListeners.set(name, new Set()); pinListeners.get(name).add(listener); },
    removeEventListener(name, listener) { pinListeners.get(name)?.delete(listener); },
    dispatchEvent(event) { pinListeners.get(event.type)?.forEach(listener => listener(event)); return true; },
  };
  class PinChangeEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } }
  const personalPins = pureModules({ localStorage: guideStorage, window: pinWindow, CustomEvent: PinChangeEvent })('mobile/src/lib/personalMapPins.ts');
  const imports = {
    './data/cityDestinations': cityCatalog,
    './lib/cityNavigation': cityNavigation,
    './lib/personalMapPins': personalPins,
    './lib/appGuide': guideModule.exports,
    './lib/activeTripContext': { useActiveTripContext: () => null },
    './components/lazyPage': { lazyPage: react.lazy },
    './lib/journeyLiveActivity': { syncJourneyLiveActivityOwner: async () => {} },
    './lib/dates': { localIsoDate: (offset = 0) => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; } },
    './lib/onboardingPreferences': welcomeModule.exports,
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    'react-dom': { createPortal: value => value },
    './hooks/useAuth': { useAuth: () => auth },
    './lib/supabaseData': identityApi,
    // The authenticated budget lifecycle has its own hook/component tests.
    './hooks/useBudgetSignInResume': { useBudgetSignInResume: options => { calls.budgetResume = options; } },
    './lib/budgetSignInResume': { clearBudgetSignInResume: () => {}, hasBudgetSignInResume: () => false, prepareBudgetSignInResume: () => true },
    './lib/theme': {
      getThemeSnapshot: () => theme,
      subscribeTheme: update => { themeListeners.add(update); return () => themeListeners.delete(update); },
      THEME_COLORS: { dark: '#101b2d', light: '#0877b8' },
    },
    './lib/i18n': { useI18n: () => ({ locale, copy: (tr, en) => locale === 'tr' ? tr : en, setLocale: () => {} }) },
    './lib/pageHistory': cityModules('mobile/src/lib/pageHistory.ts'),
    './lib/native': { impact: async () => {} },
    './lib/capacitor': {
      isNativePlatform: () => nativeStatus,
      plugin: name => name === 'StatusBar' ? {
        setStyle: async value => calls.statusStyle.push(value),
        setBackgroundColor: async value => calls.statusBackground.push(value),
        setOverlaysWebView: async value => calls.statusOverlay.push(value),
      } : null,
    },
    './lib/tripCollaboration': { pendingTripInvite: () => '' },
    './lib/storage': storage,
    './lib/offlineTrips': { clearOfflineTrips: owner => calls.clearedTrips.push(owner) },
    './lib/inspirationRoutes': inspirationModule.exports,
  };
  const code = ts.transpileModule(readFileSync(new URL('../mobile/src/App.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const output = { exports: {} };
  const navigationListeners = new Map();
  const historyFrames=[{state:null,href:`https://test.invalid/#${initialView}`}];let historyIndex=0;
  const writeHistory=(replace,args)=>{
    calls.history.push(args);
    const frame={state:args[0],href:new URL(args[2],window.location.href).href};
    if(replace)historyFrames[historyIndex]=frame;
    else{historyFrames.splice(historyIndex+1);historyFrames.push(frame);historyIndex++;}
    window.history.state=frame.state;window.location.href=frame.href;
  };
  const window = {
      addEventListener: (event, fn) => navigationListeners.set(event, fn), removeEventListener: event => navigationListeners.delete(event),
      location: { href: `https://test.invalid/#${initialView}`, origin: 'https://test.invalid' },
      history: { state:null,scrollRestoration:'auto',pushState: (...args) => writeHistory(false,args), replaceState: (...args) => writeHistory(true,args),back(){if(historyIndex===0)return;const frame=historyFrames[--historyIndex];window.history.state=frame.state;window.location.href=frame.href;navigationListeners.get('popstate')?.({state:frame.state});} },
      scrollY: 0, matchMedia: () => ({ matches: true }), scrollTo: value => { calls.scroll.push(value); window.scrollY = value.top; }, requestAnimationFrame: fn => fn(),
      setTimeout: () => 1, clearTimeout: () => {},
  };
  const document = { body: {}, querySelector: selector =>
    selector === '.offline-banner' && window.bannerHeight ? {getBoundingClientRect: () => ({height:window.bannerHeight})} : null };
  class Element {}
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, {
    URL, Error, navigator: { onLine: true }, Element, document, window,
  })(name => imports[name] || new Proxy({}, { get: (_, key) => String(key) }), output, output.exports);
  const render = () => { cursor = 0; return output.exports.default(); };
  const planner = view => nodes(view).find(node => typeof node.type === 'string' && node.type.startsWith('Lazy:') && node.type.includes('RouteAssistantScreen'));
  const bottomButton = (view, label) => nodes(nodes(view).find(node => node.type === 'nav' && node.props.className === 'bottom-nav')).find(node => node.type === 'button' && text(node.props.children) === label);
  const screen = (view, name) => nodes(view).find(node => typeof node.type === 'string' && (node.type === name || (node.type.startsWith('Lazy:') && node.type.includes(name))));
  const plannerPane = view => nodes(view).find(node => node.type === 'NavigationPane' && planner(node));
  return { render, planner, bottomButton, screen, plannerPane, calls, window, Element, document, auth, identityApi, theme, storage, savedByOwner, navigationListeners, guide: guideModule.exports, welcome: welcomeModule.exports };
}

test('A tap on a dialog icon supplies the missing WebKit return target without scrolling or refocusing it', () => {
  const { render, Element, document } = appHarness({ initialView: 'home' });
  const view = render(), bell = headerButton(view, 'bell');
  assert.equal(bell.props['aria-haspopup'], 'dialog');
  const capture = nodes(view).find(node => node.props?.className?.split(' ').includes('app-shell')).props.onClickCapture;
  const calls = [];
  const button = { focus(options) { calls.push(options.preventScroll); document.activeElement = button; } };
  const icon = Object.assign(new Element(), { closest: selector => selector === 'button[aria-haspopup="dialog"]' ? button : null });
  capture({ target: Object.assign(new Element(), { closest: () => null }) });
  assert.deepEqual(calls, []);
  capture({ target: icon });
  capture({ target: icon });
  assert.deepEqual(calls, [true]);
  document.activeElement = new Element();
  button.type = 'submit';
  button.form = { contains: element => element === document.activeElement };
  capture({ target: icon, detail: 0 });
  assert.deepEqual(calls, [true], 'Implicit keyboard submission keeps the search field as opener');
  capture({ target: icon, detail: 1 });
  assert.deepEqual(calls, [true, true]);
});

test('Planner preserves its draft across repeated Plans selection and home shortcut round trips without duplicate history', () => {
  const { render, planner, bottomButton, screen, calls } = appHarness();
  let view = render();
  nodes(view).find(node => node.type === 'main').props.ref.current = { focus: () => calls.focus++ };
  const originalKey = planner(view).key;
  assert.ok(originalKey); assert.equal(typeof planner(view).props.onNavigate, 'function');
  bottomButton(view, 'Planlar').props.onClick(); view = render();
  assert.equal(planner(view).key, originalKey, 'Opening Plans must not remount the hidden draft');
  bottomButton(view, 'Planlar').props.onClick(); view = render();
  assert.equal(planner(view).key, originalKey, 'Reselecting the active tab preserves the draft');
  assert.equal(calls.history.length, 1); assert.equal(calls.focus, 2); assert.equal(calls.scroll.length, 1);
  assert.ok(calls.scroll.every(value => value.top === 0 && value.behavior === 'auto'));
  screen(view, 'PlansScreen').props.onNavigate('route'); view = render();
  assert.equal(planner(view).key, originalKey, 'The real new-route entry reuses the retained planner');
  bottomButton(view, 'Keşfet').props.onClick(); view = render();
  screen(view, 'HomeScreen').props.onNavigate('route'); view = render();
  assert.equal(calls.history.length, 4); assert.equal(planner(view).key, originalKey, 'Returning to Plan keeps the existing draft');
  assert.equal(nodes(view).filter(node => node.type === 'Activity' && node.props.mode === 'visible').length, 1);
  bottomButton(view, 'Keşfet').props.onClick(); view = render();
  assert.equal(nodes(view).filter(node => node.type === 'Activity' && node.props.mode === 'visible').length, 0, 'Hidden drafts have no active effects');
  assert.ok(planner(view), 'The hidden planner keeps its state tree');
});

test('New route seeds reset Plan scroll; ordinary tab returns preserve the existing position and draft', () => {
  for (const [source, screenName, kind] of [['home', 'HomeScreen', 'explore'], ['explore', 'ExploreScreen', 'explore'], ['surprise', 'SurpriseScreen', 'surprise']]) {
    const { render, planner, plannerPane, bottomButton, screen, window } = appHarness();
    let view = render();
    const draftKey = planner(view).key;
    window.scrollY = 940;
    bottomButton(view, 'Keşfet').props.onClick(); view = render();
    screen(view, 'HomeScreen').props.onNavigate('route'); view = render();
    assert.equal(plannerPane(view).props.restoreTop, 940, 'An ordinary return restores the prior form position');
    assert.equal(planner(view).key, draftKey);
    window.scrollY = 670;
    bottomButton(view, 'Keşfet').props.onClick(); view = render();
    if (source !== 'home') {
      screen(view, 'HomeScreen').props.onNavigate('explore'); view = render();
      if (source === 'surprise') { screen(view, 'ExploreScreen').props.onSurprise({ id: 'surprise-preview', destinationCode: 'FCO' }); view = render(); }
    }
    const seed = { id: `${source}-new-destination`, destinationCode: 'FCO' };
    screen(view, screenName).props.onBuildRoute(seed); view = render();
    assert.equal(plannerPane(view).props.restoreTop, 0, `${source}: new destination opens at the form heading`);
    assert.equal(planner(view).props.surpriseRoute, seed);
    assert.equal(planner(view).props.routeSeedKind, kind);
    assert.equal(planner(view).key, draftKey, 'A new seed does not unnecessarily remount the planner');
  }
});

test('Saved events shortcut opens the events category and regular Saved tab returns to its overview', () => {
  const { render, screen, bottomButton } = appHarness();
  let view = render();
  bottomButton(view, 'Keşfet').props.onClick(); view = render();
  screen(view, 'HomeScreen').props.onNavigate('events'); view = render();
  screen(view, 'EventsScreen').props.onOpenSaved(); view = render();
  assert.equal(screen(view, 'PlansScreen').props.initialSection, 'events');
  bottomButton(view, 'Keşfet').props.onClick(); view = render();
  bottomButton(view, 'Planlar').props.onClick(); view = render();
  assert.equal(screen(view, 'PlansScreen').props.initialSection, 'all');
});

test('Offline tab positions follow the content, even on a partial banner or a late scroll', () => {
  for (const [scroll, contentTop] of [[0, null], [28, -24], [52, 0], [300, 248]]) {
    const h = appHarness({ initialView: 'home', runNavigationEffects: true });
    let view = h.render();
    h.window.bannerHeight = 52;
    h.bottomButton(view, 'Planlar').props.onClick();
    h.window.scrollY = scroll;
    h.navigationListeners.get('scroll')();
    h.render();
    h.window.scrollY = 0;
    h.window.bannerHeight = 0;
    h.window.history.back();
    view = h.render();
    const saved = nodes(view).find(node => node.type === 'NavigationPane' && h.screen(node, 'HomeScreen')).props.restoreTop;
    if (scroll === 0) assert.equal(saved, 0);
    else assert.equal(saved.contentTop, contentTop);
  }
});

test('A superseded tab load never changes the slide direction, scroll history or Back destination', () => {
  const h = appHarness({ initialView: 'home', runNavigationEffects: true });
  let view = h.render();
  h.window.scrollY = 130;
  h.bottomButton(view, 'Profil').props.onClick();
  // Hold the first render as Suspense does while a screen module is loading.
  assert.equal(h.window.history.state.view, 'home');
  h.window.scrollY = 170;
  h.bottomButton(view, 'Planlar').props.onClick();
  view = h.render();
  const pane = name => nodes(view).find(node => node.type === 'NavigationPane' && h.screen(node, name)).props;
  assert.equal(pane('PlansScreen').direction, 'forward');
  assert.equal(h.window.history.state.depth, 1);
  h.window.scrollY = 0;
  h.window.history.back();
  view = h.render();
  assert.equal(pane('HomeScreen').direction, 'back');
  assert.equal(pane('HomeScreen').restoreTop, 170);
  assert.deepEqual(h.calls.history.map(call => call[2]), ['#home', '#trips']);
});

test('Back restores the final scroll position even when the user moves during a delayed city load', () => {
  const h = appHarness({ initialView: 'home', runNavigationEffects: true });
  let view = h.render();
  h.window.scrollY = 130;
  h.screen(view, 'HomeScreen').props.onOpenCity('CDG');
  assert.equal(h.window.history.state.view, 'home');
  h.window.scrollY = 225;
  h.navigationListeners.get('scroll')();
  view = h.render();
  assert.equal(h.window.history.state.cityCode, 'CDG');
  h.window.scrollY = 0;
  h.window.history.back();
  view = h.render();
  const home = nodes(view).find(node => node.type === 'NavigationPane' && h.screen(node, 'HomeScreen'));
  assert.equal(home.props.restoreTop, 225);
});

test('Selecting the visible tab cancels an unfinished switch without scrolling or adding a history entry', () => {
  const h = appHarness({ initialView: 'home', runNavigationEffects: true });
  let view = h.render();
  h.window.scrollY = 130;
  h.bottomButton(view, 'Profil').props.onClick();
  h.bottomButton(view, 'Keşfet').props.onClick();
  view = h.render();
  assert.ok(h.screen(view, 'HomeScreen'));
  assert.equal(h.window.scrollY, 130);
  assert.equal(h.calls.history.length, 1);
  h.bottomButton(view, 'Keşfet').props.onClick();
  assert.equal(h.window.scrollY, 0, 'A regular reselect still scrolls to the top');
});

test('Tab, detail and history animations follow their direction and restore independent catalogue scroll positions', () => {
  const h = appHarness({initialView:'home', runNavigationEffects:true});
  let view = h.render();
  const pane = name => nodes(view).find(n => n.type === 'NavigationPane' && h.screen(n, name)).props;
  const click = button => { button.props.onClick(); view = h.render(); };
  assert.equal(pane('HomeScreen').direction, 'initial');
  click(h.bottomButton(view, 'Araçlar'));
  assert.equal(pane('TravelCompanionScreen').direction, 'forward');
  click(h.bottomButton(view, 'Planlar'));
  assert.equal(pane('PlansScreen').direction, 'back');
  click(h.bottomButton(view, 'Keşfet'));
  h.window.scrollY = 130;
  h.screen(view, 'HomeScreen').props.onOpenAllCities(); view = h.render();
  assert.equal(pane('CityDiscoveryScreen').detail, true);
  h.window.scrollY = 376;
  h.screen(view, 'CityDiscoveryScreen').props.onOpenCountry('FR'); view = h.render();
  const country = {...h.window.history.state};
  assert.equal(pane('CityDiscoveryScreen').direction, 'forward');
  assert.equal(pane('CityDiscoveryScreen').restoreTop, 0);
  h.window.scrollY = 50;
  h.screen(view, 'CityDiscoveryScreen').props.onBack(); view = h.render();
  assert.equal(pane('CityDiscoveryScreen').direction, 'back');
  assert.equal(pane('CityDiscoveryScreen').restoreTop, 376);
  h.window.location.href = 'https://test.invalid/#cities/FR';
  h.navigationListeners.get('popstate')({state:country}); view = h.render();
  assert.equal(pane('CityDiscoveryScreen').direction, 'forward');
  assert.equal(pane('CityDiscoveryScreen').restoreTop, 50);
  click(h.bottomButton(view, 'Keşfet'));
  assert.equal(pane('HomeScreen').detail, false);
  assert.equal(pane('HomeScreen').direction, 'back');
  assert.equal(pane('HomeScreen').restoreTop, 130);
  h.screen(view, 'HomeScreen').props.onOpenAllCities(); view = h.render();
  assert.equal(pane('CityDiscoveryScreen').restoreTop, 0, 'A fresh entry starts at the top');
});

test('A country has its own search and saved filter, even after a second all-country search and two Back steps', () => {
  const h=appHarness({initialView:'home',runNavigationEffects:true});
  const catalogue=()=>h.screen(h.render(),'CityDiscoveryScreen').props;
  h.screen(h.render(),'HomeScreen').props.onOpenAllCities();
  catalogue().onQueryChange('France');
  h.window.scrollY=530;
  catalogue().onOpenCountry('FR');
  assert.equal(catalogue().initialQuery,'France');
  catalogue().onQueryChange('Paris');
  catalogue().onSavedOnlyChange(true);
  h.window.scrollY=238;
  catalogue().onSearchAllCountries(' Paris ');
  assert.equal(catalogue().initialSavedOnly,false);
  assert.equal(catalogue().initialQuery,'Paris');
  catalogue().onQueryChange('A temporary private query');
  h.window.scrollY=28;
  catalogue().onBack();
  const restored=catalogue();
  assert.equal(restored.countryCode,'FR');
  assert.equal(restored.initialQuery,'Paris');
  assert.equal(restored.initialSavedOnly,true);
  const pane=()=>nodes(h.render()).find(node=>node.type==='NavigationPane'&&h.screen(node,'CityDiscoveryScreen'));
  assert.equal(pane().props.restoreTop,238);
  h.window.scrollY=238;
  restored.onBack();
  assert.equal(catalogue().initialQuery,'France');
  assert.equal(catalogue().initialSavedOnly,false);
  assert.equal(pane().props.restoreTop,530);
  assert.doesNotMatch(JSON.stringify(h.calls.history),/France|Paris|temporary private query/);
  catalogue().onOpenCountry('IT');
  assert.equal(catalogue().initialSavedOnly,false);
  assert.equal(pane().props.restoreTop,0);
});

test('Changing account discards city searches on the current screen and on Back', () => {
  const h=appHarness({initialView:'cities',runNavigationEffects:true,runOwnerEffects:true});
  const current=()=>h.screen(h.render(),'CityDiscoveryScreen').props;
  current().onQueryChange('Paris');
  current().onOpenCountry('FR');
  current().onQueryChange('Private text');
  current().onSavedOnlyChange(true);
  h.auth.user={id:'second'};h.auth.accessToken='local';
  assert.equal(current().initialQuery,'');
  assert.equal(current().initialSavedOnly,false);
  current().onBack();
  assert.equal(current().initialQuery,'');
  assert.equal(current().initialSavedOnly,false);
});

test('Home See all opens country flags, preserves each selected country on Back and reaches all fifty exact city details', () => {
  const h=appHarness({initialView:'home',runNavigationEffects:true});let view=h.render();
  h.screen(view,'HomeScreen').props.onOpenAllCities();view=h.render();
  const catalogue=h.screen(view,'CityDiscoveryScreen');
  assert.ok(catalogue,'See all opens a dedicated searchable city screen');
  assert.ok(catalogue.type.startsWith('Lazy:'),'The full city browser stays out of the initial screen module');
  assert.equal(h.screen(view,'ExploreScreen'),undefined,'See all is not diverted to a different ready-route catalogue');
  assert.equal(h.calls.history.at(-1)[2],'#cities');
  assert.equal(catalogue.props.countryCode||null,null);
  catalogue.props.onOpenCountry('FR');view=h.render();assert.equal(h.window.location.href,'https://test.invalid/#cities/FR');assert.equal(h.screen(view,'CityDiscoveryScreen').props.countryCode,'FR');
  h.screen(view,'CityDiscoveryScreen').props.onBack();view=h.render();assert.equal(h.window.location.href,'https://test.invalid/#cities');assert.equal(h.screen(view,'CityDiscoveryScreen').props.countryCode||null,null);
  const cities=cityCatalog.cityDestinations('en');assert.equal(cities.length,50);
  const visited=[];
  for(const countryCode of new Set(cities.map(city=>city.countryCode))){
    h.screen(view,'CityDiscoveryScreen').props.onOpenCountry(countryCode);view=h.render();assert.equal(h.window.location.href,`https://test.invalid/#cities/${countryCode}`);
    for(const city of cities.filter(city=>city.countryCode===countryCode)){
      h.screen(view,'CityDiscoveryScreen').props.onOpenCity(city.code);view=h.render();
      const detail=h.screen(view,'CityDestinationScreen');assert.ok(detail);assert.equal(detail.props.destination.code,city.code);assert.equal(h.window.location.href,`https://test.invalid/#city/${city.code}`);visited.push(city.code);
      detail.props.onBack();view=h.render();assert.equal(h.screen(view,'CityDiscoveryScreen').props.countryCode,countryCode);assert.equal(h.window.location.href,`https://test.invalid/#cities/${countryCode}`,'Back restores the selected country rather than the root flags');
    }
    h.screen(view,'CityDiscoveryScreen').props.onBack();view=h.render();assert.equal(h.screen(view,'CityDiscoveryScreen').props.countryCode||null,null);assert.equal(h.window.location.href,'https://test.invalid/#cities');
  }
  assert.equal(visited.length,50);assert.equal(new Set(visited).size,50);
  h.screen(view,'CityDiscoveryScreen').props.onBack();view=h.render();assert.ok(h.screen(view,'HomeScreen'));assert.equal(h.window.location.href,'https://test.invalid/#home');
  assert.equal(nodes(view).filter(node=>node.type==='nav'&&node.props.className==='bottom-nav').length,1);
  assert.equal(h.calls.identity.length,0);assert.equal(h.calls.metadata.length,0,'Browsing destinations never creates an account record');
});

test('Nearby event contexts create a fresh screen for each deliberate request and each account, but not token rotation',()=>{
  const h=appHarness({initialView:'companion'});let view=h.render();
  const context={countryCode:'FR',cityName:'Paris',startDate:'2026-10-20',endDate:'2026-10-27'};
  h.screen(view,'TravelCompanionScreen').props.onOpenEvents(context);view=h.render();
  const first=h.screen(view,'EventsScreen');assert.equal(first.props.initialContext,context);
  h.bottomButton(view,'Araçlar').props.onClick();view=h.render();
  h.screen(view,'TravelCompanionScreen').props.onOpenEvents(context);view=h.render();
  const repeated=h.screen(view,'EventsScreen');assert.notEqual(repeated.key,first.key);
  h.auth.user={id:'a'};h.auth.accessToken='token-a';view=h.render();
  const accountA=h.screen(view,'EventsScreen');assert.notEqual(accountA.key,repeated.key);
  h.auth.accessToken='token-a-rotated';view=h.render();assert.equal(h.screen(view,'EventsScreen').key,accountA.key);
  h.auth.user={id:'b'};view=h.render();assert.notEqual(h.screen(view,'EventsScreen').key,accountA.key);
  assert.deepEqual(h.calls.clearedTrips, ['a'], 'clear only the previous offline trip owner');
});

test('Home search, saved routes and the Plans tab clear an old airport-transfer intent before opening the requested destination',()=>{
  for(const entry of ['search','routes','overview']){
    const h=appHarness({initialView:'airports'});let view=h.render();
    const airport=entry==='overview' ? undefined : {iata:'SAW',city:'Istanbul',countryCode:'TR',country:'Türkiye',name:'Sabiha Gökçen'};
    h.screen(view,'AirportGuideScreen').props.onOpenTransfer(airport);view=h.render();
    assert.equal(h.screen(view,'PlansScreen').props.initialTool,'airport');
    assert.equal(h.screen(view,'PlansScreen').props.initialAirport,airport);
    if(entry==='search'){
      h.bottomButton(view,'Keşfet').props.onClick();view=h.render();
      h.screen(view,'HomeScreen').props.onOpenGlobalSearch();view=h.render();
      h.screen(view,'GlobalSearchSheet').props.onOpenJourneyTool('journal');
    }
    else if(entry==='overview')h.bottomButton(view,'Planlar').props.onClick();
    else{
      h.screen(view,'PlansScreen').props.onNavigate('route');view=h.render();
      h.planner(view).props.onOpenSavedRoutes();
    }
    view=h.render();const saved=h.screen(view,'PlansScreen');
    assert.equal(saved.props.initialAirport,undefined);
    assert.notEqual(saved.props.initialTool,'airport');
    if(entry==='search'){assert.equal(saved.props.initialTool,'journal');assert.equal(saved.props.initialSection,'travel');}
    else assert.equal(saved.props.initialSection,entry==='routes'?'routes':'all');
  }
});

test('Example education opens independently without resetting the existing route draft or its place seed',()=>{
  const h=appHarness();let view=h.render();const old=h.planner(view);
  const draftKey=old.key,mapRequestId=old.props.mapRequestId,seed=old.props.surpriseRoute;
  h.screen(view,'GuideMenu').props.onChoose('route','example');view=h.render();
  assert.ok(h.screen(view,'RouteExampleLesson'));assert.equal(h.screen(view,'AppGuide').props.paused,true);
  assert.equal(h.planner(view).key,draftKey);assert.equal(h.planner(view).props.mapRequestId,mapRequestId);assert.equal(h.planner(view).props.surpriseRoute,seed);
  h.screen(view,'RouteExampleLesson').props.onClose();view=h.render();
  assert.equal(h.screen(view,'RouteExampleLesson'),undefined);assert.equal(h.planner(view).key,draftKey);
  assert.equal(h.planner(view).props.mapRequestId,mapRequestId);
});

test('Opening a saved example after leaving the journal opens the exact route instead of reopening the old tool',()=>{
  const h=appHarness({initialView:'home'});let view=h.render();
  h.screen(view,'HomeScreen').props.onOpenGlobalSearch();view=h.render();
  h.screen(view,'GlobalSearchSheet').props.onOpenJourneyTool('journal');view=h.render();
  h.screen(view,'GlobalSearchSheet').props.onClose();view=h.render();
  assert.equal(h.screen(view,'PlansScreen').props.initialTool,'journal');
  h.bottomButton(view,'Topluluk').props.onClick();view=h.render();
  h.screen(view,'GuideMenu').props.onChoose('route','example');view=h.render();
  h.screen(view,'RouteExampleLesson').props.onOpenSaved('saved-example-route');view=h.render();
  const saved=h.screen(view,'PlansScreen');
  assert.equal(saved.props.initialSection,'routes');assert.equal(saved.props.initialRouteId,'saved-example-route');assert.equal(saved.props.initialTool,undefined);
  saved.props.onInitialRouteHandled();view=h.render();assert.equal(h.screen(view,'PlansScreen').props.initialRouteId,'');
});

test('Reference navigation has five translated roots and one shared header across root and detail screens', () => {
  for (const [locale, labels] of [['tr', ['Keşfet', 'Planlar', 'Topluluk', 'Araçlar', 'Profil']], ['en', ['Explore', 'Plans', 'Community', 'Tools', 'Profile']]]) {
    const { render, bottomButton } = appHarness({ initialView: 'home', locale });
    let view = render();
    const nav = nodes(view).find(node => node.type === 'nav' && node.props.className === 'bottom-nav');
    const buttons = nodes(nav).filter(node => node.type === 'button');
    assert.deepEqual(buttons.map(button => text(button)), labels);
    assert.deepEqual(buttons.map(button => nodes(button).find(node => node.type === 'Icon').props.name), ['home', 'calendar', 'users', 'suitcase', 'user']);
    assert.equal(headerButton(view, 'bell').props['aria-label'], locale === 'tr' ? 'Bildirimler' : 'Notifications');
    assertNoHeaderMenu(view);
    assert.equal(nodes(sharedHeader(view)).some(node => node.props?.className === 'topbar-back'), false, 'Home is a root screen');
    for (const label of labels.slice(1)) {
      bottomButton(view, label).props.onClick(); view = render();
      assert.equal(bottomButton(view, label).props['aria-current'], 'page');
      assert.ok(headerButton(view, 'bell'));
      assertNoHeaderMenu(view);
      assert.equal(nodes(sharedHeader(view)).some(node => node.props?.className === 'topbar-back'), false, 'Root sections are not nested screens');
    }
    for (const detail of ['explore', 'route', 'passport', 'surprise', 'cockpit', 'alerts', 'events', 'phrases', 'admin', 'costs', 'airports', 'country-news']) {
      const detailHarness = appHarness({ initialView: detail, locale });
      let detailView = detailHarness.render();
      assert.ok(headerButton(detailView, 'back'), `${detail} retains its back action in the shared header`);
      assert.ok(headerButton(detailView, 'bell'));
      assertNoHeaderMenu(detailView);
      const detailTabs = nodes(nodes(detailView).find(node => node.type === 'nav' && node.props.className === 'bottom-nav')).filter(node => node.type === 'button');
      assert.deepEqual(detailTabs.map(button => text(button)), labels, `${detail} retains all five root destinations`);
      const home = nodes(sharedHeader(detailView)).find(node => node.props?.className === 'brand-button');
      assert.equal(home.props['aria-label'], locale === 'tr' ? 'LetsGo2Travel ana sayfa' : 'LetsGo2Travel home');
      home.props.onClick(); detailView = detailHarness.render();
      assert.equal(detailHarness.bottomButton(detailView, labels[0]).props['aria-current'], 'page', 'The shared brand always returns home');
    }
  }
});

test('Native status-bar text and blue background remain stable across navigation without repeating setup', () => {
  const { render, bottomButton, screen, calls } = appHarness({ initialView: 'home', nativeStatus: true });
  let view = render();
  assert.equal(calls.statusStyle.at(-1).style, 'DARK');
  assert.equal(calls.statusBackground.at(-1).color, '#0877b8');
  for (const label of ['Planlar', 'Topluluk', 'Araçlar', 'Profil']) {
    bottomButton(view, label).props.onClick(); view = render();
    assert.equal(calls.statusStyle.at(-1).style, 'DARK', `${label} retains readable white native status-bar text`);
    assert.equal(calls.statusBackground.at(-1).color, '#0877b8');
  }
  screen(view, 'ProfileScreen').props.onNavigate('alerts'); view = render();
  assert.equal(calls.statusStyle.at(-1).style, 'DARK', 'Detail screens use the same native status text');
  assert.equal(calls.statusBackground.at(-1).color, '#0877b8');
  bottomButton(view, 'Keşfet').props.onClick(); view = render();
  assert.equal(calls.statusStyle.at(-1).style, 'DARK');
  render();
  assert.equal(calls.statusStyle.length, 1, 'Navigation and unchanged renders do not reapply native style');
  assert.equal(calls.statusBackground.length, 1, 'Navigation does not reapply the stable native background');
  assert.equal(calls.statusOverlay.length, 1);
  assert.equal(calls.statusOverlay[0].overlay, true);
});

test('Native status-bar follows resolved appearance with white icons and no repeated overlay setup', () => {
  const { render, calls, theme } = appHarness({ initialView: 'home', nativeStatus: true });
  render();theme.resolved = 'dark';theme.notify();
  assert.equal(calls.statusBackground.at(-1).color, '#101b2d');
  assert.equal(calls.statusStyle.at(-1).style, 'DARK');
  theme.preference = 'dark';theme.notify();
  assert.equal(calls.statusBackground.length, 2, 'Changing preference without changing appearance does not repeat bridge calls');
  theme.resolved = 'light';theme.notify();
  assert.equal(calls.statusBackground.at(-1).color, '#0877b8');
  assert.equal(calls.statusBackground.length, 3, 'All appearance changes reach native without an app render');
  assert.equal(calls.statusStyle.length, 1, 'The icon contrast stays constant across both palettes');
  assert.equal(calls.statusStyle.at(-1).style, 'DARK');
  assert.equal(calls.statusOverlay.length, 1, 'A theme change must not disturb safe-area layout');
});

test('Community cold start connects the shared header to real notifications without a menu while preserving account, events and search actions', () => {
  const { render, screen, bottomButton, calls } = appHarness({ initialView: 'community', nativeStatus: true });
  let view = render();
  const component = name => nodes(view).find(node => node.type === name);
  assert.ok(sharedHeader(view));
  assert.equal(calls.statusStyle.at(-1).style, 'DARK');
  assert.equal(calls.statusBackground.at(-1).color, '#0877b8');
  assert.equal(headerButton(view, 'bell').props['aria-label'], 'Bildirimler');
  assert.equal(notificationBadge(view), undefined, 'No unread badge appears without unread content');

  component('NotificationCenter').props.onUnreadChange(4); view = render();
  assert.equal(headerButton(view, 'bell').props['aria-label'], 'Bildirimler, 4 okunmamış', 'The header uses the actual unread count');
  assert.equal(notificationBadge(view).props.children, 4);
  headerButton(view, 'bell').props.onClick(); view = render();
  assert.equal(component('NotificationCenter').props.open, true);
  component('NotificationCenter').props.onClose(); view = render();
  assert.equal(component('NotificationCenter').props.open, false);

  assertNoHeaderMenu(view);

  screen(view, 'CommunityScreen').props.onNavigate('events'); view = render();
  assert.ok(screen(view, 'EventsScreen'), 'Events opens the existing real events screen');
  assert.equal(calls.history.at(-1)[2], '#events');
  assert.ok(sharedHeader(view));
  assert.equal(notificationBadge(view).props.children, 4, 'Unread state follows navigation into a detail screen');
  assert.equal(calls.statusStyle.at(-1).style, 'DARK');
  component('NotificationCenter').props.onUnreadChange(0); view = render();
  assert.equal(notificationBadge(view), undefined, 'Reading all notifications removes the badge');
  assert.equal(headerButton(view, 'bell').props['aria-label'], 'Bildirimler');
  bottomButton(view, 'Topluluk').props.onClick(); view = render();
  screen(view, 'CommunityScreen').props.onSearchDestination('  Bali  '); view = render();
  const firstSearch = screen(view, 'ExploreScreen').props;
  assert.equal(firstSearch.initialSearchQuery, 'Bali', 'Editorial inspiration uses the real destination search');
  bottomButton(view, 'Topluluk').props.onClick(); view = render();
  screen(view, 'CommunityScreen').props.onSearchDestination('Bali'); view = render();
  assert.ok(screen(view, 'ExploreScreen').props.searchRequestId > firstSearch.searchRequestId, 'A repeated inspiration selection still opens a fresh search');
  bottomButton(view, 'Topluluk').props.onClick(); view = render();
  screen(view, 'CommunityScreen').props.onOpenAccount(); view = render();
  assert.equal(screen(view, 'AccountSheet').props.open, true, 'Guest actions keep the existing sign-in flow');
});

test('Legacy planner and discovery deep links retain root highlighting and cold-start back destinations', () => {
  for (const [initialView, label, expected] of [['route', 'Planlar', '#trips'], ['explore', 'Keşfet', '#home'], ['phrases', 'Araçlar', '#companion']]) {
    const { render, bottomButton, calls } = appHarness({ initialView });
    const view = render();
    assert.equal(bottomButton(view, label).props['aria-current'], 'page');
    nodes(view).find(node => node.props?.className === 'topbar-back').props.onClick();
    assert.equal(calls.history.at(-1)[2], expected);
  }
});

test('Home search forwards its query and repeated searches, while notifications use the real unread count', () => {
  const { render, screen, bottomButton } = appHarness({ initialView: 'home' });
  let view = render();
  assert.equal(headerButton(view, 'bell').props['aria-label'], 'Bildirimler');
  assert.equal(notificationBadge(view), undefined);
  nodes(view).find(node => node.type === 'NotificationCenter').props.onUnreadChange(3); view = render();
  assert.equal(headerButton(view, 'bell').props['aria-label'], 'Bildirimler, 3 okunmamış');
  assert.equal(notificationBadge(view).props.children, 3);
  headerButton(view, 'bell').props.onClick(); view = render();
  assert.equal(nodes(view).find(node => node.type === 'NotificationCenter').props.open, true);
  screen(view, 'HomeScreen').props.onSearchDestination('  Roma  '); view = render();
  const first = screen(view, 'ExploreScreen').props;
  assert.equal(first.initialSearchQuery, 'Roma');
  bottomButton(view, 'Keşfet').props.onClick(); view = render();
  assert.equal(screen(view, 'HomeScreen').props.initialSearchQuery, 'Roma', 'The remounted Home restores the submitted query');
  screen(view, 'HomeScreen').props.onSearchDestination('Roma'); view = render();
  assert.ok(screen(view, 'ExploreScreen').props.searchRequestId > first.searchRequestId);
});

test('Disabled in-app notifications hide and omit unread counts while the shared bell still opens the notification center', () => {
  for (const [locale, label, nextTab] of [['tr', 'Bildirimler', 'Topluluk'], ['en', 'Notifications', 'Community']]) {
    const { render, bottomButton } = appHarness({ initialView: 'home', locale, inAppNotifications: false });
    let view = render();
    nodes(view).find(node => node.type === 'NotificationCenter').props.onUnreadChange(23); view = render();
    assert.equal(notificationBadge(view), undefined, 'A background unread update cannot override the saved notification preference');
    assert.equal(headerButton(view, 'bell').props['aria-label'], label, 'Assistive technology also receives no disabled unread count');
    bottomButton(view, nextTab).props.onClick(); view = render();
    assert.equal(notificationBadge(view), undefined, 'The preference survives navigation');
    assert.equal(headerButton(view, 'bell').props['aria-label'], label);
    headerButton(view, 'bell').props.onClick(); view = render();
    assert.equal(nodes(view).find(node => node.type === 'NotificationCenter').props.open, true, 'The notification center remains available on demand');
  }
});

test('Large unread counts have a compact decorative badge and an exact translated accessible label', () => {
  for (const [locale, label] of [['tr', 'Bildirimler, 23 okunmamış'], ['en', 'Notifications, 23 unread']]) {
    const { render } = appHarness({ initialView: 'home', locale });
    let view = render();
    nodes(view).find(node => node.type === 'NotificationCenter').props.onUnreadChange(23); view = render();
    assert.equal(notificationBadge(view).props.children, '9+');
    assert.equal(notificationBadge(view).props['aria-hidden'], 'true', 'The visual badge must not duplicate the accessible announcement');
    assert.equal(headerButton(view, 'bell').props['aria-label'], label, 'The compact badge does not truncate the actual accessible count');
  }
});

test('Home saved-card actions are owner scoped, preserve custom plans, and report storage failure without a false saved state', () => {
  const { render, screen, auth, storage, savedByOwner } = appHarness({ initialView: 'home' });
  const route = { destinationCode: 'FCO', name: 'Roma', why: 'Walking itinerary', idealDuration: '4 days', estimatedBudget: 'Moderate', visaStatus: 'Check current entry rules' };
  savedByOwner.set('guest', [{ id: 'custom-plan', plan: { routes: [route] } }]);
  let view = render();
  screen(view, 'HomeScreen').props.onToggleSaved(route); view = render();
  assert.deepEqual(Array.from(screen(view, 'HomeScreen').props.savedRouteIds), ['FCO']);
  assert.equal(storage.getSavedRoutePlans(null).length, 2);
  auth.user = { id: 'user-b' }; auth.accessToken = 'fixture'; view = render();
  assert.equal(screen(view, 'HomeScreen').props.savedRouteIds.length, 0, 'Guest saved state cannot flash in another account');
  screen(view, 'HomeScreen').props.onToggleSaved(route); view = render();
  assert.equal(storage.getSavedRoutePlans('user-b').length, 1);
  auth.user = null; auth.accessToken = ''; view = render();
  screen(view, 'HomeScreen').props.onToggleSaved(route); view = render();
  assert.deepEqual(storage.getSavedRoutePlans(null).map(item => item.id), ['custom-plan'], 'Removing the card never deletes an independently built itinerary');
  assert.equal(storage.getSavedRoutePlans('user-b').length, 1);
  storage.saveRoutePlan = () => { throw new Error('quota'); };
  screen(view, 'HomeScreen').props.onToggleSaved(route); view = render();
  assert.equal(screen(view, 'HomeScreen').props.savedRouteIds.length, 0);
  assert.match(text(view), /Kayıt güncellenemedi/);
});

test('Closing local account and release overlays preserves the planner tree and executes their own close actions', () => {
  const { render, planner, calls } = appHarness({ releaseSeen: false });
  let view = render();
  const draftKey = planner(view).key;
  const release = nodes(view).find(node => node.type === 'LazyOverlay');
  assert.match(release.props.children.type, /ReleaseNotesSheet/);
  assert.equal(nodes(release).some(node => node.type === 'NavigationPane'), false, 'The overlay boundary does not own the app screen');
  release.props.onClose(); view = render();
  assert.equal(calls.releaseSeen.length, 1, 'Closing release loading/error marks it seen via the normal close callback');
  assert.equal(nodes(view).some(node => node.type === 'LazyOverlay'), false);
  assert.equal(planner(view).key, draftKey);
  planner(view).props.onOpenAccount(); view = render();
  const account = nodes(view).find(node => node.type === 'LazyOverlay');
  assert.match(account.props.children.type, /AccountSheet/);
  account.props.onClose(); view = render();
  assert.equal(nodes(view).some(node => node.type === 'LazyOverlay'), false);
  assert.equal(planner(view).key, draftKey);
});

test('Closing Android release notes waits for persistence and leaves the app usable on a storage failure', async () => {
  const releaseSheet = view => nodes(view).find(node => node.type === 'LazyOverlay' && /ReleaseNotesSheet/.test(node.props.children.type));
  for (const failed of [false, true]) {
    let settle;
    const releasePersistence = new Promise((resolve, reject) => { settle = failed ? () => reject(Error('storage')) : resolve; });
    const { render, calls } = appHarness({ releaseSeen: false, releasePersistence });
    releaseSheet(render()).props.onClose();
    assert.equal(calls.releaseSeen.length, 1);
    assert.ok(releaseSheet(render()));
    settle();
    await new Promise(setImmediate);
    const view = render();
    assert.equal(releaseSheet(view), undefined);
    assert.equal(text(view).includes('Sürüm notu tercihi kaydedilemedi.'), failed);
  }
});

test('Lazy overlay failure and loading offer the same close action without exposing raw errors', () => {
  class Component { constructor(props) { this.props = props; } }
  const imports = {
    react: { Component, Suspense: 'Suspense' },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '../lib/i18n': { useI18n: () => ({ copy: tr => tr }) },
    './Sheet': { Sheet: 'Sheet' },
  };
  const code = ts.transpileModule(readFileSync(new URL('../mobile/src/components/LazyOverlay.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const output = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, {})(name => imports[name], output, output.exports);
  let closed = 0;
  const child = jsx('FakeOverlay', {});
  const wrapper = output.exports.LazyOverlay({ children: child, title: 'Hesap', loadingMessage: 'Hazırlanıyor', onClose: () => closed++ });
  const boundary = new wrapper.type(wrapper.props);
  assert.equal(boundary.render().props.children, child);
  const loading = boundary.render().props.fallback;
  assert.equal(loading.type, 'Sheet');
  assert.equal(loading.props.open, true);
  assert.equal(loading.props.className, 'sheet-pending');
  assert.equal(loading.props.size, undefined);
  const search = output.exports.LazyOverlay({ children: child, title: 'Ara', loadingMessage: 'Hazırlanıyor', loadingSize: 'large', onClose() {} });
  assert.equal(new search.type(search.props).render().props.fallback.props.size, 'large');
  assert.equal(loading.props.title, 'Hesap');
  assert.equal(nodes(loading).some(node => node.props?.role === 'status'), true);
  loading.props.onClose();
  // React calls this transition for either a rejected lazy import or a child render error.
  boundary.state = wrapper.type.getDerivedStateFromError(new Error('private failure detail'));
  const failure = boundary.render();
  assert.equal(failure.type, 'Sheet');
  assert.equal(failure.props.onClose, loading.props.onClose);
  assert.equal(text(failure).includes('private failure detail'), false);
  const alert = nodes(failure).find(node => node.props?.role === 'alert');
  assert.ok(alert);
  nodes(failure).find(node => node.type === 'button').props.onClick();
  assert.equal(closed, 2);
  assert.equal(new wrapper.type(wrapper.props).state.failed, false, 'A newly opened overlay has a fresh local boundary');
});

function exploreHarness(initialQuery, locale = 'tr', profileFixture = {}) {
  const load = (path, imports = {}, environment = {}) => {
    const code = ts.transpileModule(readFileSync(new URL(`../mobile/src/${path}`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const output = { exports: {} };
    vm.runInNewContext(`(function(require,module,exports){${code}\n})`, { Intl, ...environment })(name => {
      if (Object.hasOwn(imports, name)) return imports[name];
      const localeModule=realLocaleModule(name);if(localeModule)return localeModule;
      if (name.endsWith('.css')) return {};
      throw Error(`Missing Explore fixture: ${name}`);
    }, output, output.exports);
    return output.exports;
  };
  const countries = load('data/countries.ts', { './iso3166.json': { default: JSON.parse(readFileSync(new URL('../mobile/src/data/iso3166.json', import.meta.url), 'utf8')) } });
  const countryCodes = load('data/countryCodes.ts', { './countries': countries });
  const profileCountries = load('lib/profileCountries.ts', { '../data/countries': countries, '../data/countryCodes': countryCodes });
  const profileSync = profileFixture.sync || load('lib/profileSync.ts');
  const passport = load('../../lib/planner-passport.ts', { './country-intelligence/passports': load('../../lib/country-intelligence/passports.ts', { '../../mobile/src/data/passport-index.json': { default: JSON.parse(readFileSync(new URL('../mobile/src/data/passport-index.json', import.meta.url), 'utf8')) }, './passport-reviewed': load('../../lib/country-intelligence/passport-reviewed.ts') }) });
  const routes = load('data/routes.ts', { '../../../lib/planner-passport': passport });
  const home = load('data/homeDestinations.ts', { './routes': routes });
  const artworkSource = readFileSync(new URL('../mobile/src/data/artwork.ts', import.meta.url), 'utf8');
  const artwork = load('data/artwork.ts', {
    ...Object.fromEntries([...artworkSource.matchAll(/from "([^"]+\.(?:webp|jpe?g|png))"/g)].map(([, path]) => [path, { default: path }])),
    '../lib/bundledImageSource': load('lib/bundledImageSource.ts'),
  });
  const discovery = load('data/discovery.ts');
  const search = load('lib/searchText.ts');
  const localeFormatting = load('lib/localeFormatting.ts', { './locales/sq-regions': load('lib/locales/sq-regions.ts') });
  const slots = []; let cursor = 0, effects = [], dirty = false;
  const changed = (a, b) => !a || !b || a.length !== b.length || b.some((value, i) => !Object.is(value, a[i]));
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[i].value, next => { const value = typeof next === 'function' ? next(slots[i].value) : next; if (!Object.is(slots[i].value, value)) { slots[i].value = value; dirty = true; } }];
    },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { current: initial }; return slots[i]; },
    useMemo: factory => factory(),
    useEffect(fn, deps) { const i = cursor++, previous = slots[i]; if (!previous || changed(previous.deps, deps)) effects.push(() => { previous?.cleanup?.(); slots[i].cleanup = fn(); }); slots[i] = { ...previous, deps, effect: fn }; },
  };
  const i18n = { locale, copy: (tr, en) => locale === 'tr' ? tr : en };
  // Exercise the durable per-account favourite queue with an isolated device.
  const disk = profileFixture.disk || new Map();
  const localStorage = { getItem: key => disk.get(key) ?? null, setItem: (key,value) => disk.set(key,value), removeItem: key => disk.delete(key) };
  const device = pureModules({ CustomEvent, window: { localStorage, dispatchEvent() {} } });
  const storage = { ...device('mobile/src/lib/storage.ts'), getPendingGuestDataSync: () => profileFixture.pending ? { profile: true } : null };
  if (profileFixture.local) storage.setFavoriteDestinations(profileFixture.local, profileFixture.ownerId);
  const profileWrites = [];
  const entryCalls = [];
  const imports = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '../components/Icon': { Icon: 'Icon' }, '../components/TravelToolArtwork': { TravelToolArtwork: 'TravelToolArtwork' }, '../components/PageHero': { PageHero: 'PageHero' },
    '../components/CountryFlag': { CountryFlag: 'CountryFlag' }, '../components/Sheet': { Sheet: 'Sheet' },
    '../components/DestinationPhoto': { DestinationPhoto: 'DestinationPhoto' },
    '../components/DestinationSearchFallback': { DestinationSearchFallback: 'DestinationSearchFallback' },
    '../lib/activeTripContext': { useActiveTripContext: () => profileFixture.activeTrip || null },
    '../lib/destinationSearch': cityModules('mobile/src/lib/destinationSearch.ts'),
    '../data/countryIso': { alpha2FromAlpha3: () => 'TR' }, '../data/discovery': discovery,
    '../data/countries': countries, '../data/countryCodes': countryCodes, '../lib/profileCountries': profileCountries,
    '../lib/accountResume': { onAccountResume: () => () => {} },
    '../lib/profileSync': profileSync,
    '../data/artwork': artwork, '../data/routes': routes, '../../../lib/planner-passport': passport,
    '../data/homeDestinations': home, '../lib/searchText': search, '../lib/localeFormatting': localeFormatting,
    '../lib/storage': storage, '../lib/supabaseData': { getUserProfile: profileFixture.read || (async () => profileFixture.remote), updateUserProfile: (...args) => { profileWrites.push(args); return profileFixture.write?.(...args); }, getSupabaseDataErrorMessage: (_, fallback) => fallback },
    '../lib/i18n': { useI18n: () => i18n }, '../hooks/usePassportPreference': { usePassportPreference: () => (profileFixture.passport || { country: 'TR', type: 'ordinary' }) },
    '../components/CountryPicker': { CountryPicker: 'CountryPicker' }, '../../../lib/country-intelligence/passports': { PASSPORTS: {} },
    '../lib/passportPreference': { hasPassportPreference: value => Boolean(value.country && value.type), preferredEntry: (...args) => { entryCalls.push(args); return { label: 'Verify current entry rules', visaFree: true }; } }, '../data/passport-index.json': {},
  };
  const listeners = { addEventListener() {}, removeEventListener() {} };
  imports['../lib/favoriteSync'] = load('lib/favoriteSync.ts', {
    '../data/countryCodes': countryCodes, './accountResume': imports['../lib/accountResume'],
    './profileCountries': profileCountries, './profileSync': profileSync, './storage': storage,
    './supabaseData': imports['../lib/supabaseData'],
  });
  const { ExploreScreen } = load('screens/ExploreScreen.tsx', imports, { window: listeners, document: listeners });
  const calls = { planned: [], navigated: [] };
  let props = { initialSearchQuery: initialQuery, searchRequestId: 1, ownerId: profileFixture.ownerId || null, accessToken: profileFixture.ownerId ? 'token-a' : '', onNotice() {}, onNavigate: view => calls.navigated.push(view), onBuildRoute: route => calls.planned.push(route) };
  const render = next => {
    props = { ...props, ...next };
    for (let attempt = 0; attempt < 10; attempt++) {
      cursor = 0; effects = []; dirty = false;
      const tree = ExploreScreen(props);
      effects.forEach(fn => fn());
      if (!dirty) return tree;
    }
    throw Error('Unstable Explore fixture');
  };
  return { render, calls, profileWrites, profileSync, entryCalls, storage, sync: imports['../lib/favoriteSync'], get favorites() { return storage.getFavoriteDestinations(profileFixture.ownerId); }, reactivate: () => { slots.forEach(slot => { if (slot?.effect) { slot.cleanup?.(); slot.cleanup = slot.effect(); } }); return render(); }, dispose: () => slots.forEach(slot => slot?.cleanup?.()) };
}

test('Offline removal survives relaunch, owner changes, stale GET and network loss, then rebases on web favourites', async () => {
  const disk = new Map(), ownerId = 'a', germany = {alpha3:'DEU',name:'Germany',createdAt:'2026-12-19'};
  const h = exploreHarness('', 'en', {disk,ownerId,local:[germany]});
  h.storage.setFavoriteDestinations([germany], 'b');
  h.storage.toggleFavoriteDestination(germany, ownerId, false);
  assert.equal(h.favorites.length, 0);
  assert.equal(h.storage.getFavoriteDestinations('b').length, 1);
  let failures = 1;
  const resumed = exploreHarness('', 'en', {disk,ownerId,remote:{wishlistCountries:['276','250','legacy']},write:(_user,update) => {
    if (failures--) throw Object.assign(Error('offline'),{code:'network'});
    return update;
  }});
  resumed.storage.setFavoriteDestinations([germany],ownerId);
  assert.equal(resumed.favorites.length, 0);
  assert.equal(await resumed.sync.flushFavorites(ownerId,'mock'),'pending');
  assert.equal(resumed.storage.readFavoriteEdits(ownerId).length, 1);
  assert.deepEqual(Array.from((await resumed.sync.flushFavorites(ownerId,'mock')).saved).sort(),['250','legacy']);
  assert.deepEqual(Array.from(resumed.favorites, row => row.alpha3), ['FRA']);
  assert.equal(await resumed.sync.flushFavorites(ownerId,'mock'),'idle');
  assert.equal(resumed.profileWrites.length, 2);
  assert.equal(resumed.storage.getFavoriteDestinations('b').length,1);
});

test('A stale successful profile response cannot acknowledge an offline removal, even after restarting', async () => {
  const disk = new Map(), ownerId = 'a', france = {alpha3:'FRA',name:'France',createdAt:'2026-12-19'};
  const stale = {wishlistCountries:['250','276']};
  const first = exploreHarness('', 'en', {disk,ownerId,local:[france],remote:stale,write:()=>stale});
  first.storage.toggleFavoriteDestination(france, ownerId, false);
  assert.equal(await first.sync.flushFavorites(ownerId,'mock'), 'pending');
  assert.equal(first.storage.readFavoriteEdits(ownerId).length, 1);
  first.dispose();
  const second = exploreHarness('', 'en', {disk,ownerId,remote:{wishlistCountries:['250','276','380']},write:(_user,update)=>update});
  assert.equal(second.favorites.length, 0);
  assert.deepEqual(Array.from((await second.sync.flushFavorites(ownerId,'mock')).saved).sort(), ['276','380']);
  assert.equal(second.storage.readFavoriteEdits(ownerId).length, 0);
  assert.deepEqual(Array.from(second.favorites, c=>c.alpha3).sort(), ['DEU','ITA']);
  second.dispose();
});

test('A conflicting device edit is rebased and a late acknowledgement never drops a newer intent', async () => {
  let finish, calls = 0;
  const c={alpha3:'DEU',name:'Germany'};
  const h = exploreHarness('', 'en', {ownerId:'a',remote:{wishlistCountries:['250']},write:(_owner,update) => {
    if (++calls === 1) throw Object.assign(Error('stale'),{code:'conflict'});
    if (calls === 2) return new Promise(resolve => { finish=()=>resolve(update); });
    return update;
  }});
  h.storage.toggleFavoriteDestination(c,'a',true);
  const pending = h.sync.flushFavorites('a','mock',[]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(Array.from(h.profileWrites[1][1].wishlistCountries).sort(), ['250','276']);
  assert.deepEqual(Array.from(h.profileWrites[1][3]),['250']);
  h.storage.toggleFavoriteDestination(c,'a',false);
  finish(); await pending;
  assert.equal(h.storage.readFavoriteEdits('a')[0].saved, false);
  assert.deepEqual(Array.from(h.favorites,row=>row.alpha3),['FRA']);
  await h.sync.flushFavorites('a','mock');
  assert.equal(h.storage.readFavoriteEdits('a').length, 0);
  assert.deepEqual(Array.from(h.profileWrites[2][1].wishlistCountries),['250']);
});

test('Explore fallback forwards the typed place and real country actions while active travel dates affect entry labels only', () => {
  const h = exploreHarness('Bergen', 'en', { activeTrip: { startDate: '2026-11-05', city: 'Tirana', countryCode: 'AL' } });
  const places = [], guides = [], events = [];
  try {
    const view = h.render({ onPlanPlace: (...args) => places.push(args), onOpenCountryGuide: code => guides.push(code), onOpenCountryEvents: (...args) => events.push(args) });
    const field = nodes(view).find(node => node.type === 'input' && node.props.type === 'search');
    assert.equal(field.props.value, 'Bergen'); assert.equal(field.props['data-guide-complete'], 'false');
    assert.ok(h.entryCalls.length > 0); assert.ok(h.entryCalls.every(args => args[3] === '2026-11-05'));
    const fallback = nodes(view).find(node => node.type === 'DestinationSearchFallback');
    assert.equal(fallback.props.query, 'Bergen');
    const area = { name: 'Bergen', latitude: 60.39, longitude: 5.32, address: 'Bergen, Norway' };
    fallback.props.onPlanPlace('Bergen', area); fallback.props.onOpenCountryGuide('NOR'); fallback.props.onOpenCountryEvents('NO', 'Bergen');
    assert.deepEqual(places, [['Bergen', area]]); assert.deepEqual(guides, ['NOR']); assert.deepEqual(events, [['NO', 'Bergen']]);
    assert.deepEqual(h.calls.navigated, []); assert.equal(nodes(h.render()).find(node => node.type === 'input').props.value, 'Bergen');
  } finally { h.dispose(); }
});

test('Explore keeps the country guide for a matching itinerary in another language without mistaking cities for countries', () => {
  const h = exploreHarness('Franța', 'en');
  const guides = [];
  try {
    let view = h.render({ onOpenCountryGuide: code => guides.push(code) });
    const guide = () => nodes(view).find(node => node.props?.className === 'explore-country-guide');
    const status = () => text(nodes(view).find(node => node.props?.role === 'status'));
    assert.equal(status(), '1 ready-made route found for “Franța”.');
    assert.match(text(guide()), /FranceCountry guide/);
    guide().props.onClick();
    assert.deepEqual(guides, ['FRA']);
    assert.equal(nodes(view).find(node => node.type === 'DestinationSearchFallback'), undefined);
    view = h.render({initialSearchQuery:'Türkiye',searchRequestId:2});
    assert.equal(status(), '2 ready-made routes found for “Türkiye”.');
    guide().props.onClick();
    view = h.render({initialSearchQuery:'Arnavutluk',searchRequestId:3});
    guide().props.onClick();
    assert.deepEqual(guides,['FRA','TUR','ALB']);
    assert.deepEqual(h.calls.planned, []);
    view = h.render({initialSearchQuery:'Tiranë',searchRequestId:4});
    assert.equal(guide(), undefined);
    assert.equal(status(), '1 ready-made route found for “Tiranë”.');
    assert.equal(nodes(view).find(node => node.type === 'input').props['data-guide-discovery'],'ready');
    view = h.render({initialSearchQuery:'TR',searchRequestId:5});
    assert.equal(status(), '2 ready-made routes found for “TR”.');
    assert.doesNotMatch(text(view), /Santorini/);
    view = h.render({initialSearchQuery:'JTR',searchRequestId:6});
    assert.equal(status(), '1 ready-made route found for “JTR”.');
    assert.match(text(view), /Santorini/);
    for (const [name,code] of [['Shqipëria','ALB'],['Franca','FRA'],['Bosna Hersek','BIH']]) {
      view = h.render({initialSearchQuery:name});
      guide().props.onClick();
      assert.equal(guides.at(-1),code);
    }
  } finally { h.dispose(); }
});

test('Home destination searches use real catalog data, translated aliases and deduplicated route drafts', () => {
  for (const [query, expected, code, locale = 'tr'] of [['Roma', 'Roma', 'FCO'], ['Tokyo', 'Tokyo'], ['Bali', 'Bali', 'DPS'], ['CAPPADOCIA', 'Kapadokya', 'NAV'], ['SANTORINI', 'Santorini', 'JTR'], ['Paris', 'Paris', 'CDG'], ['New York', 'New York', 'JFK'], ['FRANCE', 'Paris', 'CDG'], ['UNITED STATES', 'New York', 'JFK'], ['Paris', 'Paris', 'CDG', 'en'], ['New York', 'New York', 'JFK', 'en']]) {
    const { render, calls } = exploreHarness(query, locale);
    const view = render();
    const cards = nodes(view).filter(node => node.type === 'article' && node.props.className === 'discovery-card');
    assert.equal(cards.length, 1, `${query} must use a single matching real route`);
    assert.match(text(cards[0]), new RegExp(expected));
    assert.equal(nodes(view).find(node => node.type === 'input' && node.props.type === 'search').props.value, query);
    if (code) {
      nodes(cards[0]).find(node => node.type === 'button').props.onClick();
      assert.equal(calls.planned[0].destinationCode, code);
      assert.ok(calls.planned[0].dailyPlan.length > 0);
      assert.equal(calls.planned[0].verifiedEntryStatus, 'unknown', 'Editorial drafts must not invent passport eligibility');
      if (code === 'CDG' || code === 'JFK') {
        assert.equal(calls.planned[0].dailyPlan.length, 3);
        assert.equal(calls.planned[0].idealDuration, locale === 'en' ? '3 days' : '3 gün');
        assert.equal(calls.planned[0].scores.overall, 0);
        assert.equal(calls.planned[0].visaVerifiedAt, null);
        assert.equal(nodes(cards[0]).find(node => node.type === 'DestinationPhoto').props.code, code, 'Each ready route uses the matching destination photo with a neutral runtime fallback');
      }
    }
  }
});

test('Unsupported searches stay visible with an honest empty state; a repeated Home query replaces local edits', () => {
  const { render, calls, reactivate } = exploreHarness('Roma', 'en');
  let view = render();
  nodes(view).find(node => node.type === 'input').props.onChange({ target: { value: 'Unlisted destination' } }); view = render();
  assert.match(text(view), /0 ready-made routes found for “Unlisted destination”/);
  assert.match(text(view), /don't have a ready-made route/);
  nodes(view).find(node => node.type === 'button' && text(node) === 'Create a route for me').props.onClick();
  assert.deepEqual(calls.navigated, ['route']);
  assert.equal(nodes(view).find(node => node.type === 'input').props.value, 'Unlisted destination', 'Choosing the planner does not silently overwrite the search');
  view = reactivate();
  assert.equal(nodes(view).find(node => node.type === 'input').props.value, 'Unlisted destination', 'Returning through Activity preserves the edited query');
  view = render({ initialSearchQuery: 'Roma', searchRequestId: 2 });
  assert.equal(text(nodes(view).find(node => node.props?.role === 'status')), '1 ready-made route found for “Roma”.');
  assert.equal(nodes(view).find(node => node.type === 'input').props.value, 'Roma');
});

test('Clearing destination search returns keyboard focus to the labelled input', () => {
  const { render } = exploreHarness('Roma', 'en');
  let view = render();
  const input = nodes(view).find(node => node.type === 'input');
  assert.equal(input.props['aria-controls'], 'explore-search-results');
  let focused = 0;
  input.props.ref.current = { focus: () => focused++ };
  const clear = nodes(view).find(node => node.type === 'button' && node.props['aria-label'] === 'Clear search');
  assert.equal(clear.props.style.minWidth, 44);
  clear.props.onClick(); view = render();
  assert.equal(focused, 1);
  assert.equal(nodes(view).find(node => node.type === 'input').props.value, '');
});

test('Explore respects remote favourite deletion while retaining explicitly pending guest imports', async()=>{
 for(const pending of [false,true]){
  const h=exploreHarness('','en',{ownerId:'a',remote:{wishlistCountries:[]},local:[{alpha3:'TUR',name:'Turkey',createdAt:'2026-09-01'}],pending});
  h.render();await new Promise(resolve=>setImmediate(resolve));h.render();
  assert.equal(h.profileWrites.length,0,'A read does not silently PATCH cached favourites');
  assert.equal(h.favorites.length,pending?1:0);
 }
});

test('Account changes remount both retained Explore and Profile while token rotation preserves their owner boundary', () => {
  const { render, auth, bottomButton, screen } = appHarness({ initialView: 'explore', locale: 'en' });
  auth.user = { id: 'a' }; auth.accessToken = 'token-a'; let view = render();
  const boundary = () => nodes(view).find(node => node.type === 'main' && node.props.className === 'app-content').props.children;
  assert.equal(boundary().key, 'user-a');
  bottomButton(view, 'Profile').props.onClick(); view = render();
  assert.ok(screen(boundary(), 'ExploreScreen'));
  assert.ok(screen(boundary(), 'ProfileScreen'));
  auth.user = { id: 'b' }; auth.accessToken = 'token-b'; view = render();
  assert.equal(boundary().key, 'user-b', 'Late old-owner handlers target unmounted screen instances');
  for (const name of ['ProfileScreen', 'ExploreScreen']) assert.equal(screen(boundary(), name).props.ownerId, 'b');
  auth.accessToken = 'token-b-rotated'; view = render();assert.equal(boundary().key, 'user-b');
});

test('Profile opens the exact forum discussion and consumes the intent once', () => {
  const { render, auth, screen } = appHarness({ initialView: 'profile', locale: 'en' });
  auth.user = { id: 'a' }; auth.accessToken = 'token-a'; let view = render();
  const profile = screen(view, 'ProfileScreen');
  assert.equal(typeof profile.props.onAddSocialPlace, 'function');
  profile.props.onOpenCommunityQuestion('question-from-profile'); view = render();
  const community = screen(view, 'CommunityScreen');
  assert.equal(community.props.initialQuestionId, 'question-from-profile');
  community.props.onQuestionIntentHandled(); view = render();
  assert.equal(screen(view, 'CommunityScreen').props.initialQuestionId, undefined);
});

test('Account edit opens the single Profile editor and the request is consumed without losing its owner', () => {
  const h = appHarness({ initialView: 'profile', locale: 'en' });
  h.auth.user = { id: 'a' }; h.auth.accessToken = 'token-a'; let view = h.render();
  h.screen(view, 'ProfileScreen').props.onOpenAccount(); view = h.render();
  h.screen(view, 'AccountSheet').props.onEditProfile(); view = h.render();
  assert.equal(h.screen(view, 'AccountSheet'), undefined);
  const profile = h.screen(view, 'ProfileScreen'); assert.ok(profile.props.profileEditRequest > 0);
  profile.props.onProfileEditHandled(); view = h.render(); assert.equal(h.screen(view, 'ProfileScreen').props.profileEditRequest, 0);
  h.auth.user = { id: 'b' }; h.auth.accessToken = 'token-b'; view = h.render(); assert.equal(h.screen(view, 'ProfileScreen').props.profileEditRequest, 0);
});

test('Unified Profile identity waits for the server before updating auth metadata and rejects invalid, failed or stale saves', async () => {
  const h = appHarness({ initialView: 'profile', locale: 'en' });
  h.auth.user = { id: 'a' }; h.auth.accessToken = 'token-a'; let view = h.render();
  const profile = h.screen(view, 'ProfileScreen');
  await assert.rejects(profile.props.onSaveProfileIdentity('A', 'INVALID!'), /Check your name/); assert.equal(h.calls.identity.length, 0);
  let acknowledge; h.identityApi.completeUserProfile = (owner, username, token) => { h.calls.identity.push({owner, username, token}); return new Promise(resolve => acknowledge = resolve); };
  const saving = profile.props.onSaveProfileIdentity('  User   Name  ', ' NEW_NAME ');
  assert.equal(h.calls.metadata.length, 0); assert.deepEqual(h.calls.identity[0], {owner:'a',username:'new_name',token:'token-a'});
  acknowledge(); await saving; assert.deepEqual(h.calls.metadata, [{name:'User Name',username:'new_name'}]);
  h.identityApi.completeUserProfile = async () => { throw Error('Username unavailable'); };
  await assert.rejects(profile.props.onSaveProfileIdentity('User Name', 'taken_name'), /Username unavailable/); assert.equal(h.calls.metadata.length, 1);
  h.identityApi.completeUserProfile = () => new Promise(resolve => acknowledge = resolve);
  const stale = profile.props.onSaveProfileIdentity('User Name', 'another_name');
  h.auth.user = {id:'b'}; h.auth.accessToken = 'token-b'; h.render(); acknowledge();
  await assert.rejects(stale, /session changed/); assert.equal(h.calls.metadata.length, 1);
  h.auth.user = {id:'a'};h.auth.accessToken='token-a-new';view=h.render();
  const backAgain=h.screen(view,'ProfileScreen').props.onSaveProfileIdentity('User Name','after_return');
  h.auth.user={id:'b'};h.render();h.auth.user={id:'a'};h.render();acknowledge();
  await assert.rejects(backAgain,/session changed/);assert.equal(h.calls.metadata.length,1,'Returning to the same owner cannot revive a save from the prior session');
});

test('Event add-to-trip intent survives guest sign-in keyed remount, is consumed once and does not transfer to another account', () => {
  const h = appHarness({ initialView: 'events', locale: 'en', runOwnerEffects: true }); let view = h.render();
  const event = { id:'real-provider-event', title:'Concert', startsAt:'2027-06-10T19:00:00.000Z' };
  const events = h.screen(view, 'EventsScreen'); events.props.onTripIntentPending(event); events.props.onOpenAccount(); view = h.render();
  const guestKey = h.screen(view, 'EventsScreen').key; assert.equal(h.screen(view, 'EventsScreen').props.pendingTripEvent, event);
  h.auth.user = {id:'a'}; h.auth.accessToken = 'token-a'; h.render(); view = h.render();
  assert.notEqual(h.screen(view, 'EventsScreen').key, guestKey); assert.equal(h.screen(view, 'EventsScreen').props.pendingTripEvent, event);
  h.screen(view, 'EventsScreen').props.onTripIntentHandled(); view = h.render(); assert.equal(h.screen(view, 'EventsScreen').props.pendingTripEvent, null);
  h.screen(view, 'EventsScreen').props.onTripIntentPending(event); h.render();
  h.auth.user = {id:'b'}; h.auth.accessToken = 'token-b'; h.render(); view = h.render();
  assert.equal(h.screen(view, 'EventsScreen').props.pendingTripEvent, null);
});

test('Explicit account cancel and sign-out discard event trip intents before any later sign-in', () => {
  for (const mode of ['cancel', 'signout']) {
    const h = appHarness({ initialView:'events',locale:'en',runOwnerEffects:true }); let view = h.render();
    if (mode === 'signout') { h.auth.user={id:'a'};h.auth.accessToken='token-a';h.render();view=h.render(); }
    const events = h.screen(view,'EventsScreen'); events.props.onTripIntentPending({id:'cancelled-intent'}); events.props.onOpenAccount(); view=h.render();
    if (mode === 'cancel') h.screen(view,'AccountSheet').props.onClose();
    else { h.auth.user=null;h.auth.accessToken='';h.render(); }
    view=h.render();assert.equal(h.screen(view,'EventsScreen').props.pendingTripEvent,null);
    h.auth.user={id:'b'};h.auth.accessToken='token-b';h.render();view=h.render();assert.equal(h.screen(view,'EventsScreen').props.pendingTripEvent,null);
  }
});

test('Budget resume waits until the complete inline profile editor has closed and does not reopen Account over it', () => {
  const h = appHarness({initialView:'profile',locale:'en'});
  h.auth.user={id:'a',user_metadata:{full_name:'User A',username:'user_a'}};h.auth.accessToken='token-a';let view=h.render();
  assert.equal(h.calls.budgetResume.profileComplete,true);
  h.screen(view,'ProfileScreen').props.onProfileEditingChange(true);view=h.render();assert.equal(h.calls.budgetResume.profileComplete,false);
  h.calls.budgetResume.onRequireProfile();view=h.render();assert.equal(h.screen(view,'AccountSheet'),undefined);
  h.auth.user={...h.auth.user,user_metadata:{full_name:'Updated Name',username:'updated_name'}};view=h.render();
  assert.equal(h.calls.budgetResume.profileComplete,false,'Metadata acknowledgement alone must not navigate away from the remaining bio save');
  h.screen(view,'ProfileScreen').props.onProfileEditingChange(false);h.render();assert.equal(h.calls.budgetResume.profileComplete,true);
});

test('Welcome continuation also waits for the inline editor instead of leaving after identity acknowledgement', () => {
  const h=appHarness({initialView:'profile',locale:'en',pendingWelcome:'companion',runWelcomeEffects:true});
  h.auth.user={id:'a',user_metadata:{}};h.auth.accessToken='token-a';let view=h.render();
  h.screen(view,'AccountSheet').props.onEditProfile();view=h.render();
  h.auth.user={id:'a',user_metadata:{full_name:'Updated Name',username:'updated_name'}};view=h.render();
  assert.equal(h.screen(view,'TravelCompanionScreen'),undefined,'Welcome continuation must not interrupt the pending bio/visibility save');
  assert.ok(h.screen(view,'ProfileScreen').props.profileEditRequest>0);
  h.screen(view,'ProfileScreen').props.onProfileEditingChange(false);h.render();view=h.render();
  assert.ok(h.screen(view,'TravelCompanionScreen'));
});

for(const refresh of ['token rotation','Activity return'])for(const succeeds of [true,false])test(`Explore ${refresh} waits for a favourite to ${succeeds?'save':'roll back'} before reading the account`,async()=>{
 const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 const reads=[],writes=[];
 const h=exploreHarness('','en',{ownerId:'a',read:(owner,token)=>{const d=deferred();reads.push({owner,token,...d});return d.promise;},write:()=>{const d=deferred();writes.push(d);return d.promise;}});
 let view=h.render();reads[0].resolve({wishlistCountries:[]});await tick();view=h.render();
 const buttons=()=>nodes(view).filter(node=>node.type==='button'&&node.props.className?.startsWith('favorite'));
 buttons()[0].props.onClick();view=h.render();const saved=h.favorites[0].alpha3;
 view=refresh==='token rotation'?h.render({accessToken:'token-rotated'}):h.reactivate();await tick();view=h.render();
 assert.equal(reads.length,1,'Refreshing cannot start an authoritative read until the pending save settles');
 assert.equal(h.favorites[0].alpha3,saved);
 const remote={wishlistCountries:succeeds?h.profileWrites[0][1].wishlistCountries:[]};
 if(succeeds)writes[0].resolve(remote);else writes[0].reject(Error('503'));
 await tick();view=h.render();assert.equal(reads.length,2);
 assert.equal(reads[1].token,refresh==='token rotation'?'token-rotated':'token-a');
 reads[1].resolve(remote);await tick();view=h.render();
 assert.equal(buttons()[0].props.className==='favorite active',succeeds);
 buttons()[1].props.onClick();view=h.render();
 assert.equal(h.favorites.some(item=>item.alpha3===saved),succeeds);
 if(succeeds)assert.ok(h.profileWrites[0][1].wishlistCountries.every(id=>h.profileWrites[1][1].wishlistCountries.includes(id)),'The next full wishlist write preserves the first successful save');
 h.dispose();
});


test('Explicit route entries reopen the survey while seeded routes and ordinary back retain their own flow',()=>{
  const h=appHarness({initialView:'home'});let view=h.render();
  h.screen(view,'HomeScreen').props.onNavigate('route');view=h.render();assert.equal(h.planner(view).props.mapRequestId,1);
  h.bottomButton(view,'Planlar').props.onClick();view=h.render();h.screen(view,'PlansScreen').props.onNavigate('route');view=h.render();assert.equal(h.planner(view).props.mapRequestId,2);
  h.bottomButton(view,'Keşfet').props.onClick();view=h.render();
  const seed={id:'rome',destinationCode:'FCO'};h.screen(view,'HomeScreen').props.onBuildRoute(seed);view=h.render();
  assert.equal(h.planner(view).props.mapRequestId,2);assert.equal(h.planner(view).props.surpriseRoute,seed);
});

test('Setup never starts a page, its images or its offers behind the first-run dialog',()=>{
  for (const initialView of ['home', 'trips', 'city/CDG', 'cities/FR', 'route', 'explore']) {
    const h=appHarness({initialView,onboardingDone:false});
    const view=h.render();
    assert.ok(h.screen(view,'Onboarding'));
    assert.equal(nodes(view).find(node=>node.type==='main').props.inert,true);
    assert.equal(h.screen(view,'NavigationPane'),undefined,initialView);
    assert.equal(h.screen(view,'HomeScreen'),undefined);
    assert.equal(h.planner(view),undefined);
  }
});

test('First-use guest and sign-in dismissal keep the opened city, country or Plans link instead of starting the default tour',()=>{
  for (const [initialView,screen] of [['trips','PlansScreen'],['city/CDG','CityDestinationScreen'],['cities/FR','CityDiscoveryScreen']]) {
    for (const guest of [true,false]) {
      const h=appHarness({initialView,onboardingDone:false,runWelcomeEffects:true});
      let view=h.render();
      h.screen(view,'Onboarding').props.onComplete('explore',guest?{guest:true}:undefined);
      view=h.render();
      if(!guest){
        const account=h.screen(view,'AccountSheet');
        assert.ok(account); account.props.onClose(); view=h.render();
      }
      assert.ok(h.screen(view,screen),initialView);
      assert.equal(h.screen(view,'Onboarding'),undefined);
      assert.equal(h.screen(view,'ExploreScreen'),undefined);
      assert.equal(h.guide.readWelcomeDestination(),null);
      assert.equal(h.guide.readGuideProgress().active,false);
    }
  }
});

test('The first-use Rome lesson defers the actual planner until dismissed or explicitly started',()=>{
  for (const finish of ['onClose','onPlanOwn']) {
    const h=appHarness({initialView:'home',onboardingDone:false});
    h.screen(h.render(),'Onboarding').props.onComplete('route',{guest:true});
    const view=h.render();
    assert.equal(h.planner(view).props.deferPlanner,true);
    const example=h.screen(view,'RouteExampleLesson');
    assert.equal(example.props.saveOnly,false);
    example.props[finish]();
    const completed=h.render();
    assert.equal(h.screen(completed,'RouteExampleLesson'),undefined);
    assert.equal(h.planner(completed).props.deferPlanner,false);
    assert.equal(h.guide.readGuideProgress().active,false);
  }
});

test('First-use guest without an incoming link still opens the selected tool and tour',()=>{
  const h=appHarness({initialView:'home',onboardingDone:false});
  h.screen(h.render(),'Onboarding').props.onComplete('companion',{guest:true});
  const view=h.render();
  assert.ok(h.screen(view,'TravelCompanionScreen'));
  assert.equal(h.screen(view,'AccountSheet'),undefined);
  assert.equal(h.guide.readGuideProgress().active,true);
});

test('Consuming the Profile edit request still returns to the city link or the chosen first-use tour',()=>{
  for(const initialView of ['city/CDG','home']){
    const h=appHarness({initialView,onboardingDone:false,runWelcomeEffects:true,runNavigationEffects:true});
    h.screen(h.render(),'Onboarding').props.onComplete('companion');
    h.auth.user={id:'a',user_metadata:{}};h.auth.accessToken='token-a';
    h.screen(h.render(),'AccountSheet').props.onEditProfile();
    h.screen(h.render(),'ProfileScreen').props.onProfileEditHandled();
    h.auth.user={id:'a',user_metadata:{full_name:'Test Traveller',username:'test_traveller'}};
    const editor=h.screen(h.render(),'ProfileScreen');
    assert.equal(editor.props.profileEditRequest,0);
    editor.props.onProfileEditingChange(false);
    h.render(); const view=h.render();
    if(initialView==='home'){
      assert.ok(h.screen(view,'TravelCompanionScreen'));
      assert.equal(h.guide.readGuideProgress().active,true);
    }else{
      assert.ok(h.screen(view,'CityDestinationScreen'));
      assert.ok(h.window.location.href.endsWith('#city/CDG'));
      assert.equal(h.guide.readGuideProgress().active,false);
    }
  }
});

test('First-use sign-in hands off to the existing account sheet and resumes the selected intent after auth',()=>{
  const h=appHarness({initialView:'home',onboardingDone:false,runWelcomeEffects:true});let view=h.render();
  const setup=h.screen(view,'Onboarding');assert.equal(setup.props.signedIn,false);setup.props.onComplete('route');view=h.render();
  assert.equal(h.screen(view,'Onboarding'),undefined);assert.ok(h.screen(view,'AccountSheet'));assert.equal(h.guide.readWelcomeDestination(),'route');
  assert.equal(h.calls.history.length,0,'Login is presented before destination navigation');
  h.auth.user={id:'new-member',user_metadata:{full_name:'Test Traveller'}};view=h.render();view=h.render();
  assert.ok(h.screen(view,'AccountSheet'),'Incomplete signup remains in the real profile completion flow');
  h.auth.user={id:'new-member',user_metadata:{full_name:'Test Traveller',username:'test_traveller'}};view=h.render();view=h.render();
  assert.equal(h.screen(view,'AccountSheet'),undefined);assert.equal(h.guide.readWelcomeDestination(),null);assert.ok(h.planner(view));
  assert.equal(h.guide.readGuideProgress().active,true);
});

test('A returned auth redirect retains the destination and guest dismissal also keeps setup preferences',()=>{
  const h=appHarness({initialView:'home',pendingWelcome:'companion'});let view=h.render();
  assert.ok(h.screen(view,'AccountSheet'));h.screen(view,'AccountSheet').props.onClose();view=h.render();
  assert.ok(h.screen(view,'TravelCompanionScreen'));assert.equal(h.guide.readWelcomeDestination(),null);assert.equal(h.guide.readGuideProgress().active,true);
  h.bottomButton(view,'Profil').props.onClick();view=h.render();h.screen(view,'ProfileScreen').props.onOpenOnboarding();view=h.render();
  assert.equal(h.screen(view,'Onboarding'),undefined,'Reopening the tour does not rerun preference questions');
  assert.equal(h.screen(view,'GuideMenu').props.open,true);assert.equal(h.screen(view,'AppGuide').props.paused,true);
  h.screen(view,'GuideMenu').props.onChoose('events');view=h.render();
  assert.ok(h.screen(view,'EventsScreen'));assert.equal(h.screen(view,'GuideMenu').props.open,false);assert.equal(h.screen(view,'AppGuide').props.active,true);
});


test('Explore remains usable without a selected passport and opens real passport settings without claiming eligibility',()=>{
  const h=exploreHarness('', 'en', {passport:{country:'',type:''}});
  const view=h.render();
  assert.match(text(view),/Passport not selected/);
  const control=nodes(view).find(n=>n.type==='button' && /Passport not selected/.test(text(n.props.children)));
  control.props.onClick();assert.deepEqual(h.calls.navigated,['passport']);
});


test('Shared screen navigation keeps its entry section selected and restores it on history navigation', () => {
  const h = appHarness({ initialView: 'home', runNavigationEffects: true });
  let view = h.render();
  h.screen(view, 'HomeScreen').props.onNavigate('explore'); view = h.render();
  h.screen(view, 'ExploreScreen').props.onNavigate('costs'); view = h.render();
  assert.equal(h.bottomButton(view, 'Keşfet').props['aria-current'], 'page');
  const costsState = h.calls.history.at(-1)[0]; assert.equal(costsState.tab, 'home');
  h.bottomButton(view, 'Araçlar').props.onClick(); view = h.render();
  h.screen(view, 'TravelCompanionScreen').props.onNavigate('costs'); view = h.render();
  assert.equal(h.bottomButton(view, 'Araçlar').props['aria-current'], 'page');
  h.navigationListeners.get('popstate')({ state: costsState }); view = h.render();
  assert.equal(h.bottomButton(view, 'Keşfet').props['aria-current'], 'page');
  h.bottomButton(view, 'Planlar').props.onClick(); view = h.render();
  h.screen(view, 'PlansScreen').props.onNavigate('airports'); view = h.render();
  assert.equal(h.bottomButton(view, 'Planlar').props['aria-current'], 'page');
  h.bottomButton(view, 'Profil').props.onClick(); view = h.render();
  h.screen(view, 'ProfileScreen').props.onNavigate('alerts'); view = h.render();
  assert.equal(h.bottomButton(view, 'Profil').props['aria-current'], 'page');
});

test('Profile league and visited-country editor requests are explicit, consumed and repeatable', () => {
  const h=appHarness({initialView:'profile'}); let view=h.render();
  h.screen(view,'ProfileScreen').props.onOpenLeague(); view=h.render();
  let community=h.screen(view,'CommunityScreen'); assert.ok(community.props.initialLeagueRequest>0);
  community.props.onLeagueRequestHandled(); view=h.render(); assert.equal(h.screen(view,'CommunityScreen').props.initialLeagueRequest,0);
  h.bottomButton(view,'Profil').props.onClick(); view=h.render();
  h.screen(view,'ProfileScreen').props.onOpenLeague(); view=h.render(); assert.ok(h.screen(view,'CommunityScreen').props.initialLeagueRequest>0);
  h.bottomButton(view,'Planlar').props.onClick(); view=h.render();
  h.screen(view,'PlansScreen').props.onEditVisitedCountries(); view=h.render();
  let profile=h.screen(view,'ProfileScreen'); assert.ok(profile.props.visitedCountriesRequest>0);
  profile.props.onVisitedCountriesHandled(); view=h.render(); assert.equal(h.screen(view,'ProfileScreen').props.visitedCountriesRequest,0);
});

test('An app tab stays interactive when WebKit refuses rapid history writes, synchronizing only the last visible view', () => {
  const h=appHarness({initialView:'home',runNavigationEffects:true});
  let view=h.render();
  const select=title=>{h.bottomButton(view,title).props.onClick();view=h.render();};
  const jobs=new Map();
  h.window.setTimeout=(callback,ms)=>{jobs.set(ms,callback);return ms;};
  h.window.clearTimeout=ms=>jobs.delete(ms);
  const push=h.window.history.pushState;
  h.window.history.pushState=()=>{throw Object.assign(new Error('Busy'),{name:'SecurityError'});};
  select('Planlar');
  select('Araçlar');
  assert.ok(h.screen(view,'TravelCompanionScreen'));
  assert.equal(h.window.history.state.view,'home');
  assert.equal(jobs.size,1);
  h.window.history.pushState=push;
  [...jobs.values()][0]();
  assert.equal(h.window.history.state.view,'companion');
  assert.equal(h.window.history.state.depth,1);
  h.window.history.back();view=h.render();
  assert.ok(h.screen(view,'HomeScreen'));
  assert.equal(h.window.history.state.depth,0);
});

function limitedHistory() {
  const jobs=new Map(),writes=[];
  const host={location:{hash:'#home'},history:{length:3,state:{view:'home',tab:'home',depth:0},back(){writes.push(['back']);}},
    setTimeout(fn,ms){jobs.set(ms,fn);return ms;},clearTimeout(ms){jobs.delete(ms);}};
  let blocked=false;
  for(const method of ['pushState','replaceState']){
    host.history[method]=(page,_,hash)=>{
      if(blocked)throw Object.assign(new Error('Busy'),{name:'SecurityError'});
      writes.push([method,hash,page.depth]);host.location.hash=hash;host.history.state=page;
    };
  }
  const nav=cityModules('mobile/src/lib/pageHistory.ts').createPageHistory(host);
  const stop=nav.start(0,e=>nav.arrive(e.state.depth));
  return {nav,host,jobs,writes,stop,block(value){blocked=value;},run(){
    const [key,fn]=[...jobs][0];jobs.delete(key);fn();
  },go(view,replace=false){nav.write({view,tab:view},'#'+view,replace);}};
}

test('History capacity is a lower bound through replacement, Back, Forward and branching',()=>{
  const h=limitedHistory();
  for(const name of ['trips','community','companion','profile'])h.go(name);
  assert.equal(h.host.history.state.depth,4);
  assert.equal(h.nav.current,2);
  assert.equal(h.nav.arrive(2),'back');
  assert.equal(h.nav.current,0,'The earliest remaining page cannot pop an evicted entry');
  h.go('home',true);assert.equal(h.nav.current,0);
  assert.equal(h.nav.arrive(3),'forward');assert.equal(h.nav.current,1);
  h.go('community');h.go('profile');
  assert.equal(h.nav.current,2);
  assert.equal(h.host.history.state.depth,5);
});

test('Visit memory follows admitted history entries and drops deferred, replaced and abandoned searches',()=>{
  const h=limitedHistory();
  h.go('cities'); h.nav.remember({query:'first',top:112});
  h.block(true); h.go('city'); h.nav.remember({query:'queued'});
  assert.equal(h.nav.visit.query,'queued');
  h.nav.back();
  assert.equal(h.nav.visit.query,'first');
  assert.equal(h.nav.visit.top,112);
  h.go('citiesDetail'); h.nav.remember({query:'detail'});
  h.block(false); h.run();
  assert.equal(h.nav.visit.query,'detail');
  assert.doesNotMatch(JSON.stringify(h.host.history.state),/first|detail|queued/);
  h.go('another'); h.nav.remember({query:'later'});
  h.nav.arrive(1);
  assert.equal(h.nav.visit.query,'first');
  h.go('branch');
  assert.equal(h.nav.visit,undefined);
  h.nav.arrive(3);
  assert.equal(h.nav.visit,undefined,'Branching after Back discards forward memory');
  h.nav.remember({query:'gone'});
  h.go('next',true);
  assert.equal(h.nav.visit,undefined);
  h.nav.remember({query:'old owner'});
  h.block(true);h.go('pending');h.nav.remember({query:'also old'});
  h.nav.clearVisits();
  assert.equal(h.nav.visit,undefined);
  h.nav.back();
  assert.equal(h.nav.visit,undefined);
  h.stop();
});

test('Many city visits keep recent entries without keeping an unbounded search log',()=>{
  const h=limitedHistory();
  for(let i=1;i<=90;i++){h.go('cities');h.nav.remember({query:'q'+i});}
  h.nav.arrive(89);assert.equal(h.nav.visit.query,'q89');
  h.nav.arrive(1);assert.equal(h.nav.visit,undefined);
  h.stop();
});

test('A deferred city retains its own selection and replacement; returning or popping cancels pending writes',()=>{
  const h=limitedHistory();h.go('trips');h.block(true);
  h.nav.write({view:'city',tab:'home',cityCode:'CDG'},'#city/CDG');
  assert.equal(h.nav.url,'#city/CDG');
  h.nav.write({view:'costs',tab:'home',budgetCityQuery:'Paris'},'#costs',true);
  assert.equal(h.nav.budgetCityQuery,'Paris');
  h.block(false);h.run();
  assert.deepEqual(h.writes.at(-1),['pushState','#costs',2]);
  h.block(true);h.go('community');h.nav.back();
  assert.equal(h.nav.current,2);
  assert.equal(h.writes.length,2,'No extra history.back from the uncommitted view');
  assert.equal(h.jobs.size,0);
  h.go('companion');h.nav.arrive(1);assert.equal(h.jobs.size,0);
  h.go('home');h.stop();assert.equal(h.jobs.size,0);
});

test('Reselecting the last committed page clears a deferred switch without writing a duplicate',()=>{
  const h=limitedHistory();h.block(true);h.go('profile');h.go('home');
  assert.equal(h.nav.current,0);
  assert.equal(h.jobs.size,0);
  assert.equal(h.writes.length,0);
});

test('History retry is bounded and unrelated errors remain visible',()=>{
  const h=limitedHistory();h.block(true);h.go('profile');
  let count=0;
  while(h.jobs.size&&count<20){h.run();count++;}
  assert.ok(count>0&&count<=5);
  assert.equal(h.jobs.size,0);
  h.nav.back();
  assert.equal(h.nav.current,0);
  h.host.history.pushState=()=>{throw new TypeError('invalid state');};
  assert.throws(()=>h.go('community'),/invalid state/);
});
