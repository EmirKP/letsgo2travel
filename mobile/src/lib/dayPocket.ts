import { isCalendarDate } from './dates';

type Pocket={currency:string;limit:number;spent:number};
type RecordDay=Pocket & {scope:string;date:string};
const key=(id?:string|null)=>'l2t:day-pocket:v1:'+encodeURIComponent(id||'guest');
const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<100000000000;
function validPocket(row:Pocket){
  return row&&/^[A-Z]{3}$/.test(row.currency)&&valid(row.limit)&&row.limit>0&&valid(row.spent);
}
function read(owner?:string|null):RecordDay[]{
  const saved=localStorage.getItem(key(owner));
  if(!saved)return [];
  const rows=JSON.parse(saved);
  if(!Array.isArray(rows)||rows.length>24||rows.some(r=>!validPocket(r)||typeof r.scope!=='string'||!isCalendarDate(r.date)))throw Error('invalid-pocket');
  return rows;
}
export function dayPocket(owner:string|null|undefined,scope:string,date:string){
  try{return read(owner).find(row=>row.scope===scope&&row.date===date);}
  catch{return null;}
}
// Only explicitly entered daily totals. No bank, flight or live location data.
export function saveDayPocket(owner:string|null|undefined,scope:string,date:string,amounts?:Pocket){
  try{
    if(!scope||!isCalendarDate(date)||amounts&&!validPocket(amounts))return false;
    const rows=read(owner).filter(row=>row.scope!==scope||row.date!==date);
    if(amounts)rows.unshift({scope,date,currency:amounts.currency,limit:amounts.limit,spent:amounts.spent});
    localStorage.setItem(key(owner),JSON.stringify(rows.slice(0,24)));
    return true;
  }catch{return false;}
}
