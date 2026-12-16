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
const { createAppSearch, searchApp } = require('../mobile/src/lib/globalSearch.ts');
const { loadLocaleMessages } = require('../mobile/src/lib/locale.ts');
const { createAppDateFormatter, formatAppDate } = require('../mobile/src/lib/localeFormatting.ts');

const trip = (id, city) => ({
  id, userId: 'fixture', destinationCity: city, destinationCode: 'TR', destinationCountry: 'Türkiye',
  startDate: '2026-12-14', endDate: '2026-12-18',
});

test('Typing and switching filters do not re-read records or reconstruct date formatters', () => {
  searchApp('tr', 'tr'); // Count only work associated with the private list.
  const dates = Intl.DateTimeFormat;
  let constructions = 0, reads = 0;
  Intl.DateTimeFormat = new Proxy(dates, {
    construct(target, args) { constructions++; return Reflect.construct(target, args); },
  });
  try {
    const trips = Array.from({ length: 96 }, (_, index) => ({
      ...trip(String(index), ''), get destinationCity() { reads++; return 'İstanbul ' + index; },
    }));
    const lookup = createAppSearch('tr', [], trips);
    assert.equal(lookup('   ').results.length, 0);
    assert.equal(reads, 0);
    const first = lookup('i', 'saved-trip');
    assert.equal(first.results.length, 20);
    assert.equal(reads, trips.length);
    const setup = constructions;
    assert.equal(setup, 1, 'a single date formatter serves both dates of all trips');
    for (const key of ['İs', 'ıst', 'Ista', 'İstanbul', 'istanbul 2026', '14 Ara']) {
      assert.equal(lookup(key, 'saved-trip').results.length, 20);
      assert.equal(lookup(key).results.filter(row => row.kind === 'saved-trip').length, 6);
    }
    assert.equal(reads, trips.length);
    assert.equal(constructions, setup);
  } finally { Intl.DateTimeFormat = dates; }
});

test('An independently prepared snapshot with reused ids cannot see earlier private results', () => {
  const trips = [trip('same', 'FixtureAlpha')];
  const routes = [{ id: 'same', plan: { routes: [{ name: 'RouteAlpha' }] } }];
  const previous = createAppSearch('tr', routes, trips);
  assert.equal(previous('FixtureAlpha').results[0].tripId, 'same');
  assert.equal(previous('RouteAlpha').results[0].routeId, 'same');
  trips[0] = trip('same', 'FixtureBeta');
  routes[0] = { id: 'same', plan: { routes: [{ name: 'RouteBeta' }] } };
  const current = createAppSearch('tr', routes, trips);
  assert.equal(current('FixtureAlpha').results.length, 0);
  assert.equal(current('RouteAlpha').results.length, 0);
  assert.equal(current('FixtureBeta', 'country').otherCategoryMatches, true);
  assert.equal(current('RouteBeta', 'saved-route').results[0].title, 'RouteBeta');
  assert.equal(searchApp('FixtureBeta', 'tr').length, 0);
});

for (const locale of ['tr', 'en', 'sq', 'ro']) {
  test(locale + ': exact, prefix, substring and metadata matches keep their precedence', async () => {
    await loadLocaleMessages(locale);
    const rows = ['X Örnek', 'Örnek 1', 'Örnek', 'Aradığım yer'].map((name, index) => ({
      id: String(index), plan: { summary: 'Örnek metin', routes: [{ name }] },
    }));
    const lookup = createAppSearch(locale, rows, [trip('one', 'İstanbul')]);
    assert.deepEqual(lookup('ornek', 'saved-route').results.map(r => r.routeId), ['2', '1', '0', '3']);
    for (const query of ['istanbul', 'ISTANBUL', 'İstanbul', 'ıstanbul']) {
      assert.equal(lookup(query, 'saved-trip').results[0].tripId, 'one');
    }
    assert.ok(lookup('turkiye', 'country').results.some(result => result.countryCode === 'TUR'));
    assert.ok(lookup('shqiperi', 'country').results.some(result => result.countryCode === 'ALB'));
    const options = { day: 'numeric', month: 'short', year: 'numeric' };
    const date = new Date('2026-12-14T12:00:00');
    assert.equal(createAppDateFormatter(locale, options)(date), formatAppDate(date, locale, options));
  });
}
