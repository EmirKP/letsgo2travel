import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync('mobile/src/components/AirportField.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const jsx = (type, props) => ({ type, props });
const elements = node => node?.props ? [node, ...[node.props.children].flat(Infinity).flatMap(elements)] : [];

// The actual combobox drives a small sheet and viewport. Simulate only
// layout, keyboard events and the transport, including selection remounts.
async function fixture(reduced = false) {
  const sheet = new EventTarget(), window = new EventTarget(), document = new EventTarget();
  const viewport = Object.assign(new EventTarget(), { height: 360, offsetTop: 0 });
  sheet.getBoundingClientRect = () => ({ top: 80, bottom: 750 });
  const field = { closest: () => sheet, contains: () => false, getBoundingClientRect: () => ({ top: 240, bottom: 320 }) };
  const frames = [], motion = [], searches = [], picks = [];
  const list = {
    style: {}, scrollTop: 0, animate: (...args) => motion.push(args),
    querySelector: () => list.children[options().findIndex(option => option['aria-selected'])],
    getBoundingClientRect: () => ({ top: 0, bottom: parseFloat(list.style.maxHeight) }),
  };
  const button = { focus: () => { document.activeElement = button; }, scrollIntoView() {} };
  document.activeElement = document.body = {};
  let timer;
  Object.assign(window, {
    visualViewport: viewport, matchMedia: () => ({ matches: !reduced }),
    setTimeout: fn => { timer = fn; }, clearTimeout() {},
    requestAnimationFrame: fn => frames.push(fn),
  });
  let cursor, effects, dirty, tree;
  const slots = [];
  const react = {
    useId: () => 'id' + cursor++,
    useRef: current => slots[cursor++] ??= { current },
    useState(initial) {
      const state = slots[cursor++] ??= { value: initial };
      return [state.value, next => {
        const value = typeof next === 'function' ? next(state.value) : next;
        if (!Object.is(state.value, value)) { dirty = true; state.value = value; }
      }];
    },
    useEffect(fn, deps) {
      const i = cursor++, old = slots[i];
      if (!old || deps.some((d, n) => !Object.is(old.deps[n], d))) {
        effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
      }
    },
  };
  const mocks = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, './Icon': { Icon: 'Icon' },
    '../lib/i18n': { useI18n: () => ({ copy: (_, en) => en }) },
    '../../../lib/airport-lifecycle': { airportLifecycle: () => null },
    '../lib/airports': { airportTitle: row => row.iata, async searchAirports(query) {
      searches.push(query);
      return ['AAA', 'BBB', 'CCC', 'DDD'].map(iata => ({ iata }));
    } },
  };
  const exports = {};
  vm.runInNewContext(code, { window, document, exports, require: id => mocks[id] });
  const input = () => tree.find(el => el.type === 'input').props;
  const options = () => tree.filter(el => el.props.role === 'option').map(el => el.props);
  function render() {
    for (let pass = 0; pass < 10; pass++) {
      cursor = 0; effects = []; dirty = false;
      tree = elements(exports.AirportField({ label: 'From', value: picks.at(-1), onChange: row => picks.push(row) }));
      for (const { props } of tree) {
        if (props.ref) props.ref.current = props.role === 'listbox' ? list : props.className === 'airport-field-selected' ? button : field;
      }
      list.children = options().map((_, i) => ({ getBoundingClientRect() {
        const top = 6 + i * 60 - list.scrollTop;
        return { top, bottom: top + 60 };
      } }));
      for (const effect of effects) effect();
      if (!dirty) return;
    }
    assert.fail('Unstable field');
  }
  function press(key, isComposing = false) {
    let stopped = false;
    input().onKeyDown({ key, nativeEvent: { isComposing }, preventDefault() {}, stopPropagation() { stopped = true; } });
    render();
    return stopped;
  }
  render();
  input().onChange({ target: { value: 'ABC' } }); render();
  timer(); await new Promise(resolve => setImmediate(resolve)); render();
  return { window, viewport, document, input, options, press, render, list, button, motion, frames, picks, searches };
}

test('Airport popup fits above a keyboard, follows the resized viewport and stops after dismissal', async () => {
  const h = await fixture();
  assert.equal(h.list.style.top, 'auto');
  assert.ok(parseFloat(h.list.style.maxHeight) <= 160);
  assert.equal(h.motion.length, 1);
  h.viewport.height = 810; h.viewport.dispatchEvent(new Event('resize'));
  assert.equal(h.list.style.bottom, '');
  assert.equal(h.list.style.maxHeight, '300px');
  assert.equal(h.motion.length, 1, 'resizing never replays the entrance');
  assert.equal(h.press('Escape'), true);
  assert.equal(h.press('Escape'), false, 'second Escape reaches the enclosing sheet');
  h.viewport.height = 360; h.viewport.dispatchEvent(new Event('resize'));
  assert.equal(h.list.style.bottom, '', 'listeners are released on close');
  h.input().onClick(); h.render();
  assert.equal(h.input()['aria-expanded'], true);
  assert.deepEqual(h.searches, ['ABC']);
});

test('Airport navigation keeps the active option visible without hijacking touch, composition or focus', async () => {
  const h = await fixture(true);
  assert.equal(h.motion.length, 0);
  assert.ok(h.options().every(o => o.tabIndex === -1));
  h.options()[2].onPointerMove({ pointerType: 'touch' }); h.render();
  assert.equal(h.options()[0]['aria-selected'], true);
  h.press('Enter', true);
  assert.equal(h.picks.length, 0);
  h.press('ArrowUp');
  assert.equal(h.input()['aria-activedescendant'], h.options()[3].id);
  assert.ok(h.list.children[3].getBoundingClientRect().bottom <= h.list.getBoundingClientRect().bottom);
  h.list.scrollTop = 0;
  h.viewport.dispatchEvent(new Event('resize'));
  assert.ok(h.list.children[3].getBoundingClientRect().bottom <= h.list.getBoundingClientRect().bottom);
  h.press('ArrowDown');
  assert.equal(h.list.scrollTop, 0);
  h.press('ArrowUp'); h.press('Enter');
  assert.equal(h.picks[0].iata, 'DDD');
  h.frames.shift()();
  assert.equal(h.document.activeElement, h.button);
});
