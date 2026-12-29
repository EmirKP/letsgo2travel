import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { distanceKm } from '../../../lib/travel-assistant/places';
import { useI18n } from '../lib/i18n';
import { DATE_LOCALES } from '../lib/locale';
import { openExternal } from '../lib/native';
import { isNativePlatform } from '../lib/capacitor';
import { journeyDayStops, type JourneyLeg, type JourneyPlace, type MapJourney } from '../lib/mapJourney';
import { useTourLocation, useTourPlayback, useWalkToStop } from '../lib/journeyTour';
import type { JourneyMapProps } from './journeyMapTypes';
import type { TourGuide } from './JourneyLiveGuide';
import { Icon } from './Icon';
import { JourneyMap } from './JourneyMap';
import { useJourneyDayStrip } from './useJourneyDayStrip';
import { JourneyPlacePhoto } from './JourneyPlacePhoto';
import JourneyAdapt, { JourneyTip } from './JourneyAdapt';
import type { EditIntent } from '../lib/journeyRequests';
import JourneyRecap from './JourneyRecap';
import { JourneyCompany } from './JourneyCompany';
import { TourExtras } from './TourExtras';
declare const __TRIP_REHEARSAL__: boolean;
import { JourneyLandmarkCard } from './JourneyLandmarkCard';
import { landmarkById } from './journeyLandmarks';
import { useJourneyParty } from '../lib/useJourneyParty';
import { useTourSignals,useTourVoice } from '../lib/useTourSignals';
import { recordJourneyStamp } from '../lib/journeyStamps';
import './journey-tour.css';

type Props={
  tripId?:string;accessToken?:string;onApply:(value:MapJourney)=>void;onUndo?:()=>void;
  walkingLegs?:Array<{distanceMeters:number;durationSeconds:number}>;scheduleLegs?:JourneyLeg[];
  journey:MapJourney; day:number; guide:TourGuide; map:JourneyMapProps;
  autoPlay:boolean; suspended:boolean; loading:boolean; unavailable:boolean; restricted:boolean;
  meters:number; minutes:number; source:string; saving:boolean; saved:boolean; message:string;
  withPhoto:(place:JourneyPlace)=>JourneyPlace;
  onExit?:()=>void; onEdit:(placeId?:string)=>void; onSave:()=>void;
  onDay:(day:number)=>void; onRetry:()=>void;
};

function Arrow() {
  return <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M21.9 3.8a1.4 1.4 0 0 0-1.8-1.7L2.9 9.5a1.35 1.35 0 0 0 .3 2.6l7.4 1.25 1.3 7.45a1.35 1.35 0 0 0 2.6.3Z"/>
  </svg>;
}

export function JourneyTour({journey,day,guide,map,autoPlay,suspended,loading,unavailable,restricted,meters,minutes,source,saving,saved,message,withPhoto,onExit,onEdit,onSave,onDay,onRetry,accessToken,tripId,onApply,onUndo,walkingLegs,scheduleLegs}:Props) {
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const fmt=(n:number)=>n.toLocaleString(DATE_LOCALES[locale],{maximumFractionDigits:1});
  const dayLabel=(d:number)=>t(d+'. gün','Day '+d,'Dita '+d,'Ziua '+d);
  const min=t('dk','min','min','min');
  const stops=useMemo(()=>journeyDayStops(journey,day),[journey,day]);
  const ids=guide.progress?.completedStopIds;
  const completedIds=useMemo(()=>stops.filter(s=>ids?.includes(s.id)).map(s=>s.place.id),[ids,stops]);
  const completed=completedIds.length;
  const active=guide.active;
  const finished=!!stops.length && completed===stops.length;
  const next=stops.find(s=>s.id===guide.nextId);
  const scope=journey.id+':'+day;
  const hasPath=!!map.routes?.some(r=>r.day===day);
  const playback=useTourPlayback(autoPlay && stops.length>1 && !restricted,hasPath,suspended,active||unavailable||restricted);
  const preview=playback.running && !active && !unavailable && !restricted;
  const meter=useRef<HTMLProgressElement>(null);
  useEffect(()=>{
    if(!preview)return;
    const update=()=>{if(meter.current)meter.current.value=playback.clock.read();};
    update();
    return playback.clock.subscribe(update);
  },[preview,playback.clock]);
  const [tilt, setTilt]=useState(true);
  const gps=useTourLocation(active && !restricted && !suspended,playback.visible,scope,guide.progress?.startedAt,playback.conserve,next?.place);
  const leg=useWalkToStop(scope+':'+(next?.id??''),active?next?.place:undefined,gps.location,locale);
  const walk=leg.walk;
  const attribution=walk?.route.attribution||source;
  const paths=useMemo(()=>walk ? [{id:day+':walk',day,coordinates:walk.route.coordinates.map(([lng,lat]):[number,number]=>[lat,lng])}] : map.routes,[day,walk,map.routes]);
  const [pin,setPin]=useState<string>();
  const selected=stops.find(s=>s.place.id===pin);
  const place=next&&withPhoto(next.place);
  const [sheet,setSheet]=useState<'guide'|'adapt'|'party'|'recap'>();
  const [previewEdit,setPreviewEdit]=useState<EditIntent>();
  const [landmark,setLandmark]=useState<string>();
  const site=landmark?landmarkById(landmark,locale):undefined;
  const [talk,setTalk]=useState(false);
  const [changed,setChanged]=useState(false);
  const [swipeHint,setSwipeHint]=useState(true);
  const gesture=useRef<{x:number;y:number}|null>(null);
  const bottom=useRef<HTMLElement>(null);
  const recapButton=useRef<HTMLButtonElement>(null);
  const recapOrigin=useRef<{scope:string;panel:number;content:number}|null>(null);
  const lastTap=useRef<{at:number;x:number;y:number}|null>(null);
  // The same spot can become the next completion or Restart under a double tap.
  // Keep the first action synchronous and leave keyboard activations alone.
  const advance=(event:MouseEvent<HTMLButtonElement>,action:()=>void)=>{
    if(event?.detail){
      const {timeStamp:at,clientX:x,clientY:y}=event;
      const tap=lastTap.current;
      if(tap&&at>=tap.at&&at-tap.at<350&&Math.hypot(x-tap.x,y-tap.y)<24)return;
      lastTap.current={at,x,y};
    }
    action();
  };
  const openRecap=()=>{
    const panel=bottom.current;
    recapOrigin.current={scope,panel:panel?.scrollTop??0,content:panel?.querySelector('.jt-inner')?.scrollTop??0};
    setSheet('recap');
  };
  const voice=useTourVoice(locale,!suspended&&playback.visible);
  const party=useJourneyParty(scope,active&&!!gps.enabled&&!suspended&&playback.visible,gps.accuracy!=null&&gps.accuracy<=80?gps.location:undefined);
  const signals=useTourSignals({scope:scope+':'+guide.progress?.startedAt,day,target:next,center:journey.center,routes:paths,
    location:gps.location,accuracy:gps.accuracy,locale,announce:talk&&!site&&!sheet,enabled:active&&!suspended&&playback.visible,
    speak:voice.speak,speaking:voice.speaking});
  const outside=signals.offRoute&&!!gps.location&&!restricted;
  const previous=next&&stops[next.order-1];
  const previousLeg=previous&&completedIds.includes(previous.place.id)?walkingLegs?.[next!.order-1]:undefined;
  const routeBack=t('Rotaya dön','Back to route','Kthehu te rruga','Înapoi la traseu');
  const adaptLabel=t('Rotayı uyarla','Adjust route','Përshtat rrugën','Adaptează traseul');
  const partyLabel=t('Birlikte yürü','Walk together','Ecni bashkë','La pas împreună');
  const closeSheet=()=>{setSheet(undefined);setPreviewEdit(undefined);setLandmark(undefined);voice.cancel();};
  const openAdapt=(initial?:EditIntent)=>{setPreviewEdit(initial);setSheet('adapt');};
  const openPin=(id?:string)=>{closeSheet();setPin(id);leg.clear();};
  const showDays=!preview&&!active&&journey.dayCount>1;
  const dayStrip=useJourneyDayStrip(day,showDays,locale);
  const drag=useRef<{pointer:number;x:number;y:number}|null>(null);
  const suppressGripTap=useRef(false);
  function cancelGrip({pointerId}:{pointerId:number}){
    if(drag.current?.pointer!==pointerId)return;
    drag.current=null;
    suppressGripTap.current=true;
  }
  const busy=saving||guide.preparing;
  const days=Array.from({length:journey.dayCount},(_,i)=>i+1);
  const visibleDay=dayLabel(day);
  useEffect(()=>{
    setPin(undefined);setSheet(undefined);setLandmark(undefined);setTalk(false);
  },[day,active]);
  // A new completion is a new decision point. Do not undo a plan underneath an already visited stop.
  // Moving the last unfinished stops ends today's active session. Keep undo
  // through that transition, until a new start, day switch or completion.
  useEffect(()=>{setChanged(false);},[day,completed,guide.progress?.startedAt]);
  useEffect(()=>{if(finished)recordJourneyStamp(journey,day,map.ownerId);},[finished,journey,day,map.ownerId]);
  useEffect(()=>{if(!gps.enabled)setTalk(false);},[gps.enabled]);
  useLayoutEffect(()=>{
    const panel=bottom.current;
    if(!panel)return;
    const content=panel.querySelector('.jt-inner');
    // Native maps scroll the panel. Open maps scroll its inner content.
    const origin=recapOrigin.current;
    const restore=sheet!=='recap'&&origin?.scope===scope&&recapButton.current?origin:null;
    panel.scrollTop=restore?.panel??0;
    if(content)content.scrollTop=restore?.content??0;
    if(sheet==='recap'){
      content?.querySelector<HTMLButtonElement>('.jr-recap > header button')?.focus({preventScroll:true});
    }else{
      recapOrigin.current=null;
      if(restore&&recapButton.current){
        recapButton.current.focus({preventScroll:true});
        // Rotation while reading the recap can put the old position off screen.
        recapButton.current.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
      }
    }
  },[scope,active,sheet,landmark,pin,walk?.target,preview]);
  const stopCount=stops.length+' '+t('durak',stops.length===1?'stop':'stops',stops.length===1?'ndalesë':'ndalesa',stops.length===1?'oprire':'opriri');
  const duration=[minutes>=60?Math.floor(minutes/60)+' '+t('sa','h','orë','h'):'',minutes%60?minutes%60+' '+min:''].filter(Boolean).join(' ');
  const stats=[stopCount,hasPath?fmt(meters/1000)+' km':'',duration && (hasPath || stops.length===1)?'≈ '+duration:''].filter(Boolean).join('  ·  ');
  const distance=gps.location && next ? distanceKm(gps.location,next.place) : undefined;
  const detail=preview?undefined:selected;
  const mode=preview?'preview':active?'active':'ready';
  const title=active?visibleDay+'  ·  '+completed+'/'+stops.length:journey.city;
  const retry=t('Tekrar dene','Retry','Riprovo','Reîncearcă');
  const editLabel=t('Programı düzenle','Edit itinerary','Ndrysho programin','Editează programul');
  const doneLabel=t('Günü tamamladın','Day complete','Dita u mbyll','Zi încheiată');
  const returnLabel=t('Rotaya dön','Back to route','Kthehu te rruga','Înapoi la traseu');
  const canPlay=isNativePlatform()&&!playback.reduced&&hasPath&&!!playback.mapReady;
  const currentStop=detail??next??stops[0];
  const browse=(step:number)=>{
    if(stops.length<2||!currentStop)return;
    const to=stops[(stops.indexOf(currentStop)+step+stops.length)%stops.length];
    setSwipeHint(false);openPin(active&&next?.id===to.id?undefined:to.place.id);
  };
  const canBrowse=!!currentStop&&stops.length>1&&!walk&&!sheet&&!site&&!preview&&!finished;
  const openTools=()=>{setPin(undefined);leg.clear();setSheet('guide');};
  const goToNext=()=>{setPin(undefined);leg.clear();};
  const applyAdjustment=(value:MapJourney)=>{if(!busy){goToNext();onApply(value);setChanged(true);closeSheet();}};
  const inPanel=!!sheet||!!site;
  const voiceLabel=t('Sesli rehber','Audio guide','Udhërrëfyes zanor','Ghid audio');
  function toggleSpeech(){
    if(talk){setTalk(false);voice.cancel();return;}
    if(!gps.enabled)gps.toggle();
    setTalk(true);setSheet(undefined);
    void voice.speak(t('Sesli rehber açık. Yaklaştığında durakları anlatacağım.','Audio guide on. I’ll introduce places as you approach.','Udhërrëfyesi u aktivizua. Do të flas kur të afrohesh.','Ghid activ. Îți voi prezenta locurile pe măsură ce te apropii.'));
  }
  return <div className="mj-map-stage jt-stage" data-tour={mode} inert={suspended||undefined}>
    <JourneyMap {...map} onMapLoading={()=>playback.setMapReady(undefined)} onMapReady={playback.setMapReady} routes={paths}
      labels={{...map.labels,tilesUnavailable:t('Harita açılamadı. Geziye programından devam edebilirsin.','Map unavailable. You can continue using your itinerary.','Harta nuk u hap. Vazhdo me programin tënd.','Harta nu s-a deschis. Poți continua din program.')}}
      onSelectLandmark={id=>{if(preview)playback.skip();openPin();setLandmark(id);}}
      tour={{mode,tilt:tilt&&!playback.reduced,progress:preview?playback.progress:1,clock:preview?playback.clock:undefined,completedIds,
        approaching:gps.approaching&&!playback.reduced,conserve:playback.conserve,
        cinematic:preview&&!playback.reduced&&!suspended&&!playback.paused,heading:gps.heading,friends:party.points,
        nextId:active?next?.place.id:undefined,location:gps.location,focusKey:gps.focusKey}}
      selectedPlaceId={selected?.place.id??null}
      onSelectPlace={point=>{if(preview)playback.skip();openPin(point.id);}}/>
    <header className="mj-topbar jt-top">
      {onExit&&<button className="jt-icon" data-autofocus aria-label={t('Haritayı kapat','Close map','Mbyll hartën','Închide harta')} disabled={busy} onClick={onExit}><Icon name="back" size={22}/></button>}
      {!preview&&<div className="jt-city" title={journey.city}>{title}</div>}
      {preview?<button className="jt-skip" onClick={playback.skip}>{t('Atla','Skip','Kalo','Omite')}</button>:
        active?<button className="jt-icon" aria-label={t('Geziyi duraklat','Pause itinerary','Ndalo udhëtimin','Întrerupe călătoria')} onClick={()=>{setPin(undefined);guide.pause();}}><span className="jt-pause"/></button>:
        <button className="jt-icon" disabled={busy||saved} aria-label={saved?t('Kaydedildi','Saved','U ruajt','Salvat'):t('Kaydet','Save','Ruaj','Salvează')} data-guide="journey-save" onClick={onSave}><Icon name={saved?'check':'bookmark'} size={21}/></button>}
    </header>
    {showDays&&<div className="mj-day-tabs jt-days" data-guide="journey-days">
      <div ref={dayStrip}>{days.map(d=><button key={d} disabled={busy} aria-pressed={d===day} onClick={()=>onDay(d)}>{dayLabel(d)}</button>)}</div>
      {days.length>3&&<label><Icon name="chevron" size={18}/><select aria-label={t('Gün seç','Choose day','Zgjidh ditën','Alege ziua')} value={day} disabled={busy} onChange={e=>onDay(Number(e.target.value))}>
        {days.map(d=><option key={d} value={d}>{dayLabel(d)} / {days.length}</option>)}
      </select></label>}
    </div>}
    {!preview&&!inPanel&&<div className="jt-tools">
      {active&&gps.location&&<button className="mj-tour-control" aria-label={t('Konumuma dön','Recenter','Në vendndodhjen time','Recentrează')} onClick={gps.recenter}>
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>
        </svg>
      </button>}
      {isNativePlatform()&&!playback.reduced&&playback.mapReady&&<button className="mj-tour-control" aria-pressed={tilt} aria-label={t('3D harita','3D map','Harta 3D','Hartă 3D')} onClick={()=>setTilt(v=>!v)}>{tilt?'2D':'3D'}</button>}
    </div>}
    <section ref={bottom} className={'mj-panel jt-panel'+(inPanel?' jt-expanded':'')} aria-label={preview?t('Rota önizlemesi','Route preview','Pamja e rrugës','Previzualizare traseu'):title}>
      {preview?<div className="jt-player">
        <button disabled={playback.waiting} aria-label={playback.paused?t('Devam et','Resume','Vazhdo','Continuă'):t('Duraklat','Pause','Ndalo','Pauză')} onClick={playback.pause}>
          {playback.waiting?<Icon name="route"/>:<span className={playback.paused?'jt-play':'jt-pause'}/>}
        </button>
        <div><strong>{journey.city}</strong><span>{playback.waiting?t('Harita hazırlanıyor…','Preparing map…','Po përgatitet harta…','Se pregătește harta…'):t('Rota önizlemesi','Route preview','Pamja e rrugës','Previzualizare traseu')}</span></div>
        <progress ref={meter} aria-label={visibleDay} max={1} value={playback.progress}/>
      </div>:<>
        {!inPanel&&<button className="jt-handle" disabled={busy} aria-label={t('Programı aç','Open itinerary','Hap programin','Deschide programul')}
          onClick={e=>{if(!suppressGripTap.current||e.detail===0)onEdit();}}
          onPointerDown={e=>{
            if(!e.isPrimary||e.button!==0||drag.current)return;
            suppressGripTap.current=false;
            drag.current={pointer:e.pointerId,x:e.clientX,y:e.clientY};
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerCancel={cancelGrip} onLostPointerCapture={cancelGrip}
          onPointerUp={e=>{
            const start=drag.current;
            if(start?.pointer!==e.pointerId)return;
            drag.current=null;
            const dx=Math.abs(e.clientX-start.x),up=start.y-e.clientY;
            // Captured sideways and downward swipes also fire a click in WebKit.
            // Preserve taps and keyboard activation, but open only on an upward drag.
            suppressGripTap.current=dx>8||Math.abs(up)>8;
            if(!busy&&up>28&&up>dx)onEdit();
          }}><span/></button>}
        <div className="jt-inner"
          onTouchStart={e=>{
            const touch=e.touches[0];
            gesture.current=canBrowse&&e.touches.length===1&&!(e.target as Element).closest('button,input,select,summary,details')
              ?{x:touch.clientX,y:touch.clientY}:null;
          }}
          onTouchCancel={()=>{gesture.current=null;}}
          onTouchEnd={e=>{
            const start=gesture.current,end=e.changedTouches[0];gesture.current=null;
            if(!canBrowse||!start||!end)return;
            const dx=end.clientX-start.x;
            if(Math.abs(dx)>46&&Math.abs(dx)>1.8*Math.abs(end.clientY-start.y))browse(dx>0?-1:1);
          }}>
        {party.active&&sheet!=='party'&&<button className="jt-live" onClick={()=>{closeSheet();setSheet('party');}}>
          <Icon name="users" size={16}/>{party.status==='connected'?t('Konum paylaşılıyor','Sharing location','Po ndan vendndodhjen','Partajezi locația')+' · '+(party.points?.length||0)
            :party.status==='joining'?t('Bağlanıyor…','Connecting…','Po lidhet…','Conectare…'):t('Bağlantıyı kontrol et','Check connection','Kontrollo lidhjen','Verifică conexiunea')}<Icon name="chevron" size={14}/>
        </button>}
        {!restricted&&isNativePlatform()&&<TourExtras key={JSON.stringify([map.ownerId,scope,guide.progress?.startedAt])}
          t={t} active={active} visible={playback.visible&&!suspended} menu={sheet==='guide'}
          enabled={gps.enabled} failed={gps.failed} location={gps.location} accuracy={gps.accuracy} measuredAt={gps.measuredAt} toggle={gps.toggle}
          testing={typeof __TRIP_REHEARSAL__!=='undefined'&&__TRIP_REHEARSAL__}/>}
        {site?<JourneyLandmarkCard key={site.id} site={site} voice={voice} onClose={closeSheet}/>:
        sheet==='recap'?<JourneyRecap journey={journey} ownerId={map.ownerId} day={day} meters={meters} walkedMeters={gps.walkedMeters||0}
          completedIds={completedIds} tripId={tripId} accessToken={accessToken} withPhoto={withPhoto} onClose={closeSheet}/>:
        sheet==='party'?<JourneyCompany party={party} enabled={!!gps.enabled} located={!!gps.location&&gps.accuracy!=null&&gps.accuracy<=80} toggle={gps.toggle} onClose={closeSheet}/>:
        sheet==='adapt'?<JourneyAdapt key={scope} journey={journey} day={day} completedIds={completedIds} nextId={next?.place.id}
          initial={previewEdit} location={gps.location} scheduleLegs={scheduleLegs} active={active}
          startedAt={guide.progress?.startedAt} ownerId={map.ownerId} tripId={tripId}
          deferredStopIds={guide.progress?.deferredStopIds} onApply={applyAdjustment} onClose={closeSheet}/>:
        sheet==='guide'?<div className="jt-feature">
          <button className="jt-back" onClick={closeSheet}><Icon name="back" size={16}/>{routeBack}</button>
          {!restricted&&active&&next&&<>
            <small>{t('Haritada yol tarifi','Directions in Maps','Drejtimet në hartë','Indicații în hărți')} · {next.place.name}</small>
            <div className="jt-row">
              <button type="button" disabled={leg.status==='loading'} onClick={()=>void leg.open(true,'transit')}>{t('Toplu taşıma','Public transport','Transport publik','Transport public')}</button>
              <button type="button" disabled={leg.status==='loading'} onClick={()=>void leg.open(true,'driving')}>{t('Araç / taksi rotası','Driving / taxi route','Rrugë për makinë ose taksi','Traseu auto / taxi')}</button>
            </div>
            {leg.status==='failed'&&<p role="alert">{t('Yol tarifi açılamadı.','Directions unavailable.','Udhëzimet mungojnë.','Indicațiile nu sunt disponibile.')}</p>}
          </>}
          {!restricted&&<button className="jt-choice" onClick={()=>openAdapt()}><Icon name="sparkles"/>{adaptLabel}<Icon name="chevron" size={16}/></button>}
          {!restricted&&<><button className="jt-choice" aria-pressed={talk} onClick={toggleSpeech}><Icon name="book"/>{voiceLabel}<span>{talk?t('Açık','On','Aktiv','Activ'):t('Aç','Enable','Aktivizo','Activează')}</span></button>
          <small>{t('Uygulama açıkken konumuna göre yakındaki simgeleri ve durakları anlatır.','Uses location to narrate nearby sights and stops while the app is open.','Tregon për vendet afër duke përdorur vendndodhjen kur aplikacioni është i hapur.','Prezintă obiectivele din apropiere folosind locația cât timp aplicația e deschisă.')}</small>
          <button className="jt-choice" onClick={()=>setSheet('party')}><Icon name="users"/>{partyLabel}<Icon name="chevron" size={16}/></button></>}
          <button className="jt-choice" onClick={()=>onEdit()}><Icon name="calendar"/>{editLabel}<Icon name="chevron" size={16}/></button>
        </div>:<>
        {outside&&!detail&&<button className="jt-live jt-deviation" disabled={leg.status==='loading'} onClick={()=>void leg.open(leg.status==='failed')}>
          <Icon name="route" size={16}/>{t('Rota dışındasın · Yeni yol bul','Off route · Reroute','Jashtë rruge · Gjej rrugë','În afara traseului · Recalculează')}</button>}
        {changed&&onUndo&&<button className="jt-live" disabled={busy} onClick={()=>{onUndo();setChanged(false);}}>
          <Icon name="back" size={16}/>{t('Rota değişikliğini geri al','Undo route change','Zhbëj ndryshimin','Anulează modificarea')}</button>}
        {talk&&<button className="jt-live" aria-pressed="true" onClick={toggleSpeech}><Icon name="book" size={16}/>{signals.story?.name||voiceLabel} · {t('Kapat','Turn off','Fike','Oprește')}</button>}
        {guide.failed?<><p role="alert">{t('İlerlemen okunamadı. Kayıtlarına dokunulmadı.','Could not read progress. Your records are intact.','Progresi nuk u lexua. Të dhënat u ruajtën.','Progresul nu a putut fi citit. Datele sunt intacte.')}</p><button className="jt-primary" onClick={guide.retry}>{retry}</button></>:
        detail?<><div className="jt-place"><JourneyPlacePhoto place={withPhoto(detail.place)} compact/><div><small>{visibleDay} · {detail.order+1}/{stops.length}</small><strong>{detail.place.name}</strong><span>{detail.durationMinutes} {min}</span></div></div>
          <div className="jt-row"><button onClick={()=>setPin(undefined)}>{returnLabel}</button><button onClick={()=>onEdit(detail.place.id)}>{t('Durak ayrıntısı','Stop details','Detajet e ndalesës','Detaliile opririi')}</button></div></>:
        walk?<><div className="jt-heading"><strong>{next?.place.name}</strong><button onClick={leg.clear} aria-label={returnLabel}><Icon name="close" size={18}/></button></div>
          <p>{fmt(walk.route.distanceMeters/1000)} km · {Math.ceil(walk.route.durationSeconds/60)} {min}</p>
          <ol className="jt-steps">{walk.route.steps.map((step,i)=><li key={i}>{step.instruction} · {Math.round(step.distanceMeters)} m</li>)}</ol>
          <div className="jt-row"><button onClick={leg.clear}>{returnLabel}</button><button onClick={()=>void leg.open(true)}>{t('Haritalar’da aç','Open in Maps','Hap te Hartat','Deschide în Hărți')}</button></div>
        </>:active&&next&&place?<><div className="jt-place" aria-live="polite">
          {place.imageUrl?<JourneyPlacePhoto place={place} compact/>:<span className="jt-number" aria-hidden="true">{next.order+1}</span>}
          <div key={next.id}><small>{signals.near?t('Durağa yaklaştın','Approaching stop','Je afër ndalesës','Te apropii de oprire'):t('Sıradaki durak','Next stop','Ndalesa tjetër','Următoarea oprire')}</small>
            <strong>{place.name}</strong><span>{distance!==undefined
              ? (distance<1?Math.round(distance*1000)+' m':fmt(distance)+' km')+' · '+t('kuş uçuşu','straight line','në vijë të drejtë','în linie dreaptă')+
                (distance>=.055?' · ≈ '+Math.ceil(distance*60/4.5)+' '+min:'')
              :previousLeg?fmt(previousLeg.distanceMeters/1000)+' km · '+Math.ceil(previousLeg.durationSeconds/60)+' '+t('dk yürüyüş','min walk','min ecje','min pe jos')
              :next.durationMinutes+' '+min+' · '+t('ziyaret','visit','vizitë','vizită')}</span></div>
          {!restricted&&isNativePlatform()&&<button className="jt-gps" aria-pressed={gps.enabled} onClick={gps.toggle} aria-label={gps.enabled?t('Konumu kapat','Stop location','Ndalo vendndodhjen','Oprește localizarea'):t('Konumumu göster','Show my location','Shfaq vendndodhjen','Arată locația mea')}><Icon name="compass"/></button>}
        </div>
        {gps.failed&&<p role="status">{t('Konum alınamadı. Geziye devam edebilirsin.','Location unavailable. You can continue.','Vendndodhja mungon. Mund të vazhdosh.','Poziție indisponibilă. Poți continua.')}</p>}
        {gps.enabled&&!gps.location&&!gps.failed&&<p role="status">{t('Konum aranıyor…','Locating…','Po kërkohet vendndodhja…','Se caută poziția…')}</p>}
        <button className="jt-primary" key={next.id} onClick={e=>advance(e,guide.complete)}><Icon name="check"/>{t('Durağı tamamla','Complete stop','Përfundo ndalesën','Bifează oprirea')}</button>
        <div className="jt-row">
          {!restricted&&<button disabled={leg.status==='loading'} onClick={()=>void leg.open(leg.status==='failed')}><Icon name="route" size={17}/>{leg.status==='loading'?'…':leg.status==='failed'?t('Haritalar’da aç','Open in Maps','Hap te Hartat','Deschide în Hărți'):t('Yol tarifi','Directions','Udhëzime','Indicații')}</button>}
          {stops.length-completed>1&&<button onClick={guide.later}>{t('Sonraya bırak','Visit later','Lëre për më vonë','Amână')}</button>}
          <button onClick={openTools}><Icon name="sparkles" size={16}/>{t('Rehber','Guide','Guidë','Ghid')}</button>
        </div>
        {!restricted&&!changed&&!outside&&!suspended&&playback.visible&&!busy&&!talk&&!party.active&&
          <JourneyTip journey={journey} day={day} completedIds={completedIds} nextId={next.place.id} scheduleLegs={scheduleLegs}
            active startedAt={guide.progress?.startedAt} ownerId={map.ownerId} tripId={tripId} onPreview={openAdapt}
            deferredStopIds={guide.progress?.deferredStopIds} onApply={applyAdjustment}/>}
        </>:<>
          <div className="jt-heading"><div>
            <strong role="status">{finished?doneLabel:guide.progress?.startedAt?t('Kaldığın yerden','Pick up where you left off','Vazhdo ku e le','Continuă de unde ai rămas'):
              !stops.length?t('Bu gün boş','No stops today','Dita është bosh','Nicio oprire azi'):t('Rotan hazır','Your route is ready','Rruga është gati','Traseul e gata')}</strong>
            <p>{guide.progress?.startedAt&&!finished?completed+'/'+stats:stats}</p></div>
            {canPlay&&<button aria-label={t('Önizlemeyi tekrar oynat','Replay preview','Riluaj pamjen','Reia previzualizarea')} onClick={()=>{setPin(undefined);playback.replay();}}><Icon name="refresh" size={20}/></button>}
          </div>
          {restricted?<p role="status">{t('Apple Haritalar durakları program listesinde.','Apple Maps stops are in the itinerary list.','Ndalesat e Apple Maps janë në listë.','Opririle Apple Maps apar în program.')}</p>:
            !hasPath&&stops.length>1&&<p role="status">{loading?t('Yürüyüş yolu hesaplanıyor…','Finding a walking route…','Po llogaritet rruga…','Se calculează drumul…'):t('Yürüyüş yolu yüklenemedi.','Walking route unavailable.','Rruga nuk u ngarkua.','Traseul pietonal nu este disponibil.')}
            {!loading&&<button className="jt-retry" onClick={onRetry}>{retry}</button>}</p>}
          {!stops.length?<button className="jt-primary" onClick={()=>onEdit()}>{editLabel}</button>:
            finished&&day<journey.dayCount?<button className="jt-primary" onClick={e=>advance(e,()=>onDay(day+1))}>{dayLabel(day+1)}<Icon name="chevron"/></button>:
            <button className="jt-primary" disabled={busy||!guide.progress} onClick={e=>advance(e,guide.start)}><Arrow/>
              {busy?t('Kaydediliyor…','Saving…','Duke ruajtur…','Se salvează…'):finished?t('Yeniden başlat','Restart','Rinis','Reîncepe'):
                guide.progress?.startedAt?t('Rotaya devam et','Resume route','Vazhdo rrugën','Continuă traseul'):t('Rotayı başlat','Start route','Nis rrugën','Pornește pe traseu')}
            </button>}
          <div className="jt-row">
            {!!stops.length&&<button disabled={busy} data-guide="journey-edit" onClick={()=>onEdit()}>{editLabel}</button>}
            {finished?<button ref={recapButton} onClick={openRecap}><Icon name="trophy" size={16}/>{t('Gezi özeti','Trip recap','Përmbledhja','Rezumat')}</button>:
              !!stops.length&&!restricted&&<button disabled={busy} onClick={()=>openAdapt()}><Icon name="sparkles" size={16}/>{adaptLabel}</button>}
          </div>
        </>}
        {canBrowse&&<div className="jt-browse">
          <button onClick={()=>browse(-1)} aria-label={t('Önceki durağı göster','View previous stop','Shiko ndalesën e mëparshme','Vezi oprirea anterioară')}><Icon name="back" size={15}/></button>
          <span>{!detail&&!active?currentStop?.place.name:swipeHint?t('Duraklara kaydır','Swipe for stops','Rrëshqit për ndalesat','Glisează între opriri'):(currentStop?.order??0)+1+' / '+stops.length}</span>
          <button onClick={()=>browse(1)} aria-label={t('Sonraki durağı göster','View next stop','Shiko ndalesën tjetër','Vezi oprirea următoare')}><Icon name="chevron" size={15}/></button>
        </div>}
        </>}
        {leg.status==='failed'&&<p role="alert">{t('Yol tarifi açılamadı.','Directions unavailable.','Udhëzimet mungojnë.','Indicațiile nu sunt disponibile.')}</p>}
        {voice.failed&&<p role="alert">{t('Bu dilde ses açılamadı.','Voice unavailable for this language.','Zëri nuk ofrohet në këtë gjuhë.','Voce indisponibilă pentru această limbă.')}</p>}
        {(message||guide.error)&&<p role="alert">{message||guide.error}</p>}
        {attribution&&<small className="jt-source">{attribution}{attribution.includes('FOSSGIS')&&!playback.mapReady&&<> · <button type="button" onClick={()=>void openExternal('https://www.openstreetmap.org/fixthemap')}>{t('Haritayı düzelt','Fix the map','Korrigjo hartën','Corectează harta')}</button></>}</small>}
        </div>
      </>}
    </section>
  </div>;
}
