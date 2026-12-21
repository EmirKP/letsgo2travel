// Run after generating airports-dataset.json and worldMapPaths.json.
// Reuse the local OurAirports / airports snapshots (see generate-airports.mjs)
// and Natural Earth projection (generate-world-map.mjs). No user data or I/O to APIs.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { geoNaturalEarth1 } from 'd3-geo';
import { feature } from 'topojson-client';
import { airportCatalogAdditions } from './airport-catalog-corrections.mjs';

const require = createRequire(import.meta.url);
const world = require('world-atlas/countries-110m.json');
const projection = geoNaturalEarth1().fitSize([800, 400], feature(world, world.objects.countries));
const catalog = require('../lib/airports-dataset.json');
const points = new Map();
const countries = new Map(catalog.map(a => [a.iata, a.countryCode]));
function add(code, country, lon, lat) {
  if (!countries.has(code) || countries.get(code) !== country || points.has(code)) return;
  if (!String(lon ?? '').trim() || !String(lat ?? '').trim()) return;
  const x = Number(lon), y = Number(lat);
  if (!(Math.abs(x) <= 180 && Math.abs(y) <= 90) || (!x && !y)) return;
  const projected = projection([x, y]);
  if (projected) points.set(code, projected.map(n => Math.round(n * 100) / 100));
}
for (const a of require('airports-json').airports) add(a.iata_code, a.iso_country, a.longitude_deg, a.latitude_deg);
for (const a of require('airports')) {
  if (a.type === 'airport' && a.status === 1) add(a.iata, a.iso, a.lon, a.lat);
}
// Chișinău's reviewed change of IATA code did not move the airport.
if (airportCatalogAdditions.some(a => a.iata === 'RMO') && points.has('KIV')) points.set('RMO', points.get('KIV'));
const data = Object.fromEntries([...points].sort(([a], [b]) => a.localeCompare(b, 'en')));
writeFileSync(new URL('../mobile/src/data/fareMapPoints.json', import.meta.url), JSON.stringify(data) + '\n');
console.log(`Mapped ${points.size} of ${catalog.length} catalog airports`);
