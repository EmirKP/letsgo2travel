import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Sheet } from './Sheet';
import { tripSummary,closeTravelPlan } from '../lib/journeyCompletion';
import { updateCockpitTrip } from '../lib/supabaseData';
import { clearActiveTripContext } from '../lib/activeTripContext';
import { finishFlightReminders } from '../lib/liveActivity';
import { endJourneyLiveActivity } from '../lib/journeyLiveActivity';
import type { AuthUser, TravelNowResult } from '../types';
import type { TravelDayView } from '../hooks/useTravelDay';
import type { JourneyGuideIntent } from '../lib/journeyGuideIntent';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import { tripClock } from '../lib/travelDay';
import { getTravelNow } from '../lib/api';
import { CountryFlag } from './CountryFlag';
import { Icon } from './Icon';
import { TravelDayBudget } from './TravelDayBudget';
import { DeparturePlan, TravelPrep } from './TravelDeparture';
import './travel-day.css';

type Weather=TravelNowResult['weather'];
const readings=new Map<string,{at:number;weather:Weather}>();
const loading=new Map<string,Promise<Weather>>();
const interval=20*60_000;
function useDayWeather(view:TravelDayView,offline:boolean,refresh?:number,example?:Weather){
  const {locale}=useI18n();
  // Only the destination area, rounded to ~10 km when there is no catalog match.
  const center=example?undefined:view.city?.center||view.plan?.center;
  const lat=center?+center.latitude.toFixed(view.city?2:1):undefined;
  const lon=center?+center.longitude.toFixed(view.city?2:1):undefined;
  const id=JSON.stringify([lat,lon,locale]);
  const [value,setValue]=useState<{id:string;weather:Weather}>();
  const slot=Math.floor(view.now/interval);
  useEffect(()=>{
    if(lat===undefined||lon===undefined)return;
    // A reconnect must not join a request from a lost connection.
    if(offline){loading.delete(id);return;}
    let current=true;
    const load=()=>{
      if(document.hidden)return;
      document.removeEventListener('visibilitychange',load);
      const last=readings.get(id);
      if(last&&Date.now()>=last.at&&Date.now()-last.at<interval&&!refresh){
        setValue({id,weather:last.weather});return;
      }
      const op:Promise<Weather> = loading.get(id)||getTravelNow({latitude:lat,longitude:lon,interest:'culture',budget:'flexible',locale})
        .then(({data})=>{
          const w=data.weather;
          if(!w||!Number.isFinite(w.temperature)||!Number.isFinite(w.weatherCode)||!w.timeZone||!w.localTime)throw Error('no-weather');
          if(loading.get(id)!==op)return w;
          if(readings.size>=8)readings.delete(readings.keys().next().value!);
          readings.set(id,{at:Date.now(),weather:w});
          return w;
        }).finally(()=>{if(loading.get(id)===op)loading.delete(id);});
      loading.set(id,op);
      void op.then(weather=>{if(current)setValue({id,weather});}).catch(()=>{if(current)setValue(undefined);});
    };
    // A reconnect while the app is in the background must resume on return.
    if(document.hidden)document.addEventListener('visibilitychange',load);
    else load();
    return ()=>{current=false;document.removeEventListener('visibilitychange',load);};
  },[id,lat,lon,locale,refresh,slot,offline]);
  if(example)return example;
  if(!value||value.id!==id)return;
  const weather=value.weather;
  const clock=tripClock(view.now,weather.timeZone);
  const age=Date.parse(clock.date+'T'+clock.time+'Z')-Date.parse(weather.localTime+'Z');
  return age>=-5*60000&&age<60*60000?weather:undefined;
}

type Props={view:TravelDayView;user:AuthUser|null;owner?:string|null;refresh?:number;onFinish:()=>void;onPack?:()=>void;cached?:boolean;
  offline?:boolean;
  example?:{weather:Weather;pocket:{currency:string;limit:number;spent:number};nextLabel:string};
  onOpenDay?:(intent:JourneyGuideIntent)=>void;onTrip:(id:string)=>void;onPlans:()=>void};
export function TravelDay({view,user,owner,onOpenDay,onTrip,onPlans,refresh,onFinish,onPack,example,cached,offline=false}:Props){
  const {locale,dateLocale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const {plan,city,trip,day,total,intent,stops,next,done,active,started,complete,flight,walk}=view;
  const weather=useDayWeather(view,offline,refresh,example?.weather);
  const {upcoming,departure,returning,tomorrow}=view;
  const preparing=upcoming!==undefined||!!departure;
  const local=preparing&&departure?tripClock(view.now,departure.zone):view.local;
  const hour=Number(local.time.slice(0,2));
  const greeting=hour<5||hour>=22?t('İyi geceler','Good night','Natën e mirë','Noapte bună')
    :hour<12?t('Günaydın','Good morning','Mirëmëngjes','Bună dimineața')
    :hour<18?t('İyi günler','Good afternoon','Mirëdita','Bună ziua')
    :t('İyi akşamlar','Good evening','Mirëmbrëma','Bună seara');
  const raw=user?.user_metadata?.full_name||user?.user_metadata?.name;
  const first=typeof raw==='string'&&!raw.includes('@')?raw.trim().split(/\s+/)[0]:'';
  const code=city?.countryCode||trip?.destinationCode;
  const photo=city?.heroPhoto||city?.photo;
  const destination=view.name||t('Gezim','My trip','Udhëtimi im','Călătoria mea');
  const longest=Math.max(...destination.split(/[\s-]+/u).map(word=>word.length));
  const nameSize=longest>=14?'compact':destination.length>24?'wide':destination.length>12||longest>=10?'long':undefined;
  const date=(iso:string)=>formatAppDate(new Date(iso+'T12:00:00'),dateLocale,{day:'numeric',month:'short'});
  const dayLabel=t(day+'. gün','Day '+day,'Dita '+day,'Ziua '+day);
  const remaining=view.end?Math.round((Date.parse(view.end)-Date.parse(local.date))/86400000):null;
  const hours=flight&&Math.floor(flight.minutes/60);
  const minutes=flight&&flight.minutes%60;
  const countdown=[hours?hours+t(' sa','h',' orë',' h'):'',minutes?minutes+t(' dk','m',' min',' min'):''].filter(Boolean).join(' ');
  const left=remaining===0?countdown||t('Bugün','Today','Sot','Azi'):remaining===1?t('Yarın','Tomorrow','Nesër','Mâine')
    :t(remaining+' gün sonra','In '+remaining+' days','Pas '+remaining+' ditësh','Peste '+remaining+' zile');
  const scope=JSON.stringify([trip?'trip':'walk',trip?.id||plan?.id]);
  const open=()=>preparing&&trip?onTrip(trip.id):intent&&onOpenDay?onOpenDay(intent):trip?onTrip(trip.id):onPlans();
  const title=t('Bugünün programı','Today’s itinerary','Programi i sotëm','Planul de azi');
  const pending=trip?.checklistItems.find(item=>item.kind==='event'&&!item.completed&&item.eventLocalDate===local.date)
    ||trip?.checklistItems.find(item=>item.kind!=='event'&&!item.completed);
  const kicker=done?t('Gün tamamlandı','Day complete','Dita përfundoi','Zi încheiată'):
    next?started?t('Sıradaki durak','Next stop','Ndalesa tjetër','Următoarea oprire'):t('İlk durak','First stop','Ndalesa e parë','Prima oprire'):
    pending?.kind==='event'?t('Bugünkü etkinlik','Today’s event','Aktiviteti i sotëm','Evenimentul de azi'):
    pending?t('Hatırlatma','Reminder','Kujtesë','Memento'):t('Seyahatin','Your trip','Udhëtimi yt','Călătoria ta');
  const offlineLabel=t('Çevrimdışı programı aç','Open offline itinerary','Hap programin pa internet','Deschide programul offline');
  const review=cached?offlineLabel:t('Günü incele','Review my day','Shiko ditën','Vezi ziua');
  const action=view.finalStart?t('Seyahati bitir','Finish trip','Përfundo udhëtimin','Încheie călătoria'):cached||done?review:
    active||started?t('Gezime devam et','Continue my walk','Vazhdo shëtitjen','Continuă plimbarea'):
    plan?t('Rotamı aç','Open my route','Hap itinerarin','Deschide traseul'):t('Programımı aç','Open my day','Hap programin','Deschide programul');
  const headline=done?t('Tüm durakları gezdin','Every stop visited','Vizitove çdo ndalesë','Ai văzut toate opririle'):
    next?.place.name||pending?.label||title;
  const dateText=date(local.date);
  const soon=departure&&departure.minutes<=24*60;
  const countdownLabel=soon?t('Kalkışa kalan süre','Until departure','Deri në nisje','Până la decolare'):
    upcoming===undefined?t('Yaklaşan uçuş','Upcoming flight','Fluturimi i ardhshëm','Zborul următor'):
    upcoming===1?t('Yarın yola çıkıyorsun','You leave tomorrow','Nisesh nesër','Pleci mâine'):
    t('Yola çıkmana '+upcoming+' gün','Leaving in '+upcoming+' days','Nisja pas '+upcoming+' ditësh','Pleci în '+upcoming+' zile');
  const weatherTip=weather&&(weather.precipitation>0||weather.weatherCode>=51)?
    t('Yağış var. Kapalı durakları öne alabilirsin.','Wet weather. Consider indoor stops first.','Ka reshje. Fillo me vendet e mbyllura.','Sunt precipitații. Începe cu opririle în interior.'):
    weather&&weather.temperature>=30?t('Sıcak bir gün. Öğle saatlerini gölgede planla.','Hot day. Plan a shaded midday break.','Ditë e nxehtë. Planifiko pushim në hije.','E cald. Planifică o pauză la umbră la prânz.'):
    weather&&weather.temperature<=5?t('Soğuk bir gün. Kısa yürüyüşleri tercih et.','Cold day. Try shorter walks.','Ditë e ftohtë. Zgjidh ecje të shkurtra.','E frig. Alege plimbări scurte.'):undefined;
  const forecast=weather&&(weather.weatherCode===0||weather.weatherCode===1)?'sun':'cloud';
  return <div className="td-day">
    <header className={'td-hero'+(photo?'':' td-abstract')} data-name-size={nameSize}>
      {photo?<img className="td-photo" fetchPriority="high" src={photo} alt=""/>:
        <svg className="td-trail" viewBox="0 0 260 160" fill="none" aria-hidden="true">
          <path d="M5 153C110 174 232 124 178 84S104 128 182 86L249 26" stroke="white" strokeDasharray="5 7" strokeWidth="2.5" strokeLinecap="round"/>
          <path d="m210 28 43-13-12 46-9-22Z" fill="#ffd448"/>
        </svg>}
      <div className="td-meta">
        <span>{preparing&&departure&&departure.origin+' · '}{dateText}{view.zone&&<> · <time>{local.time.slice(0,5)}</time></>}</span>
        {weather&&<span className="td-weather">{forecast==='sun'&&(hour<6||hour>=20)?
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.9 15.1A9.4 9.4 0 0 1 9 3.1 9.5 9.5 0 1 0 20.9 15.1Z"/></svg>:
          <Icon name={forecast} size={19}/>}{Math.round(weather.temperature)}°C <span>{weather.description}</span></span>}
      </div>
      <div className="td-words">
        <p>{greeting}{first&&first.length<=22?', '+first:''}</p>
        <h1 id="rh-title"><span className="td-name">{destination}</span>{code&&<span className="td-flag" aria-hidden="true"><CountryFlag code={code}/></span>}</h1>
        {preparing?<div className="td-days">
          <strong>{countdownLabel}</strong>
          {!soon&&view.end&&<span> · {date(trip?.startDate||plan?.startDate||view.end)}</span>}
        </div>:<div className="td-days"><strong>{dayLabel}</strong><span>/ {t(total+' gün',total+' '+(total===1?'day':'days'),total+' ditë',total+' '+(total===1?'zi':'zile'))}</span>
          {total>1&&total<=14&&<div aria-hidden="true">{Array.from({length:total},(_,i)=><i className={i<day?'td-filled':''} key={i}/>)}</div>}
          {total>14&&<div aria-hidden="true" className="td-day-meter"><i className="td-filled" style={{width:Math.min(100,Math.max(0,day/total*100))+'%'}}/></div>}
        </div>}
      </div>
    </header>
    {preparing?<TravelPrep cached={cached} example={example?.nextLabel} key={JSON.stringify([scope,owner])} view={view} open={open} owner={owner}/>:<div className="td-pass">
      <div className="td-main">
        <div className="td-row td-stop">
          <div className="td-place">
            <span className="td-kicker">{kicker}</span>
            <h2>{headline}</h2>
            {view.unreadable&&<p role="status">{t('İlerleme okunamadı.','Progress unavailable.','Ecuria nuk u lexua.','Progres indisponibil.')}</p>}
          </div>
          {stops.length>0&&!view.unreadable?<div className="td-progress" data-digits={String(stops.length).length} role="img" aria-label={complete+' / '+stops.length+' '+t('durak tamamlandı','stops completed','ndalesa të përfunduara','opriri încheiate')}>
            <svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28"/><circle cx="32" cy="32" r="28" pathLength="100" strokeDasharray="100" strokeDashoffset={100-100*complete/stops.length}/></svg>
            {done?<Icon name="check" size={22}/>:<span>{complete}<small>/{stops.length}</small></span>}
          </div>:<span className="td-calendar"><Icon name="calendar" size={24}/></span>}
          {next&&<p className="td-timings">
            {next.fixedTime&&<time><Icon name="clock" size={15}/>{next.fixedTime}</time>}
            {typeof walk==='number'&&walk>0&&<span>{walk} {t('dk yürüyüş','min walk','min ecje','min pe jos')}</span>}
            <span>{next.durationMinutes} {t('dk ziyaret','min visit','min vizitë','min vizită')}</span>
          </p>}
        </div>
        <button type="button" className="td-go" onClick={view.finalStart?onFinish:open}><Icon name={done?'trophy':plan?'route':'calendar'} size={22}/>{example&&!done?example.nextLabel:action}<Icon name="chevron" size={18}/></button>
        {view.finalStart&&<button className="td-review" type="button" onClick={open}>{review}</button>}
      </div>
      {weatherTip&&!done&&<p className="td-tip"><Icon name="cloud" size={16}/>{weatherTip}</p>}
      {tomorrow&&onOpenDay&&<button type="button" className="td-next-day" onClick={()=>onOpenDay(tomorrow.intent)}>
        <Icon name="calendar" size={18}/><span>{plan?.startDate||trip?t('Yarın','Tomorrow','Nesër','Mâine'):t('Sonraki gün','Next day','Dita tjetër','Ziua următoare')} · {tomorrow.count} {t('durak','stops','ndalesa','opriri')}
          <strong>{tomorrow.first.fixedTime&&tomorrow.first.fixedTime+' · '}{tomorrow.first.place.name}</strong></span>
        <Icon name="chevron" size={17}/></button>}
      {returning&&<DeparturePlan temporary={!!example} key={returning.at} flight={returning} owner={owner} now={view.now}/>}
      <div className="td-foot">
        <TravelDayBudget preview={example?.pocket} key={JSON.stringify([owner,scope,local.date])} scope={scope} owner={owner} view={view}/>
        <button type="button" className="td-metric" onClick={()=>flight?onTrip(flight.id):trip?onTrip(trip.id):onPlans()}>
          <span><Icon name={flight?'plane':view.end?'calendar':'bookmark'} size={17}/>
            {flight?t('Dönüş uçuşu','Return flight','Fluturimi i kthimit','Zbor de întoarcere'):view.end?
              t('Gezi bitişi','Trip ends','Fundi i udhëtimit','Finalul călătoriei'):t('Planlarım','My plans','Planet e mia','Planurile mele')}</span>
          <strong>{flight?left+' · '+flight.time:view.end?date(view.end)+' · '+left:t('Kayıtları aç','View saved','Të ruajturat','Vezi salvările')}</strong>
        </button>
      </div>
    </div>}
    {onPack&&!cached&&!view.finalStart&&<button className="td-pack" type="button" aria-haspopup="dialog" onClick={onPack}>
      <Icon name="offline" size={16}/>{t('Çevrimdışı seyahat','Offline trip','Udhëtimi pa internet','Călătorie offline')}
      <Icon name="chevron" size={14}/></button>}
  </div>;
}

export function TripHighlights({view,finished,summary}:{view:TravelDayView;finished:boolean;summary:ReturnType<typeof tripSummary>|null}){
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const {city}=view;
  return <>
      <div className={'td-finish-cover'+(finished?' is-finished':'')}>
        {(city?.heroPhoto||city?.photo)&&<img alt="" src={city.heroPhoto||city.photo}/>}
        <div><Icon name={finished?'check':'trophy'} size={32}/></div>
        <strong>{view.name}</strong>
        {summary&&<span>{view.total} {t('gün',view.total===1?'day':'days','ditë',view.total===1?'zi':'zile')} · {summary.visits}/{summary.stops} {t('durak gezildi','stops visited','ndalesa të vizituara','opriri vizitate')}</span>}
      </div>
      {summary&&summary.names.length>0&&<div className="td-finish-trail">
        <small>{t('Son durakların','Recent stops','Ndalesat e fundit','Ultimele opriri')}</small>{summary.names.map((name,i)=>
        <span key={i}><Icon name="check" size={17}/>{name}</span>)}</div>}
  </>;
}

export function TripFinishSheet({view,owner,token,onClose,onTripClosed,offline}:{
  view:TravelDayView;owner?:string|null;token?:string;offline?:boolean;onClose:(finished:boolean)=>void;onTripClosed:(id:string)=>void;
}){
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const {plan,trip,finalStart}=view;
  const [state,setState]=useState<'review'|'saving'|'error'|'partial'|'success'>('review');
  const current=useRef(false),pending=useRef(false);
  useEffect(()=>{current.current=true;return ()=>{current.current=false;};},[]);
  const [summary]=useState(()=>{
    try{return plan?tripSummary(owner,plan,trip?.startDate,view.zone):null;}catch{return null;}
  });
  const finished=state==='success'||state==='partial';
  const saving=state==='saving';
  const waitForNetwork=!!trip&&offline&&!finished;
  const details=useRef<HTMLDivElement>(null);
  const action=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    if(!finished&&state!=='error')return;
    // Reveal the completion mark even after reading a long list of stops.
    if(finished&&details.current)details.current.scrollTop=0;
    if(document.activeElement===document.body)action.current?.focus({preventScroll:true});
  },[finished,state]);
  const dismiss=()=>onClose(finished);
  const label=t('Seyahati bitir','Finish trip','Përfundo udhëtimin','Încheie călătoria');
  const title=finished?t('Seyahat tamamlandı','Trip complete','Udhëtimi përfundoi','Călătorie încheiată'):
    t('Seyahat özeti','Trip summary','Përmbledhja e udhëtimit','Rezumatul călătoriei');
  const submit=async()=>{
    if(pending.current||!plan||!finalStart||finished||waitForNetwork)return;
    pending.current=true;setState('saving');
    try{
      const result=await closeTravelPlan({plan,started:finalStart,trip,owner,inScope:()=>current.current,
        persist:token&&owner?row=>updateCockpitTrip(owner,row.id,{status:'completed'},token,row.updatedAt):undefined});
      if(!current.current)return;
      if(trip){
        clearActiveTripContext(owner,trip.id);
        void finishFlightReminders(trip.id);
        onTripClosed(trip.id);
      }
      void endJourneyLiveActivity(owner,plan.id,plan.dayCount);
      setState(result.deviceSaved?'success':'partial');
    }catch{if(current.current)setState('error');}
    finally{pending.current=false;}
  };
  return <Sheet open title={title} onClose={dismiss} dismissible={!saving} className="td-closure">
    <div className="td-finish" aria-busy={saving}>
      <div className="td-finish-details" ref={details} tabIndex={0} role="region" aria-label={title}>
        <TripHighlights view={view} finished={finished} summary={summary}/>
      </div>
      <div className="td-finish-actions">
        <p className="td-finish-note" role="status" aria-hidden={waitForNetwork||state==='error'||state==='partial'}>
          <span aria-hidden={!finished}>{t('Rotanı ve gezdiğin durakları kayıtlarından tekrar açabilirsin.',
            'You can revisit your route and visited stops in your saved plans.',
            'Mund t’i rihapësh itinerarin dhe ndalesat te planet e ruajtura.',
            'Poți revedea traseul și opririle în planurile salvate.')}</span>
          <span aria-hidden={finished}>{t('Seyahati bitirdiğinde ana ekranda tekrar keşfe döneceksin. Rotan ve gezi geçmişin saklanacak.',
            'Finishing returns you to Discover. Your route and visit history will be kept.',
            'Pasi ta përfundosh, do të kthehesh te Zbulo. Itinerari dhe historiku ruhen.',
            'După încheiere revii la Descoperă. Traseul și istoricul rămân salvate.')}</span>
        </p>
        {state==='error'&&!waitForNetwork&&<p role="alert">{t('Seyahat bitirilemedi. Bağlantını kontrol et ve planı yenile.',
          'Could not finish. Check your connection and refresh the trip.',
          'Nuk u përfundua. Kontrollo lidhjen dhe rifresko udhëtimin.',
          'Nu s-a putut încheia. Verifică conexiunea și reîncarcă planul.')}</p>}
        {state==='partial'&&<p role="alert">{t('Hesabın güncellendi. Cihazdaki ilerleme kaydı yenilenemedi.',
          'Account updated. Local progress could not be updated.',
          'Llogaria u përditësua. Ecuria lokale nuk u ruajt.',
          'Cont actualizat. Progresul local nu a putut fi actualizat.')}</p>}
        {waitForNetwork&&<p role="status">{t('Seyahati hesabında bitirmek için internete bağlan. Durakların bu cihazda saklı.',
          'Reconnect to finish the trip on your account. Your stops are saved on this device.',
          'Lidhu me internetin për të mbyllur udhëtimin në llogari. Ndalesat ruhen në pajisje.',
          'Conectează-te pentru a încheia călătoria în cont. Opririle sunt salvate pe dispozitiv.')}</p>}
        <button ref={action} className="td-go" type="button" disabled={saving||waitForNetwork} onClick={finished?dismiss:submit}>
          {finished?t('Keşfet’e dön','Back to Discover','Kthehu te Zbulo','Înapoi la Descoperă'):saving?t('Kaydediliyor…','Saving…','Duke ruajtur…','Se salvează…'):label}
        </button>
      </div>
    </div>
  </Sheet>;
}
