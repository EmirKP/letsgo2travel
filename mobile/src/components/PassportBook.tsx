import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { alpha3FromAlpha2 } from '../data/countryIso';
import { useI18n } from '../lib/i18n';
import { createAppDateFormatter } from '../lib/localeFormatting';
import { readJourneyStamps, subscribeStamps } from '../lib/journeyStamps';
import { locateVisit, readVisitSeals, updateVisitSeal, type VisitSeal } from '../lib/visitSeal';
import { CitySeal, CountryEngraving } from './JourneyStampCollection';
import { VisitProofPanel } from './VisitProofPanel';
import type { VisitProof } from '../lib/useVisitProof';
import { prepareStampSound, strikeStamp } from '../lib/stampFeedback';
import { ExplorerGoals } from './ExplorerGoals';
import { collectedCities } from '../lib/explorerCollection';
import type { PastVisit } from '../lib/pastVisits';
import { ExplorerStamps, type ExplorerHighlightsProps } from './ExplorerHighlights';
import { PastVisitPanel } from './PastVisitPanel';
import { PassportFinder } from './PassportFinder';
import { StampActions } from './StampActions';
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
function StampPress(){
  return <svg className="dp-press" viewBox="0 0 124 106" fill="#113a6d" stroke="#081f40" strokeWidth="2" aria-hidden="true">
    <path d="M45 68c6-10 6-17 0-24C28 22 42 4 62 4s34 18 17 40q-9 9 0 24z"/>
    <path d="M48 28q0-12 14-14M52 39q6 7 6 17" fill="none" stroke="#6ea9d7" strokeWidth="4" strokeLinecap="round"/>
    <rect x="41" y="61" width="42" height="9" rx="4" fill="#efbe68"/>
    <rect x="10" y="82" width="104" height="17" rx="3" fill="#101f34"/>
    <rect x="5" y="70" width="114" height="20" rx="7" fill="#d99e52"/>
    <path d="M12 75h100" stroke="#ffdf9a" strokeWidth="3" strokeLinecap="round"/>
  </svg>;
}
type Props={title:string;ownerId?:string|null;codes:string[];approved:TravelVerification[];verification?:VisitProof;edit:()=>void;close:()=>void;add?:(code:string)=>void;pastVisits?:PastVisit[]|null;card?:ExplorerHighlightsProps};
type Selection = { code:string; source:'local'|'proof' };
export default function PassportBook({title,ownerId,codes,approved,verification,edit,close,add,pastVisits,card}:Props){
  const {locale,copy,countryName,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const name=(code:string)=>countryName(code,names.get(code)||code);
  const format=useMemo(()=>createAppDateFormatter(dateLocale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}),[dateLocale]);
  const [earned,loadCities]=useState(()=>readJourneyStamps(ownerId));
  const cities=useMemo(()=>collectedCities(earned,pastVisits||[]),[earned,pastVisits]);
  useEffect(()=>subscribeStamps(ownerId,()=>loadCities(readJourneyStamps(ownerId))),[ownerId]);
  const [seals,setSeals]=useState(()=>{try{return readVisitSeals(ownerId)}catch{return null}});
  const confirmed=useMemo(()=>approvedCountries(approved),[approved]);
  const proofs=verification?.seals??[];
  const entries=[...new Set([...proofs.map(s=>s.code),...(seals||[]).map(s=>s.code),...confirmed,...codes,...(pastVisits||[]).map(row=>row.code)])];
  const pages=Math.max(1,Math.ceil(entries.length/4)+Math.ceil(cities.length/4));
  const [requested,go]=useState(0);
  const book=useRef<HTMLDivElement>(null);
  const searchButton=useRef<HTMLButtonElement>(null);
  const [finding,find]=useState(false);
  const [match,highlight]=useState<{key:string;name:string}|null>(null);
  const [back,reverse]=useState(false);
  const [pending,setPending]=useState(false);
  const [notice,say]=useState('');
  const [selected,select]=useState<Selection|null>(null);
  // PassportEntry remounts the book for each account. Keep unsaved text only
  // for this open book, without rerendering the entire page on every keystroke.
  const drafts=useRef(new Map<string,string>());
  // Derive from the current owner's live records. A deleted proof must never
  // survive as a verified label on a local or manually added country.
  const award=(selected?.source==='proof'?proofs:seals)?.find(row=>row.code===selected?.code);
  const draftKey=selected&&award?[selected.source,award.code,award.date].join(':'):'';
  const writeDraft=(value:string)=>{
    if(value)drafts.current.set(draftKey,value);
    else drafts.current.delete(draftKey);
  };
  // The server sorts same-day visits by country. The newest stamp can be
  // on another page even when its verification just finished.
  const index=award?entries.indexOf(award.code):-1;
  const page=index<0?Math.min(requested,pages):1+Math.floor(index/4);
  const cityPage=page-1-Math.ceil(entries.length/4);
  const [playing,play]=useState(false);
  const [audible,setAudible]=useState(false);
  const audio=useRef<AudioContext|null>(null);
  const [removing,askRemove]=useState(false);
  const cancelRemove=useRef<HTMLButtonElement>(null);
  const removeButton=useRef<HTMLButtonElement>(null);
  const alive=useRef(true);
  const mute=()=>{
    const context=audio.current;
    audio.current=null;
    if(context&&context.state!=='closed')void context.close().catch(()=>undefined);
  };
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;mute()}},[]);
  useEffect(()=>{
    if(!playing)return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
    const stop=()=>play(false);
    const timer=window.setTimeout(stop,1700);
    document.addEventListener('visibilitychange',stop);
    reduced.addEventListener('change',stop);
    return()=>{
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',stop);
      reduced.removeEventListener('change',stop);
    };
  },[playing]);
  const touch=useRef<{x:number;y:number}|null>(null);
  const turn=(to:number)=>{
    const target=Math.min(pages,Math.max(0,to));
    find(false);highlight(null);
    if(target!==page&&book.current?.contains(document.activeElement))book.current.focus({preventScroll:true});
    reverse(target<page);go(target);askRemove(false);select(null);play(false);say('');
  };
  const flip=(to:number)=>{
    if(to>=0&&to<=pages&&to!==page)turn(to);
  };
  const closeStamp=()=>{
    book.current?.querySelector<HTMLButtonElement>('button.dp-gps[aria-pressed="true"]')?.focus();
    turn(page);
  };
  const openStamp=(item:Selection,animate:boolean,target=page)=>{
    find(false);highlight(null);
    reverse(target<page);go(target);askRemove(false);select(item);say('');
    play(animate&&!document.hidden&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if(animate) {
      const body=book.current?.closest('.sheet-body');
      if(body)body.scrollTop=0;
      book.current?.focus({preventScroll:true});
    }
  };
  const onVerified=(stamp:VisitSeal,rowIndex=0)=>{
    openStamp({code:stamp.code,source:'proof'},true,1+Math.floor(rowIndex/4));
    say(t('Yeni bir ülke keşfettin!','You discovered a new country!','Zbulove një shtet të ri!','Ai descoperit o țară nouă!'));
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
    if(Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy)*1.5)flip(page+(dx>0?-1:1));
  };
  const storageError=t('Damga kaydına erişilemiyor.','Stamp storage unavailable.','Vulat nuk mund të ruhen.','Ștampilele nu pot fi salvate.');
  const check=async()=>{
    if(pending||!seals||verification?.busy)return;
    setPending(true);say('');askRemove(false);play(false);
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
      setSeals(next);
      openStamp({code:result.code,source:'local'},!existing,1);
      if(!existing)window.dispatchEvent(new Event('l2t:storage-change'));
      say(existing?t('Bu damga zaten sende.','You already have this stamp.','E ke tashmë këtë vulë.','Ai deja această ștampilă.'):
        t('Yeni bir ülke damgası kazandın!','New country stamp!','Fitove një vulë të re!','Ai primit o ștampilă nouă!'));
    }catch{say(storageError)}
  };
  const remove=()=>{
    if(!award||selected?.source!=='local')return;
    try{
      setSeals(updateVisitSeal(ownerId,award,true));
      writeDraft('');
      turn(page);
      book.current?.focus();
      window.dispatchEvent(new Event('l2t:storage-change'));
    }
    catch{say(storageError)}
  };
  const cityTitle=t('Şehirler','Cities','Qytetet','Orașe');
  const countryTitle=t('Ülkeler','Countries','Shtetet','Țări');
  const local=t('Konum damgası','Location stamp','Vulë vendndodhjeje','Ștampilă de locație');
  const verified=t('Konumla doğrulandı','Location verified','Verifikuar me vendndodhje','Locație verificată');
  const isProof=selected?.source==='proof';
  const canSwitchStamp=award&&(isProof?seals:proofs)?.some(row=>row.code===award.code);
  const celebrating=Boolean(playing&&award);
  const stopPress=()=>{play(false);book.current?.focus({preventScroll:true})};
  const coverTitle=t('Kapak','Cover','Kopertina','Copertă');
  const section=(index:number)=>index>Math.ceil(entries.length/4)&&cities.length?cityTitle:countryTitle;
  const pageTitle=section(page);
  const pageLabel=(index:number)=>index?section(index)+' · '+index+' / '+pages:coverTitle;
  const finderOpen=finding&&pages>1;
  const showTop=()=>{
    const body=book.current?.closest('.sheet-body');
    if(body)body.scrollTop=0;
  };
  return <Sheet open title={title} size="large" className="dp-sheet" onClose={close}>
    <div className="dp-reader" onClickCapture={()=>{
      if(audible&&audio.current?.state!=='running')audio.current=prepareStampSound(audio.current);
    }}>
      {finderOpen&&<PassportFinder rows={[
        ...entries.map((code,index)=>({key:'country:'+code,code,name:name(code),section:countryTitle,page:1+Math.floor(index/4),keywords:code})),
        ...cities.map((city,index)=>({key:'city:'+city.key,code:city.manual?city.code:'',name:city.city,section:cityTitle,
          page:1+Math.ceil(entries.length/4)+Math.floor(index/4),keywords:city.manual?city.code+' '+name(city.code):city.key})),
      ]} close={()=>{find(false);searchButton.current?.focus()}} choose={row=>{
        turn(row.page);highlight({key:row.key,name:row.name});
        showTop();book.current?.focus({preventScroll:true});
      }}/>}
      <div ref={book} className="dp-book" tabIndex={0} role="group" aria-label={title}
        onKeyDown={e=>{
          if(e.metaKey||e.ctrlKey||e.altKey)return;
          if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();flip(page+(e.key==='ArrowLeft'?-1:1))}
          else if(e.key==='Home'||e.key==='End'){e.preventDefault();flip(e.key==='Home'?0:pages)}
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
          <div className="dp-folio"><strong>{pageTitle}</strong>
            {celebrating?<button type="button" className="dp-skip" onClick={stopPress}>{t('Atla','Skip','Kalo','Sari peste')}</button>:
              <span>{String(page).padStart(2,'0')}&nbsp;/&nbsp;{String(pages).padStart(2,'0')}</span>}
          </div>
          {entries.length+cities.length===0?<div className="dp-empty"><Emblem/><p>{t('Bir ülke ekle veya bir gezi gününü tamamla.','Add a country or complete a travel day.','Shto një shtet ose përfundo një ditë udhëtimi.','Adaugă o țară sau încheie o zi de călătorie.')}</p></div>:
          <div className="dp-seals">
            {cityPage<0?entries.slice((page-1)*4,page*4).map(code=>{
              const proof=proofs.find(row=>row.code===code);
              const active=award?.code===code;
              const stamp=active?award:proof||seals?.find(s=>s.code===code);
              const found=match?.key==='country:'+code||undefined;
              const pressing=active&&celebrating;
              const badge=active&&!isProof?local:proof?verified:confirmed.has(code)?t('Onaylı ziyaret','Approved visit','Vizitë e miratuar','Vizită aprobată'):stamp?local:t('Elle eklendi','Added manually','Shtuar manualisht','Adăugată manual');
              const face=<><span className="dp-mark" onAnimationStart={event=>{
                if(pressing&&event.animationName==='dp-print')strikeStamp(audio.current);
              }}><CountryFlag code={code}/><b>{code}</b></span>
                <CountryEngraving code={code}/>
                <strong>{name(code)}</strong><small>{badge}</small>{stamp&&<time dateTime={stamp.date}>{format(new Date(stamp.date+'T12:00:00Z'))}</time>}</>;
              return stamp?<button key={code} type="button" className="dp-stamp dp-gps" data-awarded={active}
                data-pressing={pressing} aria-pressed={active} aria-current={found}
                onClick={()=>{
                  go(page);askRemove(false);play(false);say('');highlight(null);
                  select(active?null:{code,source:proof?'proof':'local'});
                }}>
                {face}{pressing&&<StampPress/>}
              </button>:<div key={code} className="dp-stamp" aria-current={found}>{face}</div>;
            }):cities.slice(cityPage*4,cityPage*4+4).map(city=>city.manual?
              <div key={city.key} className="dp-stamp dp-manual-city" aria-current={match?.key==='city:'+city.key||undefined}><CountryFlag code={city.code}/>
                <strong>{city.city}</strong><small>{t('Elle eklendi','Added manually','U shtua me dorë','Adăugat manual')}</small>
                <time dateTime={city.date}>{format(new Date(city.date+'T12:00:00Z'))}</time>
              </div>:<CitySeal key={city.key} stamp={city} current={match?.key==='city:'+city.key||undefined}/>)}
          </div>}
          <div className="dp-imprint">LETSGO2TRAVEL &nbsp; ✦ &nbsp; {t('Anı defteri','Travel journal','Ditar udhëtimi','Jurnal de călătorie')}</div>
        </div>}
      </div>
      <nav className="dp-nav" aria-label={title}>
        <button type="button" disabled={page===0} aria-label={t('Geri','Previous','Prapa','Înapoi')} onClick={()=>turn(page-1)}><Icon name="back"/></button>
        <div className="dp-page-picker">
          <span aria-live="polite" aria-atomic="true">{match&&<span className="sr-only">{match.name} · </span>}{pageLabel(page)}</span>
          {pages>1&&<>
            <Icon name="chevron" size={16}/>
            <select aria-label={t('Sayfaya git','Go to page','Shko te faqja','Mergi la pagina')} value={page}
              onChange={e=>turn(Number(e.currentTarget.value))}>
              {Array.from({length:pages+1},(_,index)=><option key={index} value={index}>{pageLabel(index)}</option>)}
            </select>
          </>}
        </div>
        <button type="button" disabled={page===pages} aria-label={t('İleri','Next','Para','Înainte')} onClick={()=>turn(page+1)}><Icon name="chevron"/></button>
        {pages>1&&<button ref={searchButton} type="button" aria-expanded={finderOpen}
          aria-label={t('Damga bul','Find a stamp','Gjej një vulë','Caută o ștampilă')}
          onClick={()=>{find(!finderOpen);if(!finderOpen)showTop()}}><Icon name="search" size={19}/></button>}
      </nav>
      {page===0&&card&&<ExplorerStamps collection={card.collection}/>}
      <div role="status">{selected&&!award?'':notice||(award&&isProof?t('Ziyaretin doğrulandı!','Visit verified!','Vizita u verifikua!','Vizită verificată!'):!seals&&storageError)}</div>
      {award&&<div className="dp-award">
        <div className="dp-award-heading">
          <CountryFlag code={award.code}/><div><strong>{name(award.code)}</strong>
          <span>{isProof?verified:local} · <time dateTime={award.date}>{format(new Date(award.date+'T12:00:00Z'))}</time></span></div>
          <button type="button" className="dp-replay" disabled={celebrating} aria-label={t('Damga animasyonunu tekrar oynat','Replay stamp animation','Riluaj animacionin e vulës','Reia animația ștampilei')}
            onClick={()=>{if(selected)openStamp(selected,true)}}><Icon name="refresh" size={19}/></button>
        </div>
        {canSwitchStamp&&<button type="button" onClick={()=>openStamp({code:award.code,source:isProof?'local':'proof'},false)}>
          {isProof?t('Cihazdaki damgayı göster','View device stamp','Shfaq vulën në pajisje','Vezi ștampila de pe dispozitiv'):
            t('Doğrulanmış damgayı göster','View verified stamp','Shfaq vulën e verifikuar','Vezi ștampila verificată')}
        </button>}
        {add&&!codes.includes(award.code)&&!proofs.some(row=>row.code===award.code)&&<button type="button" onClick={()=>add(award.code)}>
          {t('Profilimdeki haritaya ekle','Add to my profile map','Shto te harta e profilit','Adaugă pe harta profilului')}
        </button>}
        {!isProof&&<button ref={removeButton} type="button" className="dp-remove" data-confirm={removing} disabled={pending} onClick={()=>{
          if(removing){remove();return}
          askRemove(true);
          cancelRemove.current?.focus();
        }}>
          <Icon name="trash" size={15}/>
          {removing?t('Damgayı silmeyi onayla','Confirm removal','Konfirmo fshirjen','Confirmă ștergerea'):
            t('Cihazdaki damgayı sil','Delete device stamp','Fshi vulën në pajisje','Șterge ștampila de pe dispozitiv')}
        </button>}
        <button ref={cancelRemove} type="button" onClick={removing?()=>{askRemove(false);removeButton.current?.focus()}:closeStamp}>
          {removing?t('Vazgeç','Cancel','Anulo','Renunță'):t('Kapat','Close','Mbyll','Închide')}
        </button>
      </div>}
      {award&&<StampActions key={draftKey} ownerId={ownerId} stamp={award} country={name(award.code)} verified={isProof} card={card}
        readDraft={()=>drafts.current.get(draftKey)??''} writeDraft={writeDraft}/>}
      {typeof AudioContext!=='undefined'&&<label className="dp-sound"><input type="checkbox" checked={audible} onChange={event=>{
        if(event.currentTarget.checked){
          audio.current=prepareStampSound(audio.current);
          setAudible(Boolean(audio.current));
        }else{mute();setAudible(false)}
      }}/>{t('Damga sesi','Stamp sound','Tingulli i vulës','Sunetul ștampilei')}</label>}
      {verification?.enabled&&<fieldset className="dp-proof" disabled={pending}>
        <VisitProofPanel proof={verification} onAward={onVerified}/>
      </fieldset>}
      <button className={verification?.enabled?'secondary-wide':'primary-wide'} type="button" disabled={pending||!seals||verification?.busy} onClick={()=>void check()}><Icon name="compass" size={19}/>{pending?t('Konum kontrol ediliyor…','Checking location…','Duke kontrolluar…','Se verifică locația…'):verification?.enabled?t('Yalnızca bu cihaza damga ekle','Stamp on this device only','Vulë vetëm në këtë pajisje','Ștampilă doar pe acest dispozitiv'):t('Konumla damga al','Stamp my location','Merr vulën me vendndodhje','Obține ștampila prin locație')}</button>
      <p className="dp-privacy">{t('Konumun bir kez kontrol edilir. Yalnızca ülke ve tarih bu cihazda saklanır. Lig puanın değişmez.','One location check. Only country and date stay on this device. No league points.','Vendndodhja kontrollohet një herë. Vetëm shteti dhe data ruhen në pajisje. Pa pikë lige.','Locația se verifică o dată. Doar țara și data rămân pe dispozitiv. Fără puncte în ligă.')}</p>
      <button type="button" className="secondary-wide" onClick={edit}>{t('Ziyaret ettiğim ülkeleri düzenle','Edit visited countries','Ndrysho shtetet e vizituara','Editează țările vizitate')}</button>
      <PastVisitPanel ownerId={ownerId} visits={pastVisits}/>
      <ExplorerGoals key={ownerId ? 'user:'+ownerId : 'guest'} ownerId={ownerId} countries={entries}/>
    </div>
  </Sheet>;
}
