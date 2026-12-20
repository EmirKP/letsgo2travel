import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync('mobile/src/screens/CityDiscoveryScreen.tsx', 'utf8');
const code = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const jsx = (type, props) => ({ type, props });
const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes)
  : tree && typeof tree === 'object' ? [tree, ...nodes(tree.props.children)] : [];

function fixture(savedOnly = false, countryCode) {
  const slots = [], calls = [], opened = [], writes = [], frames = [], focused = [], moved = [];
  let at = 0;
  const react = {
    useState(initial) {
      const i = at++;
      slots[i] ??= { value: initial };
      return [slots[i].value, value => { slots[i].value = value; }];
    },
    useMemo(fn, deps) {
      const i = at++;
      if (!slots[i] || deps.some((value, j) => !Object.is(value, slots[i].deps[j]))) slots[i] = { value: fn(), deps };
      return slots[i].value;
    },
    useRef(value) { return slots[at++] ??= { current: value }; },
  };
  const imports = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '../lib/i18n': { useI18n: () => ({ locale: 'en', copy: (_tr, en) => en }) },
    '../lib/searchText': { normalizeSearchText: s => s.trim().toLowerCase() },
    '../data/cityDestinations': { cityDirectory(locale) {
      calls.push(locale);
      return ['AAA', 'BBB', 'CCC'].map((c, i) => ({
        countryCode: 'IT', country: { en: 'Italy', tr: 'İtalya', ro: 'Italia', sq: 'Itali' }[locale],
        code: c, name: locale === 'tr' && i === 0 ? 'Venedik' : ['Venice', 'Rome', 'Milan'][i],
      }));
    } },
    './city-discovery.css': {},
  };
  for (const name of ['Icon', 'CountryFlag', 'DestinationPhoto', 'CityPhotoCredits', 'CityHeartButton', 'CountryGallery']) {
    imports['../components/' + name] = { [name]: name };
  }
  const document = { body: {}, activeElement: null };
  document.activeElement = document.body;
  const context = { exports: {}, require: id => imports[id], requestAnimationFrame: cb => frames.push(cb), document };
  vm.runInNewContext(code, context);
  const button = name => ({
    isConnected: true,
    focus() { focused.push(name); document.activeElement = this; },
    scrollIntoView() { moved.push(name); },
    querySelector() { return null; },
  });
  const empty = button('recover');
  let cards = ['AAA', 'BBB', 'CCC'].map(button);
  const root = {
    isConnected: true,
    querySelectorAll: () => cards,
    querySelector: selector => selector.includes('empty') && !cards.length ? empty : cards[0],
    closest: () => null,
  };
  const screen = context.exports.CityDiscoveryScreen;
  function render() {
    at = 0;
    const tree = screen({ countryCode, initialSavedOnly: savedOnly, savedCityCodes: ['AAA', 'BBB', 'CCC'],
      onOpenCity: code => opened.push(code), onOpenCountry: code => opened.push(code),
      onToggleCitySaved: code => writes.push(code) });
    if (tree.props.ref) tree.props.ref.current = root;
    return nodes(tree);
  }
  const input = () => render().find(n => n.type === 'input').props;
  return {
    calls, writes, moved, opened, focused, input, render, document,
    heart: i => render().filter(n => n.type === 'CityHeartButton')[i].props.onToggle(),
    detach(index) { cards[index].isConnected = false; cards.splice(index, 1); },
    flush() { while (frames.length) frames.shift()(); },
  };
}

test('Opening the catalogue loads other languages only when a search needs aliases', () => {
  const f = fixture();
  assert.equal(f.render().filter(n => n.props.className === 'city-discovery-country-card').length, 1);
  assert.deepEqual(f.calls, ['en']);
  for (const name of ['Ven', 'Venedik', 'Italia', 'Itali']) {
    f.input().onChange({ target: { value: name } });
    assert.equal(f.render().filter(n => n.props.className === 'city-discovery-country-card').length, 1);
  }
  assert.deepEqual(f.calls.slice().sort(), ['en', 'ro', 'sq', 'tr']);
  assert.deepEqual(f.writes, []);
});

test('Search submits to a result or a recovery control without opening a page or consuming IME Enter', () => {
  const f = fixture();
  f.input().onChange({ target: { value: 'Venice' } });
  let prevented = 0;
  const key = (name, isComposing) => f.input().onKeyDown({ key: name, nativeEvent: { isComposing }, preventDefault: () => prevented++ });
  key('Enter', true); key('Tab', false); f.flush();
  assert.deepEqual(f.focused, []); assert.equal(prevented, 0);
  key('Enter', false); f.flush();
  assert.deepEqual(f.focused, ['AAA']); assert.equal(prevented, 1);
  f.input().onChange({ target: { value: 'missing' } });
  for (const i of [2, 1, 0]) f.detach(i);
  key('Enter', false); f.flush();
  assert.deepEqual(f.focused, ['AAA', 'recover']);
  assert.deepEqual(f.opened, []); assert.deepEqual(f.writes, []);
});

test('Removing a filtered bookmark focuses the successor, previous last card, or empty recovery', () => {
  for (const [index, detached, expected] of [[1, [1], 'CCC'], [2, [2], 'BBB'], [0, [2, 1, 0], 'recover']]) {
    const f = fixture(true);
    f.heart(index);
    for (const i of detached) f.detach(i);
    f.flush();
    assert.deepEqual(f.focused, [expected]);
    assert.deepEqual(f.moved, [expected]);
    assert.deepEqual(f.writes, [['AAA', 'BBB', 'CCC'][index]]);
    assert.deepEqual(f.opened, []);
  }
});

test('A failed unsave, another focus target or an unfiltered toggle never steals focus', () => {
  for (const mode of ['failure', 'typing', 'unfiltered']) {
    const f = fixture(mode !== 'unfiltered', 'IT');
    f.heart(1);
    if (mode !== 'failure') f.detach(1);
    if (mode === 'typing') f.document.activeElement = { tagName: 'INPUT' };
    f.flush();
    assert.deepEqual(f.focused, []);
    assert.deepEqual(f.writes, ['BBB']);
  }
});
