import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function compile(path) {
  return ts.transpileModule(readFileSync(path, 'utf8'), { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
}
const canvas = compile('mobile/src/components/AppleTravelMapCanvas.tsx');
const loader = compile('mobile/src/lib/appleMapKit.ts');
const plain = obj => JSON.parse(JSON.stringify(obj));
const tick = () => new Promise(resolve => setImmediate(resolve));
const center = { latitude: 41, longitude: 29 };
const museum = { ...center, id: 'node/1', name: 'Museum', category: 'museum' };
const personal = { ...center, id: 'personal/2', name: 'Hotel', category: 'historic' };

class Events {
  listeners = new Map();
  addEventListener(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(fn);
  }
  removeEventListener(name, fn) { this.listeners.get(name)?.delete(fn); }
  emit(name, event = {}) { for (const fn of this.listeners.get(name) ?? []) fn(event); }
  get count() { return [...this.listeners.values()].reduce((sum, entries) => sum + entries.size, 0); }
}
class Element extends Events {
  children = [];
  attrs = {};
  classList = { toggle: (name, active) => { this[name] = active; return active; } };
  setAttribute(k, value) { this.attrs[k] = value; }
  getAttribute(k) { return this.attrs[k]; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(child) { this.children.push(child); }
}

function fixture({ auth = async () => 'fixture-token', reduced = false } = {}) {
  const kit = new Events(), root = new Element(), maps = [], themes = new Set(), timers = new Map();
  const calls = { moved: [], selected: [], points: [], fallback: 0, reset: 0, init: 0 };
  const preferences = { locale: 'tr', resolved: 'dark' };
  Object.assign(kit, {
    init(options) {
      calls.init++;
      kit.authorize = () => options.authorizationCallback(() => kit.emit('configuration-change', { status: 'Initialized' }));
      kit.authorize();
    },
    load: async () => kit,
    MapType: { MutedStandard: 'mutedStandard', Standard: 'standard' },
    ColorScheme: { Dark: 'dark', Light: 'light' }, FeatureVisibility: { Hidden: 'hidden' },
    Coordinate: class { constructor(latitude, longitude) { Object.assign(this, { latitude, longitude }); } },
    CoordinateSpan: class { constructor(latitudeDelta, longitudeDelta) { Object.assign(this, { latitudeDelta, longitudeDelta }); } },
    CoordinateRegion: class { constructor(center, span) { Object.assign(this, { center, span }); } },
    Padding: class { constructor(top, right, bottom, left) { Object.assign(this, { top, right, bottom, left }); } },
    Annotation: class { constructor(coordinate, factory, options) { Object.assign(this, options, { coordinate, element: factory() }); } },
    MarkerAnnotation: class {},
    PolylineOverlay: class { constructor(points, options) { Object.assign(this, options, { points }); } },
    Style: class { constructor(options) { Object.assign(this, options); } },
    Map: class extends Events {
      annotations = []; overlays = []; camera = [];
      constructor(host, options) { super(); maps.push(this); Object.assign(this, options, { host }); }
      get center() { return this.region.center; }
      addAnnotations(annotations) { this.annotations.push(...annotations); }
      removeAnnotations(items) { this.annotations = this.annotations.filter(marker => !items.includes(marker)); }
      convertPointOnPageToCoordinate(p) { return { latitude: p.y / 10, longitude: p.x / 10 }; }
      setCenterAnimated(center, animate) { this.region.center = center; this.camera.push(['center', animate]); this.emit('region-change-end'); }
      setRegionAnimated(region, animate) { this.region = region; this.camera.push(['region', animate]); this.emit('region-change-end'); }
      showItems(items, options) { this.camera.push(['fit', options.animate, items]); }
      destroy() { this.destroyed = true; }
    },
  });

  const environment = {
    window: { mapkit: kit, matchMedia: () => ({ matches: reduced }) },
    document: { createElement: () => new Element(), createElementNS: () => new Element() },
    DOMPoint: class { constructor(x, y) { Object.assign(this, { x, y }); } },
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout(fn) { timers.delete(fn); },
  };
  function load(source, imports) {
    const exports = {};
    vm.runInNewContext('(function(require,exports){' + source + '\n})', environment)(name => imports[name], exports);
    return exports;
  }
  const slots = [];
  let cursor, effects;
  function useEffect(fn, deps) {
    const i = cursor++, previous = slots[i];
    if (deps && previous && deps.every((value, j) => Object.is(value, previous.deps[j]))) return;
    effects.push(() => { previous?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
  }
  const jsx = (type, props) => ({ type, props });
  const loaderModule = load(loader, {});
  const { AppleTravelMapCanvas } = load(canvas, {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: {
      useRef(value) { return slots[cursor++] ??= { current: value }; },
      useState(value) { const s = slots[cursor++] ??= { value }; return [s.value, next => { s.value = next; }]; },
      useEffect, useLayoutEffect: useEffect,
    },
    '../lib/i18n': { useI18n: () => ({ locale: preferences.locale, copy: (tr, en) => preferences.locale === 'tr' ? tr : en }) },
    '../lib/theme': { getThemeSnapshot: () => preferences, subscribeTheme(fn) { themes.add(fn); return () => themes.delete(fn); } },
    '../lib/appleMapAuthorization': { getJourneyMapAuthorization: auth, invalidateJourneyMapAuthorization() { calls.reset++; } },
    '../lib/appleMapKit': loaderModule,
    './journeyMapCategory': { journeyMapCategory: (category, locale) => ({ path: category || 'pin', label: locale + '-label' }) },
  });
  let props = { center, focusRequest: 0, places: [museum, personal],
    onSelect: place => calls.selected.push(place), onMove: c => calls.moved.push(plain(c)),
    onPoint: (c, name) => calls.points.push([plain(c), name]), onUnavailable: () => calls.fallback++ };
  function render(next = {}) {
    props = { ...props, ...next };
    cursor = 0; effects = [];
    const tree = AppleTravelMapCanvas(props);
    tree.props.children[0].props.ref.current = root;
    effects.forEach(run => run());
    return tree;
  }
  render();
  return { kit, maps, calls, preferences, render, root, timers, themes,
    reloadKit: () => loaderModule.loadAppleMapKit(auth, preferences.locale),
    dispose() { slots.forEach(s => s.cleanup?.()); },
  };
}

test('MapKit displays the system map, reuses pins and camera, and emits current places via selection and keyboard', async () => {
  const f = fixture();
  await tick();
  const [map] = f.maps;
  assert.equal(map.mapType, 'standard');
  assert.equal(map.showsZoomControl, true);
  assert.equal(map.showsUserLocation, false);
  assert.equal(map.colorScheme, 'dark');
  assert.deepEqual(f.calls.moved, [center]);
  const [first, saved] = map.annotations;
  assert.match(saved.element.className, /personal/);
  assert.equal(saved.element.children[0].children[0].attrs.d, 'pin');
  const changed = { ...museum, name: 'New museum', category: 'gallery', longitude: 28.9 };
  f.render({ places: [changed, personal], selectedId: changed.id });
  assert.equal(map.annotations[0], first);
  assert.equal(first.element.attrs['aria-label'], changed.name);
  assert.equal(first.element.attrs['aria-current'], 'true');
  assert.equal(first.element.children[0].children[0].attrs.d, 'gallery');
  assert.equal(first.coordinate.longitude, changed.longitude);
  assert.equal(first.displayPriority, 1000);
  assert.equal(f.calls.selected.length, 0);
  map.emit('select', { annotation: first });
  saved.element.onkeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(f.calls.selected, [changed, personal]);
  f.render({ places: [personal], selectedId: undefined });
  map.emit('select', { annotation: first });
  assert.equal(f.calls.selected.length, 2, 'removed pins cannot choose stale results');
  f.preferences.locale = 'en';
  f.preferences.resolved = 'light';
  f.themes.forEach(fn => fn());
  f.render();
  assert.equal(f.kit.language, 'en');
  assert.equal(map.colorScheme, 'light');
  assert.equal(f.maps.length, 1);
  assert.deepEqual(map.camera, []);
  f.dispose();
  assert.equal(map.destroyed, true);
  assert.equal(map.count + f.kit.count + f.root.count + f.timers.size + f.themes.size, 0);
});

test('Pin and origin picking use the single tap page point, normalize wrap and never open details accidentally', async () => {
  const f = fixture({ reduced: true });
  await tick();
  const [map] = f.maps;
  const tap = { pointOnPage: { x: 291, y: 411 } };
  map.emit('single-tap', tap);
  assert.deepEqual(f.calls.points, []);
  f.render({ pinMode: true });
  map.emit('single-tap', tap);
  map.emit('single-tap', { pointOnPage: { x: 12, y: Infinity } });
  map.emit('select', { annotation: map.annotations[0] });
  assert.deepEqual(f.calls.points, [[{ latitude: 41.1, longitude: 29.1 }, undefined], [center, museum.name]]);
  assert.equal(f.calls.selected.length, 0);
  map.region.center = { latitude: 40, longitude: 181 };
  map.emit('region-change-end');
  assert.deepEqual(f.calls.moved.at(-1), { latitude: 40, longitude: -179 });
  f.render({ location: center });
  const gps = map.annotations.at(-1);
  assert.equal(gps.enabled, false);
  f.render({ location: { latitude: 40, longitude: 28 } });
  assert.equal(map.annotations.at(-1), gps);
  assert.equal(gps.coordinate.latitude, 40);
  assert.deepEqual(map.camera, []);
  f.render({ location: null, focusRequest: 1 });
  assert.equal(map.annotations.includes(gps), false);
  assert.deepEqual(map.camera, [['center', false]]);
  map.region.span.longitudeDelta = 10;
  f.render({ focusRequest: 2 });
  assert.deepEqual(map.camera.at(-1), ['region', false]);
  f.dispose();
});

test('Travel directions preserve GeoJSON order, fit the short dateline crossing once, and clear on reset', async () => {
  const f = fixture({ reduced: true });
  await tick();
  const [map] = f.maps;
  const route = [[179.5, 8], [-179.5, 8.1]];
  f.render({ route });
  const [line] = map.overlays;
  assert.deepEqual(plain(line.points), [{ latitude: 8, longitude: 179.5 }, { latitude: 8.1, longitude: 180.5 }]);
  assert.equal(line.enabled, false);
  assert.equal(map.camera[0][2][0], line);
  assert.equal(map.camera[0][1], false);
  f.render({ location: center, selectedId: museum.id });
  assert.equal(map.camera.length, 1);
  f.render({ route: undefined });
  assert.equal(map.overlays.length, 0);
  f.dispose();
});

test('Large results keep the selected marker in the bounded set, ignoring malformed points', async () => {
  const f = fixture();
  const places = Array.from({ length: 400 }, (_, i) => ({ ...museum, id: String(i), name: 'Museum ' + i }));
  f.render({ places, selectedId: '398' });
  await tick();
  const [map] = f.maps;
  assert.equal(map.annotations.length, 350);
  assert.equal(map.annotations[349].title, 'Museum 398');
  f.render({ places: [{ ...museum, latitude: NaN }], location: { latitude: Infinity, longitude: 20 } });
  assert.equal(map.annotations.length, 0);
  assert.equal(f.calls.fallback, 0);
  f.dispose();
});

test('Unavailable credentials, startup deadline and unmount discard delayed callbacks', async () => {
  const rejected = fixture({ auth: async () => { throw Error('no auth'); } });
  await tick();
  assert.equal(rejected.calls.fallback, 1);
  assert.equal(rejected.maps.length, 0);
  rejected.dispose();
  for (const expired of [true, false]) {
    let finish;
    const f = fixture({ auth: () => new Promise(resolve => { finish = resolve; }) });
    await tick();
    if (expired) [...f.timers.entries()].find(([, ms]) => ms === 12_000)[0]();
    else f.dispose();
    finish('late');
    await tick();
    assert.equal(f.calls.fallback, Number(expired));
    assert.equal(f.maps.length, 0);
    if (expired) f.dispose();
    assert.equal(f.timers.size, 0);
  }
});

test('A failed MapKit refresh discards the expired session and falls back only once', async () => {
  let requests = 0;
  const f = fixture({ auth: async () => { if (++requests === 2) throw Error('refresh failed'); return 'fixture-token'; } });
  await tick();
  f.kit.authorize();
  await tick();
  f.kit.emit('error');
  f.root.emit('webglcontextlost');
  assert.equal(f.calls.fallback, 1);
  assert.equal(f.calls.reset, 1);
  f.dispose();
  await f.reloadKit();
  assert.equal(f.calls.init, 2, 'new session reauthorized instead of reusing a stale success');
  assert.equal(requests, 3);
});

test('A lost WebGL context yields the map to fallback without a second authorization request', async () => {
  const f = fixture();
  await tick();
  f.root.emit('webglcontextlost');
  f.root.emit('webglcontextlost');
  f.maps[0].emit('select', { annotation: f.maps[0].annotations[0] });
  assert.equal(f.calls.fallback, 1);
  assert.equal(f.calls.selected.length + f.calls.reset, 0);
  f.dispose();
});
