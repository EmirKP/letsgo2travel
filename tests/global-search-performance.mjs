import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
require('ts-node').register({
  transpileOnly: true, moduleTypes: { '**': 'cjs' },
  compilerOptions: { module: 'CommonJS', moduleResolution: 'node', esModuleInterop: true, resolveJsonModule: true },
});
for (const ext of ['.webp', '.png', '.jpg', '.svg']) {
  require.extensions[ext] = (mod, file) => { mod.exports = file; };
}
const { createAppSearch } = require('../mobile/src/lib/globalSearch.ts');
const { loadLocaleMessages } = require('../mobile/src/lib/locale.ts');
const formatting = require('../mobile/src/lib/localeFormatting.ts');
const { routeByDestinationCode } = require('../mobile/src/data/routes.ts');
const { cityDirectory } = require('../mobile/src/data/cityDestinations.ts');

test('Returning to an earlier language picks up city aliases from the newly loaded Romanian pack', async () => {
  const early = createAppSearch('tr');
  assert.equal(early('istanbul', 'city').results[0].title, 'İstanbul');
  await loadLocaleMessages('ro');
  assert.ok(createAppSearch('ro')('istanbul turcia', 'city').results.some(row => row.id === 'city:IST'));
  const back = createAppSearch('tr');
  for (const [query, code] of [
    ['istanbul turcia', 'IST'], ['kapadokya turcia', 'NAV'], ['azerbaidjan', 'GYD'],
    ['statele unite', 'JFK'], ['grecia', 'JTR'],
  ]) {
    assert.ok(back(query, 'city').results.some(row => row.id === 'city:' + code), query);
    assert.equal(back(query, 'saved-route').otherCategoryMatches, true);
  }
  assert.equal(back('istanbul turcia', 'city').results[0].title, 'İstanbul');
});

test('Language switches reuse public region names without mixing titles or account records', async () => {
  await loadLocaleMessages('sq');
  const original = formatting.appRegionName;
  let reads = 0;
  formatting.appRegionName = (...args) => { reads++; return original(...args); };
  try {
    const routes = [{ id: 'same', plan: { routes: [{ name: 'PrivateExample' }] } }];
    assert.equal(createAppSearch('en', routes)('privateexample').results[0].routeId, 'same');
    const setup = reads;
    for (const locale of ['sq', 'ro', 'tr', 'en']) {
      const lookup = createAppSearch(locale);
      assert.equal(lookup('privateexample').results.length, 0);
      const germany = lookup('Almanya', 'country').results.find(row => row.countryCode === 'DEU');
      assert.equal(germany.title, original('DE', locale));
    }
    assert.equal(reads, setup, 'country names already exist in all four languages');
  } finally { formatting.appRegionName = original; }
});

test('exact region codes rank ahead of partial matches, and route-only cities open through Explore', async () => {
  for (const locale of ['tr','en','sq','ro']) {
    await loadLocaleMessages(locale);
    const lookup = createAppSearch(locale);
    for (const [query, code] of [['TR','TUR'],['de','DEU'],['RO','ROU'],['FRA','FRA']]) {
      assert.equal(lookup(query, 'country').results[0]?.countryCode, code, locale + ' ' + query);
    }
    for (const code of ['DXB','BKK']) {
      const city = routeByDestinationCode(code,locale).cityOrRegion;
      for (const query of [city,code]) {
        const matches = lookup(query,'city').results.filter(r => r.id === 'city:' + code);
        assert.equal(matches.length, 1, locale + ' ' + query);
        assert.equal(matches[0].query, city);
        assert.equal(matches[0].destinationCode, undefined, 'no detail screen exists for this code');
      }
    }
  }
});

test('localized names find saved cities within their own country, without renaming or crossing accounts', () => {
  const trips = [
    {id:'uk',destinationCity:'London',destinationCountry:'United Kingdom',destinationCode:'GB'},
    {id:'ca',destinationCity:'London',destinationCountry:'Canada',destinationCode:'CA'},
    {id:'other',destinationCity:'London Bridge',destinationCountry:'United Kingdom',destinationCode:'GB'},
  ];
  const routes = [
    {id:'fr',plan:{routes:[{country:'France',cityOrRegion:'Paris'}]}},
    {id:'uk',plan:{routes:[{country:'United Kingdom',cityOrRegion:'London'}]}},
    {id:'ca',plan:{routes:[{country:'Canada',cityOrRegion:'London'}]}},
  ];
  const lookup = createAppSearch('tr',routes,trips);
  assert.deepEqual(lookup('Londra', 'saved-trip').results.map(row=>row.tripId), ['uk']);
  assert.deepEqual(lookup('Londra Birleşik Krallık', 'saved-route').results.map(row=>row.routeId), ['uk']);
  assert.equal(lookup('Londër','saved-trip').results[0]?.title, 'London');
  assert.equal(lookup('Parisi','saved-route').results[0]?.title,'Paris');
  assert.equal(createAppSearch('tr')('Londra','saved-trip').results.length,0);
  assert.equal(createAppSearch('tr')('Parisi','saved-route').results.length,0);
});

test('every city in the directory remains searchable in routes and trips across all four UI languages', async () => {
  const languages = ['tr','en','sq','ro'];
  for (const locale of languages) await loadLocaleMessages(locale);
  for (const source of languages) {
    const cities = cityDirectory(source);
    const routes = cities.map(c => ({id:c.code,plan:{routes:[{cityOrRegion:c.name,country:c.country,destinationCode:c.code}]}}));
    const trips = cities.map(c => ({id:c.code,destinationCity:c.name,destinationCountry:c.country,destinationCode:c.countryCode}));
    for (const target of languages) {
      const lookup = createAppSearch(target,routes,trips);
      for (const {code,name,country} of cityDirectory(target)) {
        for (const query of [name, name + ' ' + country]) {
          for (const category of ['city','saved-route','saved-trip']) {
            const matches = lookup(query,category).results;
            assert.ok(matches.some(row => (row.destinationCode ?? row.routeId ?? row.tripId) === code),
              [source,target,code,category,query].join(' '));
          }
        }
      }
    }
  }
});
