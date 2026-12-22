import { useEffect, useState } from 'react';
import { journalProgress, markWonder, readWonders, weeklyGoals, wonders } from '../lib/explorerGoals';
import { useI18n } from '../lib/i18n';
import { CountryFlag } from './CountryFlag';
import { Icon } from './Icon';
import { ExplorerMilestones } from './ExplorerMilestones';
import { FriendGoals } from './FriendGoals';
import { CountryGroups } from './CountryGroups';

export function ExplorerGoals({ownerId,countries}:{ownerId?:string|null;countries:string[]}){
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [selection,show]=useState(()=>{try{return readWonders(ownerId)}catch{return null}});
  const [error,fail]=useState(false);
  const [week,setWeek]=useState(()=>{try{return weeklyGoals(ownerId)}catch{return null}});
  const [journal,setJournal]=useState<ReturnType<typeof journalProgress>|null>(null);
  useEffect(()=>{
    const refresh=()=>{
      try{setWeek(weeklyGoals(ownerId));}catch{setWeek(null);}
      try{setJournal(journalProgress(ownerId));}catch{setJournal(null);}
    };
    window.addEventListener('l2t:journal-change',refresh);
    window.addEventListener('focus',refresh);
    return ()=>{
      window.removeEventListener('l2t:journal-change',refresh);
      window.removeEventListener('focus',refresh);
    };
  },[ownerId]);
  const index=({tr:1,en:2,sq:3,ro:4} as const)[locale];
  return <div className="dp-goals">
    <CountryGroups key={'country-groups:' + (ownerId ?? '')} ownerId={ownerId} countries={countries}/>
    <ExplorerMilestones key={ownerId || 'guest'} ownerId={ownerId} countries={countries}/>
    {week&&<details onToggle={event=>{
      if(event.currentTarget.open){
        try{setJournal(journalProgress(ownerId));}catch{setJournal(null);}
      }
    }}>
      <summary>{t('Bu haftanın görevleri','Weekly goals','Synimet e javës','Obiectivele săptămânii')} · {Number(week.city)+Number(week.journal)}/2</summary>
      <p>{week.journal?'✓':'○'} {t('Seyahat günlüğüne bir anı ekle','Add a travel journal entry','Shto një kujtim në ditar','Scrie în jurnalul de călătorie')}</p>
      <p>{week.city?'✓':'○'} {t('Bir gezi gününü bitirip yeni şehir damgası kazan','Complete a day and earn a new city stamp','Përfundo një ditë dhe merr vulën e një qyteti të ri','Încheie o zi și obține o ștampilă de oraș nouă')}</p>
      {journal&&<div className="ec-goals"><div className="ec-personal">
        <span><Icon name={journal.first?'trophy':'flag'} size={17}/>
          {journal.first?t('İlk anını yazdın','First memory written','Shkrove kujtimin e parë','Ai scris prima amintire'):
            t('İlk anını yaz','Write your first memory','Shkruaj kujtimin e parë','Scrie prima amintire')}</span>
        <span>{t('Bu ay 3 farklı gün için anı yaz','Write about 3 days this month','Shkruaj për 3 ditë këtë muaj','Scrie despre 3 zile din luna aceasta')}
          <b>{Math.min(3,journal.month)}/3</b></span>
        <small>{t('Kişisel hedefin lig puanını etkilemez.','Personal goals do not affect league points.','Synimet personale nuk ndryshojnë pikët e ligës.','Obiectivele personale nu schimbă punctele din ligă.')}</small>
      </div></div>}
    </details>}
    {week && <FriendGoals key={'friend-goals:' + (ownerId || 'guest')} ownerId={ownerId}/>}
    <details><summary>{t('Dünyanın 7 harikası','Seven wonders','Shtatë mrekullitë','Șapte minuni')} · {selection?.length??0}/7</summary>
      <p>{t('Gördüğün yapıları işaretle. Liste bu cihazda kalır.','Mark sites you visited. Saved on this device.','Shëno vendet e vizituara. Ruhen në pajisje.','Bifează locurile vizitate. Lista rămâne pe dispozitiv.')}</p>
      {wonders.map(row=><label key={row[0]}><CountryFlag code={row[0]}/>{row[index]}
        <input type="checkbox" disabled={!selection} checked={selection?.includes(row[0])||false} onChange={e=>{
          try{show(markWonder(ownerId,row[0],e.target.checked));fail(false)}catch{fail(true)}
        }}/></label>)}
      {(error||!selection)&&<p role="alert">{t('Liste kaydedilemedi.','List could not be saved.','Lista nuk u ruajt.','Lista nu a putut fi salvată.')}</p>}
    </details>
  </div>;
}
