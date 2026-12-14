import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { journeyDayStops, type MapJourney } from '../lib/mapJourney';
import { loadWalkingRoute } from '../lib/mapJourneyClient';
import { usesOpenJourneyMap } from '../lib/journeyMapRequest';
import { JourneyMap, type JourneyMapRoute } from './JourneyMap';

type Props={ journey:MapJourney; day:number; ownerId?:string|null };
type Walk={ routes:JourneyMapRoute[]; attribution:string };

// Mount only after the visitor explicitly requests one completed day. Use
// the existing platform map and discard its geometry when the sheet closes.
export default function MemoryWalkMap({journey,day,ownerId}:Props){
  const {copy,locale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [selected,select]=useState<string|null>(null);
  const [walk,setWalk]=useState<Walk|null>();
  const [attempt,retry]=useState(0);
  const stops=useMemo(()=>journeyDayStops(journey,day).map(({place,order})=>({
    id:place.id,day,order:order+1,latitude:place.latitude,longitude:place.longitude,name:place.name,category:place.category,
  })),[journey,day]);
  const restricted=usesOpenJourneyMap()&&stops.some(s=>s.id.startsWith('apple/'));
  const canRoute=!restricted&&stops.length>=2&&stops.length<=20;
  useEffect(()=>{
    if(!canRoute)return;
    const job=new AbortController();
    queueMicrotask(()=>{
      if(job.signal.aborted)return;
      void loadWalkingRoute(stops,job.signal).then(route=>{
        if(job.signal.aborted)return;
        const {geometry,attribution}=route;
        const segments=geometry.type==='MultiLineString'?geometry.coordinates:[geometry.coordinates];
        const routes=segments.map((path,index)=>({id:day+':'+index,day,
          coordinates:path.map(([lon,lat]):[number,number]=>[lat,lon])}));
        setWalk({routes,attribution});
      }).catch(()=>{if(!job.signal.aborted)setWalk(null);});
    });
    return ()=>job.abort();
  },[stops,day,attempt,canRoute]);
  const label=t('Tamamlanan rota','Completed route','Rruga e përfunduar','Traseu finalizat');
  const unavailable=t('Harita açılamadı. Durakları aşağıda görebilirsin.','Map unavailable. See your stops below.',
    'Harta nuk u hap. Shiko ndalesat më poshtë.','Harta nu este disponibilă. Vezi opririle mai jos.');
  return <div className="mt-walk">
    {!restricted&&
      <div className="mt-walk-map">
        <JourneyMap ownerId={ownerId} center={journey.center} stops={stops} routes={walk?.routes} activeDay={day}
          selectedPlaceId={selected} onSelectPlace={p=>select(p.id)}
          labels={{map:label,zoomIn:t('Yakınlaş','Zoom in','Zmadho','Mărește'),zoomOut:t('Uzaklaş','Zoom out','Zvogëlo','Micșorează'),
            tilesUnavailable:unavailable,retryTiles:t('Haritayı tekrar yükle','Retry map','Provo hartën sërish','Reîncarcă harta'),
            stop:(order,_,name)=>order+'. '+name,place:name=>name,cluster:n=>n+' '+t('durak','stops','ndalesa','opriri')}}/>
      </div>
    }
    <div className="mt-walk-list">
      {restricted?<p>{t('Apple Haritalar durakları bu cihazda liste olarak gösterilir.','Apple Maps stops appear as a list on this device.',
        'Ndalesat e Apple Maps shfaqen si listë në këtë pajisje.','Pe acest dispozitiv, opririle Apple Maps apar într-o listă.')}</p>:<div role="status">
        {!canRoute?null:walk?<p>{t('Durakların arasındaki güncel yürüyüş rotası.','Current walking route between your stops.',
          'Rruga aktuale në këmbë midis ndalesave.','Traseul pietonal actual între opriri.')} · {walk.attribution}</p>:
        walk===undefined?<p>{t('Yol hesaplanıyor…','Calculating route…','Po llogaritet rruga…','Se calculează traseul…')}</p>:
          <button type="button" className="secondary-wide" onClick={()=>{setWalk(undefined);retry(n=>n+1);}}>
            {t('Yol alınamadı. Tekrar dene','No path. Try again','Rruga mungon. Provo sërish','Traseu indisponibil. Reîncearcă')}</button>}
      </div>}
      <ol>{stops.map(s=><li key={s.id}>{restricted?s.name:<button type="button" aria-pressed={s.id===selected} onClick={()=>select(s.id)}>{s.name}</button>}</li>)}</ol>
    </div>
  </div>;
}
