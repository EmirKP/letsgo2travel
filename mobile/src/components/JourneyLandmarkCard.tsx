import { useState } from 'react';
import sites from '../data/journeyGuides.json';
import type { JourneyLandmark } from './journeyLandmarks';
import { landmarkStories } from '../lib/landmarkStories';
import { landmarkText, type useTourVoice } from '../lib/useTourSignals';
import { useI18n } from '../lib/i18n';
import { openExternal } from '../lib/native';
import { Icon } from './Icon';

export function JourneyLandmarkCard({site,voice,onClose}:{site:JourneyLandmark;voice:ReturnType<typeof useTourVoice>;onClose:()=>void}){
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [broken,setBroken]=useState(false);
  const info=sites[site.id as keyof typeof sites];
  const image=info?.image;
  const story=landmarkStories[site.id]?.[locale];
  const url='https://www.wikidata.org/wiki/'+(info?.qid||site.id.toUpperCase());
  const wiki=info?.titles as Partial<Record<string,string>>|undefined;
  const language=wiki?.[locale]?locale:'en';
  const source=wiki?.[language]?'https://'+language+'.wikipedia.org/wiki/'+encodeURIComponent(wiki[language]):url;
  return <div className="jt-feature jt-monument">
    <button className="jt-back" onClick={onClose}><Icon name="back" size={16}/>{t('Rotaya dön','Back to route','Kthehu te rruga','Înapoi la traseu')}</button>
    <div className="jt-place">
      {image&&!broken&&<img src={image.url} referrerPolicy="no-referrer" alt={site.name} decoding="async" onError={()=>setBroken(true)}/>}
      <div><h3>{site.name}</h3>{info&&<small>{t('Önerilen ziyaret','Suggested visit','Vizita e sugjeruar','Vizită sugerată')} · {info.minutes} {t('dk','min','min','min')}</small>}</div>
    </div>
    {story&&<p>{story}</p>}
    <div className="jt-row">
      {story&&<button onClick={()=>voice.speaking?voice.cancel():void voice.speak(landmarkText(site,locale))}>
        {voice.speaking?t('Durdur','Stop','Ndalo','Oprește'):t('Dinle','Listen','Dëgjo','Ascultă')}
      </button>}
      <button onClick={()=>void openExternal(source)}>{t('Tarihçe','History','Historia','Istoric')}<Icon name="external" size={14}/></button>
    </div>
    {image&&<div className="jt-credit">
      <button onClick={()=>void openExternal(image.source)}>{t('Fotoğraf','Photo','Fotografia','Foto')} · {image.credit}</button>
      <button onClick={()=>void openExternal(image.terms)}>{image.license}</button>
    </div>}
  </div>;
}
