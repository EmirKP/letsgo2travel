import type { JourneyStop, MapJourney } from './mapJourney';
import type { WalkingRoute } from './mapJourneyClient';

// Reuse only the duration of an already computed walking leg, in memory.
// Never request the phone's location, geometry or directions from Home.
type Leg={from:string;to:string;minutes:number;expires:number};
let scope:string|null|undefined;
let planId='';
const legs=new Map<string,Leg>();
export function rememberWalk(owner:string|null|undefined,journey:MapJourney,stops:JourneyStop[],route:WalkingRoute){
  if(scope!==owner||journey.id!==planId){legs.clear();scope=owner;planId=journey.id;}
  const expires=Date.parse(route.fetchedAt)+15*60_000;
  for(const [i,leg] of route.legs.entries()){
    const from=stops[i],to=stops[i+1];
    if(!from||!to||!(leg.durationSeconds>0)||!Number.isFinite(expires))continue;
    if(legs.size>=280)legs.delete(legs.keys().next().value!);
    legs.set(to.id,{from:from.place.id,to:to.place.id,minutes:Math.ceil(leg.durationSeconds/60),expires});
  }
}
export function minutesFromPrevious(owner:string|null|undefined,journeyId:string,from:JourneyStop,to:JourneyStop,now:number){
  const leg=legs.get(to.id);
  if(scope===owner&&journeyId===planId&&leg&&leg.from===from.place.id&&leg.to===to.place.id&&leg.expires>now&&leg.expires<=now+16*60_000)return leg.minutes;
}
