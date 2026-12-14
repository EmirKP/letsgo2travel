import { COUNTRY_LIST } from '../data/countries';
import { profileIdToAlpha3 } from '../data/countryCodes';
import type { MemoryStop, MemoryYear } from './travelMemories';

const countries=new Set(COUNTRY_LIST.map(country=>country.alpha3));

// The profile catalog includes territories and small islands which are
// too small for the overview's SVG. They still count in the collection.
export function passportSummary(visited:string[]){
  const codes=[...new Set(visited.filter(id=>typeof id==='string'&&!!id.trim())
    .map(profileIdToAlpha3).filter((code):code is string=>!!code&&countries.has(code)))];
  const total=countries.size;
  return {codes,total,ratio:total?codes.length/total:0};
}

export function cityCollections(stops:MemoryStop[]){
  const cities=new Map<string,{key:string;name:string;count:number}>();
  for(const {cityKey:key,city:name} of stops){
    const city=cities.get(key);
    if(city)city.count++;
    else cities.set(key,{key,name,count:1});
  }
  return [...cities.values()];
}

export function memoryTotals(years:MemoryYear[]){
  const cities=new Set<string>();
  let stops=0;
  for(const year of years){
    stops+=year.stops.length;
    for(const stop of year.stops)cities.add(stop.cityKey);
    for(const stamp of year.stamps)cities.add(stamp.key);
  }
  return {cities:cities.size,stops};
}

// Natural Earth I polynomial, using the scale/translation of the bundled
// 800×400 atlas in scripts/generate-world-map.mjs. Project city centres
// locally so the all-time map needs no requests and no device position.
export function cityOnAtlas({longitude,latitude}:{longitude:number;latitude:number}){
  if(!Number.isFinite(longitude)||!Number.isFinite(latitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)return;
  const lat=latitude*Math.PI/180,lon=longitude*Math.PI/180;
  const scale=142.79957222222433;
  const parallel=.8707-.131979*lat**2-.013791*lat**4+.003971*lat**10-.001529*lat**12;
  const meridian=1.007226*lat+.015085*lat**3-.044475*lat**7+.028874*lat**9-.005916*lat**11;
  return {x:400+scale*lon*parallel,y:196.88324410591795-scale*meridian};
}
