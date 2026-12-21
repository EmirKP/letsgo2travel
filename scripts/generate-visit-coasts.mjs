// Higher resolution Natural Earth coastlines from the pinned world-atlas.
// Only the two domestic coastal areas with observed false negatives use these.
import { readFileSync, writeFileSync } from 'node:fs';
import { feature } from 'topojson-client';
const topo = JSON.parse(readFileSync('node_modules/world-atlas/countries-10m.json', 'utf8'));
const countries = feature(topo, topo.objects.countries).features;
const regions = {};
for (const [code, id] of [['TR', '792'], ['AE', '784']]) {
  const entry = countries.find(f => f.id === id);
  if (entry?.geometry.type !== 'MultiPolygon') throw new Error('Missing coastline for ' + code);
  regions[code] = entry.geometry;
}
writeFileSync('mobile/src/data/visitCoasts.json', JSON.stringify(regions,
  (_, v) => typeof v === 'number' ? Math.round(v*100000)/100000 : v) + '\n');
