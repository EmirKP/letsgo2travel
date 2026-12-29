import { useEffect, useMemo, useState } from 'react';
import type { TravelNowResult } from '../types';
import { getTravelNow } from './api';
import { dayPocket } from './dayPocket';
import { dayAdvice, destinationDate, weatherClock, type WalkContext } from './journeyAdvice';
import { useI18n } from './i18n';

type Weather=TravelNowResult['weather'];
type Reading={id:string; at:number; value:Weather|null};
const cache=new Map<string,Reading>();
const pending=new Map<string,Promise<Reading>>();

// Share one coarse city reading between the guide and the edit sheet. Never
// send the GPS sample, user's prompt, budget or itinerary in this request.
export function useJourneyAdvice(context:WalkContext) {
  const {locale}=useI18n();
  const {journey,day,ownerId,tripId,completedIds,nextId,active,startedAt,scheduleLegs,deferredStopIds}=context;
  const latitude=+journey.center.latitude.toFixed(1);
  const longitude=+journey.center.longitude.toFixed(1);
  const id=JSON.stringify([latitude,longitude,locale]);
  const [reading,setReading]=useState(()=>cache.get(id));
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    let disposed=false;
    const update=async()=>{
      if(document.hidden)return;
      const current=Date.now();
      setNow(current);
      const hit=cache.get(id);
      if(hit&&current>=hit.at&&current-hit.at<(hit.value?15:2)*60000){
        setReading(hit);return;
      }
      const op=pending.get(id)??getTravelNow({latitude,longitude,locale,interest:'culture',budget:'flexible'})
        .then(({data})=>weatherClock(data.weather,Date.now())?data.weather:null)
        .catch(()=>null)
        .then(value=>{
          const record={id,value,at:Date.now()};
          if(cache.size>=8)cache.delete(cache.keys().next().value!);
          cache.set(id,record);pending.delete(id);
          return record;
        });
      pending.set(id,op);
      const fresh=await op;
      if(!disposed){setNow(Date.now());setReading(fresh);}
    };
    void update();
    const timer=window.setInterval(update,60000);
    document.addEventListener('visibilitychange',update);
    return ()=>{disposed=true;window.clearInterval(timer);document.removeEventListener('visibilitychange',update);};
  },[id,latitude,longitude,locale]);
  return useMemo(()=>{
    const local=reading?.id===id?weatherClock(reading.value,now):undefined;
    const weather=local?reading?.value:reading?.id===id?null:undefined;
    const input={journey,day,completedIds,nextId,active,startedAt,scheduleLegs,deferredStopIds};
    const today=local&&(!journey.startDate||destinationDate(input)===local.date);
    const scope=JSON.stringify([tripId?'trip':'walk',tripId||journey.id]);
    const pocket=today&&active?dayPocket(ownerId,scope,local.date):undefined;
    const low=!!pocket&&pocket.spent>=pocket.limit*.8;
    return {weather,local,now,advice:dayAdvice(input,weather,now,low)};
  },[journey,day,ownerId,tripId,completedIds,nextId,active,startedAt,scheduleLegs,deferredStopIds,reading,id,now]);
}
