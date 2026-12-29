import { airportTimeZone } from '../../../lib/airport-time-zones';
import { zonedParts } from '../../../lib/zoned-time';
import { distanceKm } from '../../../lib/travel-assistant/places';
import type { CityDestination } from '../data/cityDestinations';
import type { CockpitTrip } from './supabaseData';
import type { CockpitJourneyDetails } from './cockpitJourney';
import type { TripCollaborationWorkspace } from './tripCollaboration';
import { normalizeSearchText } from './searchText';
import { minutesFromPrevious } from './homeWalking';
import { journeyDayStops, type MapJourney } from './mapJourney';
import { journeyProgressIsActive, nextJourneyStopId, reconcileJourneyProgress, type JourneyProgress } from './journeyProgress';
import { budgetTripContext } from './budgetTripContext';

export type DayCity=Pick<CityDestination,'code'|'photo'|'name'|'heroPhoto'|'alpha3'|'countryCode'|'center'>;
const daysBetween=(first:string,last:string)=>Math.round((Date.parse(last)-Date.parse(first))/86400000);
const atDay=(date:string,index:number)=>new Date(Date.parse(date)+index*86400000).toISOString().slice(0,10);

export function tripClock(now:number,zone?:string){
  if(zone)try{return zonedParts(now,zone);}catch{ /* fall back to the device calendar */ }
  const d=new Date(now);
  const pad=(n:number)=>String(n).padStart(2,'0');
  return {date:[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-'),time:pad(d.getHours())+':'+pad(d.getMinutes())};
}

export function visitInTrip(entry:JourneyProgress,startDate?:string,zone?:string){
  // Backgrounded or offline devices may never run the eight-hour expiry timer.
  const end=entry.endedAt ?? entry.expiresAt;
  return !startDate||!end||tripClock(Date.parse(end),zone).date>=startDate;
}

function catalogForTrip(cities:DayCity[],trip:CockpitTrip){
  const name=normalizeSearchText(trip.destinationCity||'');
  const inCountry=cities.filter(c=>[c.countryCode,c.alpha3].includes(trip.destinationCode));
  return inCountry.find(c=>normalizeSearchText(c.name)===name)||inCountry.find(c=>c.code===trip.destinationIata);
}
function catalogForRoute(cities:DayCity[],route:MapJourney){
  let match:DayCity|undefined, radius=25;
  for(const c of cities){
    if(Math.abs(c.center.latitude-route.center.latitude)>.25)continue;
    const km=distanceKm(route.center,c.center);
    if(km<radius){match=c;radius=km;}
  }
  return match;
}

export function currentTrip(trips: CockpitTrip[],owner:string|null|undefined,cities:DayCity[],now:number,preferred?:string){
  if(!owner)return;
  const device=tripClock(now).date;
  const candidates=trips.filter(t=>t.userId===owner&&(t.status==='active'||t.status==='upcoming')
    &&daysBetween(t.startDate,device)>=-1&&daysBetween(device,t.endDate)>=-1)
    .filter(t=>{
      const zone=airportTimeZone(t.destinationIata||catalogForTrip(cities,t)?.code||'');
      const {date}=tripClock(now,zone);
      return t.startDate<=date&&date<=t.endDate;
    });
  if(candidates.length<=1)return candidates[0];
  // On the final day a newly starting return flight must not displace its trip before takeoff.
  const returns=new Set(candidates.filter(t=>t.startDate<t.endDate).map(t=>returnLeg(t,candidates,now)?.id));
  return candidates.sort((a,b)=>Number(b.id===preferred)-Number(a.id===preferred)
    ||Number(returns.has(a.id))-Number(returns.has(b.id))
    ||Number(b.status==='active')-Number(a.status==='active')||b.startDate.localeCompare(a.startDate))[0];
}

// An end date alone does not imply a return flight. Require a unique, future,
// reverse leg on the last day, with a departure time in its origin's zone.
export function returnLeg(trip:CockpitTrip,rows:CockpitTrip[],now:number){
  const zone=airportTimeZone(trip.destinationIata||'');
  if(!zone||!trip.originIata||trip.originIata===trip.destinationIata)return;
  const matches=rows.filter(t=>t.id!==trip.id&&t.userId===trip.userId&&t.startDate===trip.endDate
    &&(t.status==='active'||t.status==='upcoming')&&t.originIata===trip.destinationIata&&t.destinationIata===trip.originIata
    &&t.flightNumber&&t.departureAt&&Date.parse(t.departureAt)>now&&tripClock(Date.parse(t.departureAt),zone).date===trip.endDate);
  if(matches.length===1){
    const departure=Date.parse(matches[0].departureAt!);
    return {id:matches[0].id,time:tripClock(departure,zone).time.slice(0,5),minutes:Math.ceil((departure-now)/60000)};
  }
}

export type LocalDayData={routes:MapJourney[];entries:JourneyProgress[];unreadable?:boolean};
type DayInput=LocalDayData & {now:number;owner?:string|null;cities:DayCity[];trip?:CockpitTrip;details?:CockpitJourneyDetails|null;readWalk?:typeof minutesFromPrevious};
export function travelDay({now,owner,cities,trip,details,routes,entries,unreadable,readWalk=minutesFromPrevious}:DayInput){
  const mine=entries.filter(e=>e.ownerId===(owner||'guest')&&e.startedAt&&Date.parse(e.startedAt)<=now)
    .sort((a,b)=>Number(journeyProgressIsActive(b,now))-Number(journeyProgressIsActive(a,now))||b.updatedAt.localeCompare(a.updatedAt));
  const base=trip?.userId===owner&&owner?trip:undefined;
  const linked=base&&details?.tripId===base.id&&details.ownerId===owner?details.route:undefined;
  const attached=linked?.route.mapJourney;
  const tripPhoto=base&&catalogForTrip(cities,base);
  const tripZone=airportTimeZone(base?.destinationIata||tripPhoto?.code||'');
  const tripDate=tripClock(now,tripZone).date;
  const validTrip=base&&tripDate>=base.startDate&&tripDate<=base.endDate?base:undefined;
  const projection=(plan:MapJourney,entry?:JourneyProgress,attachedTo?:CockpitTrip)=>{
    const city=catalogForRoute(cities,plan);
    const zone=(attachedTo&&tripZone)||airportTimeZone(city?.code||'');
    // A saved route can be used again on a later date. Keep the earlier
    // visit in history without applying its checkmarks to a new trip.
    const belongs=(e:JourneyProgress)=>e.journeyId===plan.id&&visitInTrip(e,attachedTo?.startDate,zone);
    if(entry&&!belongs(entry))return;
    const finished=mine.find(e=>e.day===plan.dayCount&&e.tripFinishedAt&&belongs(e));
    if(finished){
      const final=journeyDayStops(plan,plan.dayCount);
      if(final.length===finished.stopIds.length&&final.every(stop=>finished.completedStopIds.includes(stop.id)))return;
    }
    const local=tripClock(now,zone);
    // The linked trip can be rescheduled without rewriting its route snapshot.
    const start=attachedTo?.startDate??plan.startDate;
    const planned=start?daysBetween(start,local.date)+1:0;
    const index=entry?.day??planned;
    if(index<1||index>plan.dayCount)return;
    const stops=journeyDayStops(plan,index);
    if(!stops.length)return;
    const prior=entry||mine.find(x=>x.day===index&&belongs(x));
    const progress=prior&&reconcileJourneyProgress(prior,stops.map(s=>s.id),now);
    const complete=progress?.completedStopIds.length??0;
    const active=!!progress&&journeyProgressIsActive(progress,now);
    const done=complete===stops.length;
    const next=unreadable?undefined:progress?stops.find(s=>s.id===nextJourneyStopId(progress)):stops[0];
    const previous=next&&stops[next.order-1];
    const walk=next&&previous&&progress?.completedStopIds.includes(previous.id)
      ? readWalk(owner,plan.id,previous,next,now):undefined;
    const end=attachedTo?.endDate||(start&&planned===index?atDay(start,plan.dayCount-1):undefined);
    const finalStart=done&&index===plan.dayCount&&!unreadable?progress?.startedAt:undefined;
    return {plan,city:city||(attachedTo?tripPhoto:undefined),name:plan.city,zone,local,trip:attachedTo,finalStart,
      day:index,total:plan.dayCount,stops,complete,active,done,next,end,walk,
      started:!!progress?.startedAt,unreadable:!!unreadable,
      intent:{journeyId:plan.id,day:index,...(attachedTo?{tripId:attachedTo.id}:{})}};
  };
  // The actual foreground guide always wins, including an undated walk.
  for(const e of mine){
    const local=routes.find(r=>r.id===e.journeyId);
    const matches=(plan:MapJourney)=>{
      const stops=journeyDayStops(plan,e.day);
      return stops.length===e.stopIds.length&&stops.every((stop,i)=>stop.id===e.stopIds[i]);
    };
    // A local plan can share an ID with its independently edited trip copy.
    const tied=validTrip&&attached?.id===e.journeyId&&(!local||matches(attached)||!matches(local));
    const plan=tied?attached:local;
    if(!plan)continue;
    const result=projection(plan,e,tied?validTrip:undefined);
    if(!result)continue;
    if(result.active)return result;
    const sameDay=tripClock(Date.parse(e.updatedAt),result.zone).date===result.local.date;
    const start=result.trip?.startDate??plan.startDate;
    if(sameDay&&(!validTrip||tied)&&(!start||atDay(start,e.day-1)===result.local.date))return result;
  }
  if(validTrip){
    const result=attached&&projection(attached,undefined,validTrip);
    if(result)return result;
    return {plan:undefined,trip:validTrip,finalStart:undefined,city:tripPhoto,name:validTrip.destinationCity||validTrip.destinationCountry,
      zone:tripZone,local:tripClock(now,tripZone),day:daysBetween(validTrip.startDate,tripDate)+1,
      total:daysBetween(validTrip.startDate,validTrip.endDate)+1,stops:[],complete:0,active:false,done:false,next:undefined,
      started:false,unreadable:false,intent:undefined,end:validTrip.endDate,walk:undefined};
  }
  for(const plan of routes.filter(r=>r.startDate).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))){
    const result=projection(plan);
    if(result)return result;
  }
}
export type TravelDayData=NonNullable<ReturnType<typeof travelDay>>;

let priceFormatter:Intl.NumberFormat|undefined;
function displayedCents(amount:number){
  // Use the same two-decimal rounding as the saved itinerary. Scaling a
  // binary float before rounding can change which side of half a cent it is on.
  priceFormatter??=new Intl.NumberFormat('en-US',{numberingSystem:'latn',useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:2});
  return Number(priceFormatter.formatToParts(amount).filter(part=>part.type==='integer'||part.type==='fraction').map(part=>part.value).join(''));
}

export function dayBudget(trip:CockpitTrip,day:string,workspace?:TripCollaborationWorkspace|null,details?:CockpitJourneyDetails|null){
  const days=daysBetween(trip.startDate,trip.endDate)+1;
  const index=daysBetween(trip.startDate,day);
  if(!(days>0)||!Number.isInteger(index)||index<0||index>=days||atDay(trip.startDate,index)!==day)return;
  // Divide the rounded trip price once. Give one remaining cent to each
  // earlier day, following the same convention as shared trip expenses.
  const share=(amount:number)=>{
    const total=displayedCents(amount);
    return Math.floor(total/days)+Number(index<total%days);
  };
  const target=workspace?.budget;
  if(workspace&&target&&workspace.trip.id===trip.id&&workspace.members.some(m=>m.userId===trip.userId)
    &&Number.isFinite(target.targetAmount)&&target.targetAmount>0&&/^[A-Z]{3}$/.test(target.currency)){
    const today=workspace.expenses.filter(e=>e.spentAt.slice(0,10)===day);
    if(today.some(e=>e.currency!==target.currency||!Number.isFinite(e.amount)||e.amount<0))return;
    const spent=today.reduce((sum,e)=>sum+Math.round(e.amount*100),0);
    return {kind:'group' as const,currency:target.currency,limit:share(target.targetAmount),spent};
  }
  const b=details?.budget;
  // The legacy display total covers only the base city. The saved comparison
  // includes the actual night split and extras in the same display currency.
  const original=b&&!b.comparison&&b.displayTotal===null&&b.exchangeRate===null&&b.sourceCurrency==='GBP';
  const amount=b?.comparison ? b.comparison.amount : original ? b.estimate.total : b?.displayTotal;
  if(b&&details.ownerId===trip.userId&&details.tripId===trip.id&&(!b.ownerId||b.ownerId===trip.userId)&&amount!=null&&Number.isFinite(amount)&&amount>0
    &&(!b.comparison||b.comparison.currency===b.displayCurrency)&&!budgetTripContext(b,trip).differs){
    return {kind:'estimate' as const,currency:original?b.sourceCurrency:b.displayCurrency,limit:share(amount),spent:0};
  }
}

export function readAmount(input:string){
  const digits=input.trim().replace(',','.');
  if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(digits))return;
  return Math.round(Number(digits)*100);
}

/** Manual trip times only. Provider-only details stay on the flight screen. */
function manualFlight(trip:CockpitTrip|undefined){
  if(!trip||trip.flightLookupManaged||!trip.departureAt||!trip.originIata||!trip.destinationIata
    ||trip.originIata===trip.destinationIata||!['upcoming','active'].includes(trip.status))return;
  const at=Date.parse(trip.departureAt),zone=airportTimeZone(trip.originIata);
  if(!zone||!Number.isFinite(at))return;
  const takeoff=tripClock(at,zone);
  if(takeoff.date!==trip.startDate)return;
  return {at,zone,local:takeoff,origin:trip.originIata,destination:trip.destinationIata};
}

export function departureInfo(trip:CockpitTrip|undefined,now:number){
  const flight=manualFlight(trip);
  if(!flight||flight.at<=now)return;
  return {...flight,minutes:Math.ceil((flight.at-now)/60000)};
}

export function leaveForAirport(flight:NonNullable<ReturnType<typeof departureInfo>>,ride:number,buffer:number,now:number){
  if(!Number.isInteger(ride)||!Number.isInteger(buffer)||ride<0||buffer<0||ride>720||buffer>720||ride+buffer<1)return;
  const at=flight.at-(ride+buffer)*60000;
  return {...tripClock(at,flight.zone),minutes:Math.ceil((at-now)/60000),at};
}

type Preview=TravelDayData & {until:number};
export function imminentTrip(rows:CockpitTrip[],owner:string|null|undefined,cities:DayCity[],routes:MapJourney[],entries:JourneyProgress[],now:number){
  const all:Preview[]=[];
  const base={finalStart:undefined,complete:0,started:false,active:false,done:false,unreadable:false,walk:undefined};
  const near=(start:string)=>{const delta=daysBetween(tripClock(now).date,start);return delta>=-1&&delta<=8;};
  for(const trip of rows){
    if(!owner||trip.userId!==owner||!['upcoming','active'].includes(trip.status)||!near(trip.startDate)
      ||trip.endDate<trip.startDate||!(trip.destinationCity||trip.destinationCountry))continue;
    const city=catalogForTrip(cities,trip);
    // Never rewind an expired departure to "tomorrow" if the destination
    // is still on the previous calendar day. The trip card stays accessible.
    const flight=manualFlight(trip);
    if(flight&&flight.at<=now)continue;
    const zone=flight?.zone||airportTimeZone(trip.destinationIata||city?.code||'');
    const local=tripClock(now,zone);
    const until=daysBetween(local.date,trip.startDate);
    if(!(until>=1&&until<=7)&&!(flight&&until===0))continue;
    all.push({...base,until,plan:undefined,trip,city,local,zone,name:trip.destinationCity||trip.destinationCountry,
      day:0,total:daysBetween(trip.startDate,trip.endDate)+1,stops:[],next:undefined,intent:undefined,end:trip.endDate});
  }
  for(const plan of routes){
    if(!plan.startDate||!near(plan.startDate)||entries.some(e=>e.journeyId===plan.id&&e.ownerId===(owner||'guest')&&e.tripFinishedAt))continue;
    const city=catalogForRoute(cities,plan);
    const zone=airportTimeZone(city?.code||'');
    const local=tripClock(now,zone);
    const until=daysBetween(local.date,plan.startDate);
    if(!(until>=1&&until<=7))continue;
    const first=plan.stops.reduce((n,s)=>Math.min(n,s.day),plan.dayCount);
    const stops=journeyDayStops(plan,first);
    if(!stops.length)continue;
    all.push({...base,until,trip:undefined,plan,city,local,zone,name:plan.city,day:first,total:plan.dayCount,
      stops,next:stops[0],intent:{journeyId:plan.id,day:first},end:atDay(plan.startDate,plan.dayCount-1)});
  }
  return all.sort((a,b)=>a.until-b.until||Number(!!b.trip)-Number(!!a.trip))[0] as Preview|undefined;
}

export function tomorrowPreview(view:TravelDayData){
  if(view.trip&&view.local.date>=view.trip.endDate)return;
  if(!view.plan||!view.intent||view.day===view.total||view.unreadable||(!view.done&&parseInt(view.local.time,10)<18))return;
  const start=view.trip?.startDate||view.plan.startDate;
  if(start&&atDay(start,view.day-1)!==view.local.date)return;
  const day=view.day+1;
  const stops=journeyDayStops(view.plan,day);
  if(!stops.length)return;
  const visit=stops.reduce((total,s)=>total+s.durationMinutes,0);
  return {intent:{...view.intent,day},first:stops[0],count:stops.length,visit};
}
