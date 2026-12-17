import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function setup({ width = 202, left = 1123, dayWidth = 79, scroll = 0, observer = true } = {}) {
  const writes = [], observed = new Set();
  let layout, resize, deps, cleanup;
  const selected = { offsetLeft: left, offsetWidth: dayWidth };
  const strip = {
    clientWidth: width,
    querySelector(selector) {
      assert.equal(selector, '[aria-pressed=true]');
      return selected;
    },
    get scrollLeft() { return scroll; },
    set scrollLeft(value) {
      writes.push(value);
      scroll = Math.max(0, Math.min(value, 1202 - this.clientWidth));
    },
  };
  const ref = { current: strip };
  const react = {
    useRef: () => ref,
    useLayoutEffect(fn, next) {
      if (!deps || next.some((v, i) => v !== deps[i])) {
        cleanup?.();
        deps = next;
        layout = fn;
      }
    },
  };
  const source = readFileSync('mobile/src/components/useJourneyDayStrip.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    require(name) { assert.equal(name, 'react'); return react; },
    ResizeObserver: observer ? class {
      constructor(fn) { resize = fn; }
      observe(element) { observed.add(element); }
      disconnect() { observed.clear(); }
    } : undefined,
    window: { addEventListener(_, fn) { resize = fn; }, removeEventListener() { resize = null; } },
  });
  return {
    strip, selected, observed, writes,
    render(day, visible = true, locale = 'tr') {
      layout = null;
      assert.equal(exports.useJourneyDayStrip(day, visible, locale), ref);
      if (layout) cleanup = layout();
    },
    resize: () => resize(),
    unmount: () => cleanup?.(),
  };
}

test('day 14 opens in view, Overview and picker changes reveal the new selection only', () => {
  const f = setup();
  f.render(14);
  assert.equal(f.strip.scrollLeft, 1000);
  f.selected.offsetLeft = 0;
  f.selected.offsetWidth = 136;
  f.render(null);
  assert.equal(f.strip.scrollLeft, 0);
  f.selected.offsetLeft = 600;
  f.selected.offsetWidth = 74;
  f.render(7);
  assert.equal(f.strip.scrollLeft, 536);
  f.resize();
  assert.equal(f.writes.length, 3);
});

test('keeps the horizontal position on a fully visible tap and an unrelated render', () => {
  const f = setup({ left: 210, scroll: 200 });
  f.render(3);
  f.selected.offsetLeft = 306;
  f.render(4);
  f.strip.scrollLeft = 600; // manual exploration of other days
  f.render(4);
  assert.deepEqual(f.writes, [600]);
});

test('orientation and text changes reveal a clipped selection, hidden strips release observers', () => {
  const f = setup({ width: 450, left: 340, dayWidth: 70 });
  f.render(4);
  assert.ok(f.observed.has(f.strip) && f.observed.has(f.selected));
  f.strip.clientWidth = 205;
  f.resize();
  assert.ok(f.strip.scrollLeft > 0);
  f.selected.offsetWidth = 153;
  f.resize();
  assert.ok(f.strip.scrollLeft + f.strip.clientWidth >= 493);
  f.selected.offsetLeft = 94;
  f.render(4, true, 'ro');
  assert.ok(f.strip.scrollLeft <= 94);
  f.render(4, false);
  assert.equal(f.observed.size, 0);
  f.render(4);
  assert.equal(f.observed.size, 2);
  f.unmount();
  assert.equal(f.observed.size, 0);
});

test('works when ResizeObserver is unavailable and ignores a hidden zero-width bar', () => {
  const f = setup({ observer: false, width: 0 });
  f.render(14);
  assert.deepEqual(f.writes, []);
  f.strip.clientWidth = 202;
  f.render(14, true, 'en');
  assert.equal(f.strip.scrollLeft, 1000);
});
