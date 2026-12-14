import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { alpha2FromAlpha3 } from '../data/countryIso';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import { readMapJourneys } from '../lib/mapJourneyStorage';
import type { MapJourney } from '../lib/mapJourney';
import { cityCollections, cityOnAtlas, memoryTotals, passportSummary } from '../lib/memoryPassport';
import { readMemories, type MemoryStop, type MemoryWalk, type MemoryYear } from '../lib/travelMemories';
import { openExternal } from '../lib/native';
import { CountryFlag } from './CountryFlag';
import { CitySeal } from './JourneyStampCollection';
import { PassportWorldMap, type MapStatus } from './PassportWorldMap';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import TravelStory from './TravelStory';
import { CountrySeal } from './CountrySeal';
import './travel-memories.css';

const MemoryWalkMap=lazy(()=>import('./MemoryWalkMap'));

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
    return {...data,items,partial:!!error||data.partial};
  },[ownerId]);
  const passport=useMemo(()=>passportSummary(visited),[visited]);
  const totals=useMemo(()=>memoryTotals(result.years),[result]);
  const walks=useMemo(()=>result.years.flatMap(y=>y.walks),[result]);
  const root=useRef<HTMLDivElement>(null);
  const [map,setMap]=useState(!result.years.length&&passport.codes.length>0);
  const [year,setYear]=useState<number>();
  const selected=result.years.find(s=>s.stats.year===year)||result.years[0];
  return <div className="mt-memories" ref={root}>
    <div className="mt-switch">
      <button type="button" aria-pressed={!map} onClick={()=>setMap(false)}><Icon name="camera" size={18}/>{t('Albümüm','My album','Albumi im','Albumul meu')}</button>
      <button type="button" aria-pressed={map} onClick={()=>setMap(true)}><Icon name="map" size={18}/>{t('Haritam','My map','Harta ime','Harta mea')}</button>
    </div>
    {map?<World passport={passport} onEdit={onEdit} walks={walks} journeys={result.items} ownerId={ownerId}/>:<>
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
        <Year key={selected.stats.year} data={selected} journeys={result.items} ownerId={ownerId}/>
      </>}
      {!!totals.cities&&<p className="mt-all-time">
        {t('Tüm yıllar','All years','Të gjitha vitet','Toți anii')} · <b>{totals.cities} {t('şehir',totals.cities===1?'city':'cities',totals.cities===1?'qytet':'qytete',totals.cities===1?'oraș':'orașe')}</b>
        {!!totals.stops&&<> · <b>{totals.stops} {t('durak',totals.stops===1?'stop':'stops',totals.stops===1?'ndalesë':'ndalesa',totals.stops===1?'oprire':'opriri')}</b></>}
      </p>}
      {!!passport.codes.length&&<button type="button" className="mt-passport" onClick={()=>{
        setMap(true);
        const scroller=root.current?.closest('.sheet-body');
        if(scroller)scroller.scrollTop=0;
        root.current?.querySelector<HTMLButtonElement>('.mt-switch button:last-child')?.focus({preventScroll:true});
      }}>
        <span aria-hidden="true">{passport.codes.slice(0,3).map(code=><CountryFlag key={code} code={code}/>)}</span>
        <b>{t('Ülke damgalarım','Country stamps','Vulat e vendeve','Ștampile de țară')} · {passport.codes.length}</b>
        <Icon name="chevron" size={16}/>
      </button>}
    </>}
  </div>;
}

function Year({data,journeys,ownerId}:{data:MemoryYear;journeys:MapJourney[];ownerId?:string|null}){
  const {stats,stops,trips,stamps}=data;
  const [limit,show]=useState(8);
  const [photo,view]=useState<string>();
  const [city,setCity]=useState('');
  const cities=useMemo(()=>cityCollections(stops),[stops]);
  const visible=city?stops.filter(s=>s.cityKey===city):stops;
  const walks=city?data.walks.filter(s=>s.cityKey===city):data.walks;
  const t=useLabels();
  const rows:[string,number][]=[
    [t('Seyahat','Trips','Udhëtime','Călătorii'),stats.trips],
    [t('Gezi günü','Travel days','Ditë udhëtimi','Zile de călătorie'),stats.days],
    [t('Durak','Stops','Ndalesa','Opriri'),stats.stops],
    [t('Bitirilen rota','Finished routes','Rrugë të mbaruara','Trasee încheiate'),stats.finished??0],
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
      {cities.length>1&&<div className="mt-cities" role="group" aria-label={t('Şehirler','Cities','Qytetet','Orașe')}>
        {[{key:'',name:t('Tümü','All','Të gjitha','Toate'),count:stops.length},...cities].map(c=>
          <button type="button" key={c.key} aria-pressed={city===c.key} onClick={()=>{setCity(c.key);show(8);}}>{c.name} · {c.count}</button>)}
      </div>}
      {!!walks.length&&<Walks key={city} walks={walks} journeys={journeys} ownerId={ownerId}/>}
      <div className="mt-gallery">{visible.slice(0,limit).map(stop=><Stop key={stop.key} stop={stop} open={()=>view(stop.key)}/>)}</div>
      {photo&&<AlbumPhotos stops={visible.filter(s=>s.image)} current={photo} view={view}/>}
      {visible.length>limit&&<button type="button" className="secondary-wide" onClick={()=>show(n=>n+8)}>{t('Daha fazla göster','Show more','Shfaq më shumë','Arată mai mult')}</button>}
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

type WalkProps={walks:MemoryWalk[];journeys:MapJourney[];ownerId?:string|null};
function Walks({walks,journeys,ownerId}:WalkProps){
  const t=useLabels();
  const {dateLocale}=useI18n();
  const [index,choose]=useState(0);
  const [open,setOpen]=useState(false);
  const walk=walks[index];
  const journey=journeys.find(j=>j.id===walk.journeyId);
  const name=(w:typeof walk)=>[w.city,t(w.day+'. gün','Day '+w.day,'Dita '+w.day,'Ziua '+w.day),
    formatAppDate(new Date(w.date+'T12:00:00Z'),dateLocale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})].join(' · ');
  const label=t('Rotayı haritada gör','View route on map','Shiko rrugën në hartë','Vezi traseul pe hartă');
  if(!journey)return null;
  return <div className="mt-walks">
    {walks.length>1&&<select aria-label={t('Tamamlanan gün','Completed day','Dita e përfunduar','Zi finalizată')} value={index} onChange={e=>choose(Number(e.target.value))}>
      {walks.map((w,i)=><option key={i} value={i}>{name(w)}</option>)}
    </select>}
    <button type="button" onClick={()=>setOpen(true)}><Icon name="map" size={18}/>{label}{walks.length===1?' · '+walk.city:''}</button>
    {open&&<WalkSheet walk={walk} journey={journey} ownerId={ownerId} close={()=>setOpen(false)}/>}
  </div>;
}

function WalkSheet({walk,journey,ownerId,close}:{walk:MemoryWalk;journey:MapJourney;ownerId?:string|null;close:()=>void}){
  const t=useLabels();
  const {dateLocale}=useI18n();
  const date=formatAppDate(new Date(walk.date+'T12:00:00Z'),dateLocale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const day=t(walk.day+'. gün','Day '+walk.day,'Dita '+walk.day,'Ziua '+walk.day);
  return <Sheet open size="large" className="mt-walk-sheet" title={walk.city+' · '+day+' · '+date} onClose={close}>
    <Suspense fallback={<span role="status" className="button-loader"/>}>
      <MemoryWalkMap journey={journey} day={walk.day} ownerId={ownerId}/>
    </Suspense>
  </Sheet>;
}

function Stop({stop,open}:{stop:MemoryStop;open:()=>void}){
  const {dateLocale}=useI18n();
  const [failed,setFailed]=useState(false);
  const {image,name,date,city}=stop;
  const when=formatAppDate(new Date(date+'T12:00:00Z'),dateLocale,{day:'numeric',month:'short',timeZone:'UTC'});
  const details=<div><strong>{name}</strong><small>{city} · <time dateTime={date}>{when}</time></small></div>;
  if(!image||failed)return <article className="mt-plain"><Icon name="compass" size={18}/>{details}</article>;
  return <button type="button" className="mt-photo" onClick={open}>
      <img loading="lazy" decoding="async" referrerPolicy="no-referrer" src={image.url} alt="" onError={()=>setFailed(true)}/>
      {details}
    </button>;
}

function AlbumPhotos({stops,current,view}:{stops:MemoryStop[];current:string;view:(key?:string)=>void}){
  const t=useLabels();
  const {dateLocale}=useI18n();
  const [failed,setFailed]=useState<string>();
  const index=stops.findIndex(s=>s.key===current);
  const stop=stops[index];
  if(!stop?.image)return null;
  const {image,name,date,city}=stop;
  const when=formatAppDate(new Date(date+'T12:00:00Z'),dateLocale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const move=(step:number)=>view(stops[(index+step+stops.length)%stops.length].key);
  return <Sheet open title={name} onClose={()=>view()}>
      <div className="mt-credit">
        {failed===current?<p role="status">{t('Fotoğraf yüklenemedi.','Photo unavailable.','Fotoja nuk u ngarkua.','Fotografia nu s-a încărcat.')}</p>:
          <img key={current} referrerPolicy="no-referrer" src={image.url} alt={name} onError={()=>setFailed(current)}/>}
        {stops.length>1&&<div className="mt-photo-nav">
          <button type="button" onClick={()=>move(-1)} aria-label={t('Önceki fotoğraf','Previous photo','Fotoja e mëparshme','Fotografia precedentă')}><Icon name="back"/></button>
          <span role="status">{index+1} / {stops.length}<span className="sr-only"> · {name}</span></span>
          <button type="button" onClick={()=>move(1)} aria-label={t('Sonraki fotoğraf','Next photo','Fotoja tjetër','Fotografia următoare')}><Icon name="chevron"/></button>
        </div>}
        <strong>{city} · {when}</strong>
        <small>{t('Fotoğraf','Photo','Foto','Fotografie')} · {image.credit}</small>
        <button type="button" onClick={()=>void openExternal(image.source)}>Wikimedia Commons <Icon name="external" size={15}/></button>
        <button type="button" onClick={()=>void openExternal(image.terms)}>{image.license} <Icon name="external" size={15}/></button>
      </div>
    </Sheet>;
}

function World({passport,onEdit,walks,journeys,ownerId}:WalkProps&{passport:ReturnType<typeof passportSummary>;onEdit:()=>void}){
  const t=useLabels();
  const {countryName,dateLocale}=useI18n();
  const [selected,setSelected]=useState<string|null>(null);
  const [walk,pick]=useState<MemoryWalk>();
  const journey=walk&&journeys.find(j=>j.id===walk.journeyId);
  const markers=useMemo(()=>{
    const seen=new Set<string>();
    const byId=new Map(journeys.map(j=>[j.id,j]));
    return walks.flatMap(({journeyId,city,cityKey},index)=>{
      const center=byId.get(journeyId)?.center;
      if(!center||seen.has(cityKey))return [];
      const pin=cityOnAtlas(center);
      if(!pin)return [];
      seen.add(cityKey);
      return [{...pin,city,index}];
    });
  },[walks,journeys]);
  const codes=useMemo(()=>new Set(passport.codes),[passport]);
  const percent=passport.ratio.toLocaleString(dateLocale,{style:'percent',maximumFractionDigits:1});
  const has=useCallback((code:string|null)=>!!code&&codes.has(code),[codes]);
  const status=useCallback((code:string|null):MapStatus=>has(code)?'id_card':'unknown',[has]);
  const name=(code:string)=>countryName(code,COUNTRY_LIST.find(item=>item.alpha3===code)?.name||code);
  const title=t('Ziyaret ettiğim ülkeler','Countries I’ve visited','Vendet e vizituara','Țările vizitate');
  return <>
    <section className="mt-map">
      <h3>{title}</h3>
      <div className="mt-coverage"><strong>{percent}</strong>
        <span>{codes.size} / {passport.total} {t('ülke ve bölge','countries and territories','vende dhe territore','țări și teritorii')}</span>
        <progress max={passport.total} value={codes.size} aria-label={title}/>
      </div>
      <p>{t('Mavi ülkeleri ziyaret ettin. Ayrıntı için haritaya dokun.','Blue countries are places you’ve visited. Tap the map for details.','Vendet me blu i ke vizituar. Prek hartën për detaje.','Țările albastre sunt cele vizitate. Atinge harta pentru detalii.')}</p>
      <PassportWorldMap visitedMap selectedAlpha3={selected} onSelectCountry={setSelected} isHighlighted={has} statusFor={status}
        completedWalks={markers} onSelectWalk={i=>pick(walks[i])}/>
      {!!markers.length&&<>
        <p>{t('Sayıya dokunarak yakınlaş. Sarı tik o şehirde tamamladığın son rotayı açar.',
          'Tap a number to zoom or a yellow check to open your last route there.',
          'Prek numrin për zmadhim ose shenjën e verdhë për rrugën e fundit atje.',
          'Apasă numărul pentru zoom sau bifa galbenă pentru ultimul traseu de acolo.')}</p>
        <Walks walks={walks} journeys={journeys} ownerId={ownerId}/>
        {walk&&journey&&<WalkSheet walk={walk} journey={journey} ownerId={ownerId} close={()=>pick(undefined)}/>}
      </>}
      {selected&&<div className="mt-country" role="status"><CountryFlag code={alpha2FromAlpha3(selected)} label={name(selected)}/>
        <div><strong>{name(selected)}</strong><p>{has(selected)?t('Ziyaret edildi','Visited','Vizituar','Vizitată'):t('Listende yok','Not on your list','Nuk është në listë','Nu e în listă')}</p></div>
      </div>}
    </section>
    {!!codes.size&&<TravelStory primary source={{kind:'world',codes:[...codes]}}/>}
    <button type="button" className="secondary-wide" onClick={onEdit}>{t('Ülkeleri düzenle','Edit countries','Ndrysho vendet','Editează țările')}</button>
    {!!codes.size&&<section><h3>{t('Ülke damgalarım','Country stamps','Vulat e vendeve','Ștampile de țară')}</h3>
      <div className="mt-flags">{[...codes].map(code=><CountrySeal key={code} code={code} name={name(code)}
        selected={selected===code} onSelect={()=>setSelected(code)}/>)}</div></section>}
  </>;
}
