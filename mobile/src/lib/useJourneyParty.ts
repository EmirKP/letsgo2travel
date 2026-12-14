import { useEffect, useRef, useState } from 'react';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import { connectParty, type Companion, type PartyStatus } from './journeyParty';

type Room={scope:string;code:string;alias:string};
export function useJourneyParty(scope:string, enabled:boolean,location?:Coordinates){
  const [room,setRoom]=useState<Room>();
  const [status,setStatus]=useState<PartyStatus>('joining');
  const [points,setPoints]=useState<Companion[]>([]);
  const latest=useRef(location);
  useEffect(()=>{latest.current=location;},[location]);
  const active=enabled && room?.scope===scope ? room:undefined;
  useEffect(()=>{
    if(!active){setRoom(undefined);setPoints([]);return;}
    const abort=new AbortController();
    const hide=()=>{if(document.hidden){abort.abort();setRoom(undefined);}};
    document.addEventListener('visibilitychange',hide);
    void connectParty(active.code,active.alias,abort.signal,()=>latest.current,
      peers=>{if(!abort.signal.aborted)setPoints(peers);},
      state=>{if(!abort.signal.aborted)setStatus(state);}
    ).catch(()=>{if(!abort.signal.aborted)setStatus('unavailable');});
    return ()=>{abort.abort();document.removeEventListener('visibilitychange',hide);};
  },[active]);
  return {active,status,points:active&&status==='connected'?points:undefined,
    join:(code:string,alias:string)=>{if(enabled){setPoints([]);setStatus('joining');setRoom({code,alias,scope});}},
    stop:()=>{setRoom(undefined);setPoints([]);}};
}
