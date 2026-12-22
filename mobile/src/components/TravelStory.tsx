import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { drawStory, shareStory, type StoryTheme } from '../lib/travelStory';
import type { StorySource } from '../lib/travelMemories';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import './travel-story.css';

type Props={source:StorySource;primary?:boolean};
export default function TravelStory({source,primary=false}:Props){
  const {copy,locale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className={primary?'primary-wide':'secondary-wide'} onClick={()=>setOpen(true)}>
      <Icon name="share" size={17}/>{t('Hikâyemi hazırla','Create my story','Krijo historinë time','Creează povestea mea')}
    </button>
    {open&&<Sheet open title={t('Hikâye önizlemesi','Story preview','Parapamje e historisë','Previzualizare poveste')}
      size="large" onClose={()=>setOpen(false)}>
      <StoryPreview key={JSON.stringify([locale,source])} source={source}/>
    </Sheet>}
  </>;
}
export function StoryPreview({source}:Props){
  const {copy,locale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const [url,setUrl]=useState('');
  const [theme,setTheme]=useState<StoryTheme>('sky');
  const themes:[StoryTheme,string][]=[
    ['sky',t('Gökyüzü','Sky','Qiell','Cer')],
    ['dusk',t('Gün batımı','Sunset','Perëndim','Apus')],
    ['night',t('Gece','Night','Natë','Noapte')],
  ];
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    if(!canvas.current)return;
    try{
      drawStory(canvas.current,source,locale,theme);
      const result=canvas.current.toDataURL('image/png');
      if(!result.startsWith('data:image/png;base64,'))throw Error('unavailable');
      setUrl(result);
    }catch{setUrl('');setFailed(true);}
  },[source,locale,theme]);
  async function send(){
    if(busy||!url)return;
    setBusy(true);setFailed(false);
    try{await shareStory(url);}catch(error){if((error as Error)?.name!=='AbortError')setFailed(true);}
    finally{setBusy(false);}
  }
  const caption=source.kind==='year'?
    t('Yalnızca yıl ve toplamlar görünür.','Only the year and totals are visible.','Shfaqen vetëm viti dhe totalet.','Apar doar anul și totalurile.'):
    t('Haritada ziyaret ettiğin ülkeler görünür.','Your visited countries are visible on the map.','Në hartë duken vendet që ke vizituar.','Pe hartă apar țările vizitate.');
  return <div className="mt-story">
    <canvas ref={canvas} aria-hidden="true" hidden={!url}/>
    <div className="mt-themes" role="group" aria-label={t('Hikâye teması','Story theme','Tema e historisë','Tema poveștii')}>
      {themes.map(([key,label])=><button type="button" key={key} data-tone={key} disabled={busy} aria-pressed={key===theme}
        onClick={()=>{if(theme!==key){setUrl('');setFailed(false);setTheme(key);}}}>{label}</button>)}
    </div>
    <p>Instagram · 1080 × 1920 · PNG<br/>{caption}</p>
    {!!url&&<button type="button" className="primary-wide" disabled={busy} onClick={()=>void send()}>
      <Icon name="share" size={18}/>{t('Paylaş veya kaydet','Share or save','Ndaj ose ruaj','Distribuie sau salvează')}
    </button>}
    {failed&&<p role="alert">{t('Görsel paylaşılamadı. Tekrar dene.','Could not share the image. Try again.','Imazhi nuk u nda. Provo sërish.','Imaginea nu s-a putut distribui. Încearcă din nou.')}</p>}
  </div>;
}
