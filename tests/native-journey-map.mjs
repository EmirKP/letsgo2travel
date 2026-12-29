import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

function loadCategory(path, imports = {}) {
  const output = { exports: {} };
  const source = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { URL, btoa })(name => realLocaleModule(name) || imports[name], output, output.exports);
  return output.exports;
}
const categories = loadCategory('mobile/src/components/journeyMapCategory.ts', { '../../../lib/travel-assistant/places': loadCategory('lib/travel-assistant/places.ts') });

const tick = () => new Promise(resolve => setImmediate(resolve));

test('MapKit accepts height deltas only in the matching uninterrupted drag', () => {
  const native = readFileSync('ios/App/App/AppleJourneyMapPlugin.swift', 'utf8');
  const edge = native.indexOf('if let edge = values["edgeHeight"]');
  assert.ok(edge > 0);
  const scope = native.slice(native.lastIndexOf('guard var current = state',edge),native.indexOf('current.revision = revision',edge));
  for (const check of ['current.sessionId', 'current.ownerId', 'current.generation', 'current.tour == nil',
    'current.layout.dragging', 'revision == current.revision + 1', 'values["selectedPlaceId"] == nil',
    'values["frame"] == nil', '(0...20000).contains(height)', 'current.layout.frame.height = height']) {
    assert.ok(scope.includes(check),check);
  }
  const css = readFileSync('mobile/src/components/map-journey-planner.css', 'utf8');
  assert.doesNotMatch(css, /\.mj-(?:topbar|day-tabs|area-search)[^{}]*\{[^}]*backdrop-filter:\s*blur/);
});
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const clone = value => JSON.parse(JSON.stringify(value));
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...[tree.props?.children].flat(Infinity).flatMap(nodes)] : [];
const text = tree => typeof tree === 'string' ? tree : Array.isArray(tree) ? tree.map(text).join('') : text(tree?.props?.children ?? '');
const labels = { map: 'Journey map', zoomIn: 'Zoom in', zoomOut: 'Zoom out', tilesUnavailable: 'Map unavailable. Use the list below.', retryTiles: 'Retry map', stop: (order, day, name) => `Day ${day}, stop ${order}: ${name}`, place: name => `Discover ${name}`, cluster: count => `Show ${count} places` };
const stops = [{ id: 'node/1', name: 'Museum', latitude: 41.9, longitude: 12.5, day: 1, order: 1 }, { id: 'node/2', name: 'Park', latitude: 41.91, longitude: 12.51, day: 2, order: 1 }];

function fixture(options = {}) {
  let currentFiber, theme = 'light', nextId = 0, nextFrame = 0, nextTimer = 0, nativeState = null, highestGeneration = -1;
  const deadlines = new Map(), retired = new Set();
  const calls = [], subscriptions = [], observers = [], mutations = [], frames = new Map(), themeListeners = new Set();
  const instances = [];
  const events = () => ({ listeners: new Map(), addEventListener(name, fn) { const items = this.listeners.get(name) ?? new Set(); items.add(fn); this.listeners.set(name, items); }, removeEventListener(name, fn) { this.listeners.get(name)?.delete(fn); }, emit(name, event) { for (const fn of this.listeners.get(name) ?? []) fn(event); } });
  const rect = (x, y, width, height) => ({ left: x, top: y, right: x + width, bottom: y + height, width, height });
  const element = box => ({ box, getBoundingClientRect() { return this.box; } });
  const panel = element(rect(0, 450, 400, 350));
  panel.classes = new Set();
  panel.classList = { contains(value) { return panel.classes.has(value); } };
  panel.querySelector = selector => selector === '.mj-place-detail' && panel.detail ? panel.detail : null;
  const topbar = element(rect(12, 12, 376, 44)), days = element(rect(12, 66, 376, 44)), search = element(rect(100, 130, 200, 44));
  const exit = element(rect(12, 12, 44, 44)), title = element(rect(62, 12, 180, 44)), save = element(rect(300, 12, 88, 44));
  let confirmation = null;
  const guide = {...element(rect(28,150,332,265)),closest:()=>null,style:{display:'block',visibility:'visible'}};
  let guideVisible = false;
  const sheet = {querySelectorAll: selector => selector === ':scope > .app-guide-card' && guideVisible ? [guide] : []};
  const workspace = { querySelector: selector => selector === '.mj-close-confirm' ? confirmation : selector === '.mj-panel' ? panel : selector === '.mj-area-search' ? search : null,
    querySelectorAll: selector => selector.includes('.mj-topbar > *') ? [exit, title, save, days, search, ...(options.control && selector.includes('.mj-tour-control') ? [options.control] : [])] : [topbar, days, search] };
  const canvas = { ...element(rect(0, 0, 400, 800)), closest: selector => selector === '.sheet[role="dialog"]' ? sheet : workspace };
  const document = { ...events(), visibilityState: 'visible', documentElement: { clientWidth: 400 } };
  const window = { ...events(), innerWidth: 400, visualViewport: { ...events(), offsetLeft: 0, offsetTop: 0, width: 400 }, getComputedStyle: element => ({ borderTopLeftRadius: '20px',...element.style }),
    requestAnimationFrame(fn) { const id = ++nextFrame; frames.set(id, fn); return id; }, cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(fn) { const id = ++nextTimer; deadlines.set(id, fn); return id; }, clearTimeout(id) { deadlines.delete(id); } };
  const changed = (a, b) => !a || !b || a.length !== b.length || b.some((value, i) => !Object.is(value, a[i]));
  const react = {
    useRef(value) { const i = currentFiber.cursor++; if (!currentFiber.slots[i]) currentFiber.slots[i] = { current: value }; return currentFiber.slots[i]; },
    useState(initial) { const fiber = currentFiber, i = fiber.cursor++; if (!fiber.slots[i]) fiber.slots[i] = { value: typeof initial === 'function' ? initial() : initial }; return [fiber.slots[i].value, next => { const value = typeof next === 'function' ? next(fiber.slots[i].value) : next; if (!Object.is(value, fiber.slots[i].value)) { fiber.slots[i].value = value; fiber.dirty = true; } }]; },
    useEffect(fn, dependencies) { const fiber = currentFiber, i = fiber.cursor++, old = fiber.slots[i]; if (!old || changed(old.dependencies, dependencies)) { fiber.slots[i] = { ...old, dependencies }; fiber.effects.push(() => { old?.cleanup?.(); fiber.slots[i].cleanup = fn(); }); } },
  };
  react.useLayoutEffect = react.useEffect;
  const bridge = {
    async preview(payload) {
      calls.push({ method: 'preview', payload: clone(payload) });
      if (options.preview) await options.preview(payload);
      for (const key of ['sessionId', 'ownerId', 'generation', 'revision']) assert.equal(payload[key], nativeState[key]);
      nativeState.progress = payload.progress;
      return { applied: true };
    },
    async show(payload) { calls.push({ method: 'show', payload: clone(payload) }); if (options.show) await options.show(payload); if (retired.has(payload.sessionId) || payload.generation < highestGeneration) throw Error('Map session ended'); highestGeneration = payload.generation; nativeState = clone(payload); return { applied: true, waitForTiles: options.waitForTiles, editorLayout: options.editorLayout, editorEdge: options.editorEdge, editorSelection: options.editorSelection, walkers:options.walkers }; },
    async updateWalkers(payload) {
      calls.push({method:'updateWalkers',payload:clone(payload)});
      for (const key of ['sessionId','ownerId','generation']) assert.equal(payload[key],nativeState[key]);
      assert.ok(payload.revision > nativeState.revision);
      if(options.rejectWalkers)return {applied:false};
      nativeState.tour=clone(payload.tour);nativeState.revision=payload.revision;
      return {applied:true};
    },
    async updateSelection(payload) {
      calls.push({ method: 'updateSelection', payload: clone(payload) });
      if (options.selection) await options.selection(payload);
      if (options.rejectSelection) return { applied: false };
      for (const key of ['sessionId','ownerId','generation']) assert.equal(payload[key],nativeState[key]);
      assert.ok(payload.revision > nativeState.revision);
      assert.equal(nativeState.tour,undefined);
      Object.assign(nativeState,clone(payload));
      return { applied: true };
    },
    async updateLayout(payload) {
      calls.push({ method: 'updateLayout', payload: clone(payload) });
      if (options.layout) await options.layout(payload);
      for (const key of ['sessionId','ownerId','generation']) assert.equal(payload[key],nativeState[key]);
      assert.ok(payload.revision > nativeState.revision);
      assert.equal(nativeState.tour,undefined);
      if ('edgeHeight' in payload) {
        assert.equal(nativeState.dragging, true);
        assert.equal(payload.revision, nativeState.revision + 1);
        if (options.rejectEdge) return {applied:false};
        nativeState.frame.height = payload.edgeHeight;
        nativeState.revision = payload.revision;
        return {applied:true};
      }
      if (options.rejectLayout) return { applied: false };
      Object.assign(nativeState,clone(payload));
      return { applied: true };
    },
    async update(payload) { calls.push({ method: 'update', payload: clone(payload) }); if (options.update) await options.update(payload); assert.equal(nativeState?.sessionId, payload.sessionId, 'Update must belong to the actual native session'); nativeState = clone(payload); return { applied: true }; },
    async hide(payload) { calls.push({ method: 'hide', payload: clone(payload) }); if (options.hide) await options.hide(payload); retired.add(payload.sessionId); if (nativeState?.sessionId === payload.sessionId && nativeState.ownerId === payload.ownerId) nativeState = null; return { applied: true }; },
  };
  const capacitor = {
    isIOSNative: () => true, plugin: () => options.missing ? undefined : bridge,
    async addPluginListener(plugin, event, callback) { const listener = { plugin, event, callback, removed: false, async remove() { this.removed = true; } }; subscriptions.push(listener); if (options.listener) await options.listener(plugin, event); return listener; },
  };
  const visibility = {};
  const hook = ts.transpileModule(readFileSync('mobile/src/lib/journeyVisibility.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(`(function(require,exports){${hook}\n})`, { window, document })(name => name === 'react' ? react : capacitor, visibility);
  const fixtureModule = { exports: {} };
  const source = ts.transpileModule(readFileSync('mobile/src/components/NativeJourneyMap.tsx', 'utf8'), { fileName: 'NativeJourneyMap.tsx', compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { window, document,
    JSON: { parse: JSON.parse, stringify(value, ...rest) {
      if (value?.dragging && value.frame && value.contentInsets) options.onDragEncode?.();
      if (value?.stops?.length || (Array.isArray(value) && value[0]?.categorySymbol)) options.onStopEncode?.();
      return JSON.stringify(value, ...rest);
    } },
    ResizeObserver: class { constructor(callback) { this.callback = callback; this.elements = new Set(); observers.push(this); } observe(value) { this.elements.add(value); } unobserve(value) { this.elements.delete(value); } disconnect() { this.disconnected = true; this.elements.clear(); } },
    MutationObserver: class { constructor(callback) {this.callback=callback;mutations.push(this);} observe(target,options){this.target=target;this.options=options;} disconnect(){this.disconnected=true;} },
  })(name => {
    if (name === 'react') return react;
    if (name === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
    if (name === '../lib/capacitor') return capacitor;
    if (name === '../lib/journeyVisibility') return visibility;
    if (name === '../lib/id') return { createId: () => `session-${++nextId}` };
    if (name === './journeyMapCategory') return categories;
    if (name === './journeyLandmarks') return { nativeLandmarkPayload: options.scenery ?? (() => ({ landmarks: [], landmarkModels: {} })) };
    if (name === '../lib/i18n') return { useI18n: () => ({ locale: options.locale ?? 'en', copy: (_tr, en) => en }) };
    if (name === '../lib/theme') return { getThemeSnapshot: () => ({ resolved: theme }), subscribeTheme: fn => { themeListeners.add(fn); return () => themeListeners.delete(fn); } };
    if (name.endsWith('.css')) return {};
    throw Error(`Unknown fixture import: ${name}`);
  }, fixtureModule, fixtureModule.exports);
  const h = {
    calls, subscriptions, observers, mutations, document, window, canvas, panel, search, topbar, days, guide, sheet,
    showGuide(value=true) {guideVisible=value;mutations.forEach(observer=>{if(!observer.disconnected)observer.callback();});},
    confirm() { confirmation = element(rect(0, 0, 400, 800)); },
    get state() { return nativeState; },
    mount(extra = {}) {
      const fiber = { slots: [], cursor: 0, effects: [], dirty: false, mounted: true, props: { center: { latitude: 41.9, longitude: 12.5 }, stops, labels, contentInsets: { top: 120, left: 0, right: 0, bottom: 350 }, onSelectPlace() {}, ...extra }, tree: null,
        render(next = {}) { if (!this.mounted) return; this.props = { ...this.props, ...next }; for (let i = 0; i < 10; i++) { currentFiber = fiber; this.cursor = 0; this.effects = []; this.dirty = false; this.tree = fixtureModule.exports.NativeJourneyMap(this.props); for (const node of nodes(this.tree)) if (node.props.ref) node.props.ref.current = canvas; this.effects.forEach(fn => fn()); if (!this.dirty) return; } throw Error('Unbounded render'); },
        unmount() { this.mounted = false; this.slots.forEach(slot => slot.cleanup?.()); },
      };
      instances.push(fiber); fiber.render(); return fiber;
    },
    async flush() { for (let i = 0; i < 6; i++) { await tick(); for (const app of instances) if (app.mounted && app.dirty) app.render(); const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(fn => fn()); } },
    emit(event, value, includeRemoved = false) { for (const listener of subscriptions) if (listener.event === event && (includeRemoved || !listener.removed)) listener.callback(value); },
    theme(value) { theme = value; themeListeners.forEach(fn => fn()); },
    expireCalls() { const callbacks = [...deadlines.values()]; deadlines.clear(); callbacks.forEach(fn => fn()); },
  };
  return h;
}

test('Native frame stops above the mobile panel, leaves HTML holes and sends actual path geometry unchanged', async () => {
  const h = fixture(), routes = [{ id: 'real', day: 1, coordinates: [[41.9, 12.5], [41.9005, 12.504], [41.91, 12.51]] }];
  h.mount({ routes }); await h.flush();
  assert.equal(h.calls.filter(call => call.method === 'show').length, 1);
  assert.equal(h.state.frame.height, 450); assert.equal(h.state.contentInsets.bottom, 84);
  assert.equal(h.state.occlusions.length, 5); assert.equal(h.state.showSearchArea, false);
  assert.ok(!h.state.occlusions.some(hole => hole.width === 376 && hole.y === 12), 'Transparent header gaps must remain native map, not pale WebView rectangles');
  assert.deepEqual(h.state.routes, routes); assert.equal(h.state.stops[0].label, 'Day 1, stop 1: Museum');
  assert.equal(h.state.labels.cluster, 'Show {count} places');
  assert.ok(h.observers[0].elements.has(h.panel));
  h.panel.box.top = 280; h.observers[0].callback(); await h.flush();
  assert.equal(h.state.frame.height, 280); assert.equal(h.calls.at(-1).method, 'update');
});

for (const selection of [false, true]) {
  test('Rejected ' + (selection ? 'marker selection' : 'panel layout') + ' resyncs once without leaving stale hit regions', async () => {
    const options = { editorLayout: true, editorSelection: true, rejectLayout: !selection, rejectSelection: selection };
    const h = fixture(options);
    const app = h.mount();
    await h.flush();
    h.panel.box.top = 280;
    if (selection) app.render({ selectedPlaceId: 'node/1' });
    h.observers[0].callback();
    await h.flush();
    assert.deepEqual(h.calls.map(c => c.method), ['show', selection ? 'updateSelection' : 'updateLayout', 'update']);
    assert.equal(h.state.frame.height, 280);
    assert.equal(h.state.selectedPlaceId, selection ? 'node/1' : null);
    h.observers[0].callback();
    await h.flush();
    assert.equal(h.calls.length, 3);
    options.rejectLayout = options.rejectSelection = false;
    h.panel.box.top = 330;
    if (selection) app.render({ selectedPlaceId: 'node/2' });
    h.observers[0].callback();
    await h.flush();
    assert.equal(h.calls.at(-1).method, selection ? 'updateSelection' : 'updateLayout');
    assert.equal(h.state.frame.height, 330);
    app.unmount();
  });
}

test('A foreground signal cannot override another hidden native map state or open duplicate sessions', async () => {
  const h = fixture();
  const app = h.mount();
  await h.flush();
  h.emit('appStateChange', { isActive: false });
  await h.flush();
  assert.equal(h.state, null);
  h.document.emit('visibilitychange');
  h.window.emit('pageshow');
  await h.flush();
  assert.equal(h.state, null);
  h.window.emit('pagehide');
  h.emit('appStateChange', { isActive: true });
  await h.flush();
  assert.equal(h.state, null);
  h.window.emit('pageshow');
  await h.flush();
  assert.deepEqual(h.calls.map(c => c.method), ['show', 'hide', 'show']);
  app.unmount();
  await h.flush();
  assert.ok(h.subscriptions.every(listener => listener.removed));
});

test('120 walking fixes reuse the active day pins, but day, label and stop changes still refresh them', async t => {
  let calls = 0, encoded = 0;
  const h = fixture({ walkers: true, onStopEncode: () => encoded++ });
  const counted = { ...labels, stop: (...args) => { calls++; return labels.stop(...args); } };
  const route = Array.from({ length: 40 }, (_, i) => ({...stops[i % 2], id: 'stop-' + i, order: 1 + Math.floor(i/2)}));
  const tour = { mode:'active', tilt:true, focusKey:1, progress:1, completedIds:[], location:{latitude:41,longitude:29} };
  const app = h.mount({ tour, activeDay: 1, stops: route, labels: counted });
  await h.flush();
  for (let i = 1; i <= 120; i++) {
    app.render({ tour: { ...tour, location: { latitude: 41+i/10000, longitude: 29 } } });
    await h.flush();
  }
  const deltas = h.calls.filter(c => c.method === 'updateWalkers').length;
  t.diagnostic(JSON.stringify({ fixes:120, deltas, labels:calls, pinEncodes:encoded }));
  assert.equal(deltas, 120);
  assert.equal(calls, 20);
  assert.equal(encoded, 1);
  app.render({ activeDay: 2 });
  await h.flush();
  assert.equal(h.state.stops[0].id, 'stop-1');
  app.render({ labels: { ...labels, stop: (_order, _day, name) => 'Visit ' + name } });
  await h.flush();
  assert.equal(h.state.stops[0].label, 'Visit Park');
  app.render({ stops: route.map(stop => stop.id === 'stop-1' ? {...stop, name: 'Garden'} : stop) });
  await h.flush();
  assert.equal(h.state.stops[0].label, 'Visit Garden');
  app.unmount();
});

test('Editor drag syncs only bounded layout data, retains geometry and does not rebuild stop labels', async () => {
  let labelCalls = 0;
  const h = fixture({ editorLayout:true });
  const routes = [{ id:'long',day:1,coordinates:Array.from({length:20_000},(_,i)=>[41.9+i/1_000_000,12.5]) }];
  const app = h.mount({routes, selectedPlaceId:'node/1',labels:{...labels,stop:(...args)=>{labelCalls++;return labels.stop(...args);}}});
  await h.flush();
  const before=labelCalls, geometry=h.state.routes;
  h.search.style={display:'none'};
  h.panel.detail={};
  h.panel.classes.add('is-dragging');
  for(let i=0;i<30;i++){
    h.panel.box.top=450-i*5;
    h.mutations[0].callback();
    h.observers[0].callback();
    await h.flush();
  }
  assert.equal(labelCalls,before);
  assert.equal(h.calls.length,31);
  for(const {method,payload} of h.calls.slice(1)){
    assert.equal(method,'updateLayout');
    assert.equal(payload.dragging,true);
    assert.equal(payload.detailVisible,true);
    assert.ok(JSON.stringify(payload).length<1200);
    for(const key of ['stops','discoveredPlaces','routes','selectedPlaceId','landmarks','landmarkModels'])assert.ok(!(key in payload));
  }
  assert.equal(h.state.routes,geometry);
  assert.equal(h.state.frame.height,305);
  assert.equal(h.state.contentInsets.bottom,24);
  assert.equal(h.state.occlusions.length,4);
  h.panel.classes.delete('is-dragging');
  h.panel.classes.add('is-collapsed');
  h.mutations[0].callback();await h.flush();
  assert.equal(h.state.dragging,false);assert.equal(h.state.detailVisible,false);
  assert.equal(h.state.selectedPlaceId,'node/1');
  h.canvas.getBoundingClientRect=()=>{throw Error('Inner scrolling must not force another native layout');};
  h.window.emit('scroll',{target:{closest: selector=>selector==='.mj-panel-scroll'?h.panel:null}});
  await h.flush();
  assert.equal(h.calls.length,32);
  app.unmount();await h.flush();
});

test('The very first moving edge reaches native MapKit without waiting for a second display frame', async () => {
  const h=fixture({editorLayout:true}),app=h.mount();
  await h.flush();
  const session=h.state.sessionId;
  h.panel.style={getPropertyValue:name=>name==='--mj-drag-y'?'148px':''};
  h.panel.getBoundingClientRect=()=>({...h.panel.box,top:348,height:600});
  h.panel.classes.add('is-dragging');
  h.mutations[0].callback([{target:h.panel,attributeName:'class'},{target:h.panel,attributeName:'style'}]);
  await tick();
  assert.equal(h.state.frame.height,348);
  assert.equal(h.state.dragging,true);
  assert.equal(h.calls.at(-1).method,'updateLayout');
  assert.equal(h.state.sessionId,session);
  app.unmount();await h.flush();
});

test('A translating mobile editor sends the edge in the same frame, remeasuring only after invalidation', async () => {
  let encodes=0;
  const h=fixture({editorLayout:true,onDragEncode:()=>encodes++}),app=h.mount();
  await h.flush();
  let offset=180, reads=0;
  h.panel.style={getPropertyValue:name=>name==='--mj-drag-y'?offset+'px':''};
  h.panel.getBoundingClientRect=()=>{reads++;return {...h.panel.box,top:200+offset,height:600};};
  h.panel.classes.add('is-dragging');
  h.mutations[0].callback();await h.flush();
  const initialReads=reads;
  const initialEncodes=encodes;
  for (offset=170;offset>=0;offset-=10) {
    h.mutations[0].callback([{target:h.panel,attributeName:'style'}]);
    // Let the bridge drain without advancing another animation frame.
    await tick();
    assert.equal(h.state.frame.height,200+offset);
    assert.equal(h.calls.at(-1).method,'updateLayout');
    assert.ok(!('movingEdge' in h.calls.at(-1).payload));
  }
  assert.equal(reads,initialReads);
  assert.equal(encodes,initialEncodes,'changing only the panel height should not re-encode the layout');
  offset=40;
  h.window.visualViewport.offsetTop=7;
  h.window.visualViewport.emit('resize');await h.flush();
  assert.ok(reads>initialReads);
  assert.equal(h.state.frame.height,240);
  assert.equal(h.state.frame.y,-7);
  h.panel.classes.delete('is-dragging');
  h.mutations[0].callback([{target:h.panel,attributeName:'class'}]);await h.flush();
  assert.equal(h.state.dragging,false);
  app.unmount();await h.flush();
});

test('A negotiated drag sends only height until a viewport change, release or rejected edge',async()=>{
  for (const rejectEdge of [false,true]) {
    const h=fixture({editorLayout:true,editorEdge:true,rejectEdge}), app=h.mount();
    await h.flush();
    let offset=180;
    h.panel.style={getPropertyValue:()=>offset+'px'};
    h.panel.getBoundingClientRect=()=>({...h.panel.box,top:200+offset,height:600});
    h.panel.classes.add('is-dragging');
    h.mutations[0].callback();await h.flush();
    const initial=h.calls.at(-1).payload;
    assert.ok(initial.occlusions.length && initial.dragging);
    for (offset=170;offset>=10;offset-=10) {
      h.mutations[0].callback([{target:h.panel,attributeName:'style'}]);await tick();
      assert.equal(h.state.frame.height,200+offset);
      assert.deepEqual(h.state.occlusions,initial.occlusions);
      const packet=h.calls.at(-1).payload;
      if (rejectEdge) assert.ok(packet.frame && packet.occlusions);
      else assert.deepEqual(Object.keys(packet).sort(),['edgeHeight','generation','ownerId','revision','sessionId']);
    }
    assert.equal(h.calls.filter(c=>'edgeHeight' in c.payload).length,rejectEdge?1:17);
    h.window.visualViewport.offsetTop=5;
    h.window.visualViewport.emit('resize');await h.flush();
    assert.equal(h.calls.at(-1).payload.frame.y,-5);
    h.panel.classes.delete('is-dragging');
    h.mutations[0].callback([{target:h.panel,attributeName:'class'}]);await h.flush();
    assert.equal(h.state.dragging,false);
    app.unmount();await h.flush();
  }
});

test('A slow bridge coalesces drag samples without remeasuring until an actual layout change', async () => {
  const gate=deferred(), h=fixture({editorLayout:true,layout:()=>gate.promise});
  const app=h.mount();await h.flush();
  let offset=180, reads=0;
  h.panel.style={getPropertyValue:name=>name==='--mj-drag-y'?offset+'px':''};
  h.panel.getBoundingClientRect=()=>{reads++;return {...h.panel.box,top:200+offset,height:600};};
  h.panel.classes.add('is-dragging');
  h.mutations[0].callback();await h.flush();
  const initialReads=reads;
  for (offset of [160,134,100,82]){
    h.mutations[0].callback([{target:h.panel,attributeName:'style'}]);
    await tick();
  }
  assert.equal(h.calls.length,2);
  gate.resolve();await h.flush();
  assert.equal(reads,initialReads);
  assert.equal(h.state.frame.height,282);
  assert.equal(h.calls.length,3);
  h.observers[0].callback();await h.flush();
  assert.ok(reads>initialReads);
  app.unmount();await h.flush();
});

test('A delayed layout packet coalesces to the latest geometry and never loses React changes', async () => {
  const gate=deferred(), h=fixture({editorLayout:true,layout:()=>gate.promise});
  const app=h.mount();await h.flush();
  h.panel.box.top=340;h.observers[0].callback();await h.flush();
  assert.equal(h.calls.at(-1).method,'updateLayout');
  h.panel.box.top=305;app.render({selectedPlaceId:'node/1'});await h.flush();
  h.panel.box.top=285;h.theme('dark');await h.flush();
  assert.equal(h.calls.length,2);
  gate.resolve();await h.flush();
  assert.deepEqual(h.calls.map(e=>e.method),['show','updateLayout','update']);
  assert.equal(h.state.frame.height,285);assert.equal(h.state.selectedPlaceId,'node/1');assert.equal(h.state.theme,'dark');
  app.unmount();await h.flush();
});

test('Rapid editor selections keep the actual route and latest layout, and new route data takes precedence', async () => {
  const gate=deferred();
  const h=fixture({editorLayout:true,editorSelection:true,selection:()=>gate.promise});
  const routes=[{id:'leg',day:1,coordinates:Array.from({length:20_000},(_,i)=>[41.9+i/1_000_000,12.5])}];
  const app=h.mount({routes});await h.flush();
  const geometry=h.state.routes;
  h.panel.detail={};
  app.render({selectedPlaceId:'node/1'});await h.flush();
  h.panel.box.top=292;h.observers[0].callback();
  app.render({selectedPlaceId:null});await h.flush();
  app.render({selectedPlaceId:'node/2'});await h.flush();
  assert.equal(h.calls.length,2);
  gate.resolve();await h.flush();
  assert.deepEqual(h.calls.map(c=>c.method),['show','updateSelection','updateSelection']);
  assert.equal(h.state.selectedPlaceId,'node/2');assert.equal(h.state.frame.height,292);
  assert.equal(h.state.routes,geometry);
  h.panel.detail=null;
  app.render({selectedPlaceId:null});await h.flush();
  assert.equal(h.state.selectedPlaceId,null);assert.equal(h.state.detailVisible,false);
  for(const {payload} of h.calls.slice(1)){
    assert.ok(!('routes' in payload) && !('stops' in payload));
    assert.ok(JSON.stringify(payload).length<1200);
  }
  const updated=[{id:'leg',day:1,coordinates:[[41.9,12.5],[41.99,12.61]]}];
  h.panel.box.top=388;app.render({routes:updated,selectedPlaceId:'node/1'});await h.flush();
  assert.equal(h.calls.at(-1).method,'update');
  assert.deepEqual(h.state.routes,updated);assert.equal(h.state.selectedPlaceId,'node/1');
  assert.equal(h.state.frame.height,388);
  const tour={mode:'ready',progress:1,completedIds:[],tilt:true,focusKey:0};
  app.render({tour,selectedPlaceId:null});await h.flush();
  app.render({selectedPlaceId:'node/2'});await h.flush();
  assert.deepEqual(h.calls.slice(-2).map(c=>c.method),['update','update']);
  app.unmount();await h.flush();
});

test('Tour preview reveals cached native geometry with scoped, coalesced frames and respects pause and skip', async () => {
  const gate = deferred(), ready = [];
  const control = { getBoundingClientRect: () => ({ left: 335, top: 220, width: 46, height: 46 }) };
  const h = fixture({ control, preview: () => gate.promise });
  const tour = { mode: 'preview', tilt: true, progress: 0, completedIds: [], focusKey: 0 };
  const routes = [{ id: '1:0', day: 1, coordinates: [[41.9, 12.5], [41.901, 12.506], [41.91, 12.51]] }];
  const app = h.mount({ tour, routes, onMapReady: value => ready.push(value), discoveredPlaces: [stops[0]] });
  await h.flush();
  assert.deepEqual(ready, [true]);
  assert.equal(h.state.progress, 0);
  assert.deepEqual(h.state.routes, routes);
  assert.equal(h.state.searchEnabled, false);
  assert.deepEqual(h.state.discoveredPlaces, []);
  assert.ok(h.state.occlusions.some(rect => rect.x === 335 && rect.width === 46));
  assert.equal(h.state.contentInsets.bottom, 24);
  for (const progress of [0.1, 0.2, 0.3]) {
    app.render({ tour: { ...tour, progress } }); await h.flush();
  }
  gate.resolve(); await h.flush();
  assert.deepEqual(h.calls.map(call => call.method), ['show', 'preview', 'preview']);
  assert.deepEqual(Object.keys(h.calls[1].payload).sort(), ['generation','ownerId','progress','revision','sessionId']);
  assert.equal(h.state.progress, 0.3);
  app.render({ tour: { ...tour, progress: 0.3 } }); await h.flush();
  assert.equal(h.calls.length, 3, 'Paused frames produce no bridge traffic');
  app.render({ tour: { ...tour, mode: 'ready' } }); await h.flush();
  assert.equal(h.state.progress, 1);
  assert.equal(h.state.tour.mode, 'ready');
  assert.deepEqual(ready, [true]);
  app.unmount(); await h.flush(); assert.equal(h.state, null);
});

test('Model taps require the visible session and actual mesh, live friends and heading end with active mode',async()=>{
  const h=fixture({scenery:()=>({landmarks:[{id:'topkapi',model:'topkapi'},{id:'label'}],landmarkModels:{topkapi:'packed'}})});
  const selected=[];
  const position={latitude:41.0116,longitude:28.9834};
  const friend={id:'member-1',name:'Deniz',...position};
  const tour={mode:'preview',tilt:true,progress:0,completedIds:[],focusKey:0,cinematic:true,
    location:position,heading:358,friends:[{...friend,privateField:'filtered'}, {...friend,latitude:200}]};
  const app=h.mount({tour,onSelectLandmark:id=>selected.push(id)});
  await h.flush();
  assert.equal(h.state.tour.cinematic,true);
  assert.equal(h.state.tour.landmarkSelection,true);
  assert.equal(h.state.tour.friends,undefined);
  assert.equal(h.state.tour.heading,undefined);
  const tap=(id,sessionId=h.state.sessionId)=>h.emit('placeSelected',{sessionId,id,kind:'landmark'});
  tap('topkapi','stale');tap('remote');tap('label');tap('topkapi');
  assert.deepEqual(selected,['topkapi']);
  app.render({tour:{...tour,mode:'active'}});await h.flush();
  assert.deepEqual(h.state.tour.friends,[friend]);
  assert.equal(h.state.tour.heading,358);
  assert.equal(h.state.tour.cinematic,undefined);
  app.render({tour:{...tour,mode:'active',friends:[],heading:360}});await h.flush();
  assert.equal(h.state.tour.friends,undefined);
  assert.equal(h.state.tour.heading,undefined);
  app.render({tour:undefined});await h.flush();tap('topkapi');
  assert.deepEqual(selected,['topkapi']);
  app.unmount();await h.flush();
});

test('GPS and peer changes retain native geometry; a changed day, focus, layout or rejected patch sends full state',async()=>{
  const tour={mode:'active',tilt:true,focusKey:1,progress:1,completedIds:[],location:{latitude:41,longitude:29}};
  const routes=[{id:'long',day:1,coordinates:Array.from({length:3000},(_,i)=>[41+i*.00001,29])}];
  for (const setup of [{walkers:true},{walkers:false},{walkers:true,rejectWalkers:true}]) {
    const h=fixture(setup);
    const app=h.mount({tour,routes,activeDay:1});
    await h.flush();
    const moved={...tour,heading:40,location:{latitude:41.00012,longitude:29}};
    app.render({tour:moved});await h.flush();
    app.render({tour:{...moved,friends:[{id:'1',name:'A',...moved.location}]}});await h.flush();
    const last=h.calls.at(-1);
    assert.equal(h.state.tour.friends[0].id,'1');
    assert.equal(h.state.routes[0].coordinates.length,3000);
    if(setup.walkers&&!setup.rejectWalkers){
      assert.deepEqual(h.calls.map(c=>c.method),['show','updateWalkers','updateWalkers']);
      assert.ok(JSON.stringify(last.payload).length<500);
      for(const key of ['frame','routes','landmarkModels','stops','occlusions'])assert.ok(!(key in last.payload));
    } else assert.equal(last.method,'update');
    for(const change of [{activeDay:2},{contentInsets:{top:151}},{tour:{...moved,focusKey:2}},{tour:{...moved,location:undefined}}]){
      app.render(change);await h.flush();assert.equal(h.calls.at(-1).method,'update');
    }
    assert.equal(h.state.tour.location,undefined);
    app.unmount();await h.flush();
  }
});

test('Entering the approach zone sends one camera-capable update between compact position packets',async()=>{
  const h=fixture({walkers:true});
  const tour={mode:'active',tilt:true,progress:1,completedIds:[],nextId:stops[0].id,focusKey:1,
    location:{latitude:41.8986,longitude:12.5}};
  const app=h.mount({tour,activeDay:1});
  await h.flush();
  for(const [latitude,approaching] of [[41.899,false],[41.8993,true],[41.8994,true]]){
    app.render({tour:{...tour,approaching,location:{latitude,longitude:12.5}}});
    await h.flush();
  }
  assert.deepEqual(h.calls.map(call=>call.method),['show','updateWalkers','update','updateWalkers']);
  assert.equal(h.calls[2].payload.tour.approaching,true);
  assert.equal(h.state.tour.focusKey,1);
  assert.equal(h.state.tour.nextId,stops[0].id);
  app.unmount();await h.flush();
});

test('Preview ticks do not force synchronous toolbar measurement, but layout events invalidate the cache',async()=>{
  const h=fixture();
  const tour={mode:'preview',tilt:true,focusKey:0,progress:0,completedIds:[]};
  const app=h.mount({tour});
  await h.flush();
  let layouts=0;
  const measure=h.canvas.getBoundingClientRect;
  h.canvas.getBoundingClientRect=()=>{layouts++;return measure();};
  for(const progress of [.2,.45,.8]){app.render({tour:{...tour,progress}});await h.flush();}
  assert.equal(layouts,0);
  assert.equal(h.state.progress,.8);
  h.window.emit('resize',{});await h.flush();
  assert.ok(layouts>0);
  app.unmount();await h.flush();
});

test('Clock-only updates reuse the active native scene, coalesce backpressure and invalidate on resize',async()=>{
  const gate=deferred(),listeners=new Set();
  let progress=0,labelsBuilt=0;
  const clock={read:()=>progress,subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);}};
  const send=fraction=>{progress=fraction;listeners.forEach(fn=>fn());};
  const h=fixture({preview:()=>gate.promise});
  const tour={mode:'preview',tilt:true,focusKey:0,progress:0,completedIds:[],clock};
  const app=h.mount({tour,labels:{...labels,stop:(...args)=>{labelsBuilt++;return labels.stop(...args);}}});
  await h.flush();
  assert.equal(listeners.size,1);
  assert.equal('clock' in h.state.tour,false);
  labelsBuilt=0;
  send(.1);await h.flush();send(.2);send(.3);
  assert.deepEqual(h.calls.map(c=>c.method),['show','preview']);
  gate.resolve();await h.flush();
  assert.equal(h.state.progress,.3);
  assert.equal(labelsBuilt,0,'no stop array or localised labels are rebuilt for an animation sample');
  h.window.emit('resize',{});send(.4);await h.flush();
  assert.ok(labelsBuilt>0);
  assert.equal(h.state.progress,.4);
  app.render({tour:{...tour,mode:'ready'}});await h.flush();
  assert.equal(listeners.size,0);
  const count=h.calls.length;
  send(.7);await h.flush();
  assert.equal(h.calls.length,count);
  assert.equal(h.state.progress,1);
  app.render({tour});await h.flush();assert.equal(h.state.progress,.7);
  app.unmount();await h.flush();assert.equal(listeners.size,0);
});

test('Tour sends nearby scenery once per area and locale without promoting landmarks to stops', async () => {
  const origins = [];
  const options = {
    locale: 'tr',
    scenery: ({ latitude, longitude }, locale) => {
      origins.push([latitude, longitude, locale]);
      return {
        landmarks: [{ id: 'topkapi', rank: 1, model: 'topkapi', latitude: 41.0116, longitude: 28.9834, name: locale === 'tr' ? 'Topkapı Sarayı' : 'Topkapi Palace' }],
        landmarkModels: { topkapi: 'packed' },
      };
    },
  };
  const tour = { mode: 'preview', tilt: true, progress: 0, completedIds: [], focusKey: 0 };
  const h = fixture(options);
  const point = { ...stops[0], latitude: 41.0054, longitude: 28.9768 };
  const app = h.mount({ stops: [point] });
  await h.flush();
  assert.equal(h.state.landmarks, undefined);
  assert.equal(origins.length, 0);
  app.render({ tour }); await h.flush();
  assert.deepEqual(origins, [[point.latitude, point.longitude, 'tr']]);
  assert.equal(h.state.landmarks[0].name, 'Topkapı Sarayı');
  assert.deepEqual(h.state.landmarkModels, { topkapi: 'packed' });
  assert.deepEqual(h.state.stops.map(stop => stop.id), [point.id]);
  assert.deepEqual(h.state.discoveredPlaces, []);
  app.render({ tour: { ...tour, progress: 0.4 } }); await h.flush();
  h.theme('dark'); await h.flush();
  app.render({ tour: { ...tour, mode: 'active', location: { latitude: 41.009, longitude: 28.976 } } }); await h.flush();
  assert.ok(h.calls.slice(2).every(call => !call.payload.landmarks && !call.payload.landmarkModels));
  assert.equal(origins.length, 1);
  const pan = (latitude, longitude, sessionId = h.state.sessionId) => h.emit('viewportChanged', {
    sessionId, center: { latitude, longitude }, zoom: 14, bounds: { north: latitude + 0.01, south: latitude - 0.01, east: longitude + 0.01, west: longitude - 0.01 },
  });
  pan(41.02, 29); await h.flush();
  pan(48.85, 2.29, 'old'); await h.flush();
  assert.equal(origins.length, 1);
  pan(41.23, 29.1); await h.flush();
  assert.deepEqual(origins[1], [41.23, 29.1, 'tr']);
  options.locale = 'en';
  app.render(); await h.flush();
  assert.equal(h.state.landmarks[0].name, 'Topkapi Palace');
  app.render({ tour: undefined }); await h.flush();
  assert.equal(h.state.landmarks, undefined);
  app.render({ tour }); await h.flush();
  assert.deepEqual(origins[3], [point.latitude, point.longitude, 'en']);
  app.unmount(); await h.flush();
});

test('Istanbul native payload includes both requested buildings even when neither is a stop', async () => {
  const load = (name, imports) => loadCategory(`mobile/src/components/${name}.ts`, imports);
  const { nativeLandmarkPayload } = load('journeyLandmarks', {
    '../data/journeyLandmarks.json': { default: JSON.parse(readFileSync('mobile/src/data/journeyLandmarks.json', 'utf8')) },
    './landmarkMesh': load('landmarkMesh'),
    './istanbulLandmarkModels': load('istanbulLandmarkModels'),
    './additionalLandmarkModels': load('additionalLandmarkModels'),
    './cityLandmarkModels': load('cityLandmarkModels'),
    './worldLandmarkModels': load('worldLandmarkModels', { './eiffelMesh': load('eiffelMesh') }),
  });
  const h = fixture({ locale: 'tr', scenery: nativeLandmarkPayload });
  const point = { ...stops[0], latitude: 41.009, longitude: 28.978 };
  const tour = { mode: 'preview', tilt: true, progress: 0, completedIds: [], focusKey: 0 };
  const app = h.mount({ stops: [point], tour }); await h.flush();
  const { landmarks, landmarkModels } = h.state;
  assert.ok(landmarks.length <= 128 && Object.keys(landmarkModels).length <= 16);
  assert.ok(Object.values(landmarkModels).reduce((sum, value) => sum + value.length, 0) <= 5_000_000);
  for (const name of ['Sultanahmet Camii', 'Topkapı Sarayı', 'Ortaköy Camii', 'Alman Çeşmesi', 'Dolmabahçe Saat Kulesi']) {
    const landmark = landmarks.find(item => item.name === name);
    assert.ok(landmark?.model, name);
    const encoded = landmarkModels[landmark.model];
    assert.ok(encoded.length <= 600_000);
    const mesh = Buffer.from(encoded, 'base64');
    assert.ok(mesh.length > 0 && mesh.length % 48 === 0, 'One triangle is three XYZ + RGBA vertices');
    for (let i = 0; i < mesh.length; i += 16) {
      for (const axis of [0, 4, 8]) assert.ok(Math.abs(mesh.readFloatLE(i + axis)) <= 2_000);
      assert.equal(mesh[i + 15], 255);
    }
  }
  assert.equal(h.state.stops.length, 1);
  assert.deepEqual(h.state.routes, []);
  app.unmount(); await h.flush();
});

test('An unavailable optional mesh does not block the native tour or alter the route', async () => {
  const h = fixture({ scenery() { throw Error('Unavailable mesh'); } });
  const tour = { mode: 'ready', tilt: false, completedIds: [], focusKey: 0 };
  const routes = [{ id: 'real', day: 1, coordinates: [[41.9, 12.5], [41.9005, 12.504], [41.91, 12.51]] }];
  const app = h.mount({ tour, routes }); await h.flush();
  assert.deepEqual(h.state.landmarks, []);
  assert.deepEqual(h.state.routes, routes);
  assert.equal(h.state.tour.mode, 'ready');
  app.unmount(); await h.flush();
});

test('Native tour waits for the matching rendered session and masks only visible controls', async () => {
  const ready = [];
  const control = { style: { borderTopLeftRadius: '50%' }, getBoundingClientRect: () => ({ left: 310, top: 240, width: 44, height: 44 }) };
  const h = fixture({ control, waitForTiles: true });
  const app = h.mount({ onMapReady: value => ready.push(value) }); await h.flush();
  h.emit('mapReady', { sessionId: 'old' }); assert.deepEqual(ready, []);
  h.emit('mapReady', { sessionId: h.state.sessionId }); assert.deepEqual(ready, [true]);
  assert.ok(h.state.occlusions.some(rect => rect.x === 310 && rect.radius === 22));
  control.style.visibility = 'hidden'; app.render(); await h.flush();
  assert.ok(!h.state.occlusions.some(rect => rect.x === 310));
  app.unmount(); await h.flush();
});

test('Tour isolates current day, ignoring background leg and photo arrivals without dropping editor data', async () => {
  const h = fixture();
  const tour = { mode: 'preview', tilt: true, progress: 0.25, completedIds: [], focusKey: 0 };
  const first = { id:'1:0', day:1, coordinates:[[41.9,12.5],[41.91,12.51]] };
  const second = { ...first, id:'2:0', day:2 };
  const app = h.mount({ tour, activeDay:1, routes:[first] }); await h.flush();
  const imageUrl = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Place.jpg/320px-Place.jpg';
  app.render({ routes:[first,second], stops:[{ ...stops[0], imageUrl }, stops[1]] }); await h.flush();
  assert.equal(h.calls.length, 1);
  assert.equal(h.state.stops.length, 1);
  assert.deepEqual(h.state.routes, [first]);
  app.render({ activeDay:2 }); await h.flush();
  assert.deepEqual(h.state.routes, [second]); assert.equal(h.state.stops[0].day, 2);
  app.render({ tour:undefined }); await h.flush();
  assert.deepEqual(h.state.routes, [first,second]); assert.equal(h.state.stops[0].imageUrl, imageUrl);
  app.unmount(); await h.flush();
});

test('Tour limits user location to valid foreground fixes in active mode, updates pins and clears when editing', async () => {
  const ready = [], h = fixture();
  const tour = { mode: 'active', tilt: false, progress: 1, completedIds: ['node/1'], nextId: 'node/2', focusKey: 2 };
  const location = { latitude: 41.9, longitude: 12.51 };
  const app = h.mount({ tour: { ...tour, location: { ...location, accuracy: 45 } }, onMapReady: value => ready.push(value) });
  await h.flush(); assert.deepEqual(h.state.tour, {
    mode:'active', tilt:false, completedIds: ['node/1'], nextId:'node/2', focusKey:2, location
  });
  app.render({ tour: { ...tour, location: { latitude: 100, longitude: 0 } } }); await h.flush();
  assert.equal(h.state.tour.location, undefined);
  app.render({ tour: { ...tour, mode: 'ready', location } }); await h.flush();
  assert.equal(h.state.tour.location, undefined);
  app.render({ tour: undefined }); await h.flush();
  assert.equal(h.state.tour, undefined); assert.equal(h.state.searchEnabled, true);
  h.emit('mapError', { sessionId: h.state.sessionId }); await h.flush();
  assert.deepEqual(ready, [true, false]); assert.equal(h.state, null);
});

test('Native payload carries canonical category symbols and accessible labels while retaining real stop order and source fields', async () => {
  const h = fixture();
  const discoveredPlaces = ['museum', 'restaurant', 'cafe', 'atm', 'bank', 'transit'].map((category, i) => ({ id: `category-${i}`, category, name: `Real ${category}`, latitude: 41.9, longitude: 12.5 }));
  const app = h.mount({ stops: [{ ...stops[0], category: 'museum', order: 4 }], discoveredPlaces }); await h.flush();
  assert.equal(new Set(h.state.discoveredPlaces.map(point => point.categorySymbol)).size, 6);
  assert.equal(h.state.discoveredPlaces[5].categorySymbol, 'tram.fill');
  assert.equal(h.state.discoveredPlaces[5].categoryLabel, 'Metro and public transport');
  assert.match(h.state.discoveredPlaces[5].label, /Real transit · Metro and public transport/);
  assert.equal(h.state.stops[0].order, 4); assert.match(h.state.stops[0].label, /Day 1, stop 4: Museum · Museum/);
  app.unmount(); await h.flush();
});

test('Narrow desktop panel becomes a tap-through hole and viewport offsets use one CSS coordinate space', async () => {
  const h = fixture(); h.canvas.box.width = 1000; h.canvas.box.right = 1000;
  h.window.visualViewport.width = 1000; h.window.visualViewport.offsetTop = 20;
  h.panel.box = { left: 700, top: 150, width: 280, height: 600, right: 980, bottom: 750 };
  h.mount({ contentInsets: { top: 100, left: 0, right: 300, bottom: 0 } }); await h.flush();
  assert.equal(h.state.frame.height, 800); assert.equal(h.state.frame.y, -20);
  assert.equal(h.state.occlusions.length, 6); assert.equal(h.state.occlusions[5].y, 130);
  assert.equal(h.state.contentInsets.right, 300);
});

test('Native bridge preserves per-leg walking paths beyond fourteen routes and does not truncate detailed geometry', async () => {
  const h = fixture();
  const routes = Array.from({ length: 119 }, (_, index) => ({ id: `leg-${index}`, day: index % 14 + 1, coordinates: [[41.9, 12.5], [41.901, 12.501]] }));
  routes.push({ id: 'detailed', day: 14, coordinates: Array.from({ length: 20_000 }, (_, index) => [41.9 + index / 1_000_000, 12.5 + index / 1_000_000]) });
  const app = h.mount({ routes }); await h.flush();
  assert.equal(h.state.routes.length, 120);
  assert.equal(h.state.routes.at(-1).coordinates.length, 20_000);
  assert.deepEqual(h.state.routes.at(-1).coordinates.at(-1), routes.at(-1).coordinates.at(-1));
  app.unmount(); await h.flush();
});

test('A delayed previous show is hidden before the successor shows; stale events and cleanup cannot touch its account', async () => {
  const pending = deferred(); let count = 0;
  const h = fixture({ show: () => ++count === 1 ? pending.promise : undefined });
  const selected = [];
  const first = h.mount({ ownerId: 'first', onSelectPlace: point => selected.push(point.id) }); await h.flush();
  const firstSession = h.calls[0].payload.sessionId;
  first.unmount(); const second = h.mount({ ownerId: 'second', onSelectPlace: point => selected.push(`second:${point.id}`) }); await h.flush();
  assert.equal(h.calls.filter(call => call.method === 'show').length, 1);
  h.emit('placeSelected', { sessionId: firstSession, id: 'node/1', kind: 'stop' }, true); assert.deepEqual(selected, []);
  pending.resolve(); await h.flush();
  assert.equal(h.state.ownerId, 'user:second'); assert.notEqual(h.state.sessionId, firstSession);
  const lastShow = h.calls.findLastIndex(call => call.method === 'show');
  assert.ok(h.calls.slice(1, lastShow).some(call => call.method === 'hide' && call.payload.sessionId === firstSession));
  h.emit('placeSelected', { sessionId: h.state.sessionId, id: 'node/1', kind: 'stop' }); assert.deepEqual(selected, ['second:node/1']);
  h.emit('placeSelected', { sessionId: h.state.sessionId, id: 'forged', kind: 'stop' }); assert.equal(selected.length, 1);
  second.unmount(); await h.flush(); assert.equal(h.state, null);
  assert.ok(h.subscriptions.every(listener => listener.removed));
});

test('In-flight updates coalesce to the latest props and theme without duplicate remounts', async () => {
  const pending = deferred(); let count = 0;
  const h = fixture({ update: () => ++count === 1 ? pending.promise : undefined });
  const app = h.mount(); await h.flush();
  app.render({ activeDay: 1 }); await h.flush();
  app.render({ activeDay: 2 }); app.render({ activeDay: null, selectedPlaceId: 'node/2' }); h.theme('dark'); await h.flush();
  assert.equal(h.calls.filter(call => call.method === 'update').length, 1);
  pending.resolve(); await h.flush();
  assert.equal(h.calls.filter(call => call.method === 'update').length, 2);
  assert.equal(h.state.activeDay, null); assert.equal(h.state.selectedPlaceId, 'node/2'); assert.equal(h.state.theme, 'dark');
  assert.equal(h.calls.filter(call => call.method === 'show').length, 1);
});

test('Resuming a preview waits for tiles from its new session and ignores a retired ready event', async () => {
  const h = fixture({ waitForTiles: true }), events = [];
  const tour = { mode:'preview', tilt:true, progress:.25, completedIds:[], focusKey:0 };
  const app = h.mount({ tour, onMapLoading: () => events.push('waiting'), onMapReady: ready => events.push(ready) });
  await h.flush();
  const first = h.state.sessionId;
  h.emit('mapReady', { sessionId:first });
  app.render({ tour:{...tour,progress:.3} });
  await h.flush();
  assert.deepEqual(events, ['waiting', true], 'ordinary progress does not reset readiness');
  h.document.visibilityState = 'hidden'; h.document.emit('visibilitychange'); await h.flush();
  h.document.visibilityState = 'visible'; h.document.emit('visibilitychange'); await h.flush();
  const second = h.state.sessionId;
  assert.notEqual(second, first);
  assert.equal(h.state.progress, .3);
  h.emit('mapReady', { sessionId:first }, true);
  assert.deepEqual(events, ['waiting', true, 'waiting']);
  h.emit('mapReady', { sessionId:second });
  assert.deepEqual(events, ['waiting', true, 'waiting', true]);
  app.unmount(); await h.flush();
  h.emit('mapReady', { sessionId:second }, true);
  assert.equal(events.length, 4);
});

test('Deferred first-tile failure restores the completed tour once with its exact day and geometry', async () => {
  const h = fixture({waitForTiles:true}), ready = [];
  const tour = {mode:'ready', tilt:true, progress:1, completedIds:['node/2'], focusKey:2};
  const routes = [{ id:'real',day:2,coordinates:[[41.9,12.5],[41.9005,12.504],[41.91,12.51]] }];
  const app = h.mount({ tour, routes, activeDay:2, onMapReady:value=>ready.push(value) }); await h.flush();
  const original=h.state.sessionId;
  const emitFailure=sessionId=>h.emit('mapError',{sessionId,code:'map_loading_failed',retryable:true},true);
  emitFailure('old'); await h.flush(); assert.equal(h.state.sessionId,original);
  emitFailure(original); await h.flush();
  const retry=h.state.sessionId;
  assert.notEqual(retry,original);
  assert.deepEqual(h.state.tour.completedIds,['node/2']); assert.equal(h.state.activeDay,2);
  assert.deepEqual(h.state.routes,routes); assert.deepEqual(ready,[]);
  emitFailure(original); await h.flush(); assert.equal(h.state.sessionId,retry);
  h.emit('mapReady',{sessionId:retry}); await h.flush();
  assert.deepEqual(ready,[true]); assert.equal(h.calls.filter(c=>c.method==='show').length,2);
  app.unmount(); await h.flush();
});

test('A persistent initial tile outage falls back to explicit retry without a loop', async () => {
  const h=fixture({waitForTiles:true}), ready=[];
  const app=h.mount({onMapReady:value=>ready.push(value)}); await h.flush();
  for(let i=0;i<2;i++){
    h.emit('mapError',{sessionId:h.state.sessionId,code:'map_loading_failed',retryable:true}); await h.flush();
  }
  assert.equal(h.calls.filter(c=>c.method==='show').length,2);
  assert.equal(h.state,null); assert.deepEqual(ready,[false]); assert.ok(text(app.tree).includes(labels.tilesUnavailable));
  nodes(app.tree).find(node=>node.type==='button').props.onClick(); await h.flush();
  assert.ok(h.state); assert.equal(h.calls.filter(c=>c.method==='show').length,3);
  app.unmount(); await h.flush();
});

test('Native failure removes the overlay, shows a localized retry and retries using a fresh session', async () => {
  const h = fixture(), app = h.mount(); await h.flush(); const failed = h.state.sessionId;
  h.emit('mapError', { sessionId: failed, code: 'map_loading_failed' }); await h.flush();
  assert.equal(h.state, null); assert.ok(text(app.tree).includes(labels.tilesUnavailable));
  nodes(app.tree).find(node => node.type === 'button').props.onClick(); await h.flush();
  assert.ok(h.state); assert.notEqual(h.state.sessionId, failed);
  h.emit('mapError', { sessionId: failed, code: 'map_loading_failed' }, true); await h.flush(); assert.ok(h.state);
  const missing = fixture({ missing: true }); const absent = missing.mount(); await missing.flush();
  assert.equal(missing.calls.length, 0); assert.ok(text(absent.tree).includes(labels.tilesUnavailable));
});

test('Hidden app retires its map and returns with a fresh session; late listener registrations are cleaned up', async () => {
  const h = fixture(), app = h.mount(); await h.flush(); const original = h.state.sessionId;
  h.document.visibilityState = 'hidden'; h.document.emit('visibilitychange'); await h.flush(); assert.equal(h.state, null);
  h.document.visibilityState = 'visible'; h.document.emit('visibilitychange'); await h.flush(); assert.notEqual(h.state.sessionId, original);
  app.unmount(); await h.flush(); assert.equal(h.state, null);
  const pending = deferred(), late = fixture({ listener: () => pending.promise }), editor = late.mount(); editor.unmount();
  pending.resolve(); await late.flush(); assert.ok(late.subscriptions.every(listener => listener.removed));
  assert.equal(late.calls.filter(call => call.method === 'show').length, 0);
});

test('Viewport callbacks reject malformed coordinates and selections honor the current day', async () => {
  const seen = [], selected = [], h = fixture();
  const app = h.mount({ activeDay: 1, onViewportChange: value => seen.push(value), onSelectPlace: point => selected.push(point.id) }); await h.flush();
  const sessionId = h.state.sessionId;
  h.emit('viewportChanged', { sessionId, center: { latitude: '41', longitude: 12 }, bounds: { north: 42, south: 40, east: 13, west: 11 }, zoom: 14 });
  assert.equal(seen.length, 0);
  h.emit('viewportChanged', { sessionId, center: { latitude: 41, longitude: 12 }, bounds: { north: 42, south: 40, east: 13, west: 11 }, zoom: 14 });
  assert.equal(seen.length, 1);
  h.emit('placeSelected', { sessionId, id: 'node/2', kind: 'stop' }); assert.equal(selected.length, 0);
  app.render({ activeDay: 2 }); await h.flush(); h.emit('placeSelected', { sessionId, id: 'node/2', kind: 'stop' }); assert.deepEqual(selected, ['node/2']);
});

test('A hung bridge call times out without blocking later editors and a late old show cannot replace them', async () => {
  const pending = deferred(); let count = 0;
  const h = fixture({ show: () => ++count === 1 ? pending.promise : undefined });
  const first = h.mount({ ownerId: 'first' }); await h.flush();
  const oldGeneration = h.calls[0].payload.generation;
  h.expireCalls(); await h.flush(); assert.ok(text(first.tree).includes(labels.tilesUnavailable));
  first.unmount(); h.mount({ ownerId: 'second' }); await h.flush();
  assert.equal(h.state.ownerId, 'user:second'); assert.ok(h.state.generation > oldGeneration);
  const current = h.state.sessionId;
  pending.resolve(); await h.flush(); assert.equal(h.state.sessionId, current);
});

test('All 750 unique places from three route discovery areas reach the native renderer, including photo metadata', async () => {
  const discoveredPlaces = Array.from({ length: 750 }, (_, index) => ({ id: `node/${index + 100}`, name: `Place ${index}`, latitude: 41.9 + index / 100000, longitude: 12.5,
    ...(index === 749 ? { imageUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Place.jpg/320px-Place.jpg' } : {}) }));
  const h = fixture(); h.mount({ discoveredPlaces }); await h.flush();
  assert.equal(h.state.discoveredPlaces.length, 750);
  assert.equal(h.state.discoveredPlaces[749].imageUrl, discoveredPlaces[749].imageUrl);
  assert.equal(h.state.discoveredPlaces[749].label, 'Discover Place 749');
});

test('Unsaved-change confirmation masks the entire native surface so the dialog remains visible and tappable',async()=>{
  const h=fixture(),app=h.mount();await h.flush();
  h.confirm();app.render();await h.flush();
  assert.equal(h.state.occlusions.length,1);
  assert.equal(h.state.occlusions[0].width,400);assert.equal(h.state.occlusions[0].height,800);
  app.unmount();await h.flush();
});

test('A visible guide card in this sheet remains above native MapKit and follows independent move, resize and removal',async()=>{
  const h=fixture(),app=h.mount();await h.flush();
  const ordinary=clone(h.state.occlusions);
  assert.equal(h.mutations[0].target,h.sheet,'Observe the editor sheet, never the entire document');
  assert.equal(h.mutations[0].options.subtree,true);
  h.showGuide();await h.flush();
  assert.equal(h.state.occlusions.length,ordinary.length+1);
  assert.deepEqual(h.state.occlusions[0],{x:28,y:150,width:332,height:265,radius:20});
  assert.ok(h.observers[0].elements.has(h.guide));
  h.guide.box.top=180;h.guide.box.bottom=445;h.mutations[0].callback();await h.flush();
  assert.equal(h.state.occlusions[0].y,180,'An absolutely-positioned lesson moves without resizing its parent');
  h.guide.box.height=210;h.observers[0].callback();await h.flush();assert.equal(h.state.occlusions[0].height,210);
  h.guide.style.visibility='hidden';h.mutations[0].callback();await h.flush();assert.deepEqual(h.state.occlusions,ordinary);
  h.guide.style.visibility='visible';h.showGuide(false);await h.flush();
  assert.deepEqual(h.state.occlusions,ordinary);assert.ok(!h.observers[0].elements.has(h.guide));
  app.unmount();await h.flush();assert.ok(h.mutations.every(observer=>observer.disconnected));
});
