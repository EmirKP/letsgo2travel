import { useEffect, useRef, useState } from 'react';
import { appendFix, frameReport, MAX_SAMPLES, traceFile, type Snapshot } from '../lib/walkTrace';
import { plugin } from '../lib/capacitor';

type Props = {
  t:(tr:string,en:string,sq:string,ro:string)=>string;
  active:boolean; menu:boolean; visible:boolean; enabled:boolean; failed:boolean;
  location?:{latitude:number;longitude:number}; accuracy?:number;
  testing:boolean; toggle:()=>void;
};

export function TourExtras({t,active,menu,visible,enabled,failed,location,accuracy,testing,toggle}:Props) {
  const samples=useRef<Snapshot[]>([]);
  const [recording,record]=useState(false);
  const [total,count]=useState(0);
  const [error,setError]=useState(false);
  const [measuring,measure]=useState(false);
  const [frames,setFrames]=useState<ReturnType<typeof frameReport>>(null);
  const [startedGps,ownGps]=useState(false);

  useEffect(()=>{
    if(!recording)return;
    if(active&&visible&&enabled&&!failed){
      if(!location||!appendFix(samples.current,location,accuracy,Date.now()))return;
      count(samples.current.length);
      if(samples.current.length<MAX_SAMPLES)return;
    }
    // Release a watch started here, but leave pre-existing guide tracking alone.
    record(false);
    if(startedGps&&enabled)toggle();
    ownGps(false);
  },[recording,location,enabled,failed,active,visible,accuracy,startedGps,toggle]);
  useEffect(()=>{
    if(!measuring)return;
    if(!visible||!testing){measure(false);return;}
    const ticks:number[]=[];
    let id=0;
    const tick=(now:number)=>{
      ticks.push(now);
      if(now-ticks[0]>=10000){
        setFrames(frameReport(ticks));measure(false);
      }else id=requestAnimationFrame(tick);
    };
    id=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(id);
  },[measuring,visible,testing]);
  function stop(){
    record(false);
    if(startedGps&&enabled)toggle();
    ownGps(false);
  }
  async function exportTrack(){
    setError(false);
    try{
      const bridge=plugin('JourneyMovie');
      if(bridge?.shareWalk){
        const rows=samples.current.map(p=>[p.start?1:0,p.latitude.toFixed(4),p.longitude.toFixed(4)].join(',')).join('\n');
        await bridge.shareWalk({rows});
        return;
      }
      const file=new File([traceFile(samples.current)],'walk.gpx',{type:'application/gpx+xml'});
      if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file]});return;}
      if(!('download' in document.createElement('a')))throw Error();
      const url=URL.createObjectURL(file);
      const link=document.createElement('a');link.href=url;link.download=file.name;
      link.click();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(e){if((e as Error)?.name!=='AbortError')setError(true);}
  }
  if(!visible)return null;
  const points=t('nokta','points','pika','puncte');
  return <>
    {recording && <button type="button" className="jt-live" onClick={stop}>
      {t('Yürüyüş kaydını durdur','Stop walk recording','Ndalo regjistrimin','Oprește înregistrarea')} · {total} {points}
    </button>}
    {!recording && !total && active && menu && <details className="jt-feature jt-trace">
      <summary>{t('Yürüyüş izim','My walking track','Gjurma ime','Traseul meu')}</summary>
      <small>{t('Yaklaşık konumun yalnızca bu ekran açıkken kaydedilir. Arka planda kayıt durur. Gün değiştirince veya rotadan çıkınca iz silinir. GPX dosyası konum içerir.',
        'Approximate positions are recorded only on this screen. Recording stops in the background. Switching days or leaving clears the track. GPX files contain location.',
        'Pozicionet e përafërta regjistrohen vetëm në këtë ekran. Regjistrimi ndalet në sfond. Ndërrimi i ditës ose dalja fshin gjurmën. GPX përmban vendndodhjen.',
        'Pozițiile aproximative se înregistrează doar pe acest ecran. Înregistrarea se oprește în fundal. Schimbarea zilei sau ieșirea șterge traseul. GPX conține locația.')}</small>
      <button type="button" className="jt-choice" onClick={()=>{
        ownGps(!enabled);if(!enabled)toggle();setError(false);record(true);
      }}>{t('Konumla kaydı başlat','Start GPS recording','Fillo regjistrimin GPS','Începe înregistrarea GPS')}</button>
    </details>}
    {!recording && total>0 && <details className="jt-feature jt-trace">
      <summary>{t('Yürüyüş izim','My walking track','Gjurma ime','Traseul meu')} · {total} {points}</summary>
      <small>{t('GPX konum içerir. Çıkınca kaydın silinir.','GPX contains location. Leaving clears this track.',
        'GPX përmban vendndodhjen. Dalja fshin gjurmën.','GPX conține locația. Ieșirea șterge traseul.')}</small>
      <div className="jt-row">
        <button type="button" onClick={()=>void exportTrack()}>{t('GPX olarak kaydet','Save GPX','Ruaj GPX','Salvează GPX')}</button>
        <button type="button" onClick={()=>{samples.current=[];count(0);setError(false);}}>{t('İzi sil','Erase track','Fshi gjurmën','Șterge traseul')}</button>
      </div>
      {error&&<small role="alert">{t('Dosya açılamadı.','File unavailable.','Skedari nuk hapet.','Fișier indisponibil.')}</small>}
    </details>}
    {testing && (menu||measuring||frames) && <div className="jt-row">
      {measuring?<button type="button" onClick={()=>measure(false)}>{t('Ölçümü durdur','Stop measurement','Ndalo matjen','Oprește măsurarea')}</button>:
        frames?<button type="button" onClick={()=>setFrames(null)}>{t('Arayüz','UI','Ndërfaqja','Interfață')} · {frames.fps} FPS · p95 {frames.p95} ms · &gt;50 ms × {frames.slow} · ×</button>:
        <button type="button" onClick={()=>measure(true)}>{t('Arayüz FPS ölçümü · 10 sn','Measure UI FPS · 10 s','Mat FPS · 10 s','Măsoară FPS · 10 s')}</button>}
    </div>}
  </>;
}
