// Natural Earth public-domain boundaries, from the already pinned world-atlas.
// Run when updating world-atlas; lazy-loaded and processed on-device only.
import { readFileSync, writeFileSync } from 'node:fs';
import { geoBounds } from 'd3-geo';
import { feature } from 'topojson-client';
const topology = JSON.parse(readFileSync('node_modules/world-atlas/countries-50m.json','utf8'));
const iso = JSON.parse(readFileSync('mobile/src/data/iso3166.json','utf8'));
const countries = feature(topology,topology.objects.countries).features.flatMap(f => {
 const code=iso.find(r=>Number(r.numeric)===Number(f.id))?.alpha2 || (f.properties.name==='Kosovo'?'XK':'');
 return code ? [{type:'Feature',properties:{code},geometry:f.geometry}] : [];
});
const geometry = JSON.stringify(countries,(_,value)=>typeof value==='number'?Math.round(value*10000)/10000:value);
// Compute the index from the exact rounded geometry shipped to the device.
// Preserve feature order, including separate islands with the same code.
const bounds = JSON.parse(geometry).map(f => ({code:f.properties.code, bounds:geoBounds(f)}));
writeFileSync('mobile/src/data/locationCountries.json',geometry);
writeFileSync('mobile/src/data/locationBounds.json',JSON.stringify(bounds));
