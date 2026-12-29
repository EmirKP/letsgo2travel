import type { MapJourney } from './mapJourney';
import { anotherJourneyDayIsActive, finishJourney, readJourneyProgress, readStoredJourneyProgress } from './journeyProgress';
import type { CockpitTrip } from './supabaseData';
import { visitInTrip } from './travelDay';

export function tripSummary(owner:string|null|undefined,plan:MapJourney,startDate?:string,zone?:string){
  const entries=readStoredJourneyProgress(owner).filter(e=>e.journeyId===plan.id&&visitInTrip(e,startDate,zone));
  const visits=plan.stops.filter(stop=>entries.some(e=>e.day===stop.day&&e.completedStopIds.includes(stop.id)));
  return {
    visits:visits.length,
    days:new Set(visits.map(s=>s.day)).size,
    stops:plan.stops.length,
    names:visits.slice(-3).map(s=>s.place.name),
  };
}

type FinishInput={
  owner?:string|null;
  plan:MapJourney;
  started:string;
  trip?:CockpitTrip;
  persist?:(trip:CockpitTrip)=>Promise<CockpitTrip>;
  inScope:()=>boolean;
};

// Finishing is an explicit action, never a consequence of rendering the last day.
export async function closeTravelPlan({owner,plan,started,trip,persist,inScope}:FinishInput){
  const progress=readJourneyProgress(owner,plan,plan.dayCount);
  if(!inScope()||!started||progress.startedAt!==started||!progress.endedAt||!progress.stopIds.length||
    progress.completedStopIds.length!==progress.stopIds.length||progress.tripFinishedAt||anotherJourneyDayIsActive(owner,plan))
    throw new Error('stale-guide');
  if(trip){
    if(!owner||trip.userId!==owner||!trip.updatedAt||!persist||!['upcoming','active'].includes(trip.status))
      throw new Error('invalid-trip');
    const updated=await persist(trip);
    if(updated.userId!==owner||updated.id!==trip.id||updated.status!=='completed'||!inScope())
      throw new Error('trip-not-confirmed');
  }
  if(!inScope())throw new Error('scope-changed');
  try{finishJourney(owner,plan,started);}
  catch(error){
    if(!trip)throw error;
    // The server already confirmed. Never submit it twice if device storage filled up.
    return {deviceSaved:false};
  }
  return {deviceSaved:true};
}
