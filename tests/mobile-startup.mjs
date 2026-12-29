import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync('mobile/src/components/AnimatedSplash.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function fixture({ reducedMotion = false } = {}) {
  let now = 0, nextId = 0, cursor = 0, finishCount = 0, effect;
  const state = [], timers = new Map(), frames = new Map();
  const window = {
    matchMedia: () => ({ matches: reducedMotion }),
    setTimeout(fn, delay) { const id = ++nextId; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame(fn) { const id = ++nextId; frames.set(id, fn); return id; },
    cancelAnimationFrame: id => frames.delete(id),
  };
  const react = {
    useRef(initial) { return state[cursor++] ??= { current: initial }; },
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], value => { state[index] = value; }];
    },
    useEffect(fn) { effect = fn; },
  };
  const jsx = (type, props) => ({ type, props });
  const fixtureModule = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { window })(name => {
    if (name === 'react') return react;
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === '../lib/i18n') return { useI18n: () => ({ copy: (_tr, en) => en }) };
    if (name.endsWith('.webp')) return { default: name };
    throw Error(`Unexpected startup dependency: ${name}`);
  }, fixtureModule, fixtureModule.exports);
  const onFinish = () => { finishCount++; };
  const render = () => { cursor = 0; return fixtureModule.exports.AnimatedSplash({ onFinish }); };
  render(); let cleanup = effect();
  return {
    render,
    finishCount: () => finishCount,
    pending: () => timers.size + frames.size,
    paint() { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(fn => fn(now)); },
    advance(ms) {
      const target = now + ms;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]); now = next[1].at; next[1].fn();
      }
      now = target;
    },
    strictReplay() { cleanup(); cleanup = effect(); },
    dispose() { cleanup(); },
  };
}
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...[tree.props?.children].flat(Infinity).flatMap(nodes)] : [];

test('Native splash reveals the committed app after its first paint and a short fade', () => {
  const app = fixture();
  app.paint(); app.advance(16);
  assert.equal(app.finishCount(), 0);
  app.paint();
  assert.match(app.render().props.className, /leaving/);
  app.advance(179); assert.equal(app.finishCount(), 0);
  app.advance(1); assert.equal(app.finishCount(), 1);
  app.dispose(); assert.equal(app.pending(), 0);
});

test('Suspended paint callbacks cannot hold the splash for a four-second video', () => {
  const app = fixture();
  app.advance(780);
  assert.equal(app.finishCount(), 1);
  app.paint(); app.paint(); app.advance(5_000);
  assert.equal(app.finishCount(), 1, 'The readiness and fallback paths share one exit');
  app.dispose(); assert.equal(app.pending(), 0);
});

test('Reduced motion uses the static mark and exits without a timed animation', () => {
  const app = fixture({ reducedMotion: true });
  const image = nodes(app.render()).find(node => node.type === 'img');
  assert.match(image.props.src, /splash-mark\.webp/);
  app.advance(0); assert.equal(app.finishCount(), 1);
  app.dispose(); assert.equal(app.pending(), 0);
});

test('The launch artwork stays branded without downloading or decoding video', () => {
  const app = fixture();
  const tree = app.render();
  assert.equal(nodes(tree).filter(node => node.type === 'video').length, 0);
  assert.match(nodes(tree).find(node => node.type === 'img').props.src, /launch-travel-poster\.webp/);
  assert.equal(tree.props.role, 'status');
  assert.equal(tree.props['aria-label'], 'LetsGo2Travel is opening');
  app.dispose();
});

test('A late or failed poster cannot flash over the app during the splash fade', () => {
  for (const mode of ['loaded', 'late', 'failed']) {
    const app = fixture();
    const poster = nodes(app.render()).find(node => node.props.className === 'animated-splash-media');
    const image = { complete: mode !== 'late', naturalWidth: mode === 'loaded' ? 720 : 0, hidden: false };
    poster.props.ref.current = image;
    app.paint(); app.paint();
    assert.equal(image.hidden, mode !== 'loaded');
    if (mode === 'late') Object.assign(image, { complete: true, naturalWidth: 720 });
    app.advance(80);
    assert.equal(image.hidden, mode !== 'loaded', 'Only artwork present at fade start stays visible');
    app.advance(100);
    assert.equal(app.finishCount(), 1, 'Artwork readiness cannot delay startup');
    app.dispose();
  }
});

test('Unmount cancels both pending paint and completion callbacks', () => {
  for (const beginExit of [false, true]) {
    const app = fixture();
    if (beginExit) { app.paint(); app.paint(); }
    app.dispose(); app.advance(5_000); app.paint();
    assert.equal(app.finishCount(), 0); assert.equal(app.pending(), 0);
  }
});

test('StrictMode effect cleanup/replay still completes exactly once', () => {
  const app = fixture();
  app.strictReplay(); app.paint(); app.paint(); app.advance(780);
  assert.equal(app.finishCount(), 1);
  app.dispose(); assert.equal(app.pending(), 0);
});

// Run the actual startup effects with the native bridge delayed or unavailable.
const appSource = ts.createSourceFile('App.tsx', readFileSync('mobile/src/App.tsx', 'utf8'), ts.ScriptTarget.Latest, true);
function runStartupEffect(marker, globals) {
  function find(node) {
    if (ts.isCallExpression(node) && node.expression.getText(appSource) === 'useEffect'
      && node.arguments[0].getText(appSource).includes(marker)) return node.arguments[0];
    return ts.forEachChild(node, find);
  }
  const effect = find(appSource);
  assert.ok(effect, marker);
  const code = ts.transpileModule('(' + effect.getText(appSource) + ')()', {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  if (marker === 'app.getLaunchUrl()') {
    const refs = {
      ...nativeParsers, journeyGuideGuard: {current:null}, historyDepth: {url:'#home',current:0},
      activeViewRef: {current:'home'}, profileOwnerRef: {current:null}, pendingNavigationRef: {current:null},
      setJourneyGuideMap() {}, setPendingJourneyGuideLink() {},
    };
    for (const key of Object.keys(refs)) if (!(key in globals)) globals[key] = refs[key];
  }
  return vm.runInNewContext(code, globals);
}

function parser(name) {
  const deepLinks = {};
  const code = ts.transpileModule(readFileSync('mobile/src/lib/' + name + '.ts','utf8'), {
    compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  vm.runInNewContext(code, {exports:deepLinks, URL, URLSearchParams});
  return deepLinks;
}
const nativeParsers = {...parser('deepLink'),...parser('journeyGuideIntent')};
function isAccountOpen(bridge) {
  function find(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(appSource) === 'accountOpen') return node.initializer;
    return ts.forEachChild(node, find);
  }
  return vm.runInNewContext(find(appSource).getText(appSource), {accountRequested:false,...bridge});
}
const guideUrl = 'letsgo2travel://journey?journeyId=saved-one&day=2';
const qrUrl = 'letsgo2travel://cockpit?tripId=10000000-0000-4000-8000-000000000001&open=itinerary';
function nativeRoutes(overrides = {}) {
  let open, launch;
  const visited = [], maps = [], reads = [], requests = [];
  const bridge = {
    isNativePlatform: () => true,
    plugin: () => ({getLaunchUrl: () => new Promise(resolve => {launch=resolve;})}),
    addPluginListener: async (_,name,fn) => { if(name === 'appUrlOpen') open=fn; },
    journeyGuideLinkCounter: {current:0}, profileOwnerRef: {current:'a'},
    auth:{loading:false,accessToken:'fixture'},onboardingOpen:false,ownerId:'a',pendingJourneyGuideLink:null,
    setPendingJourneyGuideLink: value => {bridge.pendingJourneyGuideLink=value;},
    viewFromUrl: url => url.includes('cockpit')?'cockpit':url.endsWith('#profile')?'profile':null,
    tripInviteFromUrl: () => '', setCockpitFocusTripId: id => requests.push(id),
    navigate: target => visited.push(target), setJourneyGuideMap: value => maps.push(value),
    readMapJourneys: owner => {reads.push(owner); return {items:[{id:'saved-one',dayCount:2}]};},
    setJourneyGuideTripRequest: value => requests.push(value),
    setReleaseOpen() {}, setNotificationsOpen() {}, setTodayTripId() {},
    ...overrides,
  };
  const stop = runStartupEffect('app.getLaunchUrl()',bridge);
  return { bridge, visited, maps, reads, requests, stop, open:url=>open({url}),
    launch:async url=>{launch({url});await new Promise(resolve=>setImmediate(resolve));},
    consume:()=>runStartupEffect('!pendingJourneyGuideLink',bridge) };
}

test('Cold and warm invitations preserve leading zeros before entering Plans and supersede pending QR links',async()=>{
  const {parseTripInvite}=parser('../../../lib/trip-invite');
  for(const cold of [false,true])for(const url of ['tr.com.letsgo2travel.app://open?tripInvite=001234','https://www.letsgo2travel.com.tr/davet/001234']){
    const steps=[];
    const h=nativeRoutes({
      tripInviteFromUrl:parseTripInvite,
      rememberTripInvite:code=>{steps.push(['remember',code]);return code;},
      setCockpitInviteCode:code=>steps.push(['show',code]),
      navigate:(target,options)=>steps.push([target,Boolean(options?.replace)]),
    });
    if(cold)await h.launch(url);
    else {
      h.open(qrUrl);
      assert.ok(h.bridge.pendingJourneyGuideLink);
      h.open(url);
      await h.launch(guideUrl);
    }
    h.consume();
    assert.deepEqual(steps,[['remember','001234'],['show','001234'],['trips',cold]]);
    assert.equal(h.bridge.pendingJourneyGuideLink,null);
    assert.deepEqual(h.requests,[]);
    assert.deepEqual(h.reads,[]);
    h.stop();
  }
});

test('Only the latest valid destination survives delayed setup, without replacing it with an older itinerary', async () => {
  for(const first of [guideUrl,qrUrl]) {
    const h = nativeRoutes();
    h.bridge.onboardingOpen = true;
    await h.launch(first); h.consume();
    const original = h.bridge.pendingJourneyGuideLink;
    assert.ok(original);
    for(const bad of [guideUrl+'&day=3',qrUrl+'&tripId=invalid',qrUrl+'&open=invalid','letsgo2travel://auth/callback','unsupported']) {
      h.open(bad);
      assert.deepEqual(h.visited,[]);
      assert.deepEqual(h.requests,[]);
      assert.equal(h.bridge.pendingJourneyGuideLink,original);
    }
    h.open('letsgo2travel://open/#profile');
    h.bridge.onboardingOpen=false; h.consume();
    assert.deepEqual(h.visited,['profile']); assert.deepEqual(h.reads,[]); assert.deepEqual(h.requests,[]);
    assert.equal(h.bridge.pendingJourneyGuideLink,null); h.stop();
  }
});

test('A pending native day cannot read a same-id journey or request a linked trip on another account',async()=>{
  for(const cold of [false,true]) for(const url of [guideUrl,guideUrl+'&tripId=10000000-0000-4000-8000-000000000001',qrUrl]){
    const h=nativeRoutes();
    if(!cold) h.open(url);
    h.bridge.profileOwnerRef.current=h.bridge.ownerId='b';
    if(cold) await h.launch(url);
    h.consume();
    assert.deepEqual(h.visited,[]); assert.deepEqual(h.reads,[]); assert.deepEqual(h.requests,[]);
    h.stop();
  }
});

test('An outstanding cold link cannot undo a newer tab, city or in-progress transition',async()=>{
  for(const change of [h=>{h.activeViewRef.current='profile';},h=>{h.historyDepth.url='#city/CDG';},h=>{h.pendingNavigationRef.current={view:'trips'};}]){
    const h=nativeRoutes();
    change(h.bridge); await h.launch(guideUrl); h.consume();
    assert.deepEqual(h.reads,[]); assert.deepEqual(h.maps,[]); h.stop();
  }
});

test('A native destination respects the open editor save decision and never resumes after cleanup',()=>{
  for(const leave of [false,true]){
    const h=nativeRoutes();
    let confirm;
    h.bridge.journeyGuideGuard.current={journeyId:'saved-one',leave:fn=>{confirm=fn;}};
    h.open('letsgo2travel://open/#profile');
    assert.deepEqual(h.maps,[]); assert.deepEqual(h.visited,[]);
    if(!leave) h.stop();
    confirm();
    assert.deepEqual(h.maps,leave?[null]:[]); assert.deepEqual(h.visited,leave?['profile']:[]);
    h.stop();
  }
});

test('Only a blank automatic QR prompt closes when the next link is public',()=>{
  for(const requested of [false,true]){
    const h=nativeRoutes();
    h.bridge.ownerId=h.bridge.profileOwnerRef.current=null;
    h.open(qrUrl);
    assert.equal(isAccountOpen(h.bridge),true);
    h.bridge.accountRequested=requested;
    h.open('letsgo2travel://open/#profile');
    assert.equal(isAccountOpen(h.bridge),requested);
    assert.deepEqual(h.visited,['profile']);
    assert.equal(h.bridge.pendingJourneyGuideLink,null);
    h.stop();
  }
});

test('Cold and warm QR links survive session restoration and are bound to the correct account', async () => {
  const tripId = '10000000-0000-4000-8000-000000000001';
  const url = 'letsgo2travel://cockpit?tripId=' + tripId + '&open=itinerary';
  for (const cold of [true, false]) {
    let open;
    const visited = [], requests = [], focused = [];
    const bridge = {
      ...nativeParsers, isNativePlatform: () => true, isJourneyGuideUrl: () => false, viewFromUrl: () => 'cockpit',
      tripInviteFromUrl: () => '', plugin: () => ({getLaunchUrl: async () => cold ? {url} : undefined}),
      addPluginListener: async (_,name,fn) => { if(name === 'appUrlOpen') open=fn; },
      journeyGuideLinkCounter: {current:0}, profileOwnerRef: {current: null},
      auth: {loading:true}, ownerId: null, onboardingOpen:false,
      setPendingJourneyGuideLink: link => { bridge.pendingJourneyGuideLink = link; },
      setReleaseOpen() {}, setNotificationsOpen() {}, setTodayTripId() {},
      setCockpitFocusTripId: id => focused.push(id), setJourneyGuideTripRequest: request => requests.push(request),
      navigate: (target,options) => visited.push([target,options.replace]),
    };
    const stop = runStartupEffect('app.getLaunchUrl()',bridge);
    await new Promise(resolve=>setImmediate(resolve));
    if (!cold) open({url});
    const resume = () => runStartupEffect('!pendingJourneyGuideLink',bridge);
    resume(); assert.equal(isAccountOpen(bridge),false); assert.equal(visited.length,0);
    bridge.auth.loading = false;
    if (!cold) { resume(); assert.equal(isAccountOpen(bridge),true); assert.equal(visited.length,0); }
    bridge.ownerId = bridge.profileOwnerRef.current = 'owner-a';
    bridge.auth.accessToken = 'local-fixture';
    resume(); resume();
    assert.equal(isAccountOpen(bridge),false);
    assert.deepEqual(visited, [['cockpit',cold]]); assert.deepEqual(focused,[tripId]);
    assert.equal(requests[0].owner,'owner-a');
    assert.deepEqual({...requests[0].request},{tripId,open:'itinerary',requestId:1});
    open({url}); resume();
    assert.equal(requests[1].request.requestId,2);
    open({url}); bridge.ownerId = 'owner-b'; resume();
    assert.equal(requests.length,2); assert.equal(bridge.pendingJourneyGuideLink,null);
    stop();
  }
});

test('Unavailable launch URL and network status leave startup and subsequent events usable', async () => {
  const events = new Map(), changes = [], calls = [];
  const unavailable = async name => { calls.push(name); throw Error('Native service unavailable'); };
  const bridge = {
    isNativePlatform: () => true,
    plugin: () => ({ getStatus: () => unavailable('status'), getLaunchUrl: () => unavailable('url') }),
    addPluginListener: async (_, name, fn) => {
      events.set(name, fn);
      return { remove: async () => events.delete(name) };
    },
    navigator: { onLine: false },
    document: new EventTarget(),
    window: { addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) },
    setOnline: value => changes.push(value),
    isJourneyGuideUrl: () => false, viewFromUrl: () => 'plans', tripIdFromUrl: () => null,
    tripInviteFromUrl: () => null, navigate: target => changes.push(target),
  };
  const stopNetwork = runStartupEffect('network.getStatus()', bridge);
  const stopLinks = runStartupEffect('app.getLaunchUrl()', bridge);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['status', 'url']);
  assert.deepEqual(changes, []);
  events.get('online')();
  events.get('networkStatusChange')({ connected: false });
  events.get('appUrlOpen')({ url: 'letsgo2travel://plans' });
  assert.deepEqual(changes, [true, false, 'plans']);
  stopNetwork(); stopLinks();
  assert.equal(events.size, 0);
});

test('Late initial connectivity and listener setup cannot overwrite newer state or outlive the screen', async () => {
  let deliver, resolveStatus, resolveListener, removed = 0;
  const changes = [];
  const stop = runStartupEffect('network.getStatus()', {
    plugin: () => ({ getStatus: () => new Promise(resolve => { resolveStatus = resolve; }) }),
    document: new EventTarget(),
    addPluginListener: (_, name, fn) => { deliver = fn; return new Promise(resolve => { resolveListener = resolve; }); },
    window: { addEventListener() {}, removeEventListener() {} },
    setOnline: value => changes.push(value),
  });
  deliver({ connected: true });
  resolveStatus({ connected: false });
  await Promise.resolve();
  assert.deepEqual(changes, [true]);
  stop();
  resolveListener({ remove: async () => { removed++; } });
  deliver({ connected: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(changes, [true]);
  assert.equal(removed, 1);
});

test('A suspended WebView rechecks the connection on return without trusting a stale read', async () => {
  const events = new Map(), pending = [], changes = [];
  const document = new EventTarget();
  const visibility = state => {
    document.visibilityState = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const stop = runStartupEffect('network.getStatus()', {
    document, window: new EventTarget(), navigator: { onLine: true },
    plugin: () => ({getStatus: () => new Promise(resolve => pending.push(resolve))}),
    addPluginListener: async (_, key, fn) => { events.set(key, fn); return { remove: async () => events.delete(key) }; },
    setOnline: value => changes.push(value),
  });
  visibility('hidden');
  assert.equal(pending.length, 1);
  visibility('visible');
  assert.equal(pending.length, 2);
  pending[1]({connected:false}); pending[0]({connected:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(changes, [false]);
  visibility('visible');
  events.get('networkStatusChange')({connected:true});
  pending[2]({connected:false});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(changes, [false, true]);
  visibility('visible');
  stop();
  pending[3]({connected:false});
  visibility('visible');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(changes, [false, true]);
  assert.equal(pending.length, 4);
  assert.equal(events.size, 0);
});

test('Missed browser online and offline events are recovered on visibility, without polling', () => {
  const document = new EventTarget(), window = new EventTarget();
  const changes = [], navigator = {onLine:false};
  const stop = runStartupEffect('network.getStatus()', {
    document, window, navigator, plugin: () => null, setOnline: value => changes.push(value),
  });
  document.visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(changes, []);
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  navigator.onLine = true;
  document.dispatchEvent(new Event('visibilitychange'));
  stop();
  navigator.onLine = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(changes, [false,true]);
});

test('A fresh app link wins over a delayed launch URL, but unrecognized input does not cancel it', async () => {
  for (const destination of ['profile', 'unknown']) {
    const visited = [];
    let resolveLaunch, open;
    const stop = runStartupEffect('app.getLaunchUrl()', {
      isNativePlatform: () => true,
      plugin: () => ({ getLaunchUrl: () => new Promise(resolve => { resolveLaunch = resolve; }) }),
      addPluginListener: async (_, name, fn) => { if (name === 'appUrlOpen') open = fn; },
      isJourneyGuideUrl: () => false, viewFromUrl: url => url.endsWith('unknown') ? null : url.split('#')[1],
      tripIdFromUrl: () => null, tripInviteFromUrl: () => null, navigate: target => visited.push(target),
    });
    open({ url: 'letsgo2travel://open/#' + destination });
    resolveLaunch({ url: 'letsgo2travel://open/#home' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(visited, [destination === 'unknown' ? 'home' : 'profile']);
    stop();
  }
});
