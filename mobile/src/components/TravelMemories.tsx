import { useCallback, useMemo, useState } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { alpha2FromAlpha3 } from '../data/countryIso';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import { readMapJourneys } from '../lib/mapJourneyStorage';
import { readMemories, type MemoryStop, type MemoryYear } from '../lib/travelMemories';
import { openExternal } from '../lib/native';
import { CountryFlag } from './CountryFlag';
import { CitySeal } from './JourneyStampCollection';
import { PassportWorldMap, type MapStatus } from './PassportWorldMap';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import TravelStory from './TravelStory';
import './travel-memories.css';

function useLabels(){
  const {locale,copy}=useI18n();
  return (tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
}

type Props={ownerId?:string|null;visited:string[];onEdit:()=>void};
export default function TravelMemories({ownerId,visited,onEdit}:Props){
  const t=useLabels();
  const result=useMemo(()=>{
    const {items,error}=readMapJourneys(ownerId);
    const data=readMemories(ownerId,items);
    return {...data,partial:!!error||data.partial};
  },[ownerId]);
  const [map,setMap]=useState(!result.years.length&&visited.length>0);
  const [year,setYear]=useState<number>();
  const selected=result.years.find(s=>s.stats.year===year)||result.years[0];
  return <div className="mt-memories">
    <div className="mt-switch">
      <button type="button" aria-pressed={!map} onClick={()=>setMap(false)}><Icon name="camera" size={18}/>{t('Albümüm','My album','Albumi im','Albumul meu')}</button>
      <button type="button" aria-pressed={map} onClick={()=>setMap(true)}><Icon name="map" size={18}/>{t('Haritam','My map','Harta ime','Harta mea')}</button>
    </div>
    {map?<World visited={visited} onEdit={onEdit}/>:<>
      {result.partial&&<p role="status">{t('Bazı kayıtların okunamadı. Kayıtların korundu.','Some records could not be read. Your data is intact.','Disa të dhëna nuk u lexuan. Të dhënat e tua u ruajtën.','Unele înregistrări nu au putut fi citite. Datele sunt intacte.')}</p>}
      {!selected?<div className="mt-empty">
        <Icon name="camera" size={34}/>
        <h3>{t('İlk anını biriktir','Start your album','Nis albumin','Începe albumul')}</h3>
        <p>{t('Rotanda bir durağı tamamla. Duraklar ve mevcut fotoğrafları otomatik olarak burada birikir.','Finish a stop on your route. Completed stops and available photos appear here automatically.','Përfundo një ndalesë. Ndalesat dhe fotot e disponueshme shfaqen këtu automatikisht.','Finalizează o oprire. Opririle și fotografiile disponibile apar aici automat.')}</p>
      </div>:<>
        {result.years.length>1&&<label className="mt-year">{t('Yıl','Year','Viti','Anul')}
          <select value={selected.stats.year} onChange={e=>setYear(Number(e.target.value))}>
            {result.years.map(y=><option key={y.stats.year}>{y.stats.year}</option>)}
          </select>
        </label>}
        <Year key={selected.stats.year} data={selected}/>
      </>}
    </>}
  </div>;
}

function Year({data}:{data:MemoryYear}){
  const {stats,stops,trips,stamps}=data;
  const [limit,show]=useState(8);
  const t=useLabels();
  const rows:[string,number][]=[
    [t('Seyahat','Trips','Udhëtime','Călătorii'),stats.trips],
    [t('Gezi günü','Travel days','Ditë udhëtimi','Zile de călătorie'),stats.days],
    [t('Durak','Stops','Ndalesa','Opriri'),stats.stops],
    [t('Şehir damgası','City stamps','Vula qytetesh','Ștampile'),stats.stamps],
    [t('Günlük kaydı','Journal entries','Shënime','Însemnări'),stats.entries],
  ];
  return <>
    <section className="mt-banner">
      <div><strong>{stats.year}</strong><h3>{t('Seyahat özetim','My travel recap','Udhëtimet e mia','Rezumatul meu')}</h3></div>
      <svg viewBox="0 0 160 100" aria-hidden="true">
        <circle cx="98" cy="52" r="42" fill="#ffe26b"/>
        <path d="M0 64Q35 21 72 71T160 52V103H0" fill="#69c8ff"/>
        <path d="M0 57Q49 106 97 69T160 49V104H0" fill="#3485f0"/>
        <path d="M0 21Q33 -7 57 23T103 34" fill="none" stroke="white" strokeWidth="2" strokeDasharray="4 4"/>
        <path d="M90 26L105 23 95 9 100 6 116 21 132 21Q139 24 132 27L116 28 104 45 98 45 106 29 90 30Z" fill="#092654" transform="rotate(-19 110 25)"/>
      </svg>
      <div className="mt-stats">{rows.filter(([,n])=>n).map(([label,n])=><span key={label}><b>{n}</b>{label}</span>)}</div>
    </section>
    <TravelStory source={{kind:'year',stats}}/>
    {!!stops.length&&<section>
      <h3>{t('Tamamladığım duraklar','Stops I completed','Ndalesat e përfunduara','Opriri finalizate')}</h3>
      <p>{t('Bu cihazdaki rota geçmişinden. Mekân fotoğrafları herkese açık kaynaklardan gelir.','From your route history on this device. Place photos come from public sources.','Nga historiku i rrugëve në këtë pajisje. Fotot vijnë nga burime publike.','Din istoricul traseelor de pe acest dispozitiv. Fotografiile provin din surse publice.')}</p>
      <div className="mt-gallery">{stops.slice(0,limit).map(stop=><Stop key={stop.key} stop={stop}/>)}</div>
      {stops.length>limit&&<button type="button" className="secondary-wide" onClick={()=>show(n=>n+8)}>{t('Daha fazla göster','Show more','Shfaq më shumë','Arată mai mult')}</button>}
    </section>}
    {!!trips.length&&<section>
      <h3>{t('Seyahatlerim','My trips','Udhëtimet e mia','Călătoriile mele')}</h3>
      <p>{t('Çakışan günler yıllık toplamda bir kez sayılır.','Overlapping days count once in your annual total.','Ditët e përbashkëta numërohen një herë në vit.','Zilele suprapuse sunt numărate o singură dată pe an.')}</p>
      {trips.map(trip=><div className="mt-trip" key={trip.id}><Icon name="suitcase" size={18}/><strong>{trip.city}</strong>
        <small>{trip.days} {t('gün',trip.days===1?'day':'days','ditë',trip.days===1?'zi':'zile')}</small></div>)}
    </section>}
    {!!stamps.length&&<div className="mt-stamps">{stamps.map(s=><CitySeal key={s.key} stamp={s}/>)}</div>}
  </>;
}

function Stop({stop}:{stop:MemoryStop}){
  const t=useLabels();
  const {dateLocale}=useI18n();
  const [failed,setFailed]=useState(false);
  const [open,setOpen]=useState(false);
  const {image,name,date,city}=stop;
  const when=formatAppDate(new Date(date+'T12:00:00Z'),dateLocale,{day:'numeric',month:'short',timeZone:'UTC'});
  const details=<div><strong>{name}</strong><small>{city} · <time dateTime={date}>{when}</time></small></div>;
  if(!image||failed)return <article className="mt-plain"><Icon name="compass" size={18}/>{details}</article>;
  return <>
    <button type="button" className="mt-photo" onClick={()=>setOpen(true)}>
      <img loading="lazy" decoding="async" referrerPolicy="no-referrer" src={image.url} alt="" onError={()=>setFailed(true)}/>
      {details}
    </button>
    {open&&<Sheet open title={name} onClose={()=>setOpen(false)}>
      <div className="mt-credit">
        <img referrerPolicy="no-referrer" src={image.url} alt={name}/>
        <strong>{city} · {when}</strong>
        <small>{t('Fotoğraf','Photo','Foto','Fotografie')} · {image.credit}</small>
        <button type="button" onClick={()=>void openExternal(image.source)}>Wikimedia Commons <Icon name="external" size={15}/></button>
        <button type="button" onClick={()=>void openExternal(image.terms)}>{image.license} <Icon name="external" size={15}/></button>
      </div>
    </Sheet>}
  </>;
}

function World({visited,onEdit}:Omit<Props,'ownerId'>){
  const t=useLabels();
  const {countryName}=useI18n();
  const [selected,setSelected]=useState<string|null>(null);
  const codes=useMemo(()=>new Set(visited),[visited]);
  const has=useCallback((code:string|null)=>!!code&&codes.has(code),[codes]);
  const status=useCallback((code:string|null):MapStatus=>has(code)?'id_card':'unknown',[has]);
  const name=(code:string)=>countryName(code,COUNTRY_LIST.find(item=>item.alpha3===code)?.name||code);
  const title=t('Ziyaret ettiğim ülkeler','Countries I’ve visited','Vendet e vizituara','Țările vizitate');
  return <>
    <section className="mt-map">
      <h3>{title} · {codes.size}</h3>
      <p>{t('Mavi ülkeleri ziyaret ettin. Ayrıntı için haritaya dokun.','Blue countries are places you’ve visited. Tap the map for details.','Vendet me blu i ke vizituar. Prek hartën për detaje.','Țările albastre sunt cele vizitate. Atinge harta pentru detalii.')}</p>
      <PassportWorldMap visitedMap selectedAlpha3={selected} onSelectCountry={setSelected} isHighlighted={has} statusFor={status}/>
      {selected&&<div className="mt-country" role="status"><CountryFlag code={alpha2FromAlpha3(selected)} label={name(selected)}/>
        <div><strong>{name(selected)}</strong><p>{has(selected)?t('Ziyaret edildi','Visited','Vizituar','Vizitată'):t('Listende yok','Not on your list','Nuk është në listë','Nu e în listă')}</p></div>
      </div>}
    </section>
    {!!codes.size&&<TravelStory primary source={{kind:'world',codes:[...codes]}}/>}
    <button type="button" className="secondary-wide" onClick={onEdit}>{t('Ülkeleri düzenle','Edit countries','Ndrysho vendet','Editează țările')}</button>
    {!!codes.size&&<div className="mt-flags">{[...codes].map(code=><button type="button" key={code} aria-pressed={selected===code}
      onClick={()=>setSelected(code)}><CountryFlag code={alpha2FromAlpha3(code)} label={name(code)}/>{name(code)}</button>)}</div>}
  </>;
}
