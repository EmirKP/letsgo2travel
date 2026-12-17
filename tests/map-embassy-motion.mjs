import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(
  readFileSync(new URL('../mobile/src/components/TravelMapEmbassies.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }
).outputText;
const jsx = (type, props) => ({ type, props });
const nodes = x => Array.isArray(x) ? x.flatMap(nodes) : x?.props ? [x, ...nodes(x.props.children)] : [];

function fixture() {
  const slots = [], events = [], scrolls = [], frames = new Map();
  let i = 0, next = 0, names = 0, effects = [];
  const changed = (deps, old) => !old || deps.some((x, index) => x !== old.deps[index]);
  const react = {
    useRef(initial) { return slots[i++] ??= { current: initial }; },
    useMemo(make, deps) {
      const slot = i++;
      if (changed(deps, slots[slot])) slots[slot] = { value: make(), deps };
      return slots[slot].value;
    },
    useLayoutEffect(effect, deps) {
      const slot = i++;
      if (changed(deps, slots[slot])) effects.push(() => {
        slots[slot]?.cleanup?.();
        slots[slot] = { deps, cleanup: effect() };
      });
    },
  };
  const language = code => ({ copy: (tr, en) => code === 'tr' ? tr : en,
    countryName: (_, name) => { names++; return code + '-' + name; } });
  let locale = language('en');
  const imports = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '../data/countries': { COUNTRY_LIST: [{ alpha3: 'DEU', name: 'Germany' }, { alpha3: 'TUR', name: 'Turkey' }] },
    '../data/countryIso': { alpha2FromAlpha3: code => ({ DEU: 'DE', TUR: 'TR' })[code] },
    '../lib/i18n': { useI18n: () => locale },
    './CountryPicker': { CountryPicker: 'picker' }, './TravelSafety': { EmbassyCards: 'cards' },
    './Icon': { Icon: 'icon' }, './travel-map-embassies.css': {},
  };
  const box = (top, bottom) => ({ getBoundingClientRect: () => ({ top, bottom, height: bottom - top }) });
  const panel = { isConnected: true, open: false, closest: () => null,
    querySelector: q => q === ':focus-visible' ? panel.focus : q === '.ume-selectors' ? box(520, 580) : box(680, 730) };
  const exports = {};
  vm.runInNewContext(source, {
    exports, require: key => imports[key],
    window: { innerHeight: 580, matchMedia: () => ({ matches: true }), scrollBy: opt => scrolls.push([opt.top, opt.behavior]) },
    document: { querySelector: q => q === '.bottom-nav' ? box(500, 580) : box(0, 70) },
    requestAnimationFrame: callback => { frames.set(++next, callback); return next; },
    cancelAnimationFrame: id => frames.delete(id),
  });
  function render(open, version, citizenship = 'TR') {
    const record = type => value => events.push([type, version, value]);
    i = 0; effects = [];
    const tree = exports.TravelMapEmbassies({
      country: 'DE', citizenship, open, onOpenChange: record('open'), onCountryChange: record('country'),
      onCitizenshipChange: record('citizen'), onShowMap: record('map'), onDirections: record('directions'),
    });
    panel.open = open;
    tree.props.ref.current = panel;
    effects.forEach(effect => effect());
    const find = type => nodes(tree).filter(x => x.type === type).map(x => x.props);
    return { pickers: find('picker'), cards: find('cards')[0], names,
      toggle: value => tree.props.onToggle({ currentTarget: { open: value } }) };
  }
  return { render, events, scrolls, panel, box, changeLanguage: code => { locale = language(code); },
    flush() { frames.forEach(fn => fn()); frames.clear(); } };
}

test('Map redraws skip hidden work and preserve search and official cards with fresh actions', () => {
  const f = fixture();
  const hidden = f.render(false, 0);
  assert.equal(hidden.names, 0);
  assert.equal(hidden.pickers.length, 0);
  assert.equal(hidden.cards, undefined);
  const first = f.render(true, 1);
  assert.equal(first.names, 2);
  assert.equal(first.pickers[0].options, first.pickers[1].options);
  for (let n = 2; n <= 11; n++) {
    const again = f.render(true, n);
    assert.equal(again.names, 2);
    assert.equal(again.pickers[0], first.pickers[0]);
    assert.equal(again.cards, first.cards);
  }
  first.cards.onShowMap('Example');
  first.cards.onDirections('Example');
  first.pickers[0].onChange('TR');
  first.pickers[1].onChange('DE');
  assert.deepEqual(f.events, [['map', 11, 'Example'], ['directions', 11, 'Example'], ['country', 11, 'TR'], ['citizen', 11, 'DE']]);
  f.changeLanguage('tr');
  const localized = f.render(true, 12, '');
  assert.equal(localized.cards, undefined);
  assert.equal(localized.pickers[0].options[0].name, 'tr-Germany');
  assert.equal(f.render(true, 13).cards.citizenship, 'TR');
  assert.equal(f.render(false, 14).cards, undefined);
});

test('Explicit reveals respect reduced motion, keyboard focus and cancellation before paint', () => {
  const f = fixture();
  const hidden = f.render(false, 0);
  hidden.toggle(false);
  hidden.toggle(true);
  const visible = f.render(true, 1, '');
  f.flush();
  assert.deepEqual(f.events, [['open', 0, true]]);
  assert.deepEqual(f.scrolls, [[88, 'instant']]);
  f.panel.focus = f.box(78, 126);
  visible.pickers[1].onChange('TR');
  f.render(true, 2);
  f.flush();
  assert.equal(f.scrolls.length, 1);
  f.panel.focus = null;
  f.render(true, 3, '');
  f.flush();
  assert.equal(f.scrolls.length, 1, 'Programmatic updates must not scroll');
  visible.pickers[1].onChange('TR');
  f.render(true, 4);
  f.render(false, 5);
  f.flush();
  assert.equal(f.scrolls.length, 1, 'Closing cancels any pending movement');
});

test('Reopening a saved selection exposes the choices before the lower contact card', () => {
  const f = fixture();
  f.render(false, 0).toggle(true);
  const visible = f.render(true, 1);
  f.flush();
  assert.deepEqual(f.scrolls, [[88, 'instant']]);
  visible.pickers[1].onChange('DE');
  f.render(true, 2, 'DE');
  f.flush();
  assert.deepEqual(f.scrolls, [[88, 'instant'], [238, 'instant']]);
});
