import { lazy, Suspense, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { createId } from '../lib/id';
import { readJournal, validJournalDraft, writeJournal } from '../lib/travelJournal';
import type { VisitSeal } from '../lib/visitSeal';
import type { ExplorerHighlightsProps } from './ExplorerHighlights';
import { Sheet } from './Sheet';

const ExplorerShare=lazy(()=>import('./ExplorerShare'));
type Props={ownerId?:string|null;stamp:VisitSeal;country:string;verified:boolean;card?:ExplorerHighlightsProps;
  readDraft:()=>string;writeDraft:(value:string)=>void};

export function StampActions({ownerId,stamp,country,verified,card,readDraft,writeDraft}:Props){
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [note,setNote]=useState(readDraft);
  const [writing,setWriting]=useState(Boolean(note));
  const toggle=useRef<HTMLButtonElement>(null);
  const focusEditor=useRef(false);
  const [sharing,setSharing]=useState(false);
  const [message,setMessage]=useState('');
  const share=t('Damga kartı hazırla','Create stamp card','Krijo kartën e vulës','Creează cardul ștampilei');
  function save(){
    if(!validJournalDraft(country,note,stamp.date)){
      setMessage(t('En az iki karakter yaz ve tarihi kontrol et.','Enter at least two characters and check the date.','Shkruaj të paktën dy karaktere dhe kontrollo datën.','Scrie cel puțin două caractere și verifică data.'));
      return;
    }
    try {
      const current=readJournal(ownerId);
      const exists=current.entries.some(row=>row.entryDate===stamp.date&&row.countryCode===stamp.code&&row.note===note.trim());
      if(!exists){
        const entry={id:'journal:'+createId(),title:country,note:note.trim(),place:country,countryCode:stamp.code,entryDate:stamp.date,mood:'✨'};
        writeJournal(ownerId,{...current,entries:[entry,...current.entries]});
      }
      setMessage(exists?t('Bu anı zaten günlüğünde.','Already in your journal.','Ky kujtim është tashmë në ditar.','Amintirea se află deja în jurnal.'):
        t('Anın günlüğüne kaydedildi.','Saved to your journal.','Kujtimi u ruajt në ditar.','Amintirea a fost salvată în jurnal.'));
      setNote('');
      writeDraft('');
      setWriting(false);
      toggle.current?.focus();
    } catch {
      setMessage(t('Kaydedilemedi. Notun burada, tekrar dene.','Could not save. Your note is still here. Try again.','Nuk u ruajt. Shënimi është këtu. Provo përsëri.','Salvarea a eșuat. Nota este aici. Încearcă din nou.'));
    }
  }
  return <div className="dp-stamp-actions">
    <div>
      <button ref={toggle} type="button" className="secondary-wide" aria-expanded={writing} onClick={()=>{
        focusEditor.current=!writing;setWriting(!writing);setMessage('');
      }}>
        {t('Günlüğe ekle','Add to journal','Shto në ditar','Adaugă în jurnal')}
      </button>
      {card&&<button type="button" className="secondary-wide" aria-haspopup="dialog" onClick={()=>setSharing(true)}>{share}</button>}
    </div>
    {writing&&<form onSubmit={e=>{e.preventDefault();save()}}>
      <label>{t('Seyahat notun','Travel note','Shënim udhëtimi','Nota de călătorie')}
        <textarea ref={el=>{if(el&&focusEditor.current){focusEditor.current=false;el.focus()}}}
          required minLength={2} maxLength={1200} rows={3} value={note} onChange={e=>{
            setNote(e.target.value);writeDraft(e.target.value);setMessage('');
          }}/>
      </label>
      <p>{ownerId?t('Ülke, tarih ve notun özel günlüğünde hesabınla eşitlenir.',
        'The country, date and note sync to your private journal.',
        'Shteti, data dhe shënimi sinkronizohen me ditarin tënd privat.',
        'Țara, data și nota se sincronizează cu jurnalul tău privat.'):
        t('Yalnızca bu cihazdaki günlüğüne eklenir.','Only saved to this device’s journal.','Vetëm në ditarin e kësaj pajisjeje.','Se salvează doar în jurnalul acestui dispozitiv.')}</p>
      <button type="submit" className="primary-wide">{t('Anıyı kaydet','Save memory','Ruaj kujtimin','Salvează amintirea')}</button>
    </form>}
    <span role="status">{message}</span>
    {sharing&&card&&<Sheet open size="large" className="ec-share-sheet" title={share} onClose={()=>setSharing(false)}>
      <Suspense fallback={<p role="status">{share}…</p>}>
        <ExplorerShare {...card} singleStamp collection={{...card.collection,countries:[{code:stamp.code,date:stamp.date,source:verified?'server':'local'}]}}/>
      </Suspense>
    </Sheet>}
  </div>;
}
