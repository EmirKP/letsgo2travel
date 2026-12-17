import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useI18n } from '../lib/i18n';
import { createAppDateFormatter } from '../lib/localeFormatting';
import { readJourneyStamps, subscribeStamps, type CityStamp } from '../lib/journeyStamps';
import { Icon } from './Icon';
import './journey-stamps.css';

function stampGlyph(key:string){
  if(key==='paris')return 'M23 3h2l1 12 3 8 7 10h-6q-6-9-12 0h-6l7-10 3-8zM18 24h12M20 17h8';
  if(key==='istanbul')return 'M4 33h40M8 32V16l2-7 2 7v16m24 0V16l2-7 2 7v16M14 32V22q0-8 10-10 10 2 10 10v10M14 22h20M24 12V7M21 32v-5q3-4 6 0v5';
  if(key==='roma')return 'M4 33V14l26-7v6l10 2v18zM4 23l26-4 10 2M9 32v-4q2-5 4 0v4M18 32v-5q2-5 4 0v5M27 32v-5q2-5 4 0v5';
  const motifs=[
    'M4 32h40M9 32V17l15-9 15 9v15M7 17h34M16 17v15M24 17v15M32 17v15',
    'M4 32l12-19 8 13 7-10 13 16H4M10 23l6-2 5 1M30 9a4 4 0 1 1 8 0a4 4 0 1 1-8 0',
    'M3 30h42M7 30V12h3v3h4v-3h3v17m14 0V12h3v3h4v-3h3v18M17 23a7 7 0 0 1 14 0M3 36q6-4 12 0t12 0t12 0',
    'M7 32h34m-31 0V19h8v13m0-16 6-10 6 10v16H18V16h12m0 3h8v13M24 6V3M24 21v5',
  ];
  return motifs[Array.from(key).reduce((h,c)=>h+c.charCodeAt(0),0)%motifs.length];
}

const stampDateOptions = {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'} as const;

function StampFace({stamp,format}:{stamp:CityStamp;format:(date:Date)=>string}){
  const date=format(new Date(stamp.date+'T12:00:00Z'));
  return <div className="l2t-stamp">
    <svg viewBox="0 0 48 40" aria-hidden="true" stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={stampGlyph(stamp.key)}/></svg>
    <strong>{stamp.city}</strong><time dateTime={stamp.date}>{date}</time>
  </div>;
}

export function CitySeal({stamp}:{stamp:CityStamp}){
  const {dateLocale}=useI18n();
  const format=useMemo(()=>createAppDateFormatter(dateLocale,stampDateOptions),[dateLocale]);
  return <StampFace stamp={stamp} format={format}/>;
}

export function JourneyStampCollection({ownerId}:{ownerId?:string|null}){
  const [revision,refresh]=useState(0);
  useEffect(()=>subscribeStamps(ownerId,()=>refresh(n=>n+1)),[ownerId]);
  const stamps=useMemo(()=>readJourneyStamps(ownerId),[ownerId,revision]);
  if(!stamps.length)return null;
  return <StampBook key={ownerId||'guest'} stamps={stamps}/>;
}

// Mobile WebKit can skip a scrollable region in its Tab order. Leave native
// disclosure keys and page navigation alone unless moving inside this book.
function navigateStamps(event: KeyboardEvent<HTMLDetailsElement>) {
  const book = event.currentTarget;
  if (!book.open || event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
  if (event.key !== 'ArrowDown' && event.key !== 'Escape') return;
  const summary = book.querySelector('summary');
  const grid = book.querySelector<HTMLElement>('[role="region"]');
  if (!summary || !grid) return;
  if (event.key === 'ArrowDown' && event.target === summary && grid.scrollHeight > grid.clientHeight) {
    event.preventDefault();
    grid.focus();
  } else if (event.key === 'Escape' && event.target === grid) {
    event.preventDefault();
    event.stopPropagation();
    summary.focus();
  }
}

function StampBook({stamps}:{stamps:CityStamp[]}){
  const {copy,locale,dateLocale}=useI18n();
  // Mount on activation, before the first open frame. The toggle event is
  // also needed for programmatic opens. Native close preserves scroll.
  const [hasOpened,setHasOpened]=useState(false);
  const seals=useMemo(()=>{
    if(!hasOpened)return null;
    const format=createAppDateFormatter(dateLocale,stampDateOptions);
    return stamps.map(stamp=><StampFace key={stamp.key} stamp={stamp} format={format}/>);
  },[hasOpened,stamps,dateLocale]);
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const title=t('Şehir pasaportum','City passport','Pasaporta e qyteteve','Pașaportul orașelor');
  return <details className="l2t-collection" onKeyDown={navigateStamps} onToggle={event=>{if(event.currentTarget.open)setHasOpened(true);}}>
    <summary aria-keyshortcuts="ArrowDown" onClick={()=>setHasOpened(true)}>
      <Icon name="passport"/><strong>{title}</strong><b>{stamps.length}</b><Icon name="chevron" size={16}/>
    </summary>
    {seals&&<div tabIndex={0} role="region" aria-label={title} aria-keyshortcuts="Escape">{seals}</div>}
    <small>{t('Bu cihazda tamamladığın her şehir için bir damga.','One stamp per city you complete on this device.','Një vulë për çdo qytet që përfundon në këtë pajisje.','Câte o ștampilă pentru fiecare oraș, pe acest dispozitiv.')}</small>
  </details>;
}
