import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Reuse the mobile hook harness without registering the planning suite.
const helpers = readFileSync('tests/planning-ux.mjs', 'utf8');
const { hooks, nodes, text } = vm.runInNewContext(
  helpers.slice(helpers.indexOf('function hooks('), helpers.indexOf('const find = (tree, type')) + '\n({hooks, nodes, text})',
);
const path = 'mobile/src/screens/CountryNewsScreen.tsx';
const source = ts.transpileModule(readFileSync(path, 'utf8'), {
  fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function brief(code = 'TR', newsState = 'ok') {
  return {
    code, checkedAt: '2026-12-17T12:00:00Z', timeZone: 'UTC', today: '2026-12-17',
    advisory: { updates: [] }, calendarState: 'ok', calendar: [], newsState,
    news: newsState === 'ok' ? ['transport', 'security', 'weather'].map((topic, i) => ({
      topic, title: code + ' report ' + i, publisher: 'City desk', firstSeenAt: '2026-12-17T12:00:00Z', url: 'https://example.invalid/' + i,
    })) : [],
  };
}

function fixture(data = brief()) {
  const screen = hooks(), counts = { dates: 0, retries: 0 };
  let active = screen, headlines, country, tree, headlineTree;
  const doc = { activeElement: null }, state = { data, loading: false, error: !data };
  const refs = new Map(), mounted = new Set();
  const jsx = (type, props, key) => {
    if (typeof type === 'function') {
      if (!headlines || country !== key) {
        headlines?.dispose();
        headlines = hooks();
        country = key;
      }
      active = headlines;
      try {
        headlineTree = headlines.start(type, props);
        return headlineTree;
      } finally { active = screen; }
    }
    if (props.ref) {
      const ref = props.ref;
      if (!refs.has(ref)) refs.set(ref, {
        ownerDocument: doc,
        focus() { doc.activeElement = this; },
        scrollIntoView(options) { this.position = options.block; },
      });
      ref.current = refs.get(ref);
      mounted.add(ref);
    }
    return { type, props };
  };
  const copy = (_tr, en) => en;
  const format = date => { counts.dates++; return date.toISOString(); };
  const imports = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    react: new Proxy({}, { get: (_, method) => (...args) => active.react[method](...args) }),
    '../lib/i18n': { useI18n: () => ({ copy, locale: 'en' }) },
    '../lib/localeFormatting': { formatAppDate: format, createAppDateFormatter: () => format },
    '../lib/countryIntelligence': { useCountryData(path) { counts.path = path; return { ...state, retry: () => counts.retries++ }; } },
    '../components/PageHero': { PageHero: 'Hero' }, '../components/CountryPicker': { CountryPicker: 'Picker' },
    '../components/CountryAdvisory': { AdvisoryCard: 'Advice' }, '../components/Icon': { Icon: 'Icon' },
    '../../../lib/countries/isoSource': { ISO_COUNTRIES: [] },
    '../../../lib/country-intelligence/advisory-reports': { prominentAdvisory: x => x },
    '../lib/native': {}, './country-news-motion.css': {},
  };
  const output = {};
  vm.runInNewContext(source, { exports: output, require: id => { assert.ok(id in imports, id); return imports[id]; } });
  const render = next => {
    Object.assign(state, next);
    for (const ref of mounted) ref.current = null;
    mounted.clear();
    tree = screen.start(output.CountryNewsScreen, {});
  };
  render();
  const get = (type, label) => nodes(tree).find(n => n.type === type && (!label || text(n) === label)).props;
  return {
    counts, doc, get, render, allText: () => text(tree),
    cards: () => [...nodes(tree)].filter(n => n.props.className === 'ci-news-card'),
    type(value) {
      get('input').onChange({ target: { value } });
      // Flush only the component that owns the input state.
      if (!headlineTree) return render();
      active = headlines;
      try { Object.assign(headlineTree, headlines.render()); } finally { active = screen; }
    },
    tap(label) { get('button', label).onClick({ currentTarget: { focus() {} } }); render(); },
    dispose() { screen.dispose(); headlines?.dispose(); },
  };
}

test('Searching headlines reuses formatted cards and isolates queries by country while preserving filters', () => {
  const h = fixture();
  try {
    const first = h.cards()[0], before = h.counts.dates;
    for (const query of ['city', ' REPORT ', 'report 0']) h.type(query);
    assert.equal(h.cards().length, 1);
    assert.equal(h.counts.dates, before);
    assert.equal(h.cards()[0], first);
    h.tap('Calendar'); h.tap('Security');
    assert.equal(h.get('input').value, 'report 0');
    assert.equal(h.cards().length, 0);
    h.get('Picker').onChange('FR'); h.render({ data: brief('FR') });
    assert.match(h.counts.path, /country=FR$/);
    assert.equal(h.get('input').value, '');
    assert.equal(h.cards().length, 1);
    assert.match(text(h.cards()[0]), /FR report 1/);
  } finally { h.dispose(); }
});

test('Unavailable updates stop claiming to check and recover on the retry control', () => {
  const h = fixture(null);
  try {
    assert.doesNotMatch(h.allText(), /Checking current sources/);
    const retry = h.get('button', 'Try again').onClick;
    retry(); retry();
    h.render({ loading: true, error: false });
    assert.equal(h.counts.retries, 1);
    assert.match(h.allText(), /Checking current sources/);
    h.render({ loading: false, error: true });
    assert.equal(h.doc.activeElement, h.get('button', 'Try again').ref.current);
    assert.equal(h.doc.activeElement.position, 'nearest');
  } finally { h.dispose(); }
});

test('Retrying partial news returns to headlines without taking focus back from the user', () => {
  for (const moved of [false, true]) {
    const h = fixture(brief('TR', 'unavailable'));
    try {
      h.tap('Reload news');
      h.render({ loading: true, data: null });
      const other = {};
      if (moved) h.doc.activeElement = other;
      h.render({ loading: false, data: brief() });
      if (moved) assert.equal(h.doc.activeElement, other);
      else {
        assert.equal(h.doc.activeElement, h.get('h2', 'Recent news').ref.current);
        assert.equal(h.doc.activeElement.position, 'start');
      }
    } finally { h.dispose(); }
  }
});
