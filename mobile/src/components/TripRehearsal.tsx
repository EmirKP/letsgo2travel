import { useState } from 'react';
import { destinationArtwork } from '../data/artwork';
import { useI18n } from '../lib/i18n';
import { rehearsal, stages, type RehearsalCity, type RehearsalStage } from '../lib/travelRehearsal';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import { TravelDay, TripHighlights } from './TravelDay';
import './trip-rehearsal.css';

export default function TripRehearsal({onClose}:{onClose:()=>void}){
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [city,pickCity]=useState<RehearsalCity>('IST');
  const [stage,pick]=useState<RehearsalStage>('before');
  const [completed,visit]=useState(1);
  const [adapted,adapt]=useState(false);
  const [summary,showSummary]=useState(false);
  const reset=(to:RehearsalStage)=>{pick(to);visit(1);adapt(false);showSummary(false);};
  const labels:Record<RehearsalStage,string>={
    before:t('Hazırlık','Before departure','Përgatitja','Pregătiri'),
    flight:t('Uçuş günü','Flight day','Dita e fluturimit','Ziua zborului'),
    walk:t('Yürüyüş','Walk','Shëtitje','Plimbare'),
    rain:t('Yağmur','Rain','Shi','Ploaie'),
    late:t('Gecikme','Delay','Vonesë','Întârziere'),
    budget:t('Bütçe','Budget','Buxheti','Buget'),
    finish:t('Gezi sonu','End of trip','Fundi i udhëtimit','Final'),
  };
  const rain=stage==='rain';
  const {view,pocket,stops}=rehearsal({city,stage,locale,adapted,completed,photo:destinationArtwork(city),checklist:[
    t('Biletleri kaydet','Save tickets','Ruaj biletat','Salvează biletele'),
    t('Pasaportunu kontrol et','Check your passport','Kontrollo pasaportën','Verifică pașaportul'),
    t('Çantanı hazırla','Pack your bag','Përgatit çantën','Pregătește bagajul'),
  ]});
  const nextLabel=stage==='before'?t('Uçuş gününe geç','Skip to flight day','Kalo te fluturimi','Treci la ziua zborului'):
    stage==='flight'?t('Yürüyüşe geç','Start walking','Nis shëtitjen','Începe plimbarea'):
    t('Durağı tamamla','Complete stop','Përfundo ndalesën','Încheie oprirea');
  const advance=()=>{if(stage==='before')reset('flight');else if(stage==='flight')reset('walk');
    else if(!view.done)visit(n=>Math.min(stops.length,n+1));else showSummary(true);};
  const demo={
    pocket,nextLabel,
    weather:{temperature:rain?14:22,apparentTemperature:rain?13:22,weatherCode:rain?63:0,precipitation:rain?3:0,
      description:rain?t('Yağmur','Rain','Shi','Ploaie'):t('Açık','Clear','Kthjellët','Senin'),
      localTime:view.local.date+'T'+view.local.time,timeZone:view.zone||'UTC'},
  };
  const choice=rain?t('Önce müzeye git','Visit the museum first','Vizito muzeun në fillim','Începe cu muzeul'):
    stage==='budget'?t('Müze yerine yürüyüş','Walk instead of the museum','Shëtitje në vend të muzeut','Plimbare în loc de muzeu'):
    stage==='late'?t('Sonraki durakları 45 dk ertele','Shift remaining stops by 45 min','Shtyji ndalesat me 45 minuta','Amână opririle cu 45 min'):null;
  const isWalk=!view.trip;
  const title=t('Seyahat simülasyonu','Trip simulator','Simulimi i udhëtimit','Simulează o călătorie');
  return <Sheet open size="large" className="trip-rehearsal" title={title} onClose={onClose}>
    <div className="reference-home rehearsal">
      <p className="rehearsal-hint">{t('Örnek verilerle dene. Kendi kayıtların değişmez.','Try sample data. Your records stay unchanged.',
        'Provoje me shembuj. Të dhënat e tua nuk ndryshojnë.','Încearcă exemplele fără a modifica datele tale.')}</p>
      <div className="rehearsal-controls">
        <select aria-label={t('Şehir','City','Qyteti','Oraș')} value={city} onChange={e=>{pickCity(e.target.value as RehearsalCity);reset(stage);}}>
          <option value="IST">İstanbul</option><option value="CDG">Paris</option>
        </select>
        <select aria-label={t('Senaryo','Scenario','Skenari','Scenariu')} value={stage} onChange={e=>reset(e.target.value as RehearsalStage)}>
          {stages.map(value=><option key={value} value={value}>{labels[value]}</option>)}
        </select>
      </div>
      <div role="status" className="sr-only">{labels[stage]} · {view.name} · {view.next?.place.name||view.complete}</div>
      {choice&&<button className="rehearsal-choice" type="button" disabled={completed!==1} onClick={()=>adapt(!adapted)}>
        <Icon name={adapted?'refresh':'sparkles'} size={18}/>{adapted?t('Değişikliği geri al','Undo change','Zhbëj ndryshimin','Anulează modificarea'):choice}
      </button>}
      <TravelDay key={city+stage} view={view} user={null} example={demo} onOpenDay={advance} onTrip={advance}
        onPlans={()=>reset('before')} onFinish={()=>showSummary(true)}/>
      {isWalk&&<div className="rehearsal-list">
        <ol>{stops.map((s,i)=><li key={s.id} aria-current={s.id===view.next?.id?'step':undefined}>
          <span>{i<view.complete?<Icon name="check" size={18}/>:i+1}</span>{s.place.name}<time>{s.fixedTime}</time>
        </li>)}</ol>
        <button type="button" className="rehearsal-choice" onClick={()=>stage==='finish'?reset('walk'):visit(n=>Math.max(0,n-1))} disabled={!view.complete}>
          <Icon name="refresh" size={18}/>{stage==='finish'?t('Yürüyüşü dene','Try the walk','Provo shëtitjen','Încearcă plimbarea'):
            t('Son durağı geri al','Undo last stop','Zhbëj ndalesën e fundit','Anulează ultima oprire')}
        </button>
      </div>}
    </div>
    {summary&&<Sheet open title={t('Gezi özeti','Trip summary','Përmbledhje','Rezumat')} onClose={()=>showSummary(false)}>
      <div className="td-finish">
        <TripHighlights view={view} finished summary={{visits:view.complete,days:1,stops:stops.length,names:stops.slice(-3).map(s=>s.place.name)}}/>
        <p>{t('Simülasyon bitti. Bu gezi geçmişine eklenmedi.','Simulation complete. This trip was not added to your history.',
          'Simulimi mbaroi. Ky udhëtim nuk u shtua në historik.','Simularea s-a încheiat. Călătoria nu a fost adăugată în istoric.')}</p>
        <button type="button" className="td-go" onClick={()=>reset('before')}>{t('Baştan dene','Try again','Provo përsëri','Reia')}</button>
      </div>
    </Sheet>}
  </Sheet>;
}