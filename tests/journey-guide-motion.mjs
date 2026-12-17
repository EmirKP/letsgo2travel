import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import postcss from 'postcss';
import ts from 'typescript';

const source = readFileSync('mobile/src/components/JourneyAdapt.tsx', 'utf8');
const code = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
}}).outputText;

// Mount the real adjustment panel. Both map implementations expose the same
// controls, but the WebGL map keeps the scroll position on an inner list.
function mount() {
  const state = [], exports = {}, focused = [], revealed = [];
  const panel = {scrollTop: 0}, inner = {scrollTop: 0};
  const jsx = (type, props) => ({type, props});
  const flatten = node => Array.isArray(node) ? node.flatMap(flatten)
    : node?.props ? [node, ...flatten(node.props.children)] : [];
  let index, effect, tree, closed = false;
  const react = {
    useMemo: fn => fn(), useEffectEvent: fn => fn, useEffect() {},
    useState(value) {
      const key = index++;
      if (!(key in state)) state[key] = value;
      return [state[key], next => { state[key] = next; }];
    },
    useRef(initial) { return state[index++] ??= {current: initial}; },
    useLayoutEffect(fn, deps) {
      const key = index++;
      if (!state[key] || deps.some((v, i) => !Object.is(v, state[key][i]))) effect = fn;
      state[key] = deps;
    },
  };
  const modules = {
    react, 'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    '../lib/i18n': {useI18n: () => ({locale: 'tr'})},
    '../lib/useJourneyAdvice': {useJourneyAdvice: () => ({weather: null})},
    '../lib/journeyAdapt': {
      remainingDay: () => ({stops: [], flexible: []}), rainTarget: () => false,
      shorterVisits: () => ({changes: [], saving: 30, total: 60, preview: {}}),
    },
    '../lib/journeyRequests': {understandRequest: () => ({clarify: 'unknown'})},
    './Icon': {Icon: 'Icon'},
  };
  vm.runInNewContext(code, {exports, require: name => modules[name] ?? {}});
  const props = {journey: {id: 'demo'}, day: 1, completedIds: [], onClose: () => { closed = true; },
    onApply: () => assert.fail('Previewing a change must not apply it')};
  const section = {
    closest: selector => ({'.jt-panel': panel, '.jt-inner': inner})[selector],
    querySelector(selector) {
      const node = tree.find(item => selector === 'h3' ? item.type === 'h3'
        : item.props['data-adjust'] && selector === `[data-adjust="${item.props['data-adjust']}"]`);
      if (!node) return null;
      return {
        focus(options) { assert.equal(options.preventScroll, true); focused.push(node.props['data-adjust'] ?? node.type); },
        scrollIntoView(options) { revealed.push([options.block, options.behavior]); },
      };
    },
  };
  const render = () => {
    index = 0; effect = undefined;
    const result = exports.default(props);
    tree = flatten(result.type(result.props));
    tree[0].props.ref.current = section;
    effect?.();
    return tree;
  };
  const back = () => tree.find(node => node.props['aria-label'] === 'Geri').props.onClick();
  const choose = kind => tree.find(node => node.props['data-adjust'] === kind).props.onClick();
  return {render, panel, inner, focused, revealed, back, choose, get closed() {return closed;}};
}

for (const [label, scroll] of [['native map', 'panel'], ['open map', 'inner']]) {
  test(`Adjusting a day on the ${label} returns to the visible choice without losing the previous scroll`, () => {
    const f = mount();
    assert.equal(f.render().find(n => n.type === 'h3').props.tabIndex, -1);
    for (const kind of ['short', 'free']) {
      f[scroll].scrollTop = 190;
      f.choose(kind); f.render();
      assert.equal(f.focused.at(-1), 'h3');
      assert.equal(f[scroll].scrollTop, 0);
      f[scroll].scrollTop = 72;
      f.render();
      assert.equal(f[scroll].scrollTop, 72, 'An unrelated render must not jump to the start');
      f.back(); f.render();
      assert.equal(f[scroll].scrollTop, 190);
      assert.equal(f.focused.at(-1), kind);
      assert.deepEqual(f.revealed.at(-1), ['nearest', 'instant']);
      assert.equal(f.closed, false);
    }
    f.back();
    assert.equal(f.closed, true);
  });
}

test('A clarification after a typed request starts at the answer, not at an old grid selection', () => {
  const f = mount();
  f.render(); f.choose('short'); f.render();
  f.panel.scrollTop = 180;
  const field = () => f.render().find(n => n.type === 'input').props;
  field().onChange({target: {value: '…'}});
  field().onKeyDown({key: 'Enter', nativeEvent: {}, preventDefault() {}});
  const tree = f.render();
  assert.ok(tree.some(n => n.props.className === 'ja-clarify'));
  assert.equal(f.panel.scrollTop, 0);
  assert.equal(f.focused.at(-1), 'h3');
  assert.deepEqual(f.revealed, []);
});

test('Adjustment motion stays in the results and respects reduced motion', () => {
  const css = postcss.parse(readFileSync('mobile/src/components/journey-adapt.css', 'utf8'));
  const animations = [];
  css.walkDecls('animation', decl => {
    animations.push(decl.value);
    assert.match(decl.parent.parent.params, /prefers-reduced-motion:\s*no-preference/);
    assert.doesNotMatch(decl.parent.selector, /ja-title|ja-prompt|jt-panel/);
  });
  assert.ok(animations.some(value => value.startsWith('ja-reveal ')));
  css.walkAtRules('keyframes', frames => frames.walkDecls(decl => assert.ok(['opacity', 'transform'].includes(decl.prop))));
});
