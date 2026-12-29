import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { journeyDayStops, type JourneyPlace, type MapJourney } from '../lib/mapJourney';
import { JourneyAlbum } from './JourneyAlbum';
import { readJourneyStamps, stampKey, subscribeStamps } from '../lib/journeyStamps';
import { filmCodec, renderFilm, shareFilm } from '../lib/journeyMovie';
import { personalExpenses, recapDistance } from '../lib/journeyRecap';
import { getTripCollaboration } from '../lib/tripCollaboration';
import { shareContent } from '../lib/native';
import { Icon } from './Icon';
import { CitySeal } from './JourneyStampCollection';
import './journey-recap.css';

type Props={
  journey:MapJourney; day:number; ownerId?:string|null; tripId?:string; accessToken?:string;
  meters:number; walkedMeters:number; completedIds:string[]; onClose:()=>void;
  withPhoto:(place:JourneyPlace)=>JourneyPlace;
};

export default function JourneyRecap(props:Props){
  const {locale}=useI18n();
  // Discard the previous account's cost data, export and in-flight work in
  // the same render if the owner, day, trip or completion state changes.
  const scope=JSON.stringify([props.ownerId,props.tripId,props.journey.id,props.journey.updatedAt,props.day,locale,props.completedIds]);
  return <RecapBody key={scope} {...props}/>;
}

function RecapBody({journey,day,ownerId,tripId,accessToken,meters,walkedMeters,completedIds,onClose,withPhoto}:Props){
  const {locale,copy,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const stops=journeyDayStops(journey,day).filter(stop=>completedIds.includes(stop.place.id));
  const [expenses,setExpenses]=useState<string>();
  const [film,setFilm]=useState<{blob:Blob;url:string}>();
  const [rendering,setRendering]=useState(false);
  const [error,setError]=useState('');
  const [sharing,setSharing]=useState(false);
  const [stamp,setStamp]=useState(()=>readJourneyStamps(ownerId).find(s=>s.key===stampKey(journey)));
  const canvas=useRef<HTMLCanvasElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const progress=useRef<HTMLProgressElement>(null);
  const percent=useRef<HTMLSpanElement>(null);
  const wasRendering=useRef(false);
  const controller=useRef<AbortController|null>(null);
  const walked=recapDistance(walkedMeters,dateLocale),planned=recapDistance(meters,dateLocale);
  const dayLabel=t(day+'. gün','Day '+day,'Dita '+day,'Ziua '+day);
  const stopLabel=stops.length+' '+t('durak',stops.length===1?'stop':'stops',stops.length===1?'ndalesë':'ndalesa',stops.length===1?'oprire':'opriri');
  const title=t('Gezi özeti','Trip recap','Përmbledhja e udhëtimit','Rezumatul excursiei');
  const walkedLabel=t('Kaydedilen yürüyüş','Recorded walk','Ecja e regjistruar','Mers înregistrat');
  const plannedLabel=t('Planlanan rota','Planned route','Rruga e planifikuar','Traseu planificat');
  const shareError=t('Paylaşım açılamadı.','Sharing unavailable.','Ndarja nuk u hap.','Nu s-a putut deschide partajarea.');
  const preparing=t('Film hazırlanıyor','Making your film','Po krijohet filmi','Se creează filmul');
  const linked=!!tripId&&!!ownerId&&!!accessToken;
  useEffect(()=>{
    if(!tripId||!ownerId||!accessToken)return;
    let active=true;
    void getTripCollaboration(tripId,accessToken).then(data=>{
      if(!active)return;
      const totals=personalExpenses(data,tripId,ownerId);
      setExpenses(totals.map(({currency,amount})=>amount.toLocaleString(dateLocale,{style:'currency',currency})).join(' · '));
    }).catch(()=>{if(active)setExpenses('');});
    return ()=>{active=false;};
  },[tripId,ownerId,accessToken,dateLocale]);
  useEffect(()=>{
    const update=()=>setStamp(readJourneyStamps(ownerId).find(s=>s.key===stampKey(journey)));
    const unsubscribe=subscribeStamps(ownerId,update);update();
    return unsubscribe;
  },[ownerId,journey]);
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>()=>{if(film)URL.revokeObjectURL(film.url);},[film]);
  useLayoutEffect(()=>{
    const changed=wasRendering.current!==rendering;
    wasRendering.current=rendering;
    const area=stage.current;
    // JourneyTour owns initial focus. Replace a removed control only if
    // the user hasn't moved elsewhere while the movie was being created.
    if(!changed||!area||document.activeElement!==document.body)return;
    const next=area.querySelector<HTMLElement>(film?'video':'button');
    next?.focus({preventScroll:true});
    area.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  },[film,rendering]);

  // The encoder emits up to 100 updates. Keep the meter and the visual
  // percentage local instead of recomputing the entire recap per tick.
  function updateProgress(value:number){
    if(progress.current)progress.current.value=value;
    if(percent.current)percent.current.textContent=value+'%';
  }

  async function makeFilm(){
    if(!canvas.current||controller.current)return;
    const job=new AbortController();controller.current=job;
    setError('');setRendering(true);
    try{
      const blob=await renderFilm(canvas.current,{
        city:journey.city,center:journey.center,dayLabel,stopLabel,locale,
        title:t('Günü tamamladım','Day complete','Dita përfundoi','Zi încheiată'),
        stopNames:stops.map(s=>s.place.name),
      },job.signal,updateProgress);
      if(!job.signal.aborted)setFilm({blob,url:URL.createObjectURL(blob)});
    }catch{
      if(!job.signal.aborted)setError(t('Film oluşturulamadı. Ekran açıkken tekrar dene.','Keep this screen open and try again.','Mbaje ekranin hapur dhe provo përsëri.','Ține ecranul deschis și încearcă din nou.'));
    }finally{
      if(controller.current===job){controller.current=null;setRendering(false);}
    }
  }
  async function send(movie:boolean){
    if(sharing||controller.current)return;
    setError('');setSharing(true);
    try{
      if(movie&&film)await shareFilm(film.blob,film.url);
      else{
        const text=[journey.city+' · '+dayLabel,stopLabel,
          walked?walkedLabel+' '+walked:planned?plannedLabel+' '+planned:'',
          ...stops.map(s=>s.place.name)].filter(Boolean).join('\n');
        if(!await shareContent({title:journey.city,text}))setError(shareError);
      }
    }catch(e){
      if(!(e instanceof Error&&e.name==='AbortError'))setError(shareError);
    }finally{setSharing(false);}
  }
  return <section className="jr-recap" aria-label={title}>
    <header><button type="button" onClick={onClose} aria-label={t('Rotaya dön','Back to route','Kthehu te rruga','Înapoi la traseu')}><Icon name="back" size={18}/></button>
      <strong>{title}</strong><span>{dayLabel}</span></header>
    <div className="jr-ticket">
      <div><strong>{journey.city}</strong><span><Icon name="check" size={16}/>{stopLabel}</span>
        {walked&&<span>{walkedLabel} <b>{walked}</b></span>}
        {planned&&<span>{plannedLabel} <b>{planned}</b></span>}
      </div>
      {stamp&&<CitySeal stamp={stamp}/>}
    </div>
    {!!stops.length&&<JourneyAlbum journey={journey} throughDay={day} ownerId={ownerId} withPhoto={withPhoto}/>}
    {linked&&<p className="jr-expenses"><Icon name="wallet" size={18}/>
      {expenses?t('Seyahatteki payın','Your trip share','Pjesa jote e shpenzimeve','Partea ta din cheltuieli'):
        expenses===undefined?t('Masraflar yükleniyor…','Loading costs…','Po ngarkohen shpenzimet…','Se încarcă cheltuielile…'):
        t('Paylaşılmış masraf bilgisi yok.','No shared costs available.','Nuk ka shpenzime të përbashkëta.','Nu sunt disponibile costuri comune.')}
      {expenses&&<b>{expenses}</b>}</p>}
    {!!stops.length&&<div className="jr-stage" ref={stage}>
      {error&&<p role="alert">{error}</p>}
      <div className="jr-film">
        <canvas ref={canvas} className="jr-canvas" aria-hidden="true"/>
        {film&&<video src={film.url} muted playsInline preload="metadata" controls tabIndex={0} aria-label={t('Gezi filmim','My trip film','Filmi im','Filmul meu')}/>}
        {rendering?<div className="jr-rendering">
          <span role="status">{preparing} <span aria-hidden="true" ref={percent}>0%</span></span>
          <progress ref={progress} aria-label={preparing} max={100}/>
          <button type="button" onClick={()=>controller.current?.abort()}>{t('İptal','Cancel','Anulo','Anulează')}</button>
        </div>:<div className="jr-actions">
          {film?<button type="button" className="jr-primary" disabled={sharing} onClick={()=>void send(true)}><Icon name="share" size={17}/>{t('Filmi paylaş','Share film','Ndaj filmin','Partajează filmul')}</button>:
            filmCodec()?<button type="button" className="jr-primary" disabled={sharing} onClick={()=>void makeFilm()}><Icon name="camera" size={18}/>{t('Gezi filmimi oluştur','Create trip film','Krijo filmin e udhëtimit','Creează filmul excursiei')}</button>:
            <small>{t('Bu cihazda film oluşturulamıyor.','Video creation unavailable on this device.','Krijimi i videos nuk mbështetet.','Acest dispozitiv nu poate crea un film.')}</small>}
          <button type="button" className="jr-secondary" disabled={sharing} onClick={()=>void send(false)}><Icon name="share" size={16}/>{t('Özeti paylaş','Share recap','Ndaj përmbledhjen','Distribuie rezumatul')}</button>
        </div>}
      </div>
      <small>{t('Paylaşımda şehir ve durak adları görünür. Konumun ve masrafların gizli kalır.','Shared items show city and stop names. Live location and costs stay private.','Duken emri i qytetit dhe emrat e ndalesave. Vendndodhja dhe shpenzimet mbeten private.','Se văd orașul și numele opririlor. Locația ta și costurile rămân private.')}</small>
    </div>}
  </section>;
}
