import { distanceKm, validJourneyPhoto } from '../../../lib/travel-assistant/places';
import guides from '../data/journeyGuides.json';
import catalogue from '../data/journeyLandmarks.json';
import { isCalendarDate, localIsoDate } from './dates';
import type { MapJourney, JourneyPlace } from './mapJourney';
import { readStoredJourneyProgress, type JourneyProgress } from './journeyProgress';
import { readJourneyStamps, stampKey, type CityStamp } from './journeyStamps';
import { readSafetyTrips, travelRecap, type SafetyTrip } from './journeyTools';
import { readJournal } from './travelJournal';

export type MemoryPhoto = { url:string; source:string; terms:string; credit:string; license:string };
export type MemoryStop = { key:string; city:string; cityKey:string; name:string; date:string; image?:MemoryPhoto };
export type MemoryWalk = { journeyId:string; day:number; date:string; city:string; cityKey:string };
export type YearStats = { year:number; days:number; trips:number; entries:number; stamps:number; stops:number; finished?:number };
export type MemoryYear = {
  stats: YearStats; stops:MemoryStop[]; stamps:CityStamp[];
  walks:MemoryWalk[];
  trips:Array<{id:string;city:string;days:number}>;
};
export type StorySource = {kind:'year';stats:YearStats}|{kind:'world';codes:string[]};

const normal=(value:string)=>value.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
type Entry={id:string; latitude:number; longitude:number; en:string; tr?:string; sq?:string; ro?:string};
const sites=(catalogue as Entry[]).flatMap(site=>{
  const guide=guides[site.id as keyof typeof guides];
  if(!guide?.image)return [];
  const names=[site.en,site.tr,site.sq,site.ro,...Object.values(guide.titles)].filter(Boolean).map(x=>normal(x!));
  return [{site,names,image:guide.image}];
});

// Use only an attributed photo of the actual saved stop. A matching title and
// location are both required to supplement a missing image from the catalogue.
export function memoryPhoto(place:JourneyPlace):MemoryPhoto|undefined {
  if(place.imageUrl && validJourneyPhoto(place))return {
    url:place.imageUrl,source:place.imageSourceUrl!,terms:place.imageLicenseUrl!,
    credit:place.imageAttribution!,license:place.imageLicenseLabel!,
  };
  const key=normal(place.name);
  return sites.find(({site,names})=>key && names.includes(key) && distanceKm(site,place)<.35)?.image;
}

// One route across days and calendar years. Restrict the snapshot to the
// progress owner and matching stop identities, not a city or photo name.
export function journeyAlbum(journey:MapJourney, ownerId:string|null|undefined, progress:JourneyProgress[],
  throughDay:number, withPhoto:(place:JourneyPlace)=>JourneyPlace=place=>place, now=Date.now()) {
  const visited=new Map<number,Set<string>>();
  for(const entry of progress){
    if(entry.ownerId!==(ownerId||'guest')||entry.journeyId!==journey.id||entry.day>throughDay
      || !entry.startedAt||!(Date.parse(entry.startedAt)<=now))continue;
    visited.set(entry.day,new Set(entry.completedStopIds));
  }
  return journey.stops.filter(stop=>visited.get(stop.day)?.has(stop.id))
    .sort((a,b)=>a.day-b.day||a.order-b.order)
    .map(stop=>({id:stop.id,day:stop.day,name:stop.place.name,image:memoryPhoto(withPhoto(stop.place))}));
}

type Snapshot = {
  journeys:MapJourney[]; progress:JourneyProgress[]; stamps:CityStamp[];
  journalDates:string[]; trips:SafetyTrip[]; ownerId?:string|null;
};

// Country checkmarks have no visit date. They belong only on the all-time
// map. Annual totals come from the same trip calendar as Tools.
export function memoryYears(data:Snapshot,today=localIsoDate()):MemoryYear[] {
  const byId=new Map(data.journeys.map(j=>[j.id,j]));
  const eligible=(date:string)=>isCalendarDate(date)&&date<=today;
  const stops:MemoryStop[]=[];
  const walks=new Map<string,MemoryWalk>();
  const finished=new Map<string,string>();
  const seen=new Set<string>();
  for(const entry of data.progress){
    if(entry.ownerId!==(data.ownerId||'guest')||!entry.startedAt||!entry.completedStopIds.length)continue;
    const journey=byId.get(entry.journeyId);
    if(!journey)continue;
    const date=localIsoDate(0,new Date(entry.startedAt));
    if(!eligible(date))continue;
    const done=new Set(entry.completedStopIds);
    const cityKey=journey.center?stampKey(journey):normal(journey.city);
    const dayStops=journey.stops.filter(stop=>stop.day===entry.day).sort((a,b)=>a.order-b.order);
    // Reopen a day only if the complete, ordered list still matches the
    // saved plan. Do not store route coordinates or a device trail here.
    if(dayStops.length&&entry.stopIds?.length===dayStops.length&&dayStops.every((s,i)=>s.id===entry.stopIds[i]&&done.has(s.id))){
      walks.set(JSON.stringify([journey.id,entry.day]),{journeyId:journey.id,day:entry.day,date,city:journey.city,cityKey});
      if(entry.day===journey.dayCount&&entry.tripFinishedAt&&Date.parse(entry.tripFinishedAt)>=Date.parse(entry.startedAt)){
        const end=localIsoDate(0,new Date(entry.tripFinishedAt));
        if(eligible(end))finished.set(journey.id,end);
      }
    }
    for(const stop of journey.stops){
      if(stop.day!==entry.day||!done.has(stop.id))continue;
      const key=JSON.stringify([journey.id,entry.day,stop.id]);
      if(seen.has(key))continue;
      seen.add(key);
      stops.push({key,date,city:journey.city,cityKey,name:stop.place.name,image:memoryPhoto(stop.place)});
    }
  }
  stops.sort((a,b)=>b.date.localeCompare(a.date));
  const journal=data.journalDates.filter(eligible),stamps=data.stamps.filter(s=>eligible(s.date));
  const years=new Set<number>();
  for(const date of [...stops.map(s=>s.date),...journal,...stamps.map(s=>s.date),...finished.values()])years.add(Number(date.slice(0,4)));
  for(const trip of data.trips){
    if(!eligible(trip.startDate)||!isCalendarDate(trip.endDate)||trip.startDate>trip.endDate||
       !['active','completed'].includes(trip.status))continue;
    const last=Math.min(Number(today.slice(0,4)),Number(trip.endDate.slice(0,4)));
    // Cap expansion of malformed local records with unrealistic spans.
    for(let year=last;year>=Number(trip.startDate.slice(0,4))&&year>last-100;year--)years.add(year);
  }
  return [...years].sort((a,b)=>b-a).map(year=>{
    const inYear=(date:string)=>Number(date.slice(0,4))===year;
    const recap=travelRecap(data.trips,year,today);
    const completed=[...finished.values()].filter(inYear).length;
    const yearStops=stops.filter(s=>inYear(s.date)),yearStamps=stamps.filter(s=>inYear(s.date));
    return {stats:{year,days:recap.days,trips:recap.trips.length,entries:journal.filter(inYear).length,
        stamps:yearStamps.length,stops:yearStops.length,...(completed?{finished:completed}:{})},
      walks:[...walks.values()].filter(s=>inYear(s.date)).sort((a,b)=>b.date.localeCompare(a.date)),
      stops:yearStops,stamps:yearStamps,
      trips:recap.trips.map(t=>({id:t.id,
        city:[t.destinationCity,t.destinationCountry,t.destinationCode].find(v=>typeof v==='string'&&v.trim())||'',
        days:recap.daysForTrip(t)}))};
  });
}

export function readMemories(ownerId:string|null|undefined,journeys:MapJourney[]){
  let partial=false,progress:JourneyProgress[]=[],journalDates:string[]=[];
  try{progress=readStoredJourneyProgress(ownerId);}catch{partial=true;}
  try{journalDates=readJournal(ownerId).entries.map(entry=>entry.entryDate);}catch{partial=true;}
  const years=memoryYears({ownerId,journeys,progress,journalDates,trips:readSafetyTrips(ownerId),stamps:readJourneyStamps(ownerId)});
  return {years,partial};
}
