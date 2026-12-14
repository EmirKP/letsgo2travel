import { useState } from 'react';
import { newPartyCode, partyExpiry, partyName } from '../lib/journeyParty';
import type { useJourneyParty } from '../lib/useJourneyParty';
import { useI18n } from '../lib/i18n';
import { Icon } from './Icon';

export function JourneyCompany({party,onClose,located,toggle,enabled}:{
  party:ReturnType<typeof useJourneyParty>;onClose:()=>void;located:boolean;toggle:()=>void;enabled:boolean
}){
  const {locale,copy}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [alias,setAlias]=useState(''),[code,setCode]=useState(''),[error,setError]=useState(false);
  const [copied,setCopied]=useState(false);
  const {active,status,points}=party;
  const start=(create:boolean)=>{
    try{
      const key=create?newPartyCode():code.trim();
      if(!partyExpiry(key)||!crypto.subtle){setError(true);return;}
      setCode(key);setCopied(false);setError(false);party.join(key,partyName(alias));
    }catch{setError(true);}
  };
  return <div className="jt-feature">
    <button className="jt-back" onClick={onClose}><Icon name="back" size={16}/>{t('Haritaya dön','Back to map','Kthehu në hartë','Înapoi la hartă')}</button>
    <h3>{t('Birlikte yürü','Walk together','Ecni bashkë','La pas împreună')}</h3>
    {active?<><p role="status">{status==='connected'?
      t('Konum paylaşılıyor','Sharing location','Po ndan vendndodhjen','Partajezi locația')+' · '+(points?.length??0)+' '+t('arkadaş','friends','miq','prieteni')
      :status==='joining'?t('Bağlanıyor…','Connecting…','Po lidhet…','Conectare…'):status==='expired'?t('Davetin süresi doldu.','Invite expired.','Ftesa skadoi.','Invitație expirată.'):t('Bağlantı kurulamadı. Paylaşımı durdurup tekrar dene.','Connection unavailable. Stop sharing and try again.','Lidhja mungon. Ndalo ndarjen dhe provo përsëri.','Conexiune indisponibilă. Oprește partajarea și reîncearcă.')}</p>
      {status==='connected'&&<>
        <label>{t('Davet kodu','Invite code','Kodi i ftesës','Cod de invitație')}
          <input value={active.code} readOnly onFocus={e=>e.target.select()}/>
        </label>
        <button className="jt-choice" onClick={async e=>{
          const input=e.currentTarget.parentElement?.querySelector('input');
          try{await navigator.clipboard.writeText(active.code);setCopied(true);}catch{input?.focus();input?.select();}
        }}><Icon name="share"/>{copied?t('Kopyalandı','Copied','U kopjua','Copiat'):t('Kodu kopyala','Copy code','Kopjo kodin','Copiază codul')}</button>
        {!!points?.length&&<p>{points.map(p=>p.name).join(' · ')}</p>}
      </>}
      <button className="jt-primary" onClick={party.stop}>{t('Paylaşımı durdur','Stop sharing','Ndalo ndarjen','Oprește partajarea')}</button>
    </>:<>
      <p>{t('Kodu bilen herkes seçtiğin adı ve yaklaşık konumunu görür. Kodu güvendiğin kişilerle paylaş. Davet bir saat geçerli. Rota kapanınca veya uygulamadan çıkınca paylaşım durur.',
        'Anyone with the code can see your nickname and approximate location. Share only with people you trust. The code expires in an hour. Sharing stops when you leave this route or the app.',
        'Kush ka kodin sheh emrin e zgjedhur dhe vendndodhjen e përafërt. Ndaje vetëm me njerëz të besuar. Kodi vlen një orë. Ndarja ndalet kur largohesh nga rruga ose aplikacioni.',
        'Oricine are codul vede pseudonimul și locația aproximativă. Invită doar persoane de încredere. Codul expiră într-o oră. Partajarea se oprește când ieși din traseu sau din aplicație.')}</p>
      {!located?<button className="jt-choice" onClick={toggle}><Icon name="compass"/>{enabled?t('Daha net konum aranıyor · Durdur','Waiting for a precise fix · Stop','Po kërkohet vendndodhja e saktë · Ndalo','Se caută poziția exactă · Oprește'):t('Önce konumu aç','Enable location first','Aktivizo vendndodhjen','Activează locația')}</button>:<>
        <label>{t('Görünen adın','Nickname','Emri yt','Pseudonim')}<input maxLength={22} autoComplete="off" value={alias} onChange={e=>setAlias(e.target.value)}/></label>
        <label>{t('Davet kodun varsa gir','Invite code, if you have one','Kodi i ftesës nëse e ke','Cod de invitație, dacă ai')}<input maxLength={38} value={code} autoComplete="off" spellCheck={false} autoCapitalize="off" onChange={e=>setCode(e.target.value)}/></label>
        {error&&<p role="alert">{t('Kod geçersiz, süresi dolmuş veya cihaz desteklemiyor.','Invalid or expired code, or unsupported device.','Kodi është i pavlefshëm ose pajisja nuk mbështetet.','Cod invalid, expirat sau dispozitiv incompatibil.')}</p>}
        <button className="jt-primary" disabled={!partyName(alias)} onClick={()=>start(!code.trim())}>{code.trim()?t('Katıl ve konumumu paylaş','Join and share my location','Bashkohu dhe ndaj vendndodhjen','Participă și partajează locația'):t('Grup kur ve konumumu paylaş','Create group and share my location','Krijo grup e ndaj vendndodhjen','Creează grup și partajează locația')}</button>
      </>}
    </>}
  </div>;
}
