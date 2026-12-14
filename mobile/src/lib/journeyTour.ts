import { useEffect, useRef, useState } from 'react';
import { distanceKm } from '../../../lib/travel-assistant/places';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import { getMapDirections, type MapDirections } from './travelMapClient';
import { isNativePlatform } from './capacitor';
import { usesOpenJourneyMap } from './journeyMapRequest';
import { openExternal } from './native';
import { movement } from './tourNavigation';

function reduceMotion() { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false; }

export function useTourPlayback(autoPlay:boolean, hasPath:boolean, suspended:boolean, disabled:boolean) {
  const [reduced,setReduced]=useState(reduceMotion);
  const [mapReady,setMapReady]=useState<boolean>();
  const [playing,setPlaying]=useState(()=>autoPlay && !reduced && isNativePlatform());
  const [paused,setPaused]=useState(false);
  const [progress,setProgress]=useState(0);
  const elapsed=useRef(0);
  const [visible,setVisible]=useState(()=>document.visibilityState!=='hidden');
  useEffect(()=>{
    const media=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const change=()=>setReduced(reduceMotion());
    const visibility=()=>setVisible(document.visibilityState!=='hidden');
    document.addEventListener('visibilitychange',visibility);
    media?.addEventListener?.('change',change);
    return ()=>{document.removeEventListener('visibilitychange',visibility);media?.removeEventListener?.('change',change);};
  },[]);
  const running=playing && !disabled && !reduced && mapReady!==false;
  const waiting=!mapReady || !hasPath;
  useEffect(()=>{
    if (disabled || reduced || mapReady===false) setPlaying(false);
  },[disabled,reduced,mapReady]);
  useEffect(()=>{
    if(!running||paused||suspended||!visible) return;
    // A slow tileserver or walking request must never trap a user in the player.
    if(waiting){
      const timeout=window.setTimeout(()=>setPlaying(false),8000);
      return ()=>window.clearTimeout(timeout);
    }
    let raf=0, last=performance.now();
    const tick=(now:number)=>{
      if(now-last>=48){
        elapsed.current+=Math.min(150,now-last);last=now;
        setProgress(Math.min(1,elapsed.current/10000));
        if(elapsed.current>=10400){setPlaying(false);return;}
      }
      raf=requestAnimationFrame(tick);
    };
    raf=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(raf);
  },[running,paused,suspended,visible,waiting]);
  return {running,paused,progress,reduced,visible,waiting,mapReady,setMapReady,
    pause:()=>setPaused(v=>!v), skip:()=>setPlaying(false),
    replay:()=>{elapsed.current=0;setProgress(0);setPaused(false);setPlaying(true);}};
}

// Only the foreground guide watches position, after a deliberate tap. Never write
// GPS fixes to journey storage, crash reports, analytics or the lock screen.
export function useTourLocation(active:boolean,visible:boolean,scope:string,session?:string|null) {
  const [tracking,setTracking]=useState('');
  const [fix,setFix]=useState<{scope:string;point:Coordinates;heading?:number;accuracy:number;at:number}>();
  const [distance,setDistance]=useState({scope:'',meters:0});
  const measurement=scope+':'+(session||'');
  const [failed,setFailed]=useState(false);
  const [focusKey,setFocusKey]=useState(0);
  const enabled=active && visible && tracking===scope;
  const location=enabled && fix?.scope===scope ? fix.point : undefined;
  useEffect(()=>{
    if(!enabled){
      setFix(undefined);setTracking('');if(!active)setFailed(false);
      return;
    }
    let disposed=false, first=true, watch:number|undefined,stale:number|undefined;
    let last:Parameters<typeof movement>[0],bearing:number|undefined,latest=0;
    const fail=()=>{if(!disposed){setFix(undefined);setFailed(true);setTracking('');}};
    const lost=(error:GeolocationPositionError)=>{
      // A watch can deliver POSITION_UNAVAILABLE between good fixes. Keep the
      // watch alive, but never extend the lifetime of the last real position.
      if(disposed)return;
      if(error.code===1){fail();return;}
      if(!latest||Date.now()-latest>=30000)setFailed(true);
    };
    try {
      watch=navigator.geolocation.watchPosition(({coords,timestamp})=>{
        if(disposed)return;
        const {latitude,longitude}=coords;
        if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180){fail();return;}
        const at=timestamp||Date.now(),accuracy=coords.accuracy;
        if(!Number.isFinite(accuracy)||accuracy<0||Date.now()-at>20000||at>Date.now()+5000||at<=latest)return;
        latest=at;setFailed(false);
        const sample={latitude,longitude,at,accuracy};
        const delta=movement(last,sample);
        if(delta!=='still')last=sample;
        if(delta&&delta!=='still'){
          bearing=delta.heading;
          setDistance(prev=>({scope:measurement,meters:(prev.scope===measurement?prev.meters:0)+delta.meters}));
        }
        if(coords.heading!=null && coords.heading>=0 && coords.heading<360 && (coords.speed??1)>.2)bearing=coords.heading;
        setFix({scope,point:{latitude,longitude},heading:bearing,accuracy,at});
        window.clearTimeout(stale);
        stale=window.setTimeout(()=>{if(!disposed){last=undefined;bearing=undefined;setFix(undefined);setFailed(true);}},Math.max(0,30000-(Date.now()-at)));
        if(first){first=false;setFocusKey(k=>k+1);}
      },lost,{enableHighAccuracy:true,timeout:16000,maximumAge:10000});
    } catch { fail(); }
    return ()=>{disposed=true;window.clearTimeout(stale);if(watch!==undefined)navigator.geolocation.clearWatch(watch);};
  },[enabled,scope,measurement]);
  return {enabled,location,focusKey,failed,heading:location?fix?.heading:undefined,accuracy:location?fix?.accuracy:undefined,
    walkedMeters:distance.scope===measurement?Math.round(distance.meters):0,
    toggle:()=>{setFailed(false);setTracking(enabled?'':scope);},
    recenter:()=>setFocusKey(k=>k+1)};
}

export type WalkToStop = {route:MapDirections;origin:Coordinates;target:string};
// Walk directions are requested on demand, never on each GPS fix. A static
// provider instruction must not be presented as a live turn prompt.
export function useWalkToStop(target:string, destination:Coordinates|undefined, location:Coordinates|undefined, locale:string) {
  const [walk,setWalk]=useState<WalkToStop>();
  const [status,setStatus]=useState<'idle'|'loading'|'failed'>('idle');
  const current=useRef<AbortController|null>(null);
  const hasFix=!!location;
  useEffect(()=>{
    setWalk(undefined);setStatus('idle');
    return ()=>{current.current?.abort();current.current=null;};
  },[target,locale,hasFix]);
  const open=async(external=false)=>{
    if(!destination || current.current)return;
    const {latitude,longitude}=destination;
    const query=encodeURIComponent(latitude+','+longitude);
    const controller=new AbortController();
    current.current=controller;setStatus('loading');
    try {
      if(location && usesOpenJourneyMap() && !external && distanceKm(location,destination)>=0.005){
        const route=await getMapDirections(location,{latitude,longitude},'walking',locale,controller.signal);
        if(!controller.signal.aborted)setWalk({route,target,origin:location});
      }else{
        const url=usesOpenJourneyMap()
          ? 'https://www.google.com/maps/dir/?api=1&travelmode=walking&destination='+query
          : 'https://maps.apple.com/?dirflg=w&daddr='+query;
        if(!await openExternal(url))throw new Error('directions-unavailable');
      }
      if(!controller.signal.aborted)setStatus('idle');
    }catch{if(!controller.signal.aborted)setStatus('failed');}
    finally{if(current.current===controller)current.current=null;}
  };
  return {walk:walk?.target===target && hasFix?walk:undefined,status,open,
    clear:()=>{current.current?.abort();current.current=null;setWalk(undefined);setStatus('idle');}};
}
