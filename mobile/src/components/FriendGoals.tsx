import { useEffect, useRef, useState } from 'react';
import { weeklyGoals } from '../lib/explorerGoals';
import { useI18n } from '../lib/i18n';
import { connectGoals, goalInvite, parseGoalInvite, type GoalView } from '../lib/goalPair';
import './friend-goals.css';

type Session={code:string; monday:string; done:boolean; host:boolean};
export function FriendGoals({ownerId}:{ownerId?:string|null}) {
  const {locale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>({tr,en,sq,ro})[locale];
  const [previous,select]=useState(false);
  const [code,input]=useState('');
  const [session,setSession]=useState<Session|null>(null);
  const [view,show]=useState<GoalView>({state:'waiting'});
  const [copied,copy]=useState(false);
  const accept=useRef<(()=>void)|null>(null);
  const stop=useRef<AbortController|null>(null);
  function close(state:GoalView['state']='closed'){
    stop.current?.abort();
    accept.current=null;
    setSession(null); input(''); copy(false); show({state});
  }
  useEffect(()=>()=>{stop.current?.abort();},[]);
  function join(host:boolean){
    try {
      const key=host?goalInvite(previous):code.trim();
      const invite=parseGoalInvite(key);
      if(!invite){show({state:'unavailable'});return;}
      const sunday=new Date(invite.monday+'T12:00:00');
      sunday.setDate(sunday.getDate()+6);
      const goals=weeklyGoals(ownerId,invite.previous?sunday:new Date());
      const done=goals.city||goals.journal;
      const controller=new AbortController();
      stop.current?.abort();
      stop.current=controller;
      setSession({code:key,monday:invite.monday,done,host});
      show({state:'waiting'});
      void connectGoals(key,done,controller.signal,next=>{
        if(controller.signal.aborted)return;
        if(next.state==='closed'||next.state==='unavailable')close(next.state);
        else show(next);
      },handler=>{accept.current=handler;}).catch(()=>{
        if(!controller.signal.aborted)close('unavailable');
      });
    }catch{close('unavailable');}
  }
  const status=(done:boolean)=>done?t('Tamamlandı','Complete','Përfundoi','Finalizat'):t('Devam ediyor','In progress','Në vazhdim','În curs');
  const thisWeek=t('Bu hafta','This week','Këtë javë','Săptămâna aceasta');
  const lastWeek=t('Geçen hafta','Last week','Javën e kaluar','Săptămâna trecută');
  const inviteLabel=t('Davet kodu','Invitation code','Kodi i ftesës','Codul invitației');
  return <details className="friend-goals" onToggle={e=>{if(!e.currentTarget.open)close();}}>
    <summary>{t('Arkadaşımla karşılaştır','Compare with a friend','Krahaso me një mik','Compară cu un prieten')}</summary>
    <p>{t('Bir anı veya yeni şehir damgası haftalık hedefi tamamlar. İkiniz de onaylayınca yalnızca hedef durumu görünür. Kod 10 dakika geçerli. Tek bir arkadaşına gönder.',
      'One memory or new city stamp completes the week. Only your goal status appears after both agree. Send the 10-minute code to one friend.',
      'Një kujtim ose vulë qyteti plotëson synimin. Vetëm gjendja shihet pasi të pranoni të dy. Dërgoja kodin 10-minutësh një miku.',
      'O amintire sau ștampilă de oraș completează obiectivul. Doar starea apare după ambele acorduri. Trimite codul de 10 minute unui singur prieten.')}</p>
    {!session?<div className="goal-actions">
      <select aria-label={t('Hafta','Week','Java','Săptămâna')} value={Number(previous)} onChange={e=>select(e.target.value==='1')}>
        <option value="0">{thisWeek}</option><option value="1">{lastWeek}</option>
      </select>
      <button type="button" onClick={()=>join(true)}>{t('Davet kodu oluştur','Create code','Krijo kod','Creează un cod')}</button>
      <input aria-label={inviteLabel} placeholder={inviteLabel} autoCapitalize="none" autoCorrect="off" autoComplete="off"
        value={code} maxLength={60} onChange={e=>input(e.target.value)}/>
      <button type="button" disabled={!code.trim()} onClick={()=>join(false)}>{t('Kodla katıl','Join with code','Bashkohu me kod','Intră cu cod')}</button>
      {view.state==='unavailable'&&<p role="alert">{t('Kodu ve bağlantını kontrol et.','Check your code and connection.','Kontrollo kodin dhe lidhjen.','Verifică codul și conexiunea.')}</p>}
      {view.state==='closed'&&<p role="status">{t('Karşılaştırma kapandı.','Comparison ended.','Krahasimi u mbyll.','Comparația s-a încheiat.')}</p>}
    </div>:<div className="goal-actions">
      <strong>{session.monday} · {t('Ben','Me','Unë','Eu')} · {status(session.done)}</strong>
      {view.state==='waiting'&&session.host&&<>
        <input aria-label={inviteLabel} value={session.code} readOnly onFocus={e=>e.currentTarget.select()}/>
        <button type="button" onClick={async e=>{
          const field=e.currentTarget.previousElementSibling as HTMLInputElement;
          try{ await navigator.clipboard.writeText(session.code);copy(true); }
          catch{field?.select();}
        }}>{copied?t('Kopyalandı','Copied','U kopjua','Copiat'):t('Kodu kopyala','Copy code','Kopjo kodin','Copiază codul')}</button>
      </>}
      {view.state==='approve'?<button type="button" onClick={()=>accept.current?.()}>{t('Durumumu paylaşmayı onaylıyorum','Agree to share my status','Pranoj të ndaj gjendjen','Accept să arăt starea mea')}</button>:
        <p role="status">{view.state==='shown'?t('Arkadaşım','Friend','Miku','Prieten')+' · '+status(!!view.peerDone):
        t('Arkadaşın bekleniyor…','Waiting for your friend…','Në pritje të mikut…','Se așteaptă prietenul…')}</p>}
      <button type="button" onClick={()=>close()}>{t('Karşılaştırmayı bitir','End comparison','Mbyll krahasimin','Închide comparația')}</button>
    </div>}
  </details>;
}
