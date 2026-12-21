import { alpha2FromAlpha3 } from '../data/countryIso';
import { isCalendarDate, localIsoDate } from './dates';
import { pastVisitsKey } from './guestPassportKeys';

// Deliberately separate from earned stamps, proof submissions and shared trips.
export type PastVisit = { code:string; city:string; date:string };
type Owner = string | null | undefined;
function valid(row:PastVisit){
  return typeof row?.code==='string' && /^[A-Z]{3}$/.test(row.code) && !!alpha2FromAlpha3(row.code)
    && typeof row.city==='string' && row.city.length<=80 && /\p{L}/u.test(row.city)
    && typeof row.date==='string' && isCalendarDate(row.date);
}
export function readPastVisits(owner:Owner):PastVisit[]|null {
  try {
    const raw=localStorage.getItem(pastVisitsKey(owner));
    if(raw===null)return [];
    const rows=JSON.parse(raw);
    if(!Array.isArray(rows)||!rows.every(valid))return null;
    return rows.map(({code,city,date})=>({code,city,date}));
  } catch {return null}
}
export function updatePastVisit(owner:Owner, input:PastVisit, remove=false) {
  const row={code:input.code,city:input.city.trim().replace(/\s+/g,' '),date:input.date};
  if(!valid(row)||(!remove&&row.date>localIsoDate()))return 'invalid';
  const current=readPastVisits(owner);
  if(!current)return 'failed';
  const matches=(other:PastVisit)=>other.code===row.code && other.date===row.date &&
    other.city.localeCompare(row.city,'en',{sensitivity:'base'})===0;
  if(!remove&&current.some(matches))return 'duplicate';
  const next=remove ? current.filter(other=>!matches(other)) : [row,...current].sort((a,b)=>b.date.localeCompare(a.date));
  try {
    localStorage.setItem(pastVisitsKey(owner), JSON.stringify(next));
    window.dispatchEvent(new Event('l2t:storage-change'));
    return 'saved';
  } catch {return 'failed'}
}
