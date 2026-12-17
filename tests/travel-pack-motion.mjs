import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the real controls, with no account, network, map store or downloads.
function mount(name, props, dependencies) {
  const source = readFileSync(`mobile/src/components/${name}.tsx`, 'utf8');
  const code = ts.transpileModule(source, {compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  }}).outputText;
  const slots = [], exports = {};
  let index;
  const jsx = (type, props, key) => ({type, props, key});
  const modules = {
    react: {
      useMemo: fn => fn(), useCallback: fn => fn, useEffect() {},
      useState(initial) {
        const i = index++;
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
        return [slots[i], value => { slots[i] = value; }];
      },
      useRef(initial) { return slots[index++] ??= {current: initial}; },
    },
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    '../lib/i18n': {useI18n: () => ({copy: tr => tr, locale: 'tr'})},
    './Sheet': {Sheet: 'Sheet'}, './Icon': {Icon: 'Icon'}, ...dependencies,
  };
  vm.runInNewContext(code, {exports, require: id => modules[id] ?? {}});
  function flatten(node) {
    if (Array.isArray(node)) return node.flatMap(flatten);
    return node?.props ? [node, ...flatten(node.props.children)] : [];
  }
  return () => { index = 0; return flatten(exports[name](props)); };
}

test('a new query resets only the result list and both clear actions return to search', () => {
  const changes = [], focus = [];
  const view = mount('CountryPicker', {
    value: 'FR', options: [{name: 'Fransa', code: 'FR'}, {name: 'Japonya', code: 'JP'}],
    onChange: code => changes.push(code), label: 'Gidilecek ülke',
  }, {'../lib/searchText': {normalizeSearchText: text => text.trim().toLowerCase()}});
  const find = type => view().find(n => n.type === type);
  find('button').props.onClick();
  assert.equal(find('Sheet').props.className, 'country-picker-dialog');
  const input = find('input').props;
  input.ref.current = {focus: options => focus.push(options.preventScroll)};
  const list = {scrollTop: 300};
  view().find(n => n.props.role === 'listbox').props.ref.current = list;
  for (const [query, clear] of [['zzzzz', p => p.className === 'secondary-button'], ['jp', p => p['aria-label'] === 'Aramayı temizle']]) {
    input.onChange({target: {value: query}});
    assert.equal(list.scrollTop, 0);
    list.scrollTop = 72;
    view().find(n => n.type === 'button' && clear(n.props)).props.onClick();
    assert.equal(list.scrollTop, 0);
    assert.equal(find('input').props.value, '');
    assert.equal(view().filter(n => n.props.role === 'option').length, 2);
  }
  assert.deepEqual(focus, [true, true]);
  assert.deepEqual(changes, []);
  input.onChange({target: {value: 'jp'}});
  assert.equal(view().find(n => n.props.role === 'status').props.children, '1 ülke');
  view().find(n => n.props.role === 'option').props.onClick();
  assert.deepEqual(changes, ['JP']);
  assert.equal(find('Sheet').props.open, false);
});

test('changing days replaces the itinerary content without remounting the sheet or disclosure', () => {
  const view = mount('TravelPack', {owner: null, request: {}}, {
    '../data/countries': {COUNTRY_LIST: []},
    '../lib/mapJourneyStorage': {readMapJourneys: () => ({items: []})},
    '../lib/offlineTrips': {readOfflineItineraries: () => [{
      trip: {id: 'mock', destinationCity: 'Paris', destinationCode: 'FR'},
      route: {dailyPlan: ['Louvre', 'Orsay']},
    }]},
    '../lib/savedPlaces': {readSavedPlaces: () => ({items: []})},
    './CountryPicker': {CountryPicker: 'CountryPicker'},
  });
  const first = view();
  const trip = tree => tree.find(n => n.type === 'select').props.value;
  const day = tree => tree.find(n => n.type === 'p');
  assert.equal(first[0].props.className, 'travel-pack-sheet');
  assert.equal(day(first).props.children, 'Louvre');
  first.filter(n => n.type === 'select')[1].props.onChange({target: {value: '2'}});
  const second = view();
  assert.equal(trip(second), trip(first));
  assert.equal(day(second).props.children, 'Orsay');
  assert.notEqual(day(second).key, day(first).key);
  for (const type of ['Sheet', 'details']) {
    assert.equal(first.find(n => n.type === type).key, second.find(n => n.type === type).key);
  }
});
