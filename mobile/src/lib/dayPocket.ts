import { isCalendarDate } from './dates';

type Pocket={currency:string;limit:number;spent:number};
type RecordDay=Pocket & {scope:string;date:string};
const key=(id?:string|null)=>'l2t:day-pocket:v1:'+encodeURIComponent(id||'guest');
const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<100000000000;
function validPocket(row:Pocket){
  return row&&typeof row.currency==='string'&&/^[A-Z]{3}$/.test(row.currency)&&valid(row.limit)&&row.limit>0&&valid(row.spent);
}
function read(owner?:string|null):RecordDay[]{
  const saved=localStorage.getItem(key(owner));
  if(saved===null)return [];
  const rows=JSON.parse(saved);
  if(!Array.isArray(rows)||rows.length>24||rows.some(r=>!validPocket(r)||typeof r.scope!=='string'||!isCalendarDate(r.date)))throw Error('invalid-pocket');
  return rows;
}
export function dayPocket(owner:string|null|undefined,scope:string,date:string){
  try{return read(owner).find(row=>row.scope===scope&&row.date===date);}
  catch{return null;}
}
export function subscribeDayPocket(owner:string|null|undefined,notify:()=>void){
  const target=key(owner);
  const refresh=(event:StorageEvent)=>{if(event.key===null||event.key===target)notify();};
  window.addEventListener('storage',refresh);
  return ()=>window.removeEventListener('storage',refresh);
}
export function samePocket(previous:Pocket|null|undefined,current:Pocket|undefined){
  return previous===current||!!(previous&&current&&previous.currency===current.currency
    &&previous.limit===current.limit&&previous.spent===current.spent);
}
// Only explicitly entered daily totals. No bank, flight or live location data.
export function saveDayPocket(owner:string|null|undefined,scope:string,date:string,amounts?:Pocket,
  expected?:{previous:Pocket|null|undefined}){
  try{
    if(!scope||!isCalendarDate(date)||amounts&&!validPocket(amounts))return false;
    // Compare the open editor with the same snapshot that we are about to
    // update. Changes to other trips or days must not invalidate this draft.
    const stored=read(owner);
    const matches=(row:RecordDay)=>row.scope===scope&&row.date===date;
    if(expected&&!samePocket(expected.previous,stored.find(matches)))return false;
    const rows=stored.filter(row=>!matches(row));
    if(amounts)rows.unshift({scope,date,currency:amounts.currency,limit:amounts.limit,spent:amounts.spent});
    localStorage.setItem(key(owner),JSON.stringify(rows.slice(0,24)));
    return true;
  }catch{return false;}
}
