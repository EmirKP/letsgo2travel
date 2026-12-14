import { useState } from 'react';
import type { TravelDayView } from '../hooks/useTravelDay';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import { leaveForAirport } from '../lib/travelDay';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

type Flight=NonNullable<TravelDayView['departure']>;
type Transfer={ride:number;buffer:number};
function defaults(key:string):Transfer{
  try{
    const value=JSON.parse(localStorage.getItem(key)||'null');
    if(value&&Number.isInteger(value.ride)&&Number.isInteger(value.buffer)&&value.ride>=0&&value.ride<=720&&value.buffer>0&&value.buffer<=720)
      return {ride:value.ride,buffer:value.buffer};
  }catch{/* A manual calculation is still possible. */}
  return {ride:45,buffer:120};
}
export function DeparturePlan({flight,now,owner,temporary}:{flight:Flight;now:number;owner?:string|null;temporary?:boolean}){
  const {locale,copy,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const key='l2t:airport-buffer:v1:'+encodeURIComponent(owner||'guest');
  const [values,setValues]=useState(()=>temporary?{ride:45,buffer:120}:defaults(key));
  const [edit,setEdit]=useState(false);
  const [ride,setRide]=useState(''),[buffer,setBuffer]=useState('');
  const [error,setError]=useState(false);
  const from=edit?Number(ride):values.ride;
  const ahead=edit?Number(buffer):values.buffer;
  const estimate=edit&&(!/^\d{1,3}$/.test(ride)||!/^\d{1,3}$/.test(buffer)||ahead<1)?undefined:leaveForAirport(flight,from,ahead,now);
  const clock=(day:string,time:string)=>formatAppDate(new Date(day+'T12:00:00'),dateLocale,{day:'numeric',month:'short'})+' · '+time.slice(0,5);
  const label=t('Havalimanına tahmini çıkış','Estimated time to leave','Nisja e përafërt për aeroport','Plecare estimată spre aeroport');
  const hint=t('Sürelerini düzenle','Edit timing','Ndrysho kohën','Ajustează duratele');
  const leave=estimate?clock(estimate.date,estimate.time):'—';
  const plan=t('Planlanan kalkış','Scheduled departure','Nisja e planifikuar','Decolare planificată');
  const editTime=()=>{setRide(String(values.ride));setBuffer(String(values.buffer));setError(false);setEdit(true);};
  const save=()=>{
    if(!estimate)return;
    try{if(!temporary)localStorage.setItem(key,JSON.stringify({ride:from,buffer:ahead}));}
    catch{setError(true);return;}
    setValues({ride:from,buffer:ahead});setEdit(false);
  };
  const minute=t('dk','min','min','min');
  return <>
    <button className="td-transfer" type="button" aria-haspopup="dialog" onClick={editTime}>
      <Icon name="clock" size={20}/>
      <span>{label}<strong>{leave}</strong>
        <small>{flight.origin} · {from} {minute} + {ahead} {minute} · {hint}</small>
      </span>
      <Icon name="chevron" size={16}/>
    </button>
    {edit&&<Sheet title={label} open onClose={()=>setEdit(false)}>
      <form className="td-budget-form td-transfer-form" onSubmit={event=>{event.preventDefault();save();}}>
        <div><strong>{flight.origin} → {flight.destination}</strong><p>{plan} · {clock(flight.local.date,flight.local.time)}</p></div>
        <p>{t('Kalkış havalimanının yerel saati kullanılır. Yol ve havaalanı için ayırdığın süreleri gir. Trafiği ve havayolunun önerilerini ayrıca kontrol et.',
          'Times are local to the departure airport. Enter your travel time and airport buffer. Check traffic and your airline’s guidance.',
          'Orët janë lokale për aeroportin e nisjes. Vendos kohën e rrugës dhe kohën në aeroport. Kontrollo trafikun dhe udhëzimet e kompanisë.',
          'Orele sunt locale pentru aeroportul de plecare. Introdu durata drumului și timpul în aeroport. Verifică traficul și indicațiile companiei aeriene.')}</p>
        <label>{t('Yolda geçireceğim süre','Time on the road','Koha në rrugë','Timp pe drum')} ({minute})
          <input value={ride} inputMode="numeric" maxLength={3} required onChange={event=>setRide(event.target.value)}/></label>
        <label>{t('Havalimanında ayırdığım süre','Time at the airport','Koha në aeroport','Timp în aeroport')} ({minute})
          <input value={buffer} inputMode="numeric" maxLength={3} required onChange={event=>setBuffer(event.target.value)}/></label>
        <div className="td-estimate" aria-live="polite"><span>{label}</span><strong>{leave}</strong>
          {estimate&&estimate.minutes<=0&&<small>{t('Planlanan çıkış saati geldi.','Planned departure time reached.','Erdhi koha e nisjes.','E ora planificată de plecare.')}</small>}
          {!estimate&&<small>{t('Süreleri dakika olarak kontrol et.','Check both values in minutes.','Kontrollo minutat.','Verifică minutele.')}</small>}</div>
        {error&&<p role="alert">{t('Süreler kaydedilemedi.','Could not save timing.','Koha nuk u ruajt.','Duratele nu au fost salvate.')}</p>}
        <button disabled={!estimate} type="submit" className="td-go">{t('Süreleri kaydet','Save timing','Ruaj kohën','Salvează duratele')}</button>
      </form>
    </Sheet>}
  </>;
}

export function TravelPrep({view,open,owner,example,cached}:{cached?:boolean;view:TravelDayView;open:()=>void;owner?:string|null;example?:string}){
  const {locale,copy,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const {departure,trip,upcoming,next}=view;
  const items=trip?.checklistItems.filter(row=>row.kind!=='event')||[];
  const pending=items.find(row=>!row.completed);
  const completed=items.filter(row=>row.completed).length;
  const atAirport=departure&&departure.minutes<=24*60;
  const date=trip?.startDate||view.plan?.startDate;
  const dateText=date&&formatAppDate(new Date(date+'T12:00:00'),dateLocale,{day:'numeric',month:'long'});
  const h=departure?Math.floor(departure.minutes/60):0;
  const m=departure?departure.minutes%60:0;
  const clock=[h?h+t(' sa','h',' orë',' h'):'',m?m+t(' dk','m',' min',' min'):''].filter(Boolean).join(' ');
  const ready=t('Hazırlıklar tamam','All packed','Gjithçka gati','Totul e gata');
  const task=pending?.label||(items.length?ready:next?.place.name||t('Seyahat ayrıntıları','Trip details','Detajet e udhëtimit','Detaliile călătoriei'));
  return <div className="td-pass td-prep">
    <div className="td-main">
      {atAirport?<div className="td-flight">
        <div><strong>{departure.origin}</strong><span>{departure.local.time.slice(0,5)}</span></div>
        <div className="td-flight-arc"><Icon name="plane" size={24}/><span>{clock}</span></div>
        <div><strong>{departure.destination}</strong><span>{dateText}</span></div>
      </div>:<div className="td-row">
        <div className="td-place">
          <span className="td-kicker">{items.length?t('Hazırlık listesi','Preparation list','Lista e përgatitjes','Pregătiri'):next?
            t('İlk durak','First stop','Ndalesa e parë','Prima oprire'):dateText}</span>
          <h2>{task}</h2>
          {items.length>0&&<p>{completed} / {items.length} {t('hazırlık tamam','tasks done','detyra të kryera','sarcini finalizate')}</p>}
        </div>
        <span className="td-calendar"><Icon name={items.length&&!pending?'check':'suitcase'} size={25}/></span>
      </div>}
      <button className="td-go" type="button" onClick={open}><Icon name={atAirport?'plane':next?'route':'calendar'} size={20}/>
        {cached?t('Çevrimdışı seyahati aç','Open offline trip','Hap udhëtimin pa internet','Deschide călătoria offline'):example||(atAirport?t('Uçuşumu aç','View my flight','Hap fluturimin','Vezi zborul'):next?
          t('Rotamı aç','Open my route','Hap itinerarin','Deschide traseul'):t('Seyahatimi aç','Open my trip','Hap udhëtimin','Deschide călătoria'))}
        <Icon name="chevron" size={17}/></button>
    </div>
    {departure&&<DeparturePlan temporary={!!example} flight={departure} now={view.now} owner={owner}/>}
    {atAirport&&pending&&<button type="button" className="td-next-day" onClick={open}><Icon name="suitcase" size={18}/><span>{t('Hazırlık listesi','Preparation list','Lista e përgatitjes','Pregătiri')} · {completed}/{items.length}<strong>{pending.label}</strong></span><Icon name="chevron" size={16}/></button>}
    {!atAirport&&upcoming&&items.length>0&&<progress max={items.length} value={completed} aria-label={t('Hazırlık','Preparation','Përgatitje','Pregătiri')}/>}
  </div>;
}
