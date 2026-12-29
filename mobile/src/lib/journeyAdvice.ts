import { formatJourneyTime, journeyDayStops, openingWindows, reorderJourneyStop, scheduleJourneyDay, type JourneyStop, type MapJourney } from './mapJourney';
import { localMinute, rainTarget, remainingDay, sunsetSlot, type DayContext } from './journeyAdapt';
import type { EditIntent } from './journeyRequests';
import type { TravelNowResult } from '../types';

type Weather = TravelNowResult['weather'];
type DayClock = {date:string; minute:number};
export type WalkContext = DayContext & {
  ownerId?:string|null; tripId?:string; active?:boolean; startedAt?:string|null; deferredStopIds?:string[];
};

export function destinationDate(context: DayContext) {
  const {journey,day}=context;
  return journey.startDate ? new Date(Date.parse(journey.startDate)+(day-1)*86400000).toISOString().slice(0,10) : undefined;
}
export function weatherClock(weather: Weather | undefined | null, now:number): DayClock | undefined {
  if (!weather || !weather.timeZone || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(weather.localTime)
    || ![weather.temperature,weather.weatherCode,weather.precipitation].every(Number.isFinite)) return;
  const local=localMinute(weather.timeZone,now);
  if (!local) return;
  const age=Date.parse(local.date)+local.minute*60000-Date.parse(weather.localTime+'Z');
  if (age>=-5*60000 && age<=60*60000) return local;
}
export function raining(weather: Weather) {
  const code=weather.weatherCode;
  return weather.precipitation>0 || code>=51 && code<=77 || code>=80 && code<=86 || code>=95;
}

type Advice={
  reason:'closing'|'closed'|'rain'|'heat'|'delay'|'walk'|'lunch'|'budget'|'sunset';
  time?:string; minutes?:number; name?:string; edit?:EditIntent;
  order?:{ first:JourneyStop; second:JourneyStop; preview:MapJourney };
};

// Try a reversible reorder before suggesting new venues. Never jump over a
// reservation or change the guide's deferred queue. A forecast for later in
// the day isn't available, so make no promise about conditions at stop two.
function indoorFirst(context:WalkContext, local:DayClock, next:JourneyStop, following?:JourneyStop) {
  if(!following || context.deferredStopIds?.length || following.fixedTime || following.priority==='high'
    || context.completedIds.includes(following.place.id)
    || !['museum','cafe','restaurant'].includes(following.place.category))return;
  const preview=reorderJourneyStop(context.journey,following.id,-1);
  const ordered=journeyDayStops(preview,context.day);
  const first=ordered[next.order],second=ordered[following.order];
  const schedule=scheduleJourneyDay(preview,context.day,context.scheduleLegs);
  if(schedule.issues.some(issue=>issue==='reservation-conflict'||issue==='closed'||issue==='outside-day'))return;
  // The planned morning start can hide a delay. Replay the remaining visits
  // from now up to the next booking, allowing for known walks, waits and breaks.
  const breaks=new Map(schedule.breaks.map(rest=>[rest.afterStopId,rest.durationMinutes]));
  let earliest=local.minute;
  for(const stop of ordered.slice(first.order)){
    if(context.completedIds.includes(stop.place.id))continue;
    const timing=schedule.stops[stop.order];
    earliest+=timing.travelMinutes??0;
    if(stop.fixedTime){
      if(earliest>timing.startMinutes)return;
      break;
    }
    const windows=openingWindows(stop.place.hours,local.date);
    if(windows){
      const available=windows.find(([open,close])=>Math.max(open,earliest)+stop.durationMinutes<=close);
      if(!available || (stop===first&&available[0]>earliest))return;
      earliest=Math.max(earliest,available[0]);
    }
    earliest+=stop.durationMinutes;
    if(earliest>1440)return;
    earliest+=breaks.get(stop.id)??0;
  }
  return {first,second,preview};
}

// The first qualifying hint wins. Do not infer a visitor's time zone from the
// handset or use a first-day forecast to advise on a different local date.
export function dayAdvice(context:WalkContext, weather:Weather|null|undefined, now:number, lowBudget:boolean):Advice|undefined {
  const {journey,day,active,startedAt,scheduleLegs,completedIds}=context;
  const {next,flexible,stops}=remainingDay(context);
  if(!next)return;
  const planned=destinationDate(context);
  const local=weatherClock(weather,now);
  if(local&&planned&&planned!==local.date)return;
  const editable=flexible.includes(next);
  const name=next.place.name;
  const scheduled=scheduleJourneyDay(journey,day,scheduleLegs).stops;
  const scheduledNext=scheduled[next.order];
  if(active&&local&&weather){
    const windows=openingWindows(next.place.hours,local.date);
    const open=windows?.find(([start,end])=>start<=local.minute&&local.minute<end);
    if(windows&&windows.every(([,end])=>end<=local.minute)){
      return {reason:'closed',name,edit:editable?{mode:'swap',target:next}:undefined};
    }
    if(open&&open[1]<1440&&open[1]-local.minute<=Math.max(45,Math.min(90,next.durationMinutes))){
      return {reason:'closing',time:formatJourneyTime(open[1]),name,edit:editable?{mode:'swap',target:next}:undefined};
    }
    if(editable&&rainTarget(next)&&(raining(weather)||weather.temperature>=32)){
      return {reason:raining(weather)?'rain':'heat',name,edit:{mode:'rain',target:next},
        order:indoorFirst(context,local,next,stops[next.order+1])};
    }
    const ordered=stops.slice(0,next.order).every(stop=>completedIds.includes(stop.place.id))
      &&stops.slice(next.order+1).every(stop=>!completedIds.includes(stop.place.id));
    // For a flexible undated walk, compare elapsed time against the planned
    // timeline. Without known walking times a delay cannot be inferred.
    const start=startedAt?localMinute(weather.timeZone,Date.parse(startedAt)):null;
    const offset=!planned&&!journey.firstDayStartTime&&start?.date===local.date
      ? start.minute-scheduled[0].startMinutes:0;
    if(ordered&&scheduledNext.timing==='confirmed'&&(planned||start?.date===local.date)){
      const delay=local.minute-(scheduledNext.startMinutes+(next.fixedTime?0:offset));
      const available=flexible.reduce((sum,s)=>sum+Math.max(0,s.durationMinutes-10),0);
      if(delay>=15&&available>=5){
        return {reason:'delay',minutes:delay,edit:{mode:'short',minutes:Math.min(delay,available,240)}};
      }
    }
  }
  if(active&&local&&lowBudget&&editable&&next.place.free!==true){
    return {reason:'budget',name,edit:{mode:'free',target:next,freeOnly:true}};
  }
  if(active&&local&&weather&&!raining(weather)){
    const sunset=sunsetSlot(context,weather.timeZone,now);
    if(sunset&&sunset.start-local.minute<=75&&!stops.some(s=>s.fixedTime===formatJourneyTime(sunset.start))){
      return {reason:'sunset',time:formatJourneyTime(sunset.sunset),edit:{mode:'sunset'}};
    }
  }
  const isFood=(s:JourneyStop)=>s.place.group==='food'||['restaurant','cafe','bakery','sweets'].includes(s.place.category);
  const before=stops[next.order-1];
  if(!isFood(next)&&(!before||!isFood(before))&&!next.fixedTime){
    if(active&&local&&local.minute>=720&&local.minute<840&&!stops.some(s=>s.place.category==='restaurant')){
      return {reason:'lunch',edit:{mode:'break',minutes:45,preferred:'restaurant'}};
    }
    const walk=scheduledNext.travelMinutes;
    if(active&&before&&completedIds.includes(before.place.id)&&walk&&walk>=30){
      return {reason:'walk',minutes:walk,edit:{mode:'break',minutes:20,preferred:'cafe'}};
    }
  }
  if(editable&&next.place.free===false&&journey.planning?.preferences.budget==='economical'){
    return {reason:'budget',name,edit:{mode:'free',target:next,freeOnly:true}};
  }
}

// An explicit admission flag and a known opening window are independent.
// A missing hours field never counts as proof that a place is open.
export function canVisit(context:WalkContext, preview:MapJourney, stop:JourneyStop, local?:DayClock) {
  const date=destinationDate(context);
  const windows=openingWindows(stop.place.hours,date??local?.date??null);
  if(!windows)return true;
  const today=local&&(!date||local.date===date);
  const scheduled=scheduleJourneyDay(preview,context.day,context.scheduleLegs).stops[stop.order];
  const immediate=context.active&&today&&!stop.fixedTime&&stop.order===remainingDay(context).next?.order;
  const arrival=immediate?local.minute:today?Math.max(local.minute,scheduled.startMinutes):scheduled.startMinutes;
  return windows.some(([open,close])=>arrival>=open&&arrival+stop.durationMinutes<=close);
}

export function planDelta(context:DayContext, preview:MapJourney) {
  const before=journeyDayStops(context.journey,context.day);
  const after=journeyDayStops(preview,context.day);
  const minutes=(items:JourneyStop[])=>items.reduce((n,s)=>n+s.durationMinutes,0);
  return {before:minutes(before),after:minutes(after),count:after.length};
}
