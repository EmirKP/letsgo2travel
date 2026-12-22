import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

function compile(path) {
  return ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}
const source = compile('mobile/src/components/TravelSavedPlaces.tsx');
const search = {};
vm.runInNewContext(compile('mobile/src/lib/searchText.ts'), { exports: search });
const locale = realLocaleModule('../lib/locale');
const jsx = (type, props, key) => ({type, props, key});
const nodes = value => !value?.props ? [] : [value, ...[value.props.children].flat(Infinity).flatMap(nodes)];

// Render the list and its first card independently. No provider, storage or real DOM is used.
function fixture() {
  const items = Array.from({length: 60}, (_, index) => ({
    place: {id: 'apple/' + index, name: 'Place ' + index, address: index===59 ? 'Beyoğlu, İstanbul' : null, latitude: 0, longitude: 0, category: 'museum', fetchedAt: '2026-12-01T12:00:00.000Z'},
    note: index === 59 ? 'Işık' : '', savedAt: '2026-12-02T12:00:00.000Z',
  }));
  const dayIds = items.slice(-12).reverse().map(item => item.place.id);
  const root = [], first = [], frames = [], calls = { dates: 0, normalized: 0 };
  const document = {activeElement: null, body: {}};
  let slots, cursor, tree;
  const react = {
    useState(initial) {
      const slot = slots[cursor++] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useId: () => 'editor', useEffect() {}, lazy: () => 'Map', Suspense: 'Suspense',
  };
  const imports = {
    react, 'react/jsx-runtime': {jsx, jsxs: jsx}, './Icon': {Icon: 'Icon'},
    '../lib/native': {}, '../lib/travelAssistant': {},
    '../lib/savedPlaces': {
      readSavedPlaces: () => ({items, dayIds, error: null}), MAX_DAY_STOPS: 12, MAX_SAVED_PLACES: 60,
      updateTravelPlaceNote(id, note) {
        const index = items.findIndex(item => item.place.id === id);
        items[index] = {...items[index], note};
        return { items: [...items], dayIds, error: null };
      },
    },
    '../lib/i18n': {useI18n: () => ({copy: (tr,en) => en, locale: 'ro'})},
    '../lib/locale': locale,
    '../lib/localeFormatting': {formatAppDate(date) { calls.dates++; return date.toISOString(); }},
    '../lib/searchText': { normalizeSearchText(text) { if (text.length > 12) calls.normalized++; return search.normalizeSearchText(text); }},
    '../../../lib/travel-assistant/places': {CATEGORY_LABELS: {museum: ['Müze', 'Museum', 'Muze']}, NEEDS: [], TOURING: ['museum'], DISCOVERY: []},
  };
  const exports = {};
  vm.runInNewContext(source, {
    exports, document, requestAnimationFrame: fn => frames.push(fn), matchMedia: () => ({matches:true}),
    require(id) { if (id.endsWith('.css')) return {}; assert.ok(Object.hasOwn(imports,id),id); return imports[id]; },
  });
  const app = {
    calls, document, dayIds,
    render() { slots = root; cursor = 0; tree = exports.TravelSavedPlaces({}); },
    card() { slots = first; cursor = 0; const card = app.cards()[0]; return card.type(card.props); },
    cards: () => nodes(tree).filter(node => node.props.item?.place),
    pins: () => nodes(tree).find(node => node.type === 'Map').props.places,
    query(value) { nodes(tree).find(node => node.type === 'input').props.onChange({target:{value}}); app.render(); },
    day() { nodes(tree).find(node => node.type === 'div' && node.props['data-view']).props.children[1].props.onClick(); app.render(); },
    more(panel) {
      const button = nodes(tree).find(node => node.props.className?.includes('tsp-more'));
      button.props.onClick({currentTarget: {closest: () => panel}});
      app.render();
    },
    flush() { frames.splice(0).forEach(fn => fn()); },
  };
  app.render(); return app;
}

test('Saved places find a district, city and words in different fields offline without changing the map result', () => {
  const app = fixture();
  for (const q of ['istanbul', 'beyoglu', 'Beyoğlu İstanbul', 'isik place istanbul', 'istanbul, 59']) {
    app.query(q);
    assert.deepEqual(app.cards().map(node => node.key), ['apple/59'],q);
    assert.equal(app.pins().length,1);
  }
  app.query('istanbul bursa');
  assert.equal(app.cards().length,0);
});

test('Saved place pagination leaves the map, far-away note matches and the full day sequence available offline', () => {
  const app = fixture();
  assert.equal(app.pins().length, 60);
  assert.equal(app.cards().length, 8);
  app.query('isik');
  assert.deepEqual(app.cards().map(node => node.key), ['apple/59']);
  assert.equal(app.pins().length, 1);
  app.cards()[0].props.onNote('Güneş'); app.render();
  assert.equal(app.cards().length, 0);
  app.query('gunes');
  assert.equal(app.cards()[0].key, 'apple/59');
  app.day();
  assert.deepEqual(app.cards().map(node => node.key), app.dayIds);
});

test('Searching the displayed Romanian label reuses normalized records across keystrokes', async () => {
  await locale.loadLocaleMessages('ro');
  const app = fixture();
  for (const query of ['m','mu','muz','muze','muzeu']) app.query(query);
  assert.equal(app.pins().length, 60);
  assert.equal(app.calls.normalized, 60);
});

test('Saved source dates are formatted only when the disclosure is opened', () => {
  const app = fixture();
  const summary = nodes(app.card()).find(node => node.props.className === 'tsp-details');
  assert.equal(app.calls.dates, 0);
  summary.props.onToggle({currentTarget:{open:true}});
  assert.deepEqual(nodes(app.card()).filter(node => node.type === 'time').map(node => node.props.dateTime),
    ['2026-12-01T12:00:00.000Z', '2026-12-02T12:00:00.000Z']);
  assert.equal(app.calls.dates, 2);
});

test('Paging focuses the first new place without motion or stealing a later focus change', () => {
  const app = fixture(), focused = [];
  const panel = { querySelectorAll() {
    return app.cards().map(({key}) => ({querySelector: () => ({
      isConnected: true, focus() { focused.push(key); }, scrollIntoView(options) { assert.equal(options.behavior, 'instant'); },
    })}));
  }};
  app.more(panel); app.flush();
  assert.equal(app.cards().length, 16);
  assert.deepEqual(focused, ['apple/8']);
  app.more(panel); app.document.activeElement = {}; app.flush();
  assert.equal(app.cards().length, 24);
  assert.deepEqual(focused, ['apple/8']);
});
