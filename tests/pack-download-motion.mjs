import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync('mobile/src/components/TravelPackDownloads.tsx', 'utf8'), {
  compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));

// Execute the actual controls. No browser storage, translation model, tile or rate request.
function fixture() {
  const window = new EventTarget(), document = new EventTarget(), navigator = {onLine: true};
  const ops = {map: [], status: [], install: [], rate: [], tools: [], reads: 0};
  const wait = (name, input) => new Promise((resolve, reject) => ops[name].push({input, resolve, reject}));
  const slots = [], api = {};
  let i, effects, locale = 'tr';
  const changed = (k, deps) => !slots[k] || deps.some((v, j) => slots[k].deps[j] !== v);
  const react = {
    useState(initial) {
      const state = slots[i++] ??= {value: typeof initial === 'function' ? initial() : initial};
      return [state.value, value => { state.value = typeof value === 'function' ? value(state.value) : value; }];
    },
    useRef(current) { return slots[i++] ??= {current}; },
    useMemo(fn, deps) {
      const k = i++;
      if (changed(k, deps)) slots[k] = {deps, value: fn()};
      return slots[k].value;
    },
    useCallback: (fn, deps) => react.useMemo(() => fn, deps),
    useEffect(fn, deps) {
      const k = i++;
      if (changed(k, deps)) effects.push(() => {
        slots[k]?.clean?.();
        slots[k] = {deps, clean: fn()};
      });
    },
  };
  const jsx = (type, props) => ({type, props});
  const imports = {
    react, 'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    '../lib/i18n': {useI18n: () => ({locale, copy: (_, en) => en})},
    '../lib/moneyPreferences': {moneyCurrencyForCountry: () => 'EUR', readMoneyPair: () => { ops.reads++; }},
    '../lib/localeFormatting': {formatAppDate: () => '16 Dec'},
    '../lib/travelAssistant': {storedQuote: () => ({rate: 30, date: '2026-12-16'}), loadQuote: () => wait('rate')},
    '../lib/offlineTranslation': {
      languagePair: (_, source) => ({source, target: 'fr', label: source + ' → fr'}),
      translationLanguageOptions: () => [],
      translationStatus: src => wait('status', src), prepareTranslation: src => wait('install', src),
    },
    '../lib/openMapOffline': {downloadOpenMapRegion: input => wait('map', input), listOpenMapPacks: () => []},
    '../lib/travelPack': {travelArea: () => ({points: [], area: {count: 0}}), matchingPack: (_, regions) => regions[0]},
    '../../../lib/maps/open-map-resources': {OPEN_MAP_MAX_BYTES: 50000000, OPEN_MAP_MAX_PACKS: 3},
  };
  vm.runInNewContext(code, {
    exports: api, require: id => imports[id] ?? {}, window, document, navigator, AbortController, performance,
  });
  const props = {country: 'FR', stops: [], regions: [], busy: false,
    setBusy: value => { props.busy = value; }, onTool: kind => ops.tools.push(kind)};
  function nodes(n) {
    if (Array.isArray(n)) return n.flatMap(nodes);
    if (!n?.props) return [];
    if (typeof n.type === 'function') return nodes(n.type(n.props));
    return [n, ...nodes(n.props.children)];
  }
  function render(next = locale) {
    locale = next;
    i = 0;
    effects = [];
    const view = nodes(api.TravelPackDownloads(props));
    effects.forEach(fn => fn());
    const find = name => view.find(n => n.props.className?.split(' ').includes(name))?.props;
    return {language: find('pack-language'), map: find('primary-wide'), rate: find('pack-rate'),
      alert: view.some(n => n.props.role === 'alert')};
  }
  return {ops, props, render, window, document, navigator, close: () => slots.forEach(s => s.clean?.())};
}

test('Checking and installing a model keep the same row, ignore repeats and never mark a new language ready', async () => {
  const {ops, props, render} = fixture();
  const pending = render().language;
  assert.ok(pending.disabled && pending['aria-busy']);
  ops.status[0].resolve('supported');
  await tick();
  const button = render().language;
  button.onClick();
  button.onClick();
  const busy = render().language;
  assert.ok(!busy.disabled && busy['aria-disabled'] && busy['aria-busy']);
  busy.onClick();
  assert.equal(ops.install.length, 1);
  assert.equal(ops.install[0].input, 'tr');

  assert.equal(render('en').language['aria-busy'], true);
  ops.status[1].resolve('supported');
  await tick();
  ops.install[0].resolve('installed');
  await tick();
  assert.equal(props.busy, false);
  render().language.onClick();
  assert.equal(ops.install[1].input, 'en');
  assert.deepEqual(ops.tools, []);
  ops.install[1].reject(new Error('fixture'));
  await tick();
  assert.equal(render().alert, true);
  render().language.onClick();
  assert.equal(render().alert, false);
  ops.install[2].resolve('installed');
  await tick();
  render().language.onClick();
  assert.deepEqual(ops.tools, ['translate']);
});

test('An installed model is not offered while checking another pair, and an unsupported model disappears', async () => {
  const {ops, render} = fixture();
  render();
  ops.status[0].resolve('installed');
  await tick();
  render().language.onClick();
  const next = render('sq').language;
  assert.ok(next.disabled && next['aria-busy']);
  next.onClick();
  assert.deepEqual(ops.tools, ['translate']);
  ops.status[1].resolve('unsupported');
  await tick();
  assert.equal(render().language, undefined);
});

test('The map action stays disabled during the storage scan and opens a validated download even when offline', () => {
  const {ops, render, props, navigator, window} = fixture();
  props.regions = undefined;
  const scan = render().map;
  assert.ok(scan.disabled && scan['aria-busy']);
  props.regions = null;
  assert.equal(render().map, undefined);
  props.regions = [];
  assert.equal(render().map.disabled, false);
  props.regions = [{bytes: 2000}];
  navigator.onLine = false;
  window.dispatchEvent(new Event('offline'));
  const saved = render().map;
  assert.equal(saved.disabled, false);
  saved.onClick();
  assert.deepEqual(ops.tools, ['offline']);
  assert.equal(ops.map.length, 0);
});

test('A missed disconnect aborts once, returning online refreshes only the quote, and progress does not poll storage', async () => {
  const {ops, render, props, window, navigator, document, close} = fixture();
  const start = render().map.onClick;
  start();
  start();
  const item = ops.map[0];
  const frame = render();
  assert.equal(frame.rate['aria-busy'], false);
  assert.equal(render().rate['aria-busy'], true);
  item.input.onProgress(2500000, 120);
  render();
  assert.equal(ops.reads, 1);
  assert.equal(ops.rate.length, 1);
  navigator.onLine = false;
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(item.input.signal.aborted, false);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(item.input.signal.aborted, true);
  item.reject(new Error('cancelled'));
  await tick();
  assert.equal(props.busy, false);
  const offline = render();
  assert.equal(offline.map, undefined);
  assert.equal(offline.alert, false);
  navigator.onLine = true;
  window.dispatchEvent(new Event('pageshow'));
  window.dispatchEvent(new Event('online'));
  render();
  assert.equal(ops.rate.length, 2);
  ops.rate[0].resolve({});
  await tick();
  assert.equal(render().rate['aria-busy'], true);
  ops.rate[1].resolve({});
  await tick();
  assert.equal(render().rate['aria-busy'], false);
  assert.equal(ops.map.length, 1);
  assert.equal(ops.install.length, 0);
  render().map.onClick();
  close();
  assert.ok(ops.map[1].input.signal.aborted);
});
