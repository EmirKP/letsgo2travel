import { useEffect, useRef, useState } from 'react';
import { appendFix, frameReport, MAX_SAMPLES, MAX_TRACE_ACCURACY, traceFile, traceRows, type Snapshot } from '../lib/walkTrace';
import { plugin } from '../lib/capacitor';

type Props = {
  t:(tr:string,en:string,sq:string,ro:string)=>string;
  active:boolean; menu:boolean; visible:boolean; enabled:boolean; failed:boolean;
  location?:{latitude:number;longitude:number}; accuracy?:number; measuredAt?:number;
  testing:boolean; toggle:()=>void;
};

export function TourExtras({t,active,menu,visible,enabled,failed,location,accuracy,measuredAt,testing,toggle}:Props) {
  const samples=useRef<Snapshot[]>([]);
  const [recording,record]=useState(false);
  const [total,count]=useState(0);
  const [error,setError]=useState(false);
  const [locationError,setLocationError]=useState(false);
  const [exporting,setExporting]=useState(false);
  const pending=useRef<symbol|null>(null);
  const savedTrack=useRef<HTMLDetailsElement>(null);
  const [measuring,measure]=useState(false);
  const [frames,setFrames]=useState<ReturnType<typeof frameReport>>(null);
  const [startedGps,ownGps]=useState(false);

  useEffect(()=>{
    if(!recording)return;
    if(active&&visible&&enabled&&!failed){
      // The guide may re-render without a new position. Never retime an old
      // fix to make it pass the minimum sample interval on a later render.
      if(!location||measuredAt==null||!appendFix(samples.current,location,accuracy,measuredAt))return;
      count(samples.current.length);
      if(samples.current.length<MAX_SAMPLES)return;
    }
    // Release a watch started here, but leave pre-existing guide tracking alone.
    setLocationError(visible&&active&&failed);
    record(false);
    if(startedGps&&enabled)toggle();
    ownGps(false);
  },[recording,location,enabled,failed,active,visible,accuracy,measuredAt,startedGps,toggle]);
  useEffect(()=>{
    // Native sharing can hide the guide, remounting the disclosure closed.
    if(visible&&error&&savedTrack.current)savedTrack.current.open=true;
  },[error,visible]);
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
  function eraseTrack(){
    // A queued share may still settle after erasure. Its result belongs to
    // the previous track and must never affect another recording.
    pending.current=null;
    samples.current=[];
    count(0);
    setError(false);
    setLocationError(false);
    setExporting(false);
  }
  async function exportTrack(){
    if(pending.current||!samples.current.length)return;
    const request=Symbol();
    pending.current=request;
    setExporting(true);
    setError(false);
    try{
      const bridge=plugin('JourneyMovie');
      if(bridge?.shareWalk){
        await bridge.shareWalk({rows:traceRows(samples.current)});
        return;
      }
      const file=new File([traceFile(samples.current)],'walk.gpx',{type:'application/gpx+xml'});
      if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file]});return;}
      if(!('download' in document.createElement('a')))throw Error();
      const url=URL.createObjectURL(file);
      const link=document.createElement('a');link.href=url;link.download=file.name;
      try{link.click();}finally{window.setTimeout(()=>URL.revokeObjectURL(url),30000);}
    }catch(e){
      if(pending.current===request&&(e as Error)?.name!=='AbortError')setError(true);
    }finally{
      if(pending.current===request){pending.current=null;setExporting(false);}
    }
  }
  if(!visible)return null;
  const points=total===1?t('nokta','point','pikë','punct')
    :t('nokta','points','pika',total>=20&&(total%100===0||total%100>=20)?'de puncte':'puncte');
  return <>
    {recording && <button type="button" className="jt-live" onClick={stop}>
      {t('Yürüyüş kaydını durdur','Stop walk recording','Ndalo regjistrimin','Oprește înregistrarea')} · {total} {points}
    </button>}
    {recording && menu && enabled && !failed && (!location || accuracy==null || accuracy>MAX_TRACE_ACCURACY) && <p role="status">
      {!location?t('Konum aranıyor…','Locating…','Po kërkohet vendndodhja…','Se caută poziția…'):
        t('Konum henüz yeterince hassas değil. Daha net bir sinyal bekleniyor.',
          'Waiting for a more accurate position before adding a point.',
          'Po presim një pozicion më të saktë për të shtuar një pikë.',
          'Așteptăm o poziție mai precisă pentru a adăuga un punct.')}
    </p>}
    {locationError && menu && active && !recording && <p role="alert">
      {t('Kayıt durdu. Konum alınamadı. Konum iznini ve sinyali kontrol et.',
        'Recording stopped. Check location permission and GPS signal.',
        'Regjistrimi u ndal. Kontrollo lejen e vendndodhjes dhe sinjalin GPS.',
        'Înregistrarea s-a oprit. Verifică permisiunea de localizare și semnalul GPS.')}
    </p>}
    {!recording && !total && active && menu && <details className="jt-feature jt-trace" open={locationError||undefined}>
      <summary>{t('Yürüyüş izim','My walking track','Gjurma ime','Traseul meu')}</summary>
      <small>{t('Yaklaşık konumun yalnızca bu ekran açıkken kaydedilir. Arka planda kayıt durur. Gün değiştirince veya rotadan çıkınca iz silinir. GPX dosyası konum içerir.',
        'Approximate positions are recorded only on this screen. Recording stops in the background. Switching days or leaving clears the track. GPX files contain location.',
        'Pozicionet e përafërta regjistrohen vetëm në këtë ekran. Regjistrimi ndalet në sfond. Ndërrimi i ditës ose dalja fshin gjurmën. GPX përmban vendndodhjen.',
        'Pozițiile aproximative se înregistrează doar pe acest ecran. Înregistrarea se oprește în fundal. Schimbarea zilei sau ieșirea șterge traseul. GPX conține locația.')}</small>
      <button type="button" className="jt-choice" onClick={()=>{
        ownGps(!enabled);if(!enabled)toggle();setError(false);setLocationError(false);record(true);
      }}>{t('Konumla kaydı başlat','Start GPS recording','Fillo regjistrimin GPS','Începe înregistrarea GPS')}</button>
    </details>}
    {!recording && total>0 && <details ref={savedTrack} className="jt-feature jt-trace">
      <summary>{t('Yürüyüş izim','My walking track','Gjurma ime','Traseul meu')} · {total} {points}</summary>
      <small>{t('GPX konum içerir. Çıkınca kaydın silinir.','GPX contains location. Leaving clears this track.',
        'GPX përmban vendndodhjen. Dalja fshin gjurmën.','GPX conține locația. Ieșirea șterge traseul.')}</small>
      <div className="jt-row">
        {/* Reserve both labels so switching to the shorter one cannot move
            Erase underneath a second tap on the edge of Save. */}
        <button type="button" disabled={exporting} aria-busy={exporting} style={{display:'grid'}} onClick={()=>void exportTrack()}>
          <span style={{gridArea:'1 / 1',visibility:exporting?'hidden':'visible'}}>{t('GPX olarak kaydet','Save GPX','Ruaj GPX','Salvează GPX')}</span>
          <span style={{gridArea:'1 / 1',visibility:exporting?'visible':'hidden'}}>{t('Hazırlanıyor…','Preparing…','Po përgatitet…','Se pregătește…')}</span>
        </button>
        <button type="button" onClick={eraseTrack}>{t('İzi sil','Erase track','Fshi gjurmën','Șterge traseul')}</button>
      </div>
      {error&&<small role="alert">{t('GPX dosyası paylaşılamadı. Yürüyüş kaydın bu ekranda duruyor. Tekrar dene.',
        'Could not share the GPX file. Your track is still here. Try again.',
        'Skedari GPX nuk u nda. Gjurma është ende këtu. Provo sërish.',
        'Fișierul GPX nu a putut fi partajat. Traseul este încă aici. Încearcă din nou.')}</small>}
    </details>}
    {testing && (menu||measuring||frames) && <div className="jt-row">
      {measuring?<button type="button" onClick={()=>measure(false)}>{t('Ölçümü durdur','Stop measurement','Ndalo matjen','Oprește măsurarea')}</button>:
        frames?<button type="button" onClick={()=>setFrames(null)}>{t('Arayüz','UI','Ndërfaqja','Interfață')} · {frames.fps} FPS · p95 {frames.p95} ms · &gt;50 ms × {frames.slow} · ×</button>:
        <button type="button" onClick={()=>measure(true)}>{t('Arayüz FPS ölçümü · 10 sn','Measure UI FPS · 10 s','Mat FPS · 10 s','Măsoară FPS · 10 s')}</button>}
    </div>}
  </>;
}
