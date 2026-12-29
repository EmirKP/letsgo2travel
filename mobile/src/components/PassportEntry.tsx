import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { passportSummary } from '../lib/memoryPassport';
import { tripCountdown } from '../lib/explorerGoals';
import { alpha2FromAlpha3 } from '../data/countryIso';
import { COUNTRY_LIST } from '../data/countries';
import { cityDirectory } from '../data/cityDestinations';
import { countryPhotos } from '../data/countryGalleryPhotos';
import { Icon } from './Icon';
import { CityPhotoCredits } from './CityPhotoCredits';
import { CountryCover } from './CountryCover';
import type { TravelVerification } from '../types';
import type { VisitProof } from '../lib/useVisitProof';
import type { PastVisit } from '../lib/pastVisits';
import type { ExplorerHighlightsProps } from './ExplorerHighlights';
import './digital-passport.css';

const PassportBook = lazy(() => import('./PassportBook'));

// Profile storage updates recreate the array, even if the visited countries are unchanged.
export const ExplorerLandscape = memo(function ExplorerLandscape({codes}:{codes:string[]}) {
  const {locale,copy,countryName}=useI18n();
  const [failed,setFailed]=useState<string[]>([]);
  const photos=useMemo(()=>{
    if (!codes.length) return [];
    const directory=cityDirectory(locale,true);
    return codes.flatMap(code=>{
      const countryCode=alpha2FromAlpha3(code);
      if (!countryCode) return [];
      const item=countryPhotos(directory,countryCode,locale).find(row=>!failed.includes(row.photo));
      if (item) return [item];
      const country=countryName(code,COUNTRY_LIST.find(row=>row.alpha3===code)?.name||code);
      return [{code,countryCode,name:country,country,photo:''}];
    });
  },[codes,locale,countryName,failed]);
  const surface=useRef<HTMLDivElement>(null);
  const controls=useRef<HTMLDivElement>(null);
  const [at,setAt]=useState(0);
  const [pause,setPause]=useState(false);
  const photo=photos.length ? photos[at%photos.length] : undefined;
  useEffect(()=>{
    const root=surface.current, line=controls.current;
    if(!root||!line||pause||photos.length<2||typeof IntersectionObserver==='undefined')return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible=false, timer:number|undefined;
    const update=()=>{
      clearInterval(timer);
      if(visible&&!document.hidden&&!reduced.matches&&!line.querySelector('details[open]'))
        timer=window.setInterval(()=>setAt(n=>(n+1)%photos.length),6500);
    };
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;update()});
    observer.observe(root);
    line.addEventListener('toggle',update,true);
    document.addEventListener('visibilitychange',update);
    reduced.addEventListener('change',update);
    return ()=>{
      clearInterval(timer);
      observer.disconnect();
      line.removeEventListener('toggle',update,true);
      document.removeEventListener('visibilitychange',update);
      reduced.removeEventListener('change',update);
    };
  },[pause,photos.length]);
  if(!photo)return null;
  const label=locale==='ro'?'Pauză fotografii':copy('Fotoğrafları duraklat','Pause photos','Ndalo fotot');
  return <><div ref={surface} className="exp-landscape" aria-hidden="true">
    {photo.photo ? <img key={photo.photo} src={photo.photo} alt="" decoding="async"
      onError={()=>setFailed(previous=>[...previous,photo.photo])}/> :
      <CountryCover code={photo.countryCode} country={photo.country} backdrop/>}
  </div><div className="exp-photo-line" ref={controls} onKeyDown={event=>{
    if (event.key!=='Escape') return;
    const details=event.currentTarget.querySelector<HTMLDetailsElement>('details[open]');
    if (!details?.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    details.open=false;
    details.querySelector('summary')?.focus();
  }}>
    <span>{photo.country}</span>
    <CityPhotoCredits destinations={photos} compact/>
    {photos.length>1&&<button type="button" aria-label={label} aria-pressed={pause} onClick={()=>setPause(!pause)}>{pause?'▶':'Ⅱ'}</button>}
  </div></>;
},(previous,next)=>previous.codes.length===next.codes.length&&previous.codes.every((code,i)=>code===next.codes[i]));

type Props={
  ownerId?:string|null;codes:string[];approved:TravelVerification[];
  collectedCodes?:string[];verification?:VisitProof;
  pastVisits?:PastVisit[]|null;card?:ExplorerHighlightsProps;
  edit:()=>void;add?:(code:string)=>void;
};
export function PassportEntry({ownerId,codes,collectedCodes=codes,verification,approved,edit,add,pastVisits,card}:Props){
  const {locale,copy,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [open,setOpen]=useState(false);
  const summary=useMemo(()=>passportSummary(collectedCodes),[collectedCodes]);
  const profile=useMemo(()=>passportSummary(codes),[codes]);
  const upcoming=tripCountdown(ownerId);
  const title=t('Dijital pasaportum','My digital passport','Pasaporta ime digjitale','Pașaportul meu digital');
  return <div className="dp-entry">
    <button type="button" className="dp-entry-link" aria-haspopup="dialog" onClick={()=>setOpen(true)}>
      <span className="dp-mini" aria-hidden="true"><Icon name="globe" size={20}/><Icon name="plane" size={11}/></span>
      <span><strong>{title}</strong><small>{summary.codes.length} / {summary.total}<span className="dp-unit"> {t('ülke ve bölge','countries and territories','vende dhe territore','țări și teritorii')}</span> · {summary.ratio.toLocaleString(dateLocale,{style:'percent',maximumFractionDigits:1})}</small></span>
      <Icon name="chevron" size={18}/>
    </button>
    {upcoming&&<p className="dp-departure"><Icon name="plane" size={17}/>{upcoming.destination} · {upcoming.days===0?t('Bugün','Today','Sot','Azi'):t(`${upcoming.days} gün kaldı`,`${upcoming.days} ${upcoming.days===1?'day':'days'} left`,`Edhe ${upcoming.days} ditë`,`${upcoming.days} ${upcoming.days===1?'zi':'zile'}`)}</p>}
    {open&&<Suspense fallback={<p role="status">{title}…</p>}><PassportBook key={ownerId||'guest'} title={title} ownerId={ownerId} codes={profile.codes} approved={approved} verification={verification}
      pastVisits={pastVisits} card={card} add={add} edit={()=>{setOpen(false);edit()}} close={()=>setOpen(false)}/></Suspense>}
  </div>;
}
