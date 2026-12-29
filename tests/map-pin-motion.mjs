import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync('mobile/src/components/TravelMapLibrary.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const jsx = (type, props, key) => ({type, props, key});
const nodes = x => x?.props ? [x, ...[x.props.children].flat(Infinity).flatMap(nodes)] : [];

// Render the library and its first row with separate state, without a real storage provider.
function fixture() {
  const items = Array.from({length: 10}, (_, i) => ({
    id: 'point' + i, latitude: i, longitude: i, inDay: false, name: 'Place ' + i, note: 'Original',
  }));
  const document = {activeElement: null, body: {}, querySelector: () => null};
  const root = [], first = [], frames = [], calls = {reads: 0, writes: 0, scrolls: []};
  let slots, cursor, tree, row, listener;
  const react = {
    useState(initial) {
      const slot = slots[cursor++] ??= {value: typeof initial === 'function' ? initial() : initial};
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useId: () => 'test',
    useEffect(effect) { if (!listener) effect(); },
  };
  const store = {
    subscribePersonalMapPins(fn) { listener = fn; },
    readPersonalMapPins() { calls.reads++; return calls.blocked ? { items: [], error: 'unavailable' } : {items:[...items]}; },
    updatePersonalMapPin(id, patch) {
      if (calls.full) throw Error('full');
      calls.writes++;
      const index = items.findIndex(it => it.id === id);
      items[index] = {...items[index], ...patch};
      listener();
    },
    removePersonalMapPin(id) {
      const index = items.findIndex(it => it.id === id);
      const [item] = items.splice(index, 1);
      listener();
      return {index, item};
    },
    restorePersonalMapPin({index, item}) { items.splice(index, 0, item); listener(); },
  };
  const imports = {
    react, 'react/jsx-runtime': {jsx, jsxs: jsx}, './Icon': {Icon: 'Icon'},
    '../lib/personalMapPins': store, '../lib/i18n': {useI18n: () => ({copy: (_tr, en) => en})},
    './TravelSavedPlaces': {TravelSavedPlaces: 'Saved'},
  };
  const exports = {};
  vm.runInNewContext(source, {
    exports, document, window: {innerHeight: 560}, requestAnimationFrame: fn => frames.push(fn),
    matchMedia: () => ({matches: true}),
    require(id) { if (id.endsWith('.css')) return {}; assert.ok(Object.hasOwn(imports,id),id); return imports[id]; },
  });
  const controls = items.map((_, i) => ({
    isConnected: true, closest: () => null, focus() { document.activeElement = this; },
    getBoundingClientRect: () => ({top: 700, bottom: 764}),
    scrollIntoView(options) { calls.scrolls.push([i, options.behavior]); },
  }));
  const target = {closest: () => ({querySelectorAll: () => controls, querySelector: () => controls[0]})};
  const app = {
    calls, items, document, controls, refresh: () => listener(),
    render() {
      slots = root; cursor = 0;
      const wrapper = exports.TravelMapLibrary({ownerId: null});
      tree = wrapper.type(wrapper.props);
      slots = first; cursor = 0;
      const node = this.rows()[0];
      row = node.type(node.props);
    },
    flush() { frames.splice(0).forEach(fn => fn()); },
    rows() { return nodes(tree).filter(node => node.type.name === 'PersonalPinRow'); },
    list() { return nodes(tree).find(node => node.type === 'ul').props.children; },
    part(name) { return [...nodes(row), ...nodes(tree)].find(node => node.props.className === name || node.type === name)?.props; },
    click(name) { this.part(name).onClick({currentTarget: target}); this.render(); },
    updateNote(value) { this.part('textarea').onChange({target: {value}}); this.render(); },
    submit() { this.part('form').onSubmit({currentTarget: target, preventDefault() {}}); this.render(); },
  };
  app.render();
  return app;
}

test('Pagination targets the first new pin, respects reduced motion and leaves newer focus alone', () => {
  const app = fixture();
  assert.equal(app.rows().length, 3);
  app.click('tml-more');
  app.flush();
  assert.equal(app.rows().length, 8);
  assert.equal(app.document.activeElement, app.controls[3]);
  assert.deepEqual(app.calls.scrolls, [[3,'instant']]);
  app.click('tml-more');
  app.document.activeElement = app.controls[1];
  app.flush();
  assert.equal(app.document.activeElement, app.controls[1]);
  assert.equal(app.rows().length, 10);
  assert.equal(app.part('tml-more'), undefined);
});

test('A draft cannot be reset by pressing Edit twice, Escape discards without writing and returns to Edit', () => {
  const app = fixture();
  app.click('tml-edit');
  app.updateNote('Draft');
  assert.equal(app.part('tml-edit'), undefined);
  assert.equal(app.part('input').autoFocus, true);
  const event = {key: 'Escape', currentTarget: {closest: () => ({querySelector: () => app.controls[2]})},
    preventDefault(){}, stopPropagation(){}, nativeEvent: {isComposing: true}};
  app.part('form').onKeyDown(event);
  app.render();
  assert.equal(app.part('textarea').value, 'Draft');
  event.nativeEvent.isComposing = false;
  app.part('form').onKeyDown(event);
  app.render(); app.flush();
  assert.equal(app.document.activeElement, app.controls[2]);
  app.click('tml-edit');
  assert.equal(app.part('textarea').value, 'Original');
  assert.equal(app.calls.writes, 0);
});

test('Failed writes preserve the draft, retry refreshes once and other changes are still observed', () => {
  const app = fixture();
  app.click('tml-edit');
  app.updateNote('Retry');
  app.calls.full = true;
  app.submit();
  assert.equal(app.part('tml-error').role, 'alert');
  assert.equal(app.part('textarea').value, 'Retry');
  assert.equal(app.items[0].note, 'Original');
  app.calls.full = false;
  const reads = app.calls.reads;
  app.submit();
  assert.equal(app.calls.reads, reads + 1);
  assert.equal(app.items[0].note, 'Retry');
  assert.equal(app.part('tml-error'), undefined);
  assert.equal(app.part('textarea'), undefined);
  assert.equal(app.calls.writes, 1);
  app.refresh();
  assert.equal(app.calls.reads, reads + 2);
});

test('A failed read preserves the open draft and a rename in another window survives note-only editing', () => {
  const app = fixture();
  app.click('tml-edit');
  app.updateNote('My draft');
  app.calls.blocked = true;
  app.refresh(); app.render();
  assert.equal(app.part('textarea').value, 'My draft');
  app.calls.blocked = false;
  app.items[0] = { ...app.items[0], name: 'Other window', inDay: true };
  app.refresh(); app.render();
  app.submit();
  assert.equal(app.items[0].name, 'Other window');
  assert.equal(app.items[0].note, 'My draft');
  assert.equal(app.items[0].inDay, true);
  assert.equal(app.calls.writes, 1);
});

test('Undo replaces the removed row and restores its position, including after pagination', () => {
  const app = fixture();
  app.click('tml-more');
  app.rows()[6].props.onRemove(); app.render();
  assert.equal(app.list()[6].props.className, 'tml-undo');
  assert.equal(app.list()[7].props.item.id, 'point7');
  nodes(app.list()[6]).find(node => node.type === 'button').props.onClick();
  app.render();
  assert.equal(app.list()[6].props.item.id, 'point6');
  assert.equal(app.items.length, 10);
});
