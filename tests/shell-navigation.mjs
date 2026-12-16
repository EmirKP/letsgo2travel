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

function harness({ reduced = false, protectedView = false, control = false, scroller = false, zoom = 1, editor = '', form = false } = {}) {
  const events = new Map();
  const queue = new Map();
  let index = 0;
  const runFrame = () => { for (const [id, fn] of [...queue]) { queue.delete(id); fn(); } };
  const bindings = {
    addEventListener(type, fn) { events.set(type, fn); },
    removeEventListener(type, fn) { if (events.get(type) === fn) events.delete(type); },
  };
  const window = {
    ...bindings, innerWidth: 390, scrollY: 0, visualViewport: {scale:zoom}, matchMedia: () => ({matches: reduced}),
    requestAnimationFrame(fn) { queue.set(++index, fn); return index; }, cancelAnimationFrame: id => queue.delete(id),
    setTimeout(fn) { queue.set(++index, fn); return index; }, clearTimeout: id => queue.delete(id),
  };
  const style = () => ({ removeProperty(key) { delete this[key]; } });
  const rail = { style: style() };
  const shell = { dataset: {}, querySelector: () => rail };
  const pane = { dataset: {}, style: style(), closest: () => shell, querySelector: selector => protectedView || (editor && selector.split(',').includes(editor)) ? {} : null };
  const target = {
    closest: selector => selector === '.navigation-pane' ? pane : control || (form && selector.includes('form:not([role=search])')) ? {} : null,
    parentElement: pane, clientWidth: 390, scrollWidth: scroller ? 500 : 390,
  };
  const api = {};
  vm.runInNewContext(script, { window, document: bindings, exports: api, getComputedStyle: () => ({overflowX:'auto'}) });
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
  return { window, api, events, queue, runFrame, drag, move, release, pane, rail, shell, block() { blocked = true; } };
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

test('iPhone presentation permits adaptive frame rates for supported screens',()=>{
  const plist=readFileSync('ios/App/App/Info.plist','utf8');
  assert.match(plist,/<key>CADisableMinimumFrameDurationOnPhone<\/key>\s*<true\s*\/>/);
  assert.equal(plist.match(/CADisableMinimumFrameDurationOnPhone/g)?.length,1);
});
