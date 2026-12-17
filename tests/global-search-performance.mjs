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
