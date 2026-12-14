import { useEffect, useState } from 'react';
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
import './travel-day.css';

type Weather=TravelNowResult['weather'];
const readings=new Map<string,{at:number;weather:Weather}>();
const loading=new Map<string,Promise<Weather>>();
const interval=20*60_000;
function useDayWeather(view:TravelDayView,refresh?:number){
  const {locale}=useI18n();
  // Only the destination area, rounded to ~10 km when there is no catalog match.
  const center=view.city?.center||view.plan?.center;
  const lat=center?+center.latitude.toFixed(view.city?2:1):undefined;
  const lon=center?+center.longitude.toFixed(view.city?2:1):undefined;
  const id=JSON.stringify([lat,lon,locale]);
  const [value,setValue]=useState<{id:string;weather:Weather}>();
  const slot=Math.floor(view.now/interval);
  useEffect(()=>{
    if(lat===undefined||lon===undefined||document.hidden)return;
    let current=true;
    const last=readings.get(id);
    if(last&&Date.now()>=last.at&&Date.now()-last.at<interval&&!refresh){
      setValue({id,weather:last.weather});return;
    }
    const op=loading.get(id)||getTravelNow({latitude:lat,longitude:lon,interest:'culture',budget:'flexible',locale})
      .then(({data})=>{
        const w=data.weather;
        if(!w||!Number.isFinite(w.temperature)||!Number.isFinite(w.weatherCode)||!w.timeZone||!w.localTime)throw Error('no-weather');
        if(readings.size>=8)readings.delete(readings.keys().next().value!);
        readings.set(id,{at:Date.now(),weather:w});
        return w;
      }).finally(()=>loading.delete(id));
    loading.set(id,op);
    void op.then(weather=>{if(current)setValue({id,weather});}).catch(()=>{if(current)setValue(undefined);});
    return ()=>{current=false;};
  },[id,lat,lon,locale,refresh,slot]);
  if(!value||value.id!==id)return;
  const weather=value.weather;
  const clock=tripClock(view.now,weather.timeZone);
  const age=Date.parse(clock.date+'T'+clock.time+'Z')-Date.parse(weather.localTime+'Z');
  return age>=-5*60000&&age<60*60000?weather:undefined;
}

type Props={view:TravelDayView;user:AuthUser|null;owner?:string|null;refresh?:number;
  onOpenDay?:(intent:JourneyGuideIntent)=>void;onTrip:(id:string)=>void;onPlans:()=>void};
export function TravelDay({view,user,owner,onOpenDay,onTrip,onPlans,refresh}:Props){
  const {locale,dateLocale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const {plan,city,trip,day,total,intent,stops,next,done,active,started,complete,flight,walk}=view;
  const weather=useDayWeather(view,refresh);
  const local=view.local;
  const hour=Number(local.time.slice(0,2));
  const greeting=hour<5||hour>=22?t('İyi geceler','Good night','Natën e mirë','Noapte bună')
    :hour<12?t('Günaydın','Good morning','Mirëmëngjes','Bună dimineața')
    :hour<18?t('İyi günler','Good afternoon','Mirëdita','Bună ziua')
    :t('İyi akşamlar','Good evening','Mirëmbrëma','Bună seara');
  const raw=user?.user_metadata?.full_name||user?.user_metadata?.name;
  const first=typeof raw==='string'&&!raw.includes('@')?raw.trim().split(/\s+/)[0]:'';
  const code=city?.countryCode||trip?.destinationCode;
  const photo=city?.heroPhoto||city?.photo;
  const date=(iso:string)=>formatAppDate(new Date(iso+'T12:00:00'),dateLocale,{day:'numeric',month:'short'});
  const dayLabel=t(day+'. gün','Day '+day,'Dita '+day,'Ziua '+day);
  const remaining=view.end?Math.round((Date.parse(view.end)-Date.parse(local.date))/86400000):null;
  const hours=flight&&Math.floor(flight.minutes/60);
  const minutes=flight&&flight.minutes%60;
  const countdown=[hours?hours+t(' sa','h',' orë',' h'):'',minutes?minutes+t(' dk','m',' min',' min'):''].filter(Boolean).join(' ');
  const left=remaining===0?countdown||t('Bugün','Today','Sot','Azi'):remaining===1?t('Yarın','Tomorrow','Nesër','Mâine')
    :t(remaining+' gün sonra','In '+remaining+' days','Pas '+remaining+' ditësh','Peste '+remaining+' zile');
  const scope=JSON.stringify([trip?'trip':'walk',trip?.id||plan?.id]);
  const open=()=>intent&&onOpenDay?onOpenDay(intent):trip?onTrip(trip.id):onPlans();
  const title=t('Bugünün programı','Today’s itinerary','Programi i sotëm','Planul de azi');
  const pending=trip?.checklistItems.find(item=>item.kind==='event'&&!item.completed&&item.eventLocalDate===local.date)
    ||trip?.checklistItems.find(item=>item.kind!=='event'&&!item.completed);
  const kicker=done?t('Gün tamamlandı','Day complete','Dita përfundoi','Zi încheiată'):
    next?started?t('Sıradaki durak','Next stop','Ndalesa tjetër','Următoarea oprire'):t('İlk durak','First stop','Ndalesa e parë','Prima oprire'):
    pending?.kind==='event'?t('Bugünkü etkinlik','Today’s event','Aktiviteti i sotëm','Evenimentul de azi'):
    pending?t('Hatırlatma','Reminder','Kujtesë','Memento'):t('Seyahatin','Your trip','Udhëtimi yt','Călătoria ta');
  const action=done?t('Günü incele','Review my day','Shiko ditën','Vezi ziua'):
    active||started?t('Gezime devam et','Continue my walk','Vazhdo shëtitjen','Continuă plimbarea'):
    plan?t('Rotamı aç','Open my route','Hap itinerarin','Deschide traseul'):t('Programımı aç','Open my day','Hap programin','Deschide programul');
  const headline=done?t('Tüm durakları gezdin','Every stop visited','Vizitove çdo ndalesë','Ai văzut toate opririle'):
    next?.place.name||pending?.label||title;
  const dateText=date(local.date);
  const forecast=weather&&(weather.weatherCode===0||weather.weatherCode===1)?'sun':'cloud';
  return <div className="td-day">
    <header className={'td-hero'+(photo?'':' td-abstract')}>
      {photo?<img className="td-photo" fetchPriority="high" src={photo} alt=""/>:
        <svg className="td-trail" viewBox="0 0 260 160" fill="none" aria-hidden="true">
          <path d="M5 153C110 174 232 124 178 84S104 128 182 86L249 26" stroke="white" strokeDasharray="5 7" strokeWidth="2.5" strokeLinecap="round"/>
          <path d="m210 28 43-13-12 46-9-22Z" fill="#ffd448"/>
        </svg>}
      <div className="td-meta">
        <span>{dateText}{view.zone&&<> · <time>{local.time.slice(0,5)}</time></>}</span>
        {weather&&<span className="td-weather">{forecast==='sun'&&(hour<6||hour>=20)?
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.9 15.1A9.4 9.4 0 0 1 9 3.1 9.5 9.5 0 1 0 20.9 15.1Z"/></svg>:
          <Icon name={forecast} size={19}/>}{Math.round(weather.temperature)}°C <span>{weather.description}</span></span>}
      </div>
      <div className="td-words">
        <p>{greeting}{first&&first.length<=22?', '+first:''}</p>
        <h1 id="rh-title">{view.name||t('Gezim','My trip','Udhëtimi im','Călătoria mea')}{code&&<span aria-hidden="true"><CountryFlag code={code}/></span>}</h1>
        <div className="td-days"><strong>{dayLabel}</strong><span>/ {t(total+' gün',total+' '+(total===1?'day':'days'),total+' ditë',total+' '+(total===1?'zi':'zile'))}</span>
          {total>1&&total<=14&&<div aria-hidden="true">{Array.from({length:total},(_,i)=><i className={i<day?'td-filled':''} key={i}/>)}</div>}
        </div>
      </div>
    </header>
    <div className="td-pass">
      <div className="td-main">
        <div className="td-row">
          <div className="td-place">
            <span className="td-kicker">{kicker}</span>
            <h2>{headline}</h2>
            {next&&<p>{next.fixedTime&&<><time>{next.fixedTime}</time> · </>}{walk&&<>{walk} {t('dk yürüyüş','min walk','min ecje','min pe jos')} · </>}
              {next.durationMinutes} {t('dk ziyaret','min visit','min vizitë','min vizită')}</p>}
            {view.unreadable&&<p role="status">{t('İlerleme okunamadı.','Progress unavailable.','Ecuria nuk u lexua.','Progres indisponibil.')}</p>}
          </div>
          {stops.length>0&&!view.unreadable?<div className="td-progress" role="img" aria-label={complete+' / '+stops.length+' '+t('durak tamamlandı','stops completed','ndalesa të përfunduara','opriri încheiate')}>
            <svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28"/><circle cx="32" cy="32" r="28" pathLength="100" strokeDasharray={100*complete/stops.length+' 100'}/></svg>
            {done?<Icon name="check" size={22}/>:<span>{complete}<small>/{stops.length}</small></span>}
          </div>:<span className="td-calendar"><Icon name="calendar" size={24}/></span>}
        </div>
        <button type="button" className="td-go" onClick={open}><Icon name={done?'trophy':plan?'route':'calendar'} size={22}/>{action}<Icon name="chevron" size={18}/></button>
      </div>
      <div className="td-foot">
        <TravelDayBudget key={JSON.stringify([owner,scope,local.date])} scope={scope} owner={owner} view={view}/>
        <button type="button" className="td-metric" onClick={()=>flight?onTrip(flight.id):trip?onTrip(trip.id):onPlans()}>
          <span><Icon name={flight?'plane':view.end?'calendar':'bookmark'} size={17}/>
            {flight?t('Dönüş uçuşu','Return flight','Fluturimi i kthimit','Zbor de întoarcere'):view.end?
              t('Gezi bitişi','Trip ends','Fundi i udhëtimit','Finalul călătoriei'):t('Planlarım','My plans','Planet e mia','Planurile mele')}</span>
          <strong>{flight?left+' · '+flight.time:view.end?date(view.end)+' · '+left:t('Kayıtları aç','View saved','Të ruajturat','Vezi salvările')}</strong>
        </button>
      </div>
    </div>
  </div>;
}
