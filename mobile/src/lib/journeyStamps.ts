import { readJourneyProgress } from './journeyProgress';
import type { MapJourney } from './mapJourney';
import { TRAVEL_CENTRES } from './travelAreas';

export type CityStamp = { key:string; city:string; date:string };
const stampEvent='l2t:city-stamp';
const ownerKey=(owner?:string|null)=>'l2t:city-stamps:v1:'+encodeURIComponent(owner || 'guest');
const normalize=(name:string)=>name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').trim().replace(/\s+/g,' ');

// Resolve common localized aliases near the same city. Never store stop names,
// addresses, device positions, provider geometry or journey identifiers.
export function stampKey(journey:MapJourney){
  const center=journey.center;
  const nearby=TRAVEL_CENTRES.find(item=>Math.hypot(item.latitude-center.latitude,
    (item.longitude-center.longitude)*Math.cos(center.latitude*Math.PI/180))<.09);
  return normalize(nearby?.name ?? journey.city);
}
function decode(raw:string|null):CityStamp[] {
  if(!raw)return [];
  const data:unknown=JSON.parse(raw);
  if(!Array.isArray(data)||data.some(s=>typeof s?.city!=='string'||!s.city.trim()||s.city.length>160
    ||typeof s.key!=='string'||!s.key||s.key.length>500||typeof s.date!=='string'
    ||!/^\d{4}-\d{2}-\d{2}$/.test(s.date)||!Number.isFinite(Date.parse(s.date))))throw Error('Invalid stamps');
  return data;
}
export function readJourneyStamps(ownerId?:string|null):CityStamp[] {
  try{return decode(localStorage.getItem(ownerKey(ownerId)));}catch{return [];}
}
export function subscribeStamps(ownerId:string|null|undefined,listener:()=>void){
  const receive=(e:StorageEvent)=>{if(!e.key||e.key===ownerKey(ownerId))listener();};
  window.addEventListener('storage',receive);
  window.addEventListener(stampEvent,listener);
  return ()=>{window.removeEventListener('storage',receive);window.removeEventListener(stampEvent,listener);};
}
export function recordJourneyStamp(journey:MapJourney,day:number,ownerId?:string|null):void {
  try{
    const progress=readJourneyProgress(ownerId,journey,day);
    if(!progress.startedAt||!progress.stopIds.length||progress.completedStopIds.length!==progress.stopIds.length)return;
    const storageKey=ownerKey(ownerId);
    const current=decode(localStorage.getItem(storageKey));
    const key=stampKey(journey);
    if(!key||current.some(stamp=>stamp.key===key))return;
    const at=new Date(progress.updatedAt);
    const date=new Date(at.getTime()-at.getTimezoneOffset()*60000).toISOString().substring(0,10);
    localStorage.setItem(storageKey,JSON.stringify([{key,city:journey.city.trim(),date},...current]));
    window.dispatchEvent(new Event(stampEvent));
  }catch{ /* A storage failure must not prevent finishing or replace prior data. */ }
}
