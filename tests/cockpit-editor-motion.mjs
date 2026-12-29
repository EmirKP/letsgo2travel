import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync('mobile/src/components/CockpitTripEditor.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function mount(mode = 'flight', managed = false) {
  const slots = [], refs = [], effects = [], exports = {}, focus = [], scroll = [];
  const body = { scrollTop: 880, getBoundingClientRect: () => ({ top: 10, bottom: 220 }) };
  const calls = { times: 0, zones: 0, save: 0 };
  const document = { activeElement: null };
  let cursor, tree, resize, stopped = false;
  function cache(fn, deps) {
    const i = cursor++;
    if (!slots[i] || deps.some((value, j) => !Object.is(slots[i].deps[j], value))) slots[i] = { value: fn(), deps };
    return slots[i].value;
  }
  const react = {
    useMemo: cache, useCallback: (fn, deps) => cache(() => fn, deps),
    useLayoutEffect: (fn, deps) => cache(() => effects.push(fn), deps),
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useState(initial) {
      const slot = slots[cursor++] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
  };
  const jsx = (type, props) => ({ type, props });
  const all = x => Array.isArray(x) ? x.flatMap(all) : x?.props ? [x, ...all(x.props.children)] : [];
  const i18n = { locale: 'en', copy: (_tr, en) => en, countryName: code => code };
  const trip = { flightLookupManaged: managed, endDate: '2027-01-10' };
  const props = { trip, onClose() {}, onReload: async () => trip, onSave: async () => { calls.save++; return false; } };
  const modules = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    './Sheet': { Sheet: 'Sheet' }, './DateTimeField': { DateTimeField: 'date' },
    '../lib/dates': { localIsoDate: () => '2028-01-01' }, '../lib/i18n': { useI18n: () => i18n },
    '../data/countries': { COUNTRY_LIST: [] },
    '../lib/localeFormatting': { localTimeZoneLabel(zone) { calls.zones++; return zone; } },
    '../lib/cockpitForm': { revealRejectedTripDate: () => false, normalizePnr: value => value, flightTimes() {
      calls.times++; return { departure: { ok: true }, arrival: { ok: true } };
    } },
    '../lib/cockpitEdit': {
      personalOnlyLegacyFlight: () => false,
      cockpitEditForm: () => ({ mode, flightPnr: '', originAirport: { timeZone: 'Europe/Istanbul' }, airport: { timeZone: 'Europe/Paris' } }),
      cockpitEditInput: (_, form) => form.flightPnr.length < 3 ? { error: 'Short code' } : { update: {}, error: '' },
      rebaseCockpitEditForm: (_, draft) => draft,
    },
  };
  class ResizeObserver {
    constructor(fn) { resize = fn; }
    observe(target) { assert.equal(target, body); }
    disconnect() { stopped = true; }
  }
  vm.runInNewContext(code, { exports, require: name => modules[name] || {}, document, ResizeObserver,
    Intl: { supportedValuesOf: () => ['Europe/Istanbul', 'Europe/Paris'] } });
  const cleanup = [];
  function render(next) {
    Object.assign(props, next); cursor = 0; refs.forEach(ref => { ref.current = null; }); refs.length = 0;
    tree = all(exports.CockpitTripEditor(props));
    for (const { type, props: p } of tree) if (p.ref) {
      refs.push(p.ref);
      const id = p.role || type;
      p.ref.current = {
        closest: selector => selector === '.sheet-body' ? body : null, contains: field => field.inside,
        focus(o) { assert.equal(o.preventScroll, true); focus.push(id); },
        scrollIntoView(o) { scroll.push([id, o.block]); },
      };
    }
    for (const effect of effects.splice(0)) cleanup.push(effect());
  }
  const find = (type, test = () => true) => tree.find(n => n.type === type && test(n.props))?.props;
  render();
  return { render, calls, find, body, scroll, focus, i18n, document, resize: () => resize?.(),
    submit: () => find('form').onSubmit({ preventDefault() {} }),
    type(value) { find('input', p => p.maxLength === 20).onChange({ target: { value } }); find('form').onChange?.(); render(); },
    dispose() { cleanup.forEach(fn => fn?.()); assert.ok(stopped); } };
}

test('Text entry skips zone list and DST work, but date and language changes remain live', () => {
  const f = mount();
  assert.ok(f.calls.zones > 0 && f.calls.times > 0);
  const before = { ...f.calls };
  for (const c of ['A', 'AB', 'ABC', 'ABCD']) f.type(c);
  assert.deepEqual(f.calls, before);
  f.find('date', p => p.label === 'Arrival date').onChange('2027-01-03'); f.render();
  assert.equal(f.calls.times, before.times + 1); assert.equal(f.calls.zones, before.zones);
  f.i18n.locale = 'ro'; f.render(); assert.ok(f.calls.zones > before.zones);
  for (const h of [mount('other'), mount('flight', true)]) {
    h.type('TEST'); assert.equal(h.calls.zones + h.calls.times, 0);
  }
});

test('Failed saves reveal feedback even on retry, and reload transfers focus to the reviewed record', async () => {
  const f = mount();
  f.type('A'); await f.submit(); f.render(); await f.submit(); f.render();
  assert.deepEqual(f.focus, ['alert', 'alert']); assert.equal(f.calls.save, 0);
  assert.deepEqual(f.scroll.at(-1), ['alert', 'nearest']);
  f.type('ABC'); assert.equal(f.find('p', p => p.role === 'alert'), undefined);
  await f.submit(); f.render({ error: 'Conflict', conflict: true });
  assert.equal(f.focus.at(-1), 'button'); assert.equal(f.body.scrollTop, 0);
  await f.find('button', p => p.children === 'Reload latest record').onClick();
  f.render({ error: '', conflict: false });
  assert.equal(f.focus.at(-1), 'status'); assert.equal(f.calls.save, 1);
  assert.equal(f.find('input', p => p.maxLength === 20).value, 'ABC');
});

test('Visible-area changes only reveal an obscured field in the editor and detach on close', () => {
  const f = mount();
  let moved = 0;
  const field = { inside: false, matches: () => true, getBoundingClientRect: () => ({ top: 90, bottom: 240 }),
    scrollIntoView(o) { assert.equal(o.block, 'nearest'); moved++; } };
  f.document.activeElement = field; f.resize(); assert.equal(moved, 0);
  field.inside = true; f.resize(); assert.equal(moved, 1);
  field.getBoundingClientRect = () => ({ top: 90, bottom: 150 }); f.resize(); assert.equal(moved, 1);
  f.dispose();
});
