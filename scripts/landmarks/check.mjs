// Offline integrity checks, independent of platform, tiles, or map permissions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => JSON.parse(readFileSync(new URL('../../mobile/src/data/' + name, import.meta.url), 'utf8'));
const sites = read('journeyLandmarks.json');
const codes = new Set(read('iso3166.json').map(row => row.alpha2));
const byId = new Map();
const sources = new Set();
const points = new Set();
const countries = new Set();

for (const site of sites) {
  const { id, latitude, longitude, rank, cc } = site;
  assert.match(id, /^[a-z][a-z0-9]*$/);
  assert(!byId.has(id), 'Duplicate landmark ' + id);
  const source = site.source ?? id.toUpperCase();
  assert.match(source, /^Q[1-9]\d*$/);
  assert(!sources.has(source), 'Repeated Wikidata entity ' + source);
  assert(codes.has(cc), 'Invalid country or territory for ' + id);
  assert(Number.isInteger(rank) && rank >= 1 && rank <= 5, 'Invalid rank for ' + id);
  assert(Number.isFinite(latitude) && Math.abs(latitude) <= 85.051129, id);
  assert(Number.isFinite(longitude) && Math.abs(longitude) <= 180, id);
  assert(latitude !== 0 || longitude !== 0, 'Null island ' + id);
  const point = latitude + ',' + longitude;
  assert(!points.has(point), 'Duplicated geographic point ' + id);
  for (const locale of ['en', 'tr', 'sq', 'ro']) {
    const label = site[locale];
    if (label == null && locale !== 'en' && rank !== 1) continue;
    assert(typeof label === 'string' && label.trim() === label && label.length > 0, id + ' ' + locale);
    assert(!/[\p{Cc}\uFFFD<>]/u.test(label), 'Unexpected character in ' + id);
  }
  byId.set(id, site);
  sources.add(source);
  points.add(point);
  countries.add(cc);
}

// Catch coordinate swaps and accidental use of the surrounding district as the point.
for (const [id, source, lat, lon] of [
  ['sultanahmet', 'Q80541', 41.005385, 28.976825],
  ['topkapi', 'Q170495', 41.011951, 28.983604],
  ['ayasofya', 'Q12506', 41.008333, 28.98],
  ['galata', 'Q91274', 41.025632, 28.974153],
  ['kizkulesi', 'Q848397', 41.021111, 29.004167],
  ['dolmabahce', 'Q274141', 41.039444, 29.001667],
  ['suleymaniye', 'Q178643', 41.016111, 28.963889],
]) {
  const site = byId.get(id);
  assert.equal(site?.source, source);
  assert.equal(site.cc, 'TR');
  assert.equal(site.rank, 1);
  const dy = site.latitude - lat;
  const dx = (site.longitude - lon) * Math.cos(lat * Math.PI / 180);
  assert(Math.hypot(dy, dx) * 111320 < 30, id + ' moved off site');
}

assert(countries.size >= 200, 'Unexpected loss of coverage');
assert(sites.length >= 3500, 'Unexpectedly small landmark catalogue');
console.log(JSON.stringify({
  sites: sites.length,
  countriesAndTerritories: countries.size,
  turkey: sites.filter(site => site.cc === 'TR').length,
  priority: sites.filter(site => site.rank === 1).length,
}));
