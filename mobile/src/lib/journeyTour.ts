import { useEffect, useRef, useState } from 'react';
import { distanceKm } from '../../../lib/travel-assistant/places';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import { getMapDirections, type MapDirections } from './travelMapClient';
import { isIOSNative, isNativePlatform, plugin } from './capacitor';
import { usesOpenJourneyMap } from './journeyMapRequest';
import { openExternal } from './native';
import { movement } from './tourNavigation';
import { useJourneyVisible } from './journeyVisibility';

function reduceMotion() { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false; }

// Ask for a boolean only while a map is visible. An older native bridge or
// WebView without battery support just keeps the normal rendering profile.
function useMapPower(visible:boolean) {
  const [conserve,setConserve]=useState(false);
  useEffect(()=>{
    if(!visible || !isNativePlatform())return;
    let live=true;
    if(isIOSNative()){
      const map=plugin('AppleJourneyMap');
      if(!map?.mapPower)return;
      const check=async()=>{
        try {
          const value=await map.mapPower() as {conserve?:boolean};
          if(live && typeof value?.conserve==='boolean')setConserve(value.conserve);
        } catch { /* Compatible with older builds. */ }
      };
      void check();
      const interval=window.setInterval(check,60000);
      return ()=>{live=false;window.clearInterval(interval);};
    }
    type Battery=EventTarget & {level:number;charging:boolean};
    const source=navigator as Navigator & {getBattery?:()=>Promise<Battery>};
    let battery:Battery|undefined;
    const check=()=>{if(live&&battery)setConserve(!battery.charging && battery.level>=0 && battery.level<=.2);};
    void source.getBattery?.().then(info=>{
      if(!live)return;
      battery=info;
      for(const name of ['levelchange','chargingchange'])info.addEventListener(name,check);
      check();
    }).catch(()=>{});
    return ()=>{live=false;for(const name of ['levelchange','chargingchange'])battery?.removeEventListener(name,check);};
  },[visible]);
  return conserve;
}

// Only the map and the small progress bar need every sample. Keep pause,
// visibility and start/end transitions in React, outside the frame loop.
function createPreviewClock() {
  let progress=0;
  const listeners=new Set<()=>void>();
  return {
    read:()=>progress,
    subscribe(listener:()=>void){
      listeners.add(listener);
      return ()=>{listeners.delete(listener);};
    },
    set(value:number){
      if(value===progress)return;
      progress=value;
      listeners.forEach(listener=>listener());
    },
  };
}

export function useTourPlayback(autoPlay:boolean, hasPath:boolean, suspended:boolean, disabled:boolean) {
  const [reduced,setReduced]=useState(reduceMotion);
  const [mapReady,setMapReady]=useState<boolean>();
  const [playing,setPlaying]=useState(()=>autoPlay && !reduced && isNativePlatform());
  const [paused,setPaused]=useState(false);
  const [clock]=useState(createPreviewClock);
  const elapsed=useRef(0);
  const visible=useJourneyVisible();
  const conserve=useMapPower(visible&&!suspended);
  useEffect(()=>{
    const media=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const change=()=>setReduced(reduceMotion());
    media?.addEventListener?.('change',change);
    return ()=>media?.removeEventListener?.('change',change);
  },[]);
  const running=playing && !disabled && !reduced && !conserve && mapReady!==false;
  const waiting=!mapReady || !hasPath;
  useEffect(()=>{
    if (disabled || reduced || conserve || mapReady===false) setPlaying(false);
  },[disabled,reduced,conserve,mapReady]);
  useEffect(()=>{
    if(!running||paused||suspended||!visible) return;
    // A slow tileserver or walking request must never trap a user in the player.
    if(waiting){
      const timeout=window.setTimeout(()=>setPlaying(false),8000);
      return ()=>window.clearTimeout(timeout);
    }
    let raf=0, last=performance.now();
    const tick=(now:number)=>{
      // About 30 updates/s on both 60 Hz and 120 Hz screens. Provider
      // geometry stays in the native layer throughout playback.
      if(now-last>=32){
        elapsed.current+=Math.min(150,now-last);last=now;
        clock.set(Math.min(1,elapsed.current/10000));
        if(elapsed.current>=10400){setPlaying(false);return;}
      }
      raf=requestAnimationFrame(tick);
    };
    raf=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(raf);
  },[running,paused,suspended,visible,waiting,clock]);
  return {running,paused,clock,progress:clock.read(),reduced:reduced||conserve,conserve,visible,waiting,mapReady,setMapReady,
    pause:()=>setPaused(v=>!v), skip:()=>setPlaying(false),
    replay:()=>{elapsed.current=0;clock.set(0);setPaused(false);setPlaying(true);}};
}

// Only the foreground guide watches position, after a deliberate tap. Never write
// GPS fixes to journey storage, crash reports, analytics or the lock screen.
export function useTourLocation(active:boolean,visible:boolean,scope:string,session?:string|null,conserve=false,target?:Coordinates & {id:string}) {
  const [tracking,setTracking]=useState('');
  const [fix,setFix]=useState<{scope:string;point:Coordinates;heading?:number;accuracy:number;at:number;approached?:string}>();
  const published=useRef<{measurement:string;fix:NonNullable<typeof fix>;last:Parameters<typeof movement>[0];latestAt:number} | null>(null);
  const destination=useRef(target);
  useEffect(()=>{destination.current=target;},[target]);
  const [distance,setDistance]=useState({scope:'',meters:0});
  const measurement=scope+':'+(session||'');
  const [failed,setFailed]=useState(false);
  const [focusKey,setFocusKey]=useState(0);
  const enabled=active && visible && tracking===measurement;
  const location=enabled && fix?.scope===scope ? fix.point : undefined;
  useEffect(()=>{
    if(!enabled){
      published.current=null;setFix(undefined);setTracking('');if(!active)setFailed(false);
      return;
    }
    // Switching power policy replaces the watch, not the walk. Carry only a
    // still-valid fix from this session, with its original expiry and focus.
    // A stationary reading may refresh expiry without triggering a render.
    // Count the first segment after a power change from the last walk sample.
    const retained=published.current?.measurement===measurement && Date.now()-published.current.latestAt<30000
      ? published.current : undefined;
    let sent=retained?.fix;
    if(!sent){published.current=null;setFix(undefined);}
    let disposed=false, first=!sent, watch:number|undefined,stale:number|undefined;
    let last=retained?.last,bearing=sent?.heading,latest=retained?.latestAt??0;
    let armed:string|undefined,approached=sent?.approached;
    const expire=()=>{
      if(disposed)return;
      last=undefined;bearing=undefined;sent=undefined;armed=undefined;published.current=null;
      setFix(undefined);setFailed(true);
    };
    if(sent)stale=window.setTimeout(expire,Math.max(0,30000-(Date.now()-latest)));
    const fail=()=>{if(!disposed){expire();setTracking('');}};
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
        if(published.current){published.current.latestAt=at;published.current.last=last;}
        if(delta&&delta!=='still'){
          bearing=delta.heading;
          setDistance(prev=>({scope:measurement,meters:(prev.scope===measurement?prev.meters:0)+delta.meters}));
        }
        if(coords.heading!=null && coords.heading>=0 && coords.heading<360 && (coords.speed??1)>.2)bearing=coords.heading;
        window.clearTimeout(stale);
        stale=window.setTimeout(expire,Math.max(0,30000-(Date.now()-at)));
        const stop=destination.current;
        if(stop?.id!==armed)armed=undefined;
        if(stop?.id!==approached)approached=undefined;
        if(stop && !conserve && accuracy<=35 && !approached){
          const meters=distanceKm(sample,stop)*1000;
          if(meters>=125)armed=stop.id;
          else if(armed===stop.id && meters<=85 && delta && delta!=='still')approached=stop.id;
        }
        // Keep refreshing the real fix timeout even when suppressing jitter.
        // Publish a turn, an accuracy boundary or a new approach immediately.
        const turn=sent?.heading==null || bearing==null ? sent?.heading!==bearing
          : Math.abs((bearing-sent.heading+540)%360-180)>=(conserve?25:12);
        if(sent && !turn && (!delta || delta==='still') && sent.approached===approached){
          const previous=sent.accuracy;
          if(at-sent.at<(conserve?12000:6000) && Math.abs(previous-accuracy)<5
            && [35,50,80].every(limit=>(previous<=limit)===(accuracy<=limit))
            && distanceKm(sent.point,sample)*1000<(conserve?5:2.5))return;
        }
        sent={scope,point:{latitude,longitude},heading:bearing,accuracy,at,approached};
        published.current={measurement,fix:sent,last,latestAt:at};
        setFix(sent);
        if(first){first=false;setFocusKey(k=>k+1);}
      },lost,{enableHighAccuracy:!conserve,timeout:16000,maximumAge:conserve?15000:10000});
    } catch { fail(); }
    return ()=>{disposed=true;window.clearTimeout(stale);if(watch!==undefined)navigator.geolocation.clearWatch(watch);};
  },[enabled,scope,measurement,conserve]);
  return {enabled,location,focusKey,failed,approaching:!!location && !conserve && !!target && fix?.approached===target.id,
    heading:location?fix?.heading:undefined,accuracy:location?fix?.accuracy:undefined,measuredAt:location?fix?.at:undefined,
    walkedMeters:distance.scope===measurement?Math.round(distance.meters):0,
    toggle:()=>{setFailed(false);setTracking(enabled?'':measurement);},
    recenter:()=>setFocusKey(k=>k+1)};
}

export type WalkToStop = {route:MapDirections;origin:Coordinates;target:string};
// Walk directions are requested on demand, never on each GPS fix. A static
// provider instruction must not be presented as a live turn prompt.
export function stopTransportLink(destination:Coordinates,google:boolean,mode:"walking"|"transit"|"driving") {
  const {latitude,longitude}=destination;
  if (!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180) return "";
  const query=encodeURIComponent(latitude+','+longitude);
  const flag={walking:"w",transit:"r",driving:"d"}[mode];
  return google ? "https://www.google.com/maps/dir/?api=1&travelmode="+mode+"&destination="+query
    : "https://maps.apple.com/?dirflg="+flag+"&daddr="+query;
}

export function useWalkToStop(target:string, destination:Coordinates|undefined, location:Coordinates|undefined, locale:string) {
  const [walk,setWalk]=useState<WalkToStop>();
  const [status,setStatus]=useState<'idle'|'loading'|'failed'>('idle');
  const current=useRef<AbortController|null>(null);
  const hasFix=!!location;
  useEffect(()=>{
    setWalk(undefined);setStatus('idle');
    return ()=>{current.current?.abort();current.current=null;};
  },[target,locale,hasFix]);
  const open=async(external=false,mode:"walking"|"transit"|"driving"="walking")=>{
    if(!destination || current.current)return;
    const {latitude,longitude}=destination;
    const controller=new AbortController();
    current.current=controller;setStatus('loading');
    try {
      if(location && mode==="walking" && usesOpenJourneyMap() && !external && distanceKm(location,destination)>=0.005){
        const route=await getMapDirections(location,{latitude,longitude},'walking',locale,controller.signal);
        if(!controller.signal.aborted)setWalk({route,target,origin:location});
      }else{
        const url=stopTransportLink(destination,usesOpenJourneyMap(),mode);
        if(!url||!await openExternal(url))throw new Error('directions-unavailable');
      }
      if(!controller.signal.aborted)setStatus('idle');
    }catch{if(!controller.signal.aborted)setStatus('failed');}
    finally{if(current.current===controller)current.current=null;}
  };
  return {walk:walk?.target===target && hasFix?walk:undefined,status,open,
    clear:()=>{current.current?.abort();current.current=null;setWalk(undefined);setStatus('idle');}};
}
