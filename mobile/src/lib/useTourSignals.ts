import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { distanceKm } from '../../../lib/travel-assistant/places';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import { hapticSuccess } from './native';
import { isIOSNative,plugin } from './capacitor';
import { DATE_LOCALES, type AppLocale } from './locale';
import { landmarkStories } from './landmarkStories';
import { nearbyLandmarks, type JourneyLandmark } from '../components/journeyLandmarks';
import { awayFromPath,routeSignal,type RouteSignal } from './tourNavigation';
import type { JourneyMapRoute } from '../components/journeyMapTypes';
import type { JourneyStop } from './mapJourney';

export function useTourVoice(locale:AppLocale,available:boolean){
  const [speaking,setSpeaking]=useState(false),[failed,setFailed]=useState(false);
  const tick=useRef(0);
  const speakingRef=useRef(false);
  const cancel=useCallback(()=>{
    tick.current++;
    if(speakingRef.current){
      if(isIOSNative())void plugin('JourneyVoice')?.stop?.().catch(()=>{});
      else window.speechSynthesis?.cancel();
    }
    speakingRef.current=false;setSpeaking(false);setFailed(false);
  },[]);
  const speak=useCallback(async(text:string)=>{
    if(!available||document.hidden||!text)return;
    cancel();
    const ticket=tick.current;
    const finish=(fail=false)=>{
      if(ticket!==tick.current)return;
      setFailed(fail);setSpeaking(false);speakingRef.current=false;
    };
    try{
      const voice=isIOSNative()?plugin('JourneyVoice'):undefined;
      setSpeaking(true);speakingRef.current=true;
      if(voice?.speak){
        const result=await voice.speak({text:text.slice(0,1200),locale}) as {started?:boolean};
        finish(!result?.started);
      }else{
        const line=new SpeechSynthesisUtterance(text.slice(0,1200));
        line.lang=DATE_LOCALES[locale];line.rate=.95;
        line.onend=()=>finish();line.onerror=()=>finish(true);
        window.speechSynthesis.speak(line);
      }
    }catch{finish(true);}
  },[available,cancel,locale]);
  useEffect(()=>{
    const hide=()=>{if(document.hidden)cancel();};
    document.addEventListener('visibilitychange',hide);
    return ()=>{document.removeEventListener('visibilitychange',hide);cancel();};
  },[available,locale,cancel]);
  return {speak,cancel,speaking,failed};
}
export function landmarkText(landmark:JourneyLandmark,locale:AppLocale){
  return [landmark.name,landmarkStories[landmark.id]?.[locale]].filter(Boolean).join('. ');
}

type SignalProps={
  scope:string; day:number; target?:JourneyStop; center:Coordinates; routes?:JourneyMapRoute[];
  location?:Coordinates;accuracy?:number;locale:AppLocale; announce:boolean;
  speak:(text:string)=>void; speaking:boolean; enabled:boolean;
};
export function useTourSignals({scope,day,target,center,routes,location,accuracy,locale,announce,speak,speaking,enabled}:SignalProps){
  const sites=useMemo(()=>nearbyLandmarks(center,locale).filter(x=>x.model),[center,locale]);
  const notified=useRef(new Set<string>());
  const heard=useRef(new Set<string>());
  const lastFix=useRef<Coordinates>(undefined);
  const [signal,setSignal]=useState<RouteSignal>();
  const [story,setStory]=useState<JourneyLandmark>();
  const targetKey=scope+':'+target?.id;
  const precise=enabled && location && accuracy!=null && accuracy<=45;
  useEffect(()=>{
    if(!precise||!target||!location){setSignal(undefined);lastFix.current=undefined;return;}
    const meters=distanceKm(location,target.place)*1000;
    const away=awayFromPath(location,routes?.filter(path=>path.day===day)||[]);
    const duplicate=location===lastFix.current;
    lastFix.current=location;
    setSignal(last=>duplicate&&last?.target===targetKey&&away?last:routeSignal(last,targetKey,meters,away));
    if(meters<=55&&!notified.current.has(targetKey)){
      notified.current.add(targetKey);
      void hapticSuccess();
    }
  },[location,target,day,routes,targetKey,precise]);
  useEffect(()=>{
    if(!announce||!precise||!location||!target){setStory(undefined);return;}
    if(speaking)return;
    const nearest=sites.map(site=>({site,d:distanceKm(location,site)})).filter(({d})=>d<=.09).sort((a,b)=>a.d-b.d)[0]?.site;
    const spokenId=scope+':'+(nearest?.id||target.id);
    if(heard.current.has(spokenId))return;
    if(nearest){
      heard.current.add(spokenId);setStory(nearest);speak(landmarkText(nearest,locale));
    }else if(distanceKm(location,target.place)<=.055){
      heard.current.add(spokenId);setStory(undefined);
      speak([target.place.name,target.place.description||target.note].filter(Boolean).join('. '));
    }
  },[target,location,precise,sites,announce,scope,speak,locale,speaking]);
  return {near:signal?.target===targetKey&&signal.near,offRoute:signal?.target===targetKey&&signal.outside>=2,
    story:story&&location&&distanceKm(story,location)<.18?story:undefined};
}
