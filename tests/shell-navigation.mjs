import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const compile = (path, suffix = '') => ts.transpileModule(readFileSync('mobile/src/' + path, 'utf8') + suffix, {
  fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const script = compile('lib/edgeNavigation.ts');
const paneScript = compile('components/NavigationPane.tsx', '\nexport { restoreScroll };');

test('Page preparation shares one request, never mounts the screen and keeps the active renderer stable', async () => {
  const api = {};
  let selected, requests = 0, mounts = 0;
  const react = { lazy: load => ({load}), useState: init => [selected ??= init()] };
  vm.runInNewContext(compile('components/lazyPage.tsx'), {
    exports:api, require:name => name === 'react' ? react : {jsx:(type,props) => ({type,props})},
  });
  const Screen = () => { mounts++; };
  const Page = api.lazyPage(async () => {
    requests++;
    if (requests === 1) throw Error('interrupted prefetch');
    return {default:Screen};
  });
  assert.equal(requests,0);
  Page.prepare();
  await new Promise(resolve => setImmediate(resolve));
  Page.prepare(); Page.prepare();
  const pending = Page({id:1});
  assert.equal(typeof pending.type.load,'function','Unprepared entry stays inside Suspense');
  await pending.type.load();
  assert.equal(requests,2,'The retry is shared with concurrent focus and render');
  assert.equal(mounts,0);
  assert.equal(Page({id:2}).type,pending.type,'Finishing a request must not remount an open page');
  selected = undefined;
  const next = Page({id:3});
  assert.equal(next.type,Screen,'Subsequent entry can render synchronously');
  assert.equal(next.props.id,3);
});

function harness({ reduced = false, protectedView = false, control = false, scroller = false, zoom = 1, editor = '', form = false, slideX } = {}) {
  const events = new Map();
  const queue = new Map();
  const delays = new Map();
  const paneEvents = new Map();
  let index = 0;
  const runFrame = () => { for (const [id, fn] of [...queue]) { queue.delete(id); fn(); } };
  const bindings = {
    addEventListener(type, fn) { events.set(type, fn); },
    removeEventListener(type, fn) { if (events.get(type) === fn) events.delete(type); },
  };
  const media = { ...bindings, matches:reduced };
  const document = { ...bindings, visibilityState:'visible' };
  const window = {
    ...bindings, innerWidth: 390, scrollY: 0, visualViewport: {scale:zoom}, matchMedia: () => media,
    requestAnimationFrame(fn) { queue.set(++index, fn); return index; }, cancelAnimationFrame: id => queue.delete(id),
    setTimeout(fn, delay) { queue.set(++index, fn); delays.set(index,delay); return index; },
    clearTimeout(id) { queue.delete(id); delays.delete(id); },
  };
  const style = () => ({ removeProperty(key) { delete this[key]; } });
  const rail = { style: style() };
  const shell = { dataset: {}, querySelector: () => rail };
  const screen = {};
  const pane = {
    dataset: slideX === undefined ? {} : {sliding:''}, style: style(), closest: () => shell,
    querySelector: selector => selector === ':scope > .screen' ? screen : protectedView || (editor && selector.split(',').includes(editor)) ? {} : null,
    addEventListener(type, fn) { paneEvents.set(type,fn); },
    removeEventListener(type, fn) { if (paneEvents.get(type) === fn) paneEvents.delete(type); },
  };
  const target = {
    closest: selector => selector === '.navigation-pane' ? pane : control || (form && selector.includes('form:not([role=search])')) ? {} : null,
    parentElement: pane, clientWidth: 390, scrollWidth: scroller ? 500 : 390,
  };
  const api = {};
  let reads = 0;
  vm.runInNewContext(script, {
    window, document, exports: api,
    getComputedStyle(el) {
      if (el !== screen) return {overflowX:'auto'};
      reads++;
      return {transform:pane.dataset.sliding === undefined || slideX === undefined ? 'none' : `matrix(1, 0, 0, 1, ${slideX}, 0)`};
    },
    DOMMatrixReadOnly: class { constructor(value) { this.m41 = Number(value.split(',')[4]); } },
  });
  let blocked = false;
  const point = (x, y) => ({clientX:x, clientY:y, identifier:8});
  const drag = api.beginBackDrag(target, point(10, 250), 0, () => blocked);
  function move(x, y, timeStamp, count = 1) {
    let prevented = false;
    events.get('touchmove')?.({
      touches:Array(count).fill(point(x, y)), timeStamp, cancelable:true, preventDefault() { prevented = true; },
    });
    return prevented;
  }
  const release = (x, timeStamp) => drag.end({ touches:[], changedTouches:[point(x, 250)], timeStamp });
  return { window, document, media, api, events, queue, delays, paneEvents, runFrame, drag, move, release, pane, rail, shell, block() { blocked = true; }, get reads() { return reads; } };
}

test('Edge back coalesces touch samples into one transform and waits for history before clearing', () => {
  const h = harness();
  assert.equal(h.move(14, 251, 4), false);
  assert.equal(h.move(70, 252, 20), true);
  assert.equal(h.move(183, 255, 32), true);
  assert.equal(h.queue.size, 1);
  h.runFrame();
  assert.equal(h.pane.style.transform, 'translate3d(173px,0,0)');
  assert.equal(h.rail.style.transform, 'translate3d(-217px,0,0)');
  assert.equal(h.release(183, 240), true);
  assert.equal(h.events.size, 0);
  assert.equal(h.release(183, 241), false, 'only one history pop');
  h.drag.dispose();
  assert.equal(h.pane.style.transform, undefined);
  assert.equal(h.rail.style.transform, undefined);
  assert.equal(h.shell.dataset.edgeDrag, undefined);
  assert.equal(h.queue.size, 0);
});

test('A fast return interrupts entry only when the horizontal gesture has been claimed', () => {
  const h = harness();
  h.pane.dataset.sliding = '';
  assert.equal(h.move(12,252,12),false);
  assert.equal(h.pane.dataset.sliding,'');
  assert.equal(h.move(62,251,30),true);
  assert.equal(h.pane.dataset.sliding,undefined);
  h.runFrame();
  assert.equal(h.pane.style.transform,'translate3d(52px,0,0)');
  h.drag.dispose();
  const vertical = harness();
  vertical.pane.dataset.sliding = '';
  assert.equal(vertical.move(13,263,22),false);
  assert.equal(vertical.pane.dataset.sliding,'');
});

test('Grabbing a sliding page preserves its displayed offset without borrowing it toward the back threshold', () => {
  for (const slideX of [48.25, -25]) {
    const h = harness({slideX});
    h.move(12,250,10);
    assert.equal(h.reads,0,'A pending drag does not read the animation');
    h.move(31,250,35);
    assert.equal(h.pane.style.transform,`translate3d(${slideX+21}px,0,0)`,'The handoff must not paint the page at zero');
    h.runFrame();
    h.move(60,250,125);
    h.move(105,250,230);
    assert.equal(h.queue.size,1);
    h.runFrame();
    assert.equal(h.pane.style.transform,`translate3d(${slideX+95}px,0,0)`);
    assert.equal(h.rail.style.transform,`translate3d(${slideX+95-390}px,0,0)`);
    assert.equal(h.reads,1,'No style reads on subsequent moves');
    assert.equal(h.release(105,380),false,'A 95px drag at rest cannot pop history');
    assert.equal(h.pane.style.transform,'translate3d(0px,0,0)');
    h.drag.dispose();
    assert.equal(h.paneEvents.size+h.queue.size,0);
  }
  const h = harness({slideX:-24});
  h.move(155,250,230);
  h.runFrame();
  assert.equal(h.release(155,400),true,'A 145px drag still goes back even with a negative entry offset');
  assert.equal(h.pane.style.transform,'translate3d(121px,0,0)');
  h.drag.dispose();
});

test('A delayed return transition finishes on the pane transform event, with a fallback when suppressed', () => {
  for (const finish of ['transitionend','transitioncancel','suppressed']) {
    const h = harness();
    h.move(123,250,180);
    h.runFrame();
    assert.equal(h.release(123,350),false);
    // A busy task used the first 145ms of the old 200ms cleanup budget.
    for (const [id,ms] of h.delays) if (ms<=210) h.queue.get(id)?.();
    assert.equal(h.shell.dataset.edgeDrag,'returning','Do not cut off a return that only just started');
    h.paneEvents.get('transitionend')({target:{},propertyName:'transform'});
    h.paneEvents.get('transitioncancel')({target:h.pane,propertyName:'opacity'});
    assert.equal(h.shell.dataset.edgeDrag,'returning');
    if (finish==='suppressed') h.runFrame();
    else h.paneEvents.get(finish)({target:h.pane,propertyName:'transform'});
    assert.equal(h.shell.dataset.edgeDrag,undefined);
    assert.equal(h.pane.style.transform,undefined);
    assert.equal(h.rail.style.transform,undefined);
    assert.equal(h.paneEvents.size+h.queue.size+h.events.size,0);
  }
});

test('Unanswered history changes time out without leaving the page displaced', () => {
  const h = harness();
  h.move(250, 250, 500);
  assert.ok(h.release(250, 700));
  h.runFrame();
  assert.equal(h.shell.dataset.edgeDrag, undefined);
  assert.equal(h.pane.style.transform, undefined);
});

test('A short movement must be a recent intentional flick. Reversing cancels past the threshold', () => {
  const recent = harness();
  recent.move(75, 255, 90);
  assert.ok(recent.release(75, 110));
  assert.equal(harness().release(42, 10), false);
  const held = harness();
  held.move(75, 250, 50);
  assert.equal(held.release(75, 350), false);
  const reverse = harness();
  reverse.move(240, 250, 140);
  reverse.move(196, 251, 180);
  assert.equal(reverse.release(196, 195), false);
  assert.equal(reverse.shell.dataset.edgeDrag, 'returning');
  reverse.runFrame();
  assert.equal(reverse.pane.style.transform, undefined);
});

test('Form padding and the gutter beside open trip editors cannot dismiss drafts, including an editor opening during the drag', () => {
  for (const options of [{form:true},{editor:'.cockpit-trip-form'},{editor:'.cockpit-edit-form'},{editor:'.trip-create-form',reduced:true}]) {
    const h = harness(options);
    assert.equal(h.drag,undefined);
    assert.equal(h.events.size,0);
  }
  const late = harness();
  late.move(180,250,80);
  late.runFrame();
  late.pane.querySelector = selector => selector.includes('.cockpit-trip-form') ? {} : null;
  assert.equal(late.release(182,90),false);
  assert.equal(late.pane.style.transform,undefined);
  assert.equal(late.events.size,0);
});

test('Respect reduced motion and keep gesture navigation functional', () => {
  const h = harness({reduced:true});
  h.move(205, 255, 240);
  h.runFrame();
  assert.equal(h.pane.style.transform, undefined);
  assert.equal(h.shell.dataset.edgeDrag, undefined);
  assert.equal(h.release(205, 300), true);
  assert.equal(h.events.size + h.queue.size, 0);
});

test('Backgrounding a page without a blur cancels even a queued drag and rejects a late release', () => {
  for (const type of ['visibilitychange', 'pagehide']) {
    for (const stage of ['pending', 'drawing', 'painted', 'reduced']) {
      const h = harness({reduced:stage === 'reduced'});
      if (stage !== 'pending') h.move(176,250,100);
      if (stage === 'painted') h.runFrame();
      if (type === 'visibilitychange') h.document.visibilityState = 'hidden';
      h.events.get(type)?.();
      h.document.visibilityState = 'visible';
      h.events.get('visibilitychange')?.();
      assert.equal(h.events.size + h.queue.size,0);
      assert.equal(h.pane.style.transform,undefined);
      assert.equal(h.rail.style.transform,undefined);
      assert.equal(h.shell.dataset.edgeDrag,undefined);
      assert.equal(h.move(227,250,150),false);
      assert.equal(h.release(227,220),false);
    }
  }
});

test('Turning on reduced motion during a drag removes visuals while keeping gesture decisions', () => {
  for (const painted of [true,false]) {
    const h = harness();
    h.move(176,250,100);
    if (painted) h.runFrame();
    h.media.matches = true;
    h.events.get('change')?.(h.media);
    assert.equal(h.queue.size,0);
    assert.equal(h.pane.style.transform,undefined);
    assert.equal(h.rail.style.transform,undefined);
    assert.equal(h.shell.dataset.edgeDrag,undefined);
    assert.equal(h.move(227,250,150),true);
    assert.equal(h.queue.size,0);
    assert.equal(h.release(227,220),true);
    assert.equal(h.events.size + h.queue.size,0);
  }
});

test('Scrolling or zooming between the last sample and release cannot turn a page gesture into Back', () => {
  for (const sample of [false,true]) for (const zoom of [false,true]) {
    const h = harness();
    if (sample) { h.move(172,250,100); h.runFrame(); }
    if (zoom) h.window.visualViewport.scale = 1.4;
    else h.window.scrollY = 60;
    assert.equal(h.release(183,140),false);
    assert.equal(h.events.size+h.queue.size,0);
    assert.equal(h.pane.style.transform,undefined);
  }
});

test('Do not intercept a map, a control, a carousel, a zoomed page or a vertical scroll', () => {
  for (const cfg of [{protectedView:true}, {control:true}, {scroller:true}, {zoom:2}]) {
    const h = harness(cfg);
    assert.equal(h.drag, undefined);
    assert.equal(h.events.size, 0);
  }
  const h = harness();
  assert.equal(h.move(14, 265, 18), false);
  assert.equal(h.release(280, 70), false);
});

test('A second finger, new sheet, scroll, blur or resize immediately returns control and removes listeners', () => {
  for (const interrupt of [
    h => h.move(200, 252, 40, 2),
    h => h.block(),
    h => { h.window.scrollY = 100; h.move(220, 251, 72); },
    h => h.events.get('blur')(),
    h => h.events.get('resize')(),
  ]) {
    const h = harness();
    h.move(182, 251, 32);
    h.runFrame();
    interrupt(h);
    assert.equal(h.release(212, 99), false);
    assert.equal(h.events.size + h.queue.size, 0);
    assert.equal(h.pane.style.transform, undefined);
  }
});

test('An async screen restores the saved position once, and never overrides a new user scroll', () => {
  for (const input of [null, 'touchstart', 'pointerdown', 'wheel', 'keydown']) {
    const {window, events, queue} = harness({control:true});
    const api = {};
    let resize;
    class ResizeObserver {
      constructor(fn) { resize = fn; }
      observe() {}
      disconnect() { resize = undefined; }
    }
    let limit = 25;
    window.scrollTo = ({top}) => { window.scrollY = Math.min(limit, top); };
    vm.runInNewContext(paneScript, { window, exports: api, ResizeObserver, require: () => ({}) });
    api.restoreScroll({}, 210);
    assert.equal(window.scrollY, 25);
    if (input) events.get(input)();
    limit = 300;
    resize?.();
    assert.equal(window.scrollY, input ? 25 : 210);
    assert.equal(resize, undefined);
    assert.equal(events.size + queue.size, 0);
  }
});

test('Restoring a tab accounts for the current offline notice, preserving the very top and partial scroll',()=>{
  for (const [saved, height, expected] of [
    [0, 52, 0], [240, 52, 292], [{contentTop:240}, 0, 240],
    [{contentTop:0}, 52, 52], [{contentTop:-24}, 52, 28],
    [{contentTop:-24}, 0, 0], [{contentTop:200}, 77.4, 277.4],
  ]) {
    const api = {}, window = {scrollTo: ({top}) => { window.scrollY = top; }};
    const document = {querySelector(selector) {
      assert.equal(selector, '.offline-banner');
      return height ? {getBoundingClientRect: () => ({height})} : null;
    }};
    const react = {useRef: () => ({current:{dataset:{direction:'initial'}}}), useLayoutEffect: fn => fn()};
    vm.runInNewContext(paneScript, { window, document, exports:api, require:name => name === 'react' ? react : {jsx:()=>null} });
    api.NavigationPane({children:null,restoreTop:saved,direction:'initial'});
    assert.equal(window.scrollY,expected);
  }
});

test('iPhone presentation permits adaptive frame rates for supported screens',()=>{
  const plist=readFileSync('ios/App/App/Info.plist','utf8');
  assert.match(plist,/<key>CADisableMinimumFrameDurationOnPhone<\/key>\s*<true\s*\/>/);
  assert.equal(plist.match(/CADisableMinimumFrameDurationOnPhone/g)?.length,1);
});

test('A busy first paint cannot cut off the slide and nested animations cannot finish it', () => {
  for (const end of ['animationend', 'animationcancel', 'unmount', 'suppressed', 'initial', 'reduce', 'map']) {
    const listeners = new Map(), timers = new Map();
    const screen = {
      addEventListener: (name, handler) => listeners.set(name, handler),
      removeEventListener(name, handler) {
        assert.equal(listeners.get(name), handler);
        listeners.delete(name);
      },
    };
    const direction = end === 'initial' ? 'initial' : 'forward';
    const pane = {dataset:{direction},querySelector: key => key === ':scope > .screen' ? screen : null};
    const window = {
      scrollTo() {}, matchMedia: () => ({matches:end !== 'reduce'}),
      setTimeout(fn, delay) { timers.set(delay,fn); return delay; },
      clearTimeout: id => timers.delete(id),
    };
    let cleanup;
    const api = {};
    const react = {useRef:()=>({current:pane}), useLayoutEffect:fn=>{ cleanup=fn(); }};
    vm.runInNewContext(paneScript, { window, exports:api, require:name => name === 'react' ? react :
      {jsx:()=>null,isSlideSafe:()=>end !== 'map'} });
    api.NavigationPane({children:null,restoreTop:0,direction});
    if (!['initial','map','reduce'].includes(end)) {
      // The screen's first frame was delayed by 140 ms. Only 110 ms of
      // actual motion has elapsed at the old wall-clock cutoff.
      for (const [delay,fn] of timers) if (delay <= 250) fn();
      listeners.get('animationend')?.({target:{},animationName:'screen-arrive'});
      listeners.get('animationend')?.({target:screen,animationName:'other'});
      assert.equal(pane.dataset.sliding,'');
      if (end === 'unmount') cleanup();
      else if (end === 'suppressed') { for (const fn of timers.values()) fn(); }
      else listeners.get(end)({target:screen,animationName:'screen-arrive'});
    }
    assert.equal(pane.dataset.sliding,undefined);
    assert.equal(timers.size + listeners.size,0);
  }
});
