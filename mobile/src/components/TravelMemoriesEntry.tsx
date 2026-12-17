import { lazy, Suspense, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import './travel-memories.css';
import { TravelToolArtwork } from './TravelToolArtwork';

const TravelMemories=lazy(()=>import('./TravelMemories'));

type Props={ownerId?:string|null;visited:string[];onEdit:()=>void};
export function TravelMemoriesEntry({ownerId,visited,onEdit}:Props){
  const [open,setOpen]=useState(false);
  const {copy,locale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const title=t('Seyahat anılarım','Travel memories','Kujtimet e udhëtimit','Amintiri de călătorie');
  return <>
    <button type="button" aria-haspopup="dialog" onClick={()=>setOpen(true)}>
      <span className="profile-feature-artwork"><TravelToolArtwork kind="photo" size={76}/></span>
      <div><strong>{title}</strong><small>{t('Gezi albümün, dünya haritan ve yılın özeti','Your travel album, map and year in review','Albumi, harta dhe përmbledhja e vitit','Albumul tău, harta și rezumatul anului')}</small></div>
      <Icon name="chevron" size={17}/>
    </button>
    {open&&<Sheet open size="large" className="mt-memories-sheet" title={title} onClose={()=>setOpen(false)}>
      <Suspense fallback={<div role="status" aria-label={title} className="mt-album-loading"><span className="button-loader"/></div>}>
        <TravelMemories ownerId={ownerId} visited={visited} onEdit={()=>{setOpen(false);onEdit();}}/>
      </Suspense>
    </Sheet>}
  </>;
}
