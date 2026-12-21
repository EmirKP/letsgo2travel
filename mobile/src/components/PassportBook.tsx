import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { alpha3FromAlpha2 } from '../data/countryIso';
import { useI18n } from '../lib/i18n';
import { createAppDateFormatter } from '../lib/localeFormatting';
import { readJourneyStamps, subscribeStamps } from '../lib/journeyStamps';
import { locateVisit, readVisitSeals, updateVisitSeal, type VisitSeal } from '../lib/visitSeal';
import { CitySeal } from './JourneyStampCollection';
import { ExplorerGoals } from './ExplorerGoals';
import { CountryFlag } from './CountryFlag';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import type { TravelVerification } from '../types';

const names=new Map(COUNTRY_LIST.map(c=>[c.alpha3,c.name]));
const approvedCountries=(rows:TravelVerification[])=>new Set(rows
  .filter(row=>row.status==='approved'&&row.verification_method==='document'&&row.country_code)
  .map(row=>row.country_code!.toUpperCase()).map(code=>code.length===2?alpha3FromAlpha2(code):code)
  .filter(code=>names.has(code)));
function Emblem(){
  return <svg viewBox="0 0 152 118" fill="none" stroke="currentColor" aria-hidden="true">
    <circle cx="76" cy="59" r="55" strokeWidth=".5" opacity=".7"/>
    <circle cx="76" cy="59" r="52" strokeDasharray=".7 3.385" strokeWidth="2.5"/>
    <circle cx="76" cy="59" r="46" strokeWidth="1.6"/>
    <g strokeWidth=".9" opacity=".92">
      <ellipse cx="76" cy="59" rx="26" ry="46"/>
      <path d="M30 59h92M76 13v92M37 35Q76 52 115 35M37 83Q76 66 115 83"/>
      <path d="M46 24Q76 35 106 24M46 94Q76 83 106 94" opacity=".65"/>
    </g>
    <path className="dp-orbit" d="M14 88Q52 101 116 33" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 5"/>
    <g fill="currentColor" stroke="#0e336b">
      <circle cx="13" cy="88" r="4"/>
      <path d="M127 14q5-3 4 3l-6 11 6 19-5 4-8-14-11 11-1 7-3 1-5-8-8-5 2-3 8 1 11-12-16-8 4-5 20 5z" strokeWidth="1.5"/>
    </g>
  </svg>;
}
type Props={title:string;ownerId?:string|null;codes:string[];approved:TravelVerification[];edit:()=>void;close:()=>void;add?:(code:string)=>void};
export default function PassportBook({title,ownerId,codes,approved,edit,close,add}:Props){
  const {locale,copy,countryName,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const name=(code:string)=>countryName(code,names.get(code)||code);
  const format=useMemo(()=>createAppDateFormatter(dateLocale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}),[dateLocale]);
  const [cities,loadCities]=useState(()=>readJourneyStamps(ownerId));
  useEffect(()=>subscribeStamps(ownerId,()=>loadCities(readJourneyStamps(ownerId))),[ownerId]);
  const [seals,setSeals]=useState(()=>{try{return readVisitSeals(ownerId)}catch{return null}});
  const confirmed=useMemo(()=>approvedCountries(approved),[approved]);
  const entries=[...new Set([...(seals||[]).map(s=>s.code),...confirmed,...codes])];
  const pages=Math.max(1,Math.ceil(entries.length/4)+Math.ceil(cities.length/4));
  const [requested,go]=useState(0);
  const book=useRef<HTMLDivElement>(null);
  const page=Math.min(requested,pages);
  const cityPage=page-1-Math.ceil(entries.length/4);
  const [back,reverse]=useState(false);
  const [pending,setPending]=useState(false);
  const [notice,say]=useState('');
  const [award,setAward]=useState<VisitSeal|null>(null);
  const [removing,askRemove]=useState(false);
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
  const touch=useRef<{x:number;y:number}|null>(null);
  const turn=(to:number)=>{
    const target=Math.min(pages,Math.max(0,to));
    if(target!==page&&book.current?.contains(document.activeElement))book.current.focus({preventScroll:true});
    reverse(target<page);go(target);askRemove(false);setAward(null);say('');
  };
  const drag=(event:TouchEvent<HTMLDivElement>)=>{
    const start=touch.current;
    const finger=event.touches[0];
    if(!start||!finger||event.touches.length!==1)return;
    const dx=finger.clientX-start.x,dy=finger.clientY-start.y;
    const turning=Math.abs(dx)>Math.abs(dy)*1.5&&(dx<0?page<pages:page>0);
    event.currentTarget.style.setProperty('--leaf-turn', (turning?Math.max(-32,Math.min(32,dx*.22)):0)+'deg');
  };
  const swipe=(event:TouchEvent<HTMLDivElement>)=>{
    event.currentTarget.style.removeProperty('--leaf-turn');
    const start=touch.current;touch.current=null;
    const last=event.changedTouches[0];
    if(!last||!start||event.touches.length)return;
    const dx=last.clientX-start.x,dy=last.clientY-start.y;
    if(Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy)*1.5)turn(page+(dx>0?-1:1));
  };
  const storageError=t('Damga kaydına erişilemiyor.','Stamp storage unavailable.','Vulat nuk mund të ruhen.','Ștampilele nu pot fi salvate.');
  const check=async()=>{
    if(pending||!seals)return;
    setPending(true);say('');setAward(null);
    let result:VisitSeal|null;
    try{result=await locateVisit()}catch{
      if(alive.current){say(t('Konum alınamadı. Konum iznini kontrol et.','Check location access and try again.','Kontrollo lejen e vendndodhjes.','Verifică accesul la locație.'));setPending(false)}
      return;
    }
    if(!alive.current)return;
    setPending(false);
    if(!result){say(t('Konum yeterince net değil veya sınıra yakın. Daha sonra tekrar dene.','Location unclear or near a border. Try again later.','Vendndodhja është e paqartë ose pranë kufirit. Provo përsëri.','Locație imprecisă sau lângă graniță. Încearcă din nou.'));return}
    const existing=seals.find(s=>s.code===result.code);
    try{
      const next=updateVisitSeal(ownerId,result);
      setSeals(next);turn(1+Math.floor(next.findIndex(s=>s.code===result.code)/4));setAward(existing||result);
      say(existing?t('Bu damga zaten sende.','You already have this stamp.','E ke tashmë këtë vulë.','Ai deja această ștampilă.'):
        t('Yeni bir ülke damgası kazandın!','New country stamp!','Fitove një vulë të re!','Ai primit o ștampilă nouă!'));
    }catch{say(storageError)}
  };
  const remove=()=>{
    if(!award)return;
    try{setSeals(updateVisitSeal(ownerId,award,true));turn(1)}
    catch{say(storageError)}
  };
  const cityTitle=t('Şehirler','Cities','Qytetet','Orașe');
  const countryTitle=t('Ülkeler','Countries','Shtetet','Țări');
  const local=t('Konum damgası','Location stamp','Vulë vendndodhjeje','Ștampilă de locație');
  const coverTitle=t('Kapak','Cover','Kopertina','Copertă');
  const section=(index:number)=>index>Math.ceil(entries.length/4)&&cities.length?cityTitle:countryTitle;
  const pageTitle=section(page);
  const pageLabel=(index:number)=>index?section(index)+' · '+index+' / '+pages:coverTitle;
  return <Sheet open title={title} size="large" className="dp-sheet" onClose={close}>
    <div className="dp-reader">
      <div ref={book} className="dp-book" tabIndex={0} role="group" aria-label={title}
        onKeyDown={e=>{
          if(e.metaKey||e.ctrlKey||e.altKey)return;
          if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();turn(page+(e.key==='ArrowLeft'?-1:1))}
          else if(e.key==='Home'||e.key==='End'){e.preventDefault();turn(e.key==='Home'?0:pages)}
        }}
        onTouchStart={e=>{touch.current=e.touches.length===1?{x:e.touches[0].clientX,y:e.touches[0].clientY}:null}}
        onTouchMove={drag} onTouchCancel={e=>{touch.current=null;e.currentTarget.style.removeProperty('--leaf-turn')}} onTouchEnd={swipe}>
        {page===0?<button className="dp-cover" type="button" onClick={()=>turn(1)}>
          <span>LETSGO<b>2</b>TRAVEL</span><Emblem/>
          <span className="dp-cover-title">
            <strong>{t('Gezgin pasaportu','Traveller passport','Pasaporta e udhëtarit','Pașaport de călător')}</strong>
            <small>{entries.length} {t('ülke',entries.length===1?'country':'countries',entries.length===1?'shtet':'shtete',entries.length===1?'țară':'țări')} · {cities.length} {t('şehir',cities.length===1?'city':'cities',cities.length===1?'qytet':'qytete',cities.length===1?'oraș':'orașe')}</small>
          </span>
          <i>{t('Pasaportu aç','Open passport','Hap pasaportën','Deschide pașaportul')} <Icon name="chevron" size={15}/></i>
        </button>:<div key={page} className={'dp-paper'+(back?' dp-back':'')}>
          <div className="dp-folio"><strong>{pageTitle}</strong><span>LG2T &nbsp; / &nbsp; {String(page).padStart(2,'0')}</span></div>
          {entries.length+cities.length===0?<div className="dp-empty"><Emblem/><p>{t('Bir ülke ekle veya bir gezi gününü tamamla.','Add a country or complete a travel day.','Shto një shtet ose përfundo një ditë udhëtimi.','Adaugă o țară sau încheie o zi de călătorie.')}</p></div>:
          <div className="dp-seals">
            {cityPage<0?entries.slice((page-1)*4,page*4).map(code=>{
              const stamp=seals?.find(s=>s.code===code);
              const badge=confirmed.has(code)?t('Onaylı ziyaret','Approved visit','Vizitë e miratuar','Vizită aprobată'):stamp?local:t('Elle eklendi','Added manually','Shtuar manualisht','Adăugată manual');
              const face=<><span className="dp-mark"><CountryFlag code={code}/><b>{code}</b></span>
                <strong>{name(code)}</strong><small>{badge}</small>{stamp&&<time dateTime={stamp.date}>{format(new Date(stamp.date+'T12:00:00Z'))}</time>}</>;
              return stamp?<button key={code} type="button" className="dp-stamp dp-gps" data-awarded={award?.code===code} onClick={()=>{setAward(stamp);askRemove(false);say('')}}>{face}</button>:<div key={code} className="dp-stamp">{face}</div>;
            }):cities.slice(cityPage*4,cityPage*4+4).map(city=><CitySeal key={city.key} stamp={city}/>)}
          </div>}
          <div className="dp-imprint">LETSGO2TRAVEL &nbsp; ✦ &nbsp; {t('Anı defteri','Travel journal','Ditar udhëtimi','Jurnal de călătorie')}</div>
        </div>}
      </div>
      <nav className="dp-nav" aria-label={title}>
        <button type="button" disabled={page===0} aria-label={t('Geri','Previous','Prapa','Înapoi')} onClick={()=>turn(page-1)}><Icon name="back"/></button>
        <div className="dp-page-picker">
          <span aria-live="polite" aria-atomic="true">{pageLabel(page)}</span>
          {pages>1&&<>
            <Icon name="chevron" size={16}/>
            <select aria-label={t('Sayfaya git','Go to page','Shko te faqja','Mergi la pagina')} value={page}
              onChange={e=>turn(Number(e.currentTarget.value))}>
              {Array.from({length:pages+1},(_,index)=><option key={index} value={index}>{pageLabel(index)}</option>)}
            </select>
          </>}
        </div>
        <button type="button" disabled={page===pages} aria-label={t('İleri','Next','Para','Înainte')} onClick={()=>turn(page+1)}><Icon name="chevron"/></button>
      </nav>
      <div role="status">{notice||(!seals&&storageError)}</div>
      {award&&<div className="dp-award">
        <CountryFlag code={award.code}/><strong>{name(award.code)} · {local}</strong>
        {add&&!codes.includes(award.code)&&<button type="button" onClick={()=>add(award.code)}>
          {t('Profilimdeki haritaya ekle','Add to my profile map','Shto te harta e profilit','Adaugă pe harta profilului')}
        </button>}
        <button type="button" onClick={()=>removing?remove():askRemove(true)}>{removing?t('Damgayı silmeyi onayla','Confirm removal','Konfirmo fshirjen','Confirmă ștergerea'):t('Bu damgayı sil','Delete stamp','Fshi vulën','Șterge ștampila')}</button>
        <button type="button" onClick={()=>{setAward(null);askRemove(false);say('')}}>{t('Kapat','Close','Mbyll','Închide')}</button>
      </div>}
      <button className="primary-wide" type="button" disabled={pending||!seals} onClick={()=>void check()}><Icon name="compass" size={19}/>{pending?t('Konum kontrol ediliyor…','Checking location…','Duke kontrolluar…','Se verifică locația…'):t('Konumla damga al','Stamp my location','Merr vulën me vendndodhje','Obține ștampila prin locație')}</button>
      <p className="dp-privacy">{t('Konumun bir kez kontrol edilir. Yalnızca ülke ve tarih bu cihazda saklanır. Lig puanın değişmez.','One location check. Only country and date stay on this device. No league points.','Vendndodhja kontrollohet një herë. Vetëm shteti dhe data ruhen në pajisje. Pa pikë lige.','Locația se verifică o dată. Doar țara și data rămân pe dispozitiv. Fără puncte în ligă.')}</p>
      <button type="button" className="secondary-wide" onClick={edit}>{t('Ziyaret ettiğim ülkeleri düzenle','Edit visited countries','Ndrysho shtetet e vizituara','Editează țările vizitate')}</button>
      <ExplorerGoals ownerId={ownerId}/>
    </div>
  </Sheet>;
}
