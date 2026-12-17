import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync, existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

// Reuse the executable visa fixtures without also registering their test suites.
const setup = readFileSync('tests/17-visa-money-profile.mjs', 'utf8');
const source = setup.slice(setup.indexOf('function modules('), setup.indexOf('\ntest('));
const {modules, existingHarness} = vm.runInNewContext(source + '\n({modules, existingHarness})', {
  assert, ts, vm, path, require: createRequire(import.meta.url), existsSync, readFileSync, pathToFileURL,
  Date, Intl, URL, URLSearchParams, console, process, setTimeout, clearTimeout, setImmediate,
  TextEncoder, AbortController, Event, crypto: globalThis.crypto,
});
const {host, nodes, text} = existingHarness('tests/auth-profile-regressions.mjs', ['host','nodes','text']);
const real = modules();
const guide = real('lib/country-intelligence/passports.ts');
const countries = real('mobile/src/data/countries.ts').COUNTRY_LIST;

function openScreen(locale = 'tr', translations = {}) {
  const h = host(), calls = {classifications: 0, labels: 0}, news = [];
  const jsx = (type, props, key) => ({type, props, key});
  const countryName = (code, fallback) => { calls.labels++; return translations[code] || fallback; };
  const load = modules({
    react: {...h.react, useDeferredValue: value => value, lazy: () => 'PassportWorldMap', Suspense: 'Suspense'},
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    '../../../lib/country-intelligence/passports': {
      ...guide, passportEntry(...args) { calls.classifications++; return guide.passportEntry(...args); },
    },
    '../lib/i18n': {useI18n: () => ({locale, copy: (tr,en,sq) => locale === 'sq' ? sq || en : tr, countryName})},
    '../hooks/usePassportPreference': {usePassportPreference: () => ({country: 'TR', type: 'ordinary', setPreference: assert.fail})},
    '../lib/activeTripContext': {useActiveTripContext: () => null},
    '../hooks/useCurrentTime': {useCurrentTime: () => Date.parse('2026-10-28T12:00:00Z')},
    '../lib/countryIntelligence': {useAdvisories: () => []},
    '../components/CountryPicker': {CountryPicker: 'CountryPicker'},
    '../components/CountryFlag': {CountryFlag: 'CountryFlag'},
    '../components/Icon': {Icon: 'Icon'}, '../components/Sheet': {Sheet: 'Sheet'},
    '../components/CountryAdvisory': {CountryAdvisory: 'CountryAdvisory', CountryRiskBadge: 'CountryRiskBadge'},
    '../lib/native': {openExternal: assert.fail},
  });
  const {PassportScreen} = load('mobile/src/screens/PassportScreen.tsx');
  const render = () => h.render(() => PassportScreen({onOpenCountryNews: code => news.push(code)}));
  const find = predicate => nodes(render()).find(predicate);
  const byClass = name => find(n => n.props.className?.split(' ').includes(name));
  const query = value => find(n => n.props.id === 'passport-country-search').props.onChange({target:{value}});
  render();
  return {find, byClass, query, render, calls, news, dispose:h.dispose};
}

test('Passport uses the same classifications for the list, detail and map until the date changes', () => {
  const p = openScreen();
  try {
    assert.equal(p.calls.classifications, countries.length);
    p.query('Karadağ');
    assert.match(text(p.byClass('country-row')), /Vizesiz/);
    const focused = [];
    p.byClass('country-row').props.onClick({currentTarget:{focus: option => focused.push(option.preventScroll)}});
    assert.deepEqual(focused,[true]);
    assert.match(text(p.byClass('detail-status')), /Vizesiz/);
    p.find(n => n.type === 'Sheet').props.onClose();
    assert.equal(p.find(n => n.type === 'PassportWorldMap'), undefined);
    const disclosure = p.byClass('passport-map-disclosure');
    disclosure.props.onToggle({currentTarget:{open:true}});
    const map = p.find(n => n.type === 'PassportWorldMap');
    assert.equal(map.props.statusFor('MNE'),'free');
    assert.equal(map.props.isHighlighted('MNE'),true);
    assert.equal(map.props.isHighlighted('FRA'),false);
    assert.equal(p.calls.classifications, countries.length);
    p.find(n => n.type === 'input' && n.props.type === 'date').props.onChange({target:{value:'2026-11-01'}});
    assert.equal(p.find(n => n.type === 'PassportWorldMap').props.statusFor('MNE'),'required');
    assert.match(text(p.byClass('country-row')), /Vize gerekli/);
    assert.equal(p.calls.classifications, 2 * countries.length);
  } finally {p.dispose();}
});

test('A pasted country and a Turkish plain keyboard agree with travel advice, even behind a filter', () => {
  const p = openScreen();
  try {
    const before = {...p.calls};
    p.query('  sirbistan  ');
    assert.match(text(p.byClass('country-row')), /Sırbistan/);
    const filter = nodes(p.byClass('passport-filters')).find(n => n.type === 'button' && text(n) === 'Vize gerekli');
    filter.props.onClick();
    assert.equal(p.byClass('country-row'), undefined);
    p.byClass('passport-advice-link').props.onClick();
    assert.deepEqual(p.news, ['RS']);
    assert.equal(p.calls.classifications,before.classifications);
    assert.equal(p.calls.labels,before.labels);
  } finally {p.dispose();}
});

test('More countries sends focus to the first added destination without reclassifying or restarting the list', () => {
  const p = openScreen();
  try {
    const before = {...p.calls};
    const actions = [];
    const firstNew = {focus: o => actions.push(o.preventScroll), scrollIntoView: o => actions.push(o.block)};
    const list = p.byClass('country-list');
    const count = nodes(list).filter(n => n.props.className === 'country-row').length;
    assert.equal(count,40);
    list.props.ref.current = {children:{[count]:firstNew}};
    p.byClass('country-load-more').props.onClick();
    assert.equal(nodes(p.byClass('country-list')).filter(n => n.props.className === 'country-row').length,80);
    assert.deepEqual(actions,[true,'nearest']);
    assert.deepEqual(p.calls,before);
  } finally {p.dispose();}
});

test('The original spelling of Francë takes priority over plain-keyboard aliases for Franceze', () => {
  const p = openScreen('sq', {FRA:'Francë', GUF:'Guajana Franceze'});
  try {
    p.query(' Francë ');
    assert.equal(text(p.byClass('country-results-summary')).startsWith('1 shtet'), true);
    assert.match(text(p.byClass('country-row')), /FRA/);
    p.byClass('passport-advice-link').props.onClick();
    assert.deepEqual(p.news,['FR']);
  } finally {p.dispose();}
});

test('A search submission moves focus to the first result but composition and empty results do not', () => {
  const p = openScreen();
  try {
    p.query('Fransa');
    const actions = [];
    const first = {focus: o => actions.push(o.preventScroll), scrollIntoView: o => actions.push(o.block)};
    p.byClass('country-list').props.ref.current = {querySelector: () => first};
    const submit = isComposing => p.find(n => n.props.id === 'passport-country-search').props.onKeyDown({
      key:'Enter', nativeEvent:{isComposing}, preventDefault(){actions.push('handled');},
    });
    submit(true);
    assert.deepEqual(actions,[]);
    submit(false);
    assert.deepEqual(actions,['handled', true, 'nearest']);
    actions.length = 0;
    p.query('zzzzzzzzz');
    submit(false);
    assert.deepEqual(actions,[]);
    assert.deepEqual(p.news,[]);
  } finally {p.dispose();}
});
