import { localIsoDate, isCalendarDate } from './dates';
import { readJournal } from './travelJournal';
import { readSafetyTrips } from './journeyTools';
import { readJourneyStamps } from './journeyStamps';
import { wondersKey as key } from './guestPassportKeys';

export const wonders = [
  ['CHN','Çin Seddi','Great Wall of China','Muri i Madh Kinez','Marele Zid Chinezesc'],
  ['JOR','Petra','Petra','Petra','Petra'],
  ['BRA','Kurtarıcı İsa','Christ the Redeemer','Krishti Shëlbues','Cristos Mântuitorul'],
  ['PER','Machu Picchu','Machu Picchu','Machu Picchu','Machu Picchu'],
  ['MEX','Chichén Itzá','Chichén Itzá','Chichén Itzá','Chichén Itzá'],
  ['ITA','Kolezyum','Colosseum','Koloseu','Colosseumul'],
  ['IND','Tac Mahal','Taj Mahal','Taxh Mahali','Taj Mahal'],
] as const;
export function readWonders(owner?:string|null):string[]{
  const items:unknown=JSON.parse(localStorage.getItem(key(owner))??'[]');
  if(!Array.isArray(items)||items.some(id=>!wonders.some(row=>row[0]===id)))throw Error('Invalid collection');
  return [...new Set<string>(items)];
}
export function markWonder(owner:string|null|undefined,id:string,visited:boolean){
  if(!wonders.some(row=>row[0]===id))throw Error('Unknown site');
  const next=readWonders(owner).filter(code=>code!==id);
  if(visited)next.push(id);
  if(next.length)localStorage.setItem(key(owner),JSON.stringify(next));
  else localStorage.removeItem(key(owner));
  return next;
}
export function weeklyGoals(owner?:string|null,now=new Date()){
  const monday=localIsoDate(-((now.getDay()+6)%7),now),today=localIsoDate(0,now);
  const during=(date:string)=>isCalendarDate(date)&&date>=monday&&date<=today;
  const city=readJourneyStamps(owner).some(stamp=>during(stamp.date));
  const journal=readJournal(owner).entries.some(entry=>during(entry.entryDate));
  return {city,journal};
}
// Compute achievements locally from dates only. Deleting entries also removes
// their contribution. Multiple entries on the same day earn one day of progress.
export function journalDays(entries:ReadonlyArray<{entryDate:string}>,today=localIsoDate()){
  const days=new Set<string>();
  let month=0;
  for(const {entryDate} of entries){
    if(!isCalendarDate(entryDate)||entryDate>today||days.has(entryDate))continue;
    days.add(entryDate);
    if(entryDate.slice(0,7)===today.slice(0,7))month++;
  }
  return {first:days.size>0,month};
}
export function journalProgress(owner?:string|null){
  return journalDays(readJournal(owner).entries);
}
export function tripCountdown(owner?:string|null,today=localIsoDate()){
  const trip=readSafetyTrips(owner).filter(row=>row.status==='upcoming'&&isCalendarDate(row.startDate)&&row.startDate>=today)
    .sort((a,b)=>a.startDate.localeCompare(b.startDate))[0];
  if(!trip)return null;
  return {destination:[trip.destinationCity,trip.destinationCountry,trip.destinationCode].find(item=>typeof item==='string'&&item.trim())||'',
    days:(Date.parse(trip.startDate)-Date.parse(today))/86400000};
}
