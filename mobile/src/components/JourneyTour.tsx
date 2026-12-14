import { useEffect, useMemo, useRef, useState } from 'react';
import { distanceKm } from '../../../lib/travel-assistant/places';
import { useI18n } from '../lib/i18n';
import { DATE_LOCALES } from '../lib/locale';
import { openExternal } from '../lib/native';
import { isNativePlatform } from '../lib/capacitor';
import { journeyDayStops, type JourneyPlace, type MapJourney } from '../lib/mapJourney';
import { useTourLocation, useTourPlayback, useWalkToStop } from '../lib/journeyTour';
import type { JourneyMapProps } from './journeyMapTypes';
import type { TourGuide } from './JourneyLiveGuide';
import { Icon } from './Icon';
import { JourneyMap } from './JourneyMap';
import { JourneyPlacePhoto } from './JourneyPlacePhoto';
import './journey-tour.css';

type Props={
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

export function JourneyTour({journey,day,guide,map,autoPlay,suspended,loading,unavailable,restricted,meters,minutes,source,saving,saved,message,withPhoto,onExit,onEdit,onSave,onDay,onRetry}:Props) {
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
  const [tilt, setTilt]=useState(true);
  const gps=useTourLocation(active && !restricted && !suspended,playback.visible,scope);
  const leg=useWalkToStop(scope+':'+(next?.id??''),active?next?.place:undefined,gps.location,locale);
  const walk=leg.walk;
  const attribution=walk?.route.attribution||source;
  const paths=useMemo(()=>walk ? [{id:day+':walk',day,coordinates:walk.route.coordinates.map(([lng,lat]):[number,number]=>[lat,lng])}] : map.routes,[day,walk,map.routes]);
  const [pin,setPin]=useState<string>();
  const selected=stops.find(s=>s.place.id===pin);
  const place=next&&withPhoto(next.place);
  const [shareFailure,setShareFailure]=useState(false);
  const scroll=useRef<HTMLDivElement>(null);
  const drag=useRef<number|null>(null);
  const busy=saving||guide.preparing;
  const days=Array.from({length:journey.dayCount},(_,i)=>i+1);
  const visibleDay=dayLabel(day);
  useEffect(()=>{
    setPin(undefined);setShareFailure(false);
  },[day,active]);
  useEffect(()=>{
    const bar=scroll.current;
    const tab=bar?.querySelector<HTMLElement>('[aria-pressed=true]');
    if(tab&&bar)bar.scrollLeft=tab.offsetLeft+tab.offsetWidth/2-bar.clientWidth/2;
  },[day,preview,active]);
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
  async function share(){
    setShareFailure(false);
    try{await navigator.share({title:journey.city,text:[journey.city+' · '+visibleDay,stats,...stops.map(s=>s.place.name)].join('\n')});}
    catch(e){if(!(e instanceof Error && e.name==='AbortError'))setShareFailure(true);}
  }
  return <div className="mj-map-stage jt-stage" data-tour={mode} inert={suspended||undefined}>
    <JourneyMap {...map} onMapReady={playback.setMapReady} routes={paths}
      labels={{...map.labels,tilesUnavailable:t('Harita açılamadı. Geziye programından devam edebilirsin.','Map unavailable. You can continue using your itinerary.','Harta nuk u hap. Vazhdo me programin tënd.','Harta nu s-a deschis. Poți continua din program.')}}
      tour={{mode,tilt:tilt&&!playback.reduced,progress:preview?playback.progress:1,completedIds,
        nextId:active?next?.place.id:undefined,location:gps.location,focusKey:gps.focusKey}}
      selectedPlaceId={selected?.place.id??null}
      onSelectPlace={point=>{if(preview)playback.skip();setPin(point.id);leg.clear();}}/>
    <header className="mj-topbar jt-top">
      {onExit&&<button className="jt-icon" data-autofocus aria-label={t('Haritayı kapat','Close map','Mbyll hartën','Închide harta')} disabled={busy} onClick={onExit}><Icon name="back" size={22}/></button>}
      {!preview&&<div className="jt-city" title={journey.city}>{title}</div>}
      {preview?<button className="jt-skip" onClick={playback.skip}>{t('Atla','Skip','Kalo','Omite')}</button>:
        active?<button className="jt-icon" aria-label={t('Geziyi duraklat','Pause itinerary','Ndalo udhëtimin','Întrerupe călătoria')} onClick={()=>{setPin(undefined);guide.pause();}}><span className="jt-pause"/></button>:
        <button className="jt-icon" disabled={busy||saved} aria-label={saved?t('Kaydedildi','Saved','U ruajt','Salvat'):t('Kaydet','Save','Ruaj','Salvează')} data-guide="journey-save" onClick={onSave}><Icon name={saved?'check':'bookmark'} size={21}/></button>}
    </header>
    {!preview&&!active&&days.length>1&&<div className="mj-day-tabs jt-days" data-guide="journey-days">
      <div ref={scroll}>{days.map(d=><button key={d} disabled={busy} aria-pressed={d===day} onClick={()=>onDay(d)}>{dayLabel(d)}</button>)}</div>
      {days.length>3&&<label><Icon name="chevron" size={18}/><select aria-label={t('Gün seç','Choose day','Zgjidh ditën','Alege ziua')} value={day} disabled={busy} onChange={e=>onDay(Number(e.target.value))}>
        {days.map(d=><option key={d} value={d}>{dayLabel(d)} / {days.length}</option>)}
      </select></label>}
    </div>}
    {!preview&&<div className="jt-tools">
      {active&&gps.location&&<button className="mj-tour-control" aria-label={t('Konumuma dön','Recenter','Në vendndodhjen time','Recentrează')} onClick={gps.recenter}><Icon name="compass" size={20}/></button>}
      {isNativePlatform()&&!playback.reduced&&playback.mapReady&&<button className="mj-tour-control" aria-pressed={tilt} aria-label={t('3D harita','3D map','Harta 3D','Hartă 3D')} onClick={()=>setTilt(v=>!v)}>{tilt?'2D':'3D'}</button>}
    </div>}
    <section className="mj-panel jt-panel" aria-label={preview?t('Rota önizlemesi','Route preview','Pamja e rrugës','Previzualizare traseu'):title}>
      {preview?<div className="jt-player">
        <button disabled={playback.waiting} aria-label={playback.paused?t('Devam et','Resume','Vazhdo','Continuă'):t('Duraklat','Pause','Ndalo','Pauză')} onClick={playback.pause}>
          {playback.waiting?<Icon name="route"/>:<span className={playback.paused?'jt-play':'jt-pause'}/>}
        </button>
        <div><strong>{journey.city}</strong><span>{playback.waiting?t('Harita hazırlanıyor…','Preparing map…','Po përgatitet harta…','Se pregătește harta…'):t('Rota önizlemesi','Route preview','Pamja e rrugës','Previzualizare traseu')}</span></div>
        <progress aria-label={visibleDay} max={1} value={playback.progress}/>
      </div>:<>
        <button className="jt-handle" disabled={busy} aria-label={t('Programı aç','Open itinerary','Hap programin','Deschide programul')} onClick={()=>onEdit()}
          onPointerDown={e=>{drag.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId);}}
          onPointerCancel={()=>{drag.current=null;}}
          onPointerUp={e=>{if(drag.current!==null&&drag.current-e.clientY>28)onEdit();drag.current=null;}}><span/></button>
        <div className="jt-inner">
        {guide.failed?<><p role="alert">{t('İlerlemen okunamadı. Kayıtlarına dokunulmadı.','Could not read progress. Your records are intact.','Progresi nuk u lexua. Të dhënat u ruajtën.','Progresul nu a putut fi citit. Datele sunt intacte.')}</p><button className="jt-primary" onClick={guide.retry}>{retry}</button></>:
        detail?<><div className="jt-place"><JourneyPlacePhoto place={withPhoto(detail.place)} compact/><div><small>{visibleDay} · {detail.order+1}/{stops.length}</small><strong>{detail.place.name}</strong><span>{detail.durationMinutes} {min}</span></div></div>
          <div className="jt-row"><button onClick={()=>setPin(undefined)}>{returnLabel}</button><button onClick={()=>onEdit(detail.place.id)}>{t('Durak ayrıntısı','Stop details','Detajet e ndalesës','Detaliile opririi')}</button></div></>:
        walk?<><div className="jt-heading"><strong>{next?.place.name}</strong><button onClick={leg.clear} aria-label={returnLabel}><Icon name="close" size={18}/></button></div>
          <p>{fmt(walk.route.distanceMeters/1000)} km · {Math.ceil(walk.route.durationSeconds/60)} {min}</p>
          <ol className="jt-steps">{walk.route.steps.map((step,i)=><li key={i}>{step.instruction} · {Math.round(step.distanceMeters)} m</li>)}</ol>
          <div className="jt-row"><button onClick={leg.clear}>{returnLabel}</button><button onClick={()=>void leg.open(true)}>{t('Haritalar’da aç','Open in Maps','Hap te Hartat','Deschide în Hărți')}</button></div>
        </>:active&&next&&place?<><div className="jt-place" aria-live="polite">
          {place.imageUrl?<JourneyPlacePhoto place={place} compact/>:<span className="jt-number" aria-hidden="true">{next.order+1}</span>}
          <div><small>{t('Sıradaki durak','Next stop','Ndalesa tjetër','Următoarea oprire')}</small>
            <strong>{place.name}</strong><span>{distance!==undefined
              ? (distance<1?Math.round(distance*1000)+' m':fmt(distance)+' km')+' · '+t('kuş uçuşu','straight line','në vijë të drejtë','în linie dreaptă')
              :next.durationMinutes+' '+min+' · '+t('ziyaret','visit','vizitë','vizită')}</span></div>
          {!restricted&&isNativePlatform()&&<button className="jt-gps" aria-pressed={gps.enabled} onClick={gps.toggle} aria-label={gps.enabled?t('Konumu kapat','Stop location','Ndalo vendndodhjen','Oprește localizarea'):t('Konumumu göster','Show my location','Shfaq vendndodhjen','Arată locația mea')}><Icon name="compass"/></button>}
        </div>
        {gps.failed&&<p role="status">{t('Konum alınamadı. Geziye devam edebilirsin.','Location unavailable. You can continue.','Vendndodhja mungon. Mund të vazhdosh.','Poziție indisponibilă. Poți continua.')}</p>}
        {gps.enabled&&!gps.location&&<p role="status">{t('Konum aranıyor…','Locating…','Po kërkohet vendndodhja…','Se caută poziția…')}</p>}
        <button className="jt-primary" key={next.id} onClick={guide.complete}><Icon name="check"/>{t('Durağı tamamla','Complete stop','Përfundo ndalesën','Bifează oprirea')}</button>
        <div className="jt-row">
          {!restricted&&<button disabled={leg.status==='loading'} onClick={()=>void leg.open(leg.status==='failed')}><Icon name="route" size={17}/>{leg.status==='loading'?'…':leg.status==='failed'?t('Haritalar’da aç','Open in Maps','Hap te Hartat','Deschide în Hărți'):t('Yol tarifi','Directions','Udhëzime','Indicații')}</button>}
          {stops.length-completed>1&&<button onClick={guide.later}>{t('Sonraya bırak','Visit later','Lëre për më vonë','Amână')}</button>}
          <button onClick={()=>onEdit()}>{t('Program','Itinerary','Programi','Program')}</button>
        </div></>:<>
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
            finished&&day<journey.dayCount?<button className="jt-primary" onClick={()=>onDay(day+1)}>{dayLabel(day+1)}<Icon name="chevron"/></button>:
            <button className="jt-primary" disabled={busy||!guide.progress} onClick={()=>void guide.start()}><Arrow/>
              {busy?t('Kaydediliyor…','Saving…','Duke ruajtur…','Se salvează…'):finished?t('Yeniden başlat','Restart','Rinis','Reîncepe'):
                guide.progress?.startedAt?t('Rotaya devam et','Resume route','Vazhdo rrugën','Continuă traseul'):t('Rotayı başlat','Start route','Nis rrugën','Pornește pe traseu')}
            </button>}
          <div className="jt-row">
            {!!stops.length&&<button disabled={busy} data-guide="journey-edit" onClick={()=>onEdit()}>{editLabel}</button>}
            {finished&&typeof navigator.share==='function'&&<button onClick={()=>void share()}><Icon name="share" size={16}/>{t('Özeti paylaş','Share recap','Ndaj përmbledhjen','Distribuie rezumatul')}</button>}
          </div>
        </>}
        {leg.status==='failed'&&<p role="alert">{t('Yol tarifi açılamadı.','Directions unavailable.','Udhëzimet mungojnë.','Indicațiile nu sunt disponibile.')}</p>}
        {shareFailure&&<p role="alert">{t('Özet paylaşılamadı.','Could not share.','Ndarja dështoi.','Partajarea a eșuat.')}</p>}
        {(message||guide.error)&&<p role="alert">{message||guide.error}</p>}
        {attribution&&<small className="jt-source">{attribution}{attribution.includes('FOSSGIS')&&!playback.mapReady&&<> · <button type="button" onClick={()=>void openExternal('https://www.openstreetmap.org/fixthemap')}>{t('Haritayı düzelt','Fix the map','Korrigjo hartën','Corectează harta')}</button></>}</small>}
        </div>
      </>}
    </section>
  </div>;
}
