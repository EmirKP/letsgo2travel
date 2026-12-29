import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { openExternal } from '../lib/native';
import { readStoredJourneyProgress, subscribeJourneyProgress } from '../lib/journeyProgress';
import type { JourneyPlace, MapJourney } from '../lib/mapJourney';
import { journeyAlbum } from '../lib/travelMemories';
import { Icon } from './Icon';

type Props = {
  journey: MapJourney; throughDay: number; ownerId?: string|null;
  withPhoto: (place:JourneyPlace)=>JourneyPlace;
};

// Recap is keyed by account, trip and day. Read progress only on opening and
// on local updates. No photo-library access, new uploads or extra storage.
export function JourneyAlbum({journey,throughDay,ownerId,withPhoto}: Props) {
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [changes,refresh]=useState(0);
  useEffect(()=>subscribeJourneyProgress(ownerId,()=>refresh(n=>n+1)),[ownerId]);
  const entries=useMemo(()=>{
    try{return readStoredJourneyProgress(ownerId);}
    catch{return [];}
  },[ownerId,changes]);
  const album=useMemo(()=>journeyAlbum(journey,ownerId,entries,throughDay,withPhoto),
    [journey,ownerId,entries,throughDay,withPhoto]);
  const [index,setIndex]=useState(0);
  const [failed,setFailed]=useState<string>();
  const start=useRef<{x:number;y:number}|null>(null);
  const current=Math.min(index,album.length-1);
  const stop=album[current];
  if(!stop)return null;
  const image=stop.image;
  const title=t('Anı albümün','Trip album','Albumi i udhëtimit','Albumul călătoriei');
  const day=t(stop.day+'. gün','Day '+stop.day,'Dita '+stop.day,'Ziua '+stop.day);
  const move=(delta:number)=>setIndex((current+delta+album.length)%album.length);
  return <section className="jr-album" aria-label={title}>
    <div className="jr-album-heading">
      <strong>{title}</strong>
      {album.length>1&&<>
        <button type="button" aria-label={t('Önceki anı','Previous memory','Kujtimi i mëparshëm','Amintirea anterioară')} onClick={()=>move(-1)}><Icon name="back" size={16}/></button>
        <span>{current+1} / {album.length}</span>
        <button type="button" aria-label={t('Sonraki anı','Next memory','Kujtimi tjetër','Amintirea următoare')} onClick={()=>move(1)}><Icon name="chevron" size={16}/></button>
      </>}
    </div>
    <div className="jr-postcard" aria-live="polite" aria-atomic="true"
      onTouchStart={event=>{
        const touch=event.touches[0];
        start.current=event.touches.length===1?{x:touch.clientX,y:touch.clientY}:null;
      }}
      onTouchCancel={()=>{start.current=null;}}
      onTouchEnd={event=>{
        const from=start.current, touch=event.changedTouches[0];start.current=null;
        if(!from||!touch||album.length<2)return;
        const dx=touch.clientX-from.x;
        if(Math.abs(dx)>45&&Math.abs(dx)>1.8*Math.abs(touch.clientY-from.y))move(dx<0?1:-1);
      }}>
      {image&&failed!==image.url?
        <img key={image.url} src={image.url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setFailed(image.url)}/>:
        <Icon name="compass" size={104}/>}
      <div><span>{day} · {journey.city}</span><strong>{stop.name}</strong></div>
    </div>
    {image&&failed!==image.url&&<details key={stop.id}>
      <summary>{t('Mekân fotoğrafının kaynağı','Place photo credit','Burimi i fotos së vendit','Sursa fotografiei locului')}</summary>
      <span>{image.credit}</span>
      <div><button type="button" onClick={()=>void openExternal(image.source)}>Wikimedia Commons</button>
        <button type="button" onClick={()=>void openExternal(image.terms)}>{image.license}</button></div>
    </details>}
  </section>;
}
