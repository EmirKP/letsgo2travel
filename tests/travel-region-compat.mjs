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
const screens = {
  PassportScreen: 'screens/PassportScreen',
  CountryNewsScreen: 'screens/CountryNewsScreen',
  InflationCalculator: 'components/CostCalculators',
  VerificationForm: 'components/VerificationForm',
};
const rows = [{code: 'TR', name: 'Türkiye'}, {code: 'XK', name: 'Kosova'}, {code: 'IT', name: 'İtalya'}];

function fixture(DisplayNames) {
  const h = host();
  const jsx = (type, props, key) => ({type, props, key});
  let locale = 'tr';
  const countryName = (alpha3, fallback) => appRegionName(alpha2FromAlpha3(alpha3), locale, fallback);
  const load = modules({
    react: {...h.react, useDeferredValue: value => value, lazy: () => 'PassportWorldMap', Suspense: 'Suspense'},
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    '../lib/i18n': {useI18n: () => ({locale, countryName, copy: (tr,en) => locale === 'tr' ? tr : en})},
    '../hooks/usePassportPreference': {usePassportPreference: () => ({country: 'TR', type: 'ordinary', setPreference: assert.fail})},
    '../lib/activeTripContext': {useActiveTripContext: () => null},
    '../hooks/useCurrentTime': {useCurrentTime: () => Date.parse('2026-12-17T01:00:00Z')},
    '../lib/countryIntelligence': {useAdvisories: () => [], useCountryData: () => ({data: null, loading: false, retry: assert.fail})},
    '../components/CountryPicker': {CountryPicker: 'CountryPicker'}, './CountryPicker': {CountryPicker: 'CountryPicker'},
    '../components/CountryFlag': {CountryFlag: 'CountryFlag'}, '../components/PageHero': {PageHero: 'PageHero'},
    '../components/Icon': {Icon: 'Icon'}, './Icon': {Icon: 'Icon'}, '../components/Sheet': {Sheet: 'Sheet'},
    '../components/CountryAdvisory': {CountryAdvisory: 'CountryAdvisory', CountryRiskBadge: 'CountryRiskBadge', AdvisoryCard: 'AdvisoryCard'},
    '../lib/native': {openExternal: assert.fail}, '../lib/config': {config: {}},
    '../lib/api': {requestJson: url => {
      assert.equal(url, '/api/travel-verifications/countries');
      return Promise.resolve({data: rows});
    }},
  }, {Intl: Object.create(Intl, {DisplayNames: {value: DisplayNames}}), fetch: assert.fail});
  const {alpha2FromAlpha3} = load('mobile/src/data/countryIso.ts');
  const {appRegionName} = load('mobile/src/lib/localeFormatting.ts');

  async function open(screen) {
    const component = load('mobile/src/' + screens[screen] + '.tsx')[screen];
    const render = () => h.render(() => component({onOpenCountryNews: assert.fail, onSubmitted: assert.fail, onNotice: assert.fail}));
    const initial = render();
    if (screen === 'PassportScreen') {
      const compact = nodes(initial).find(n => n.props.className === 'passport-compact-context');
      assert.match(text(compact), /Türkiye/);
      nodes(compact).find(n => n.type === 'button').props.onClick();
    }
    if (screen === 'VerificationForm') await new Promise(resolve => setImmediate(resolve));
    return language => {
      locale = language;
      const picker = nodes(render()).find(n => n.type === 'CountryPicker');
      assert.ok(picker && !picker.props.disabled, screen + ' has an enabled country picker');
      return picker.props;
    };
  }
  return {open, load, dispose: h.dispose};
}

for (const screen of Object.keys(screens)) {
  test(screen + ' keeps usable country labels when DisplayNames is unavailable', async t => {
    const f = fixture(undefined);
    t.after(f.dispose);
    const picker = await f.open(screen);
    const {options} = picker('tr');
    assert.equal(options.find(row => row.code === 'TR')?.name, 'Türkiye');
    assert.ok(options.every(row => row.name && row.code));
    assert.equal(picker('sq').options.find(row => row.code === 'TR')?.name, 'Turqi');
    if (screen === 'InflationCalculator') {
      assert.equal(options.find(row => row.code === 'TR').meta, 'TRY');
      assert.equal(options.length, Object.keys(f.load('lib/country-intelligence/currencies.ts').COST_CURRENCIES).length);
    }
    if (screen === 'VerificationForm') {
      picker('tr').onChange('XK');
      assert.equal(picker('en').value, 'XK');
      assert.equal(picker('en').options.find(row => row.code === 'XK').name, 'Kosovo');
      assert.equal(picker('sq').options.find(row => row.code === 'XK').name, 'Kosova');
    }
  });
}

test('Passport issuers reuse translated destinations and their order across four locales', async t => {
  let calls = 0;
  const f = fixture(class extends Intl.DisplayNames {
    of(code) { calls++; return super.of(code); }
  });
  t.after(f.dispose);
  const picker = await f.open('PassportScreen');
  const countries = f.load('mobile/src/data/countries.ts').COUNTRY_LIST;
  const issuers = Object.keys(f.load('lib/country-intelligence/passports.ts').PASSPORTS);
  const localized = {tr: 'Türkiye', en: new Intl.DisplayNames('en', {type:'region'}).of('TR'), ro: 'Turcia', sq: 'Turqi'};
  for (const [locale,label] of Object.entries(localized)) {
    const {options} = picker(locale);
    assert.equal(options.find(row => row.code === 'TR').name, label);
    assert.deepEqual(Array.from(options, row => row.code).sort(), issuers.slice().sort());
    assert.ok(options.every(({name}, i) => i === 0 || options[i-1].name.localeCompare(name, locale) <= 0));
    assert.equal(picker(locale).options, options);
    assert.ok(calls <= (locale === 'sq' ? 0 : countries.length), locale + ': ' + calls + ' region lookups for ' + countries.length + ' destinations');
    calls = 0;
  }
});
