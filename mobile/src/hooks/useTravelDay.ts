import { useEffect, useMemo, useRef, useState } from 'react';
import type { CityDestination } from '../data/cityDestinations';
import { readMapJourneys } from '../lib/mapJourneyStorage';
import { readStoredJourneyProgress, subscribeJourneyProgress } from '../lib/journeyProgress';
import type { CockpitTrip } from '../lib/supabaseData';
import { readCockpitJourney, type CockpitJourneyDetails } from '../lib/cockpitJourney';
import { getTripCollaboration } from '../lib/tripCollaboration';
import { cacheTripDetails, readOfflineTripDetails } from '../lib/offlineTrips';
import { useActiveTripContext } from '../lib/activeTripContext';
import { onAccountResume } from '../lib/accountResume';
import { destinationArtwork } from '../data/artwork';
import { currentTrip, dayBudget, departureInfo, imminentTrip, returnLeg, tomorrowPreview, travelDay, type LocalDayData } from '../lib/travelDay';

type Remote={trip:CockpitTrip;details?:CockpitJourneyDetails|null;cached?:boolean;budget?:ReturnType<typeof dayBudget>;date:string};
const empty:CockpitTrip[]=[];
// A trip-list refresh returns new objects even when the linked route hasn't
// changed. A moved or rescheduled trip must wait for its own fresh details.
function sameItinerary(a:CockpitTrip,b:CockpitTrip){
  return a.userId===b.userId&&a.id===b.id&&a.startDate===b.startDate&&a.endDate===b.endDate
    &&a.destinationCode===b.destinationCode&&a.destinationCity===b.destinationCity&&a.destinationIata===b.destinationIata;
}
function snapshot(owner?:string|null):LocalDayData{
  const routes=readMapJourneys(owner).items;
  try{return {routes,entries:readStoredJourneyProgress(owner)};}
  catch{return {routes,entries:[],unreadable:true};}
}

export function useTravelDay(catalog:CityDestination[],owner:string|null|undefined,token:string|undefined,
  rows:CockpitTrip[]=empty,refresh?:number,offline=false){
  const cities=useMemo(()=>[...catalog,
    {name:'İstanbul',code:'IST',countryCode:'TR',alpha3:'TUR',center:{latitude:41.01,longitude:28.98},photo:destinationArtwork('IST')},
  ],[catalog]);
  const preferred=useActiveTripContext(owner);
  const [now,setNow]=useState(()=>Date.now());
  const [version,change]=useState(0);
  const [resumed,resume]=useState(0);
  const [record,setRecord]=useState<Remote>();
  useEffect(()=>{
    const update=()=>{change(i=>i+1);setNow(Date.now());};
    const onReturn=()=>{update();resume(i=>i+1);};
    const stop=subscribeJourneyProgress(owner,update);
    const stopResume=onAccountResume(onReturn);
    window.addEventListener('l2t:route-change',update);
    // The visible local clock, trip boundaries and eight-hour guide expiry
    // use one timer. No location watch or polling while backgrounded.
    const timer=window.setInterval(()=>{if(!document.hidden)setNow(Date.now());},60000);
    return ()=>{window.clearInterval(timer);stopResume();stop();window.removeEventListener('l2t:route-change',update);};
  },[owner]);
  const local=useMemo(()=>snapshot(owner),[owner,version,refresh]);
  const trip=useMemo(()=>currentTrip(rows,owner,cities,now,preferred?.tripId),[rows,owner,cities,now,preferred?.tripId]);
  const current=token&&trip&&record&&sameItinerary(record.trip,trip)?record:undefined;
  const details=current?.details;
  const data=useMemo(()=>travelDay({...local,trip,owner,details,cities,now}),[local,trip,owner,details,cities,now]);
  const date=data?.local.date;
  // Reconnecting can deliver online, native resume and a refreshed trip list
  // together. Only share an in-flight read within this session and local day.
  const pending=useRef<{trip:CockpitTrip;refresh?:number;controller:AbortController}|null>(null);
  useEffect(()=>()=>{
    pending.current?.controller.abort();
    pending.current=null;
  },[owner,token,date,offline]);
  useEffect(()=>{
    const prior=pending.current;
    // Home reads the trip list first on pull-to-refresh. Compare its refresh
    // number when the new row arrives, without also fetching for the old row.
    if(prior&&trip&&prior.refresh===refresh&&prior.trip.updatedAt===trip.updatedAt&&sameItinerary(prior.trip,trip))return;
    prior?.controller.abort();
    pending.current=null;
    if(!trip||!token||!owner||!date){
      setRecord(undefined);
      return;
    }
    setRecord(previous=>previous&&sameItinerary(previous.trip,trip)?previous:undefined);
    const controller=new AbortController();
    pending.current={trip,refresh,controller};
    const {signal}=controller;
    const load=async()=>{
      let saved:CockpitJourneyDetails|null;
      const fromDisk=()=>{
        const details=readOfflineTripDetails(owner,trip.id);
        setRecord({trip,details,date,cached:true});
      };
      if(offline){
        await Promise.resolve();
        if(!signal.aborted)fromDisk();
        return;
      }
      try{
        saved=await readCockpitJourney(owner,trip.id,token,signal);
        if(!signal.aborted)cacheTripDetails(owner,trip.id,saved);
      }catch(error){
        const status=(error as {status?:number}|null)?.status;
        if(signal.aborted)return;
        if(status===401||status===403){
          setRecord({trip,details:null,date});
          return;
        }
        if(status===0||Number(status)>=500||error instanceof TypeError){fromDisk();return;}
        saved=null;
      }
      if(signal.aborted)return;
      const fallback={trip,details:saved,date,budget:dayBudget(trip,date,null,saved)};
      // Publish route edits immediately, without flashing the personal estimate
      // in place of today's group balance while the workspace is in flight.
      setRecord(previous=>previous?.budget?.kind==='group'&&previous.date===date&&sameItinerary(previous.trip,trip)
        ? {...fallback,budget:previous.budget}:fallback);
      try{
        const workspace=await getTripCollaboration(trip.id,token);
        if(!signal.aborted)setRecord({trip,details:saved,date,budget:dayBudget(trip,date,workspace,saved)});
      }catch{
        if(!signal.aborted)setRecord(fallback);
      }
    };
    void load().finally(()=>{
      if(pending.current?.controller===controller)pending.current=null;
    });
  },[trip,owner,token,date,resumed,offline]);
  const upcoming=useMemo(()=>!data?imminentTrip(rows,owner,cities,local.routes,local.entries,now):undefined,[data,rows,owner,cities,local,now]);
  const view=data||upcoming;
  if(!view)return null;
  const departure=!view.started?departureInfo(view.trip,now):undefined;
  const flight=data?.trip?returnLeg(data.trip,rows,now):undefined;
  const returning=flight&&flight.minutes<=24*60?departureInfo(rows.find(row=>row.id===flight.id),now):undefined;
  return {...view,now,upcoming:upcoming?.until,departure,returning,cached:!!current?.cached,
    tomorrow:data?tomorrowPreview(data):undefined,
    budget:!offline&&data?.trip&&current&&current.date===date?current.budget:undefined,
    flight,loading:!!data?.trip&&!!token&&details===undefined,
  };
}
export type TravelDayView=NonNullable<ReturnType<typeof useTravelDay>>;
