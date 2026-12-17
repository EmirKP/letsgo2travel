import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

function load(file, imports, globals = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  vm.runInNewContext(outputText, {
    exports, ...globals,
    require(id) { assert.ok(Object.hasOwn(imports, id), id); return imports[id]; },
  });
  return exports;
}

const localDate = realLocaleModule('../lib/localeFormatting');
const sample = city => ({ key: city.toLowerCase(), city, date: '2026-12-17' });
const jsx = (type, props, key) => ({ type, props, key });
function fixture() {
  const index = id => 'l2t:city-stamps:v1:' + encodeURIComponent(id || 'guest');
  const data = new Map();
  const window = new EventTarget();
  const calls = { reads: 0, formatters: 0 };
  const storage = load('mobile/src/lib/journeyStamps.ts', {
    './journeyProgress': {}, './travelAreas': {},
  }, { window, localStorage: { getItem(key) { calls.reads++; return data.get(key) ?? null; } } });
  // Independent hook slots for the collection and its keyed disclosure.
  const root = [];
  let book = [], bookKey, cursor, slots, locale = 'tr';
  const changed = (a, b) => !a || b.some((value, i) => !Object.is(value, a[i]));
  const react = {
    useState(initial) {
      const slot = slots[cursor++] ??= { value: initial };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useMemo(make, deps) {
      const i = cursor++;
      if (changed(slots[i]?.deps, deps)) slots[i] = { deps, value: make() };
      return slots[i].value;
    },
    useEffect(effect, deps) {
      const i = cursor++;
      if (changed(slots[i]?.deps, deps)) {
        slots[i]?.cleanup?.();
        slots[i] = { deps, cleanup: effect() };
      }
    },
  };
  const { JourneyStampCollection, CitySeal } = load('mobile/src/components/JourneyStampCollection.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '../lib/journeyStamps': storage, './Icon': { Icon: 'Icon' }, './journey-stamps.css': {},
    '../lib/i18n': { useI18n: () => ({
      locale, dateLocale: { tr: 'tr-TR', en: 'en-GB', sq: 'sq-AL', ro: 'ro-RO' }[locale],
      copy: (tr, en, sq) => ({ tr, en, sq })[locale],
    }) },
    '../lib/localeFormatting': { createAppDateFormatter(...args) {
      calls.formatters++;
      return localDate.createAppDateFormatter(...args);
    } },
  });
  return {
    calls,
    store(id, stamps) { data.set(index(id), JSON.stringify(stamps)); },
    notify(id) {
      window.dispatchEvent(id === undefined ? new Event('l2t:city-stamp')
        : Object.assign(new Event('storage'), { key: index(id) }));
    },
    render(ownerId, language = locale) {
      locale = language;
      slots = root; cursor = 0;
      const child = JourneyStampCollection({ ownerId });
      if (bookKey !== child?.key) { book = []; bookKey = child?.key; }
      if (!child) return null;
      slots = book; cursor = 0;
      const details = child.type(child.props);
      const [summary, region] = details.props.children;
      return {
        count: summary.props.children[2].props.children,
        title: summary.props.children[1].props.children,
        key: details.props.onKeyDown,
        activate: summary.props.onClick,
        toggle: open => details.props.onToggle({ currentTarget: { open } }),
        grid: region?.props,
      };
    },
    single(stamp) { slots = []; cursor = 0; return CitySeal({ stamp }); },
    dispose() { root.forEach(slot => slot.cleanup?.()); },
  };
}

test('Profile edits do not decode city storage or rebuild stamps, including after opening and closing', () => {
  const h = fixture();
  h.store('local', Array.from({ length: 120 }, (_, n) => sample('City ' + n)));
  for (let i = 0; i < 10; i++) {
    const view = h.render('local');
    assert.equal(view.count, 120);
    assert.equal(view.grid, undefined);
  }
  assert.deepEqual(h.calls, { reads: 1, formatters: 0 });
  h.render('local').activate();
  const view = h.render('local');
  assert.ok(view.grid, 'Activation prepares the grid before the asynchronous toggle event');
  view.toggle(true);
  assert.equal(view.grid.role, 'region');
  assert.equal(view.grid.tabIndex, 0);
  assert.equal(view.grid['aria-label'], view.title);
  assert.equal(view.grid.children.length, 120);
  view.toggle(false);
  for (let i = 0; i < 10; i++) assert.equal(h.render('local').grid.children, view.grid.children);
  assert.deepEqual(h.calls, { reads: 1, formatters: 1 });
  h.dispose();
});

test('Storage events refresh only the active owner and switching accounts resets the disclosure', () => {
  const h = fixture();
  assert.equal(h.render('one'), null);
  h.store('one', [sample('Paris')]);
  h.notify();
  h.render('one').toggle(true);
  const first = h.render('one');
  h.store('two', [sample('Roma')]);
  h.notify('two');
  assert.equal(h.render('one').grid.children, first.grid.children);
  h.store('one', [sample('İstanbul'), sample('Paris')]);
  h.notify('one');
  assert.equal(h.render('one').count, 2);
  assert.equal(h.render('two').grid, undefined);
  h.render('two').toggle(true);
  assert.equal(h.render('two').grid.children[0].props.stamp.city, 'Roma');
  const previous = h.calls.reads;
  h.notify('one');
  h.render('two');
  assert.equal(h.calls.reads, previous);
  h.store(null, [sample('Tiranë')]);
  assert.equal(h.render(null).grid, undefined);
  h.store(null, []);
  h.notify(null);
  assert.equal(h.render(null), null);
  h.dispose();
});

test('A language change refreshes the open passport and its standalone seals without a new storage read', () => {
  const h = fixture(), city = sample('Brașov');
  h.store(null, [city]);
  h.render(null).toggle(true);
  for (const [lang, title] of Object.entries({ tr: 'Şehir pasaportum', ro: 'Pașaportul orașelor', sq: 'Pasaporta e qyteteve', en: 'City passport' })) {
    const view = h.render(null, lang);
    assert.equal(view.title, title);
    const first = view.grid.children[0];
    const single = h.single(city);
    const time = element => element.type(element.props).props.children[2].props;
    assert.equal(time(first).dateTime, city.date);
    assert.match(time(first).children, /17.*2026/);
    assert.equal(time(first).children, time(single).children);
  }
  assert.equal(h.calls.reads, 1);
  h.dispose();
});

test('Only an open, overflowing stamp book handles ArrowDown, Escape returns from the grid alone', () => {
  const h = fixture();
  h.store('local', [sample('Paris'), sample('Roma')]);
  h.render('local').toggle(true);
  const view = h.render('local');
  const events = [];
  const summary = { focus: () => events.push('summary') };
  const grid = { scrollHeight: 500, clientHeight: 350, focus: () => events.push('grid') };
  const book = { open: false, querySelector: selector => selector === 'summary' ? summary : grid };
  const press = (target, key, options = {}) => view.key({
    currentTarget: book, target, key, ...options, preventDefault: () => events.push('prevent'),
    stopPropagation: () => events.push('stop'),
  });
  press(summary, 'ArrowDown');
  book.open = true;
  press(summary, 'Escape');
  press(summary, 'Tab');
  press(summary, 'Enter');
  press(summary, 'ArrowDown', { altKey: true });
  press(grid, 'ArrowDown');
  press(grid, 'Escape', { defaultPrevented: true });
  grid.scrollHeight = grid.clientHeight;
  press(summary, 'ArrowDown');
  assert.deepEqual(events, []);
  grid.scrollHeight++;
  press(summary, 'ArrowDown');
  press(grid, 'Escape');
  assert.deepEqual(events, ['prevent', 'grid', 'prevent', 'stop', 'summary']);
  h.dispose();
});
