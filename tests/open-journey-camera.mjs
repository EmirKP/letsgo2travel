import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compile = path => ts.transpileModule(readFileSync(new URL('../mobile/src/components/' + path, import.meta.url), 'utf8'),
  { fileName:path, compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX } }).outputText;
const geometry = {};
vm.runInNewContext(compile('openJourneyGeometry.ts'), { exports:geometry });
const source = compile('OpenJourneyMap.tsx');
const noop = () => {};
const stops = [
  { id:'node/1', day:1, order:1, name:'A', latitude:48.858, longitude:2.319 },
  { id:'node/2', day:1, order:2, name:'B', latitude:48.859, longitude:2.342 },
  { id:'node/3', day:2, order:1, name:'C', latitude:48.882, longitude:2.347 },
];
const routes = [{ day:1, coordinates:[[48.858,2.319],[48.852,2.336],[48.859,2.342]] }];

// Exercise the component effects with real route bounds, and no network, tiles or GPU.
async function fixture(mode, reduce = false, beforeLoad) {
  const slots = [], camera = [], paths = [], ready = [], events = new Map();
  let index = 0, effects = [];
  const host = { clientWidth:393, clientHeight:852,
    addEventListener:(type, fn) => events.set(type, fn), removeEventListener:type => events.delete(type) };
  const react = {
    useState(value) {
      const slot = slots[index++] ??= { value };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useRef(value) { return slots[index++] ??= { current:value }; },
    useMemo:read => read(),
    useSyncExternalStore:(_, read) => read(),
    useEffect(fn, deps) {
      const i = index++, old = slots[i];
      if (deps && old?.deps && deps.every((value, j) => Object.is(value, old.deps[j]))) return;
      effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup:fn() }; });
    },
  };
  react.useLayoutEffect = react.useEffect;
  const jsx = (_, props) => { if (props.ref) props.ref.current = host; };
  const emit = (type, event = {}) => events.get(type)?.(event);
  const pending = new Set();
  let moving = false;
  const start = () => { moving = true; emit('movestart', { originalEvent:{ type:'touchmove' } }); };
  const settle = () => { moving = false; for (const fn of pending) { pending.delete(fn); fn(); } };
  class MapRenderer {
    touchZoomRotate = { disableRotation:noop };
    on(type, listener) { events.set(type, listener); }
    once(type, listener) { assert.equal(type,'moveend'); pending.add(listener); }
    off(type, listener) { if (events.get(type) === listener) events.delete(type); pending.delete(listener); }
    isMoving() { return moving; }
    cameraForBounds(bounds, { padding }) { return { bounds, padding, zoom:13 }; }
    easeTo(options) { camera.push(options); }
    getZoom() { return 15; }
    getPixelRatio() { return 1; }
    getContainer() { return host; }
    stop() {}
    addControl() {}
    remove() {}
  }
  const element = () => ({ setAttribute:noop, append:noop, style:{ setProperty:noop }, dataset:{},
    querySelector:() => null, classList:{ contains:() => false, toggle:noop } });
  const imports = {
    'react':react, 'react/jsx-runtime':{ jsx, jsxs:jsx },
    'maplibre-gl':{ Map:MapRenderer, Marker:class { setLngLat(){return this;} addTo(){return this;} remove(){} },
      NavigationControl:class {}, AttributionControl:class {}, addProtocol:noop, setWorkerUrl:noop },
    '../lib/i18n':{ useI18n:() => ({ locale:'tr', copy:tr => tr }) },
    '../lib/theme':{ getThemeSnapshot:() => ({ resolved:'dark' }) },
    '../lib/openMapOffline':{ loadOpenMapStyle:async () => ({}), preparedMapStyle:s => s },
    '../lib/openMapAppearance':{ openMapAppearanceStyle:s => s, applyOpenMapAppearance:noop },
    '../../../lib/travel-assistant/places':{ safeJourneyPhotoUrl:noop },
    './journeyMapCategory':{ journeyMapCategory:() => ({}) },
    './openJourneyGeometry':geometry, './openJourneyEiffel':{ nearTower:() => false },
    './openLandmarkLabels':{ attachLandmarks:noop }, './openLandmarkLayer':{ frameLandmarks:bounds => bounds },
    './openJourneyLayers':{ addJourneyLayers:noop, revealRoute:noop, setBuildings:noop, updateRoute:(_, lines) => paths.push(lines.length) },
  };
  const exports = {};
  vm.runInNewContext(source, { exports, require:name => imports[name] ?? {}, AbortController, Error,
    window:{ matchMedia:() => ({ matches:reduce }), setTimeout:noop, clearTimeout:noop, devicePixelRatio:1 },
    document:{ createElement:element } });
  const props = { center:stops[0], stops, routes:[], activeDay:1, labels:{ stop:(_,__,name) => name },
    tour:mode === 'editor' ? undefined : { mode, progress:1, tilt:false, focusKey:0 },
    onMapReady:value => ready.push(value) };
  function render(patch) {
    index = 0;
    effects = [];
    exports.OpenJourneyMap(Object.assign(props, patch));
    effects.forEach(run => run());
  }
  render();
  await new Promise(done => setImmediate(done));
  emit('style.load'); beforeLoad?.(emit); emit('load'); render();
  assert.deepEqual(ready, beforeLoad ? [false] : [true]);
  assert.ok(camera[0].bounds);
  return { render, emit, camera, paths, ready, start, settle, pending,
    dispose:() => slots.forEach(slot => slot?.cleanup?.()) };
}

for (const mode of ['ready','editor','active']) {
  test('A pinch in ' + mode + ' survives a late walking line and panel expansion, but a new day still fits', async () => {
    const h = await fixture(mode);
    h.emit('movestart', { originalEvent:{ type:'touchmove' } });
    h.render({ routes, stops:stops.map(stop => ({ ...stop, name:stop.name + '!' })) });
    assert.equal(h.paths.at(-1), 1, 'the real line must still be drawn');
    assert.equal(h.camera.length, 1, 'late bounds must not replace the manual zoom');
    h.render({ contentInsets:{ top:140, bottom:360 } });
    assert.equal(h.camera.length, 2);
    assert.deepEqual(Object.keys(h.camera.at(-1)).sort(), ['duration','padding']);
    h.render({ activeDay:2 });
    assert.equal(h.camera.length, 3);
    assert.equal(h.camera.at(-1).bounds[0][1], stops[2].latitude);
    assert.equal(h.paths.at(-1), 0);
  });
}

test('Only user gestures take control, and selection, edits and an explicit center still frame the map', async () => {
  const h = await fixture('editor');
  h.emit('movestart');
  h.render({ routes });
  assert.equal(h.camera.at(-1).bounds[0][1], 48.852);
  h.emit('movestart', { originalEvent:{ type:'wheel' } });
  h.render({ stops:[...stops, { ...stops[1], id:'node/4', order:3, latitude:48.875 }] });
  assert.equal(h.camera.at(-1).bounds[1][1], 48.875);
  h.render({ center:{ longitude:2.36, latitude:48.879 } });
  assert.equal(h.camera.at(-1).center[0], 2.36);
  h.render({ selectedPlaceId:'node/2' });
  assert.equal(h.camera.at(-1).center[0], stops[1].longitude);
});

test('Reduced motion removes the panel adjustment animation, while recenter remains available', async () => {
  const h = await fixture('active', true);
  h.emit('movestart', { originalEvent:{ type:'click' } });
  h.render({ contentInsets:{ bottom:260 } });
  assert.deepEqual(Object.keys(h.camera.at(-1)).sort(), ['duration','padding']);
  assert.equal(h.camera.at(-1).duration, 0);
  h.render({ tour:{ mode:'active', focusKey:1, progress:1, nextId:'node/2' } });
  assert.equal(h.camera.at(-1).center[0], stops[1].longitude);
  assert.equal(h.camera.at(-1).duration, 0);
});

test('Panel changes during a pinch coalesce until the gesture ends, including a late route update', async () => {
  const h = await fixture('ready');
  h.start();
  h.render({ contentInsets:{ bottom:165 } });
  h.render({ contentInsets:{ bottom:355 } });
  h.render({ routes });
  assert.equal(h.camera.length, 1);
  assert.equal(h.pending.size, 1);
  h.settle();
  assert.equal(h.camera.length, 2);
  assert.equal(h.camera.at(-1).padding.bottom, 355 + 62);
  assert.equal(h.camera.at(-1).zoom, undefined);
});

test('Changing day or closing the map retires a pending panel adjustment', async () => {
  const h = await fixture('editor');
  h.start();
  h.render({ contentInsets:{ bottom:120 } });
  const stale = [...h.pending][0];
  h.render({ activeDay:2 });
  assert.equal(h.pending.size, 0);
  stale();
  assert.equal(h.camera.length, 2);
  assert.equal(h.camera.at(-1).bounds[0][1], stops[2].latitude);
  h.start();
  h.render({ contentInsets:{ bottom:280 } });
  assert.equal(h.pending.size, 1);
  const closing = [...h.pending][0];
  h.dispose();
  closing();
  assert.equal(h.pending.size, 0);
  h.settle();
  assert.equal(h.camera.length, 2);
});

test('Touching the preview interrupts the introductory camera without blocking the route reveal', async () => {
  const h = await fixture('preview');
  const tour = { mode:'preview', tilt:true, progress:.08, focusKey:0 };
  h.render({ tour });
  assert.equal(h.camera.at(-1).center[0], stops[0].longitude);
  h.emit('pointerdown');
  h.render({ tour:{ ...tour, progress:.35 }, routes });
  assert.equal(h.paths.at(-1), 1);
  assert.equal(h.camera.length, 2);
});

test('Zooming past an initial failed tile drops only that tile when MapLibre retires it',async()=>{
  const tile={tileID:{key:'old-zoom'},state:'errored'};
  const h=await fixture('ready',false,emit=>emit('error',{tile,sourceId:'streets'}));
  assert.deepEqual(h.ready,[false]);
  h.emit('sourcedataabort',{sourceId:'unrelated',tile});
  h.emit('sourcedataabort',{sourceId:'streets',coord:{key:'other'}});
  assert.deepEqual(h.ready,[false]);
  h.start();
  h.emit('sourcedataabort',{sourceId:'streets',tile});
  assert.deepEqual(h.ready,[false,true]);
  h.emit('sourcedataabort',{sourceId:'streets',tile});
  h.settle();
  assert.equal(h.camera.length,1,'retiring a tile must not reset zoom');
  assert.deepEqual(h.ready,[false,true]);
  h.dispose();
});

test('A superseded tile cannot mask a second failed tile or a WebGL outage',async()=>{
  const h=await fixture('active',false,emit=>{
    for(const key of ['a','b'])emit('error',{sourceId:'streets',tile:{tileID:{key}}});
    emit('sourcedataabort',{sourceId:'streets',coord:{key:'a'}});
  });
  assert.deepEqual(h.ready,[false]);
  h.emit('webglcontextlost');
  h.emit('sourcedata',{sourceId:'streets',tile:{tileID:{key:'b'},state:'loaded'}});
  assert.deepEqual(h.ready,[false]);
  h.emit('webglcontextrestored');
  assert.deepEqual(h.ready,[false,true]);
  h.dispose();
});

test('A cancelled or missed tile on a loaded map keeps the session, and a WebGL loss still signals failure', async () => {
  const h = await fixture('ready');
  h.emit('error', { error:Object.assign(new Error('Superseded'), { name:'AbortError' }) });
  h.emit('error', { tile:{ tileID:{ key:124 } }, sourceId:'test' });
  assert.deepEqual(h.ready, [true]);
  h.emit('webglcontextlost');
  assert.deepEqual(h.ready, [true,false]);
  h.emit('webglcontextrestored');
  assert.deepEqual(h.ready, [true,false,true]);
});
