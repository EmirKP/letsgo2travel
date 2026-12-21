import { useMemo, useState } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { localIsoDate } from '../lib/dates';
import { useI18n } from '../lib/i18n';
import { createAppDateFormatter } from '../lib/localeFormatting';
import { updatePastVisit, type PastVisit } from '../lib/pastVisits';
import { DateTimeField } from './DateTimeField';

export function PastVisitPanel({ownerId,visits}:{ownerId?:string|null;visits?:PastVisit[]|null}){
  const {locale,copy,countryName,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [code,setCode]=useState('');
  const [city,setCity]=useState('');
  const [date,setDate]=useState('');
  const [message,setMessage]=useState('');
  const [confirm,setConfirm]=useState<PastVisit|null>(null);
  const choices=useMemo(()=>COUNTRY_LIST.map(c=>({code:c.alpha3,name:countryName(c.alpha3,c.name)}))
    .sort((a,b)=>a.name.localeCompare(b.name,dateLocale)),[countryName,dateLocale]);
  const format=useMemo(()=>createAppDateFormatter(dateLocale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}),[dateLocale]);
  const failed=t('Kayıtlarına erişilemedi. Tekrar dene.','Could not access visits. Try again.','Vizitat nuk u hapën. Provo përsëri.','Vizitele nu sunt disponibile. Încearcă din nou.');
  function save(row:PastVisit,remove=false){
    setConfirm(null);
    const result=updatePastVisit(ownerId,row,remove);
    if(result==='failed')return setMessage(failed);
    if(result==='invalid')return setMessage(t('Şehri ve tarihi kontrol et.','Check the city and date.','Kontrollo qytetin dhe datën.','Verifică orașul și data.'));
    if(result==='duplicate')return setMessage(t('Bu ziyaret zaten kayıtlı.','Visit already added.','Vizita është ruajtur.','Vizita există deja.'));
    if(!remove){setDate('');setCity('')}
    setMessage(remove?t('Ziyaret silindi.','Visit removed.','Vizita u fshi.','Vizită ștearsă.'):
      t('Ziyaret pasaportuna eklendi.','Visit added to your passport.','Vizita u shtua në pasaportë.','Vizita a fost adăugată în pașaport.'));
  }
  return <details className="dp-past">
    <summary>{t('Geçmiş ziyaret ekle','Add a past visit','Shto një vizitë të kaluar','Adaugă o vizită din trecut')}</summary>
    <p>{t('Sadece bu cihazda saklanır. Doğrulama veya lig puanı sağlamaz.',
      'Saved only on this device. No verification or league points.',
      'Ruhet vetëm në këtë pajisje. Pa verifikim ose pikë lige.',
      'Se salvează doar pe acest dispozitiv. Fără verificare sau puncte în ligă.')}</p>
    {visits===null?<p role="alert">{failed}</p>:<>
      <form onSubmit={e=>{e.preventDefault();save({code,city,date})}}>
        <label>{t('Ülke','Country','Shteti','Țara')}
          <select required value={code} onChange={e=>setCode(e.target.value)}>
            <option value="">{t('Ülke seç','Select country','Zgjidh shtetin','Alege țara')}</option>
            {choices.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </label>
        <label>{t('Şehir','City','Qyteti','Orașul')}
          <input required maxLength={80} value={city} onChange={e=>setCity(e.target.value)}/>
        </label>
        <DateTimeField type="date" label={t('Ziyaret tarihi','Visit date','Data e vizitës','Data vizitei')}
          value={date} onChange={setDate} max={localIsoDate()} required/>
        <button type="submit" className="primary-wide">{t('Pasaportuma ekle','Add to passport','Shto në pasaportë','Adaugă în pașaport')}</button>
      </form>
      <div role="status">{message}</div>
      {visits?.map(row=><div className="dp-past-row" key={JSON.stringify(row)}>
        <span><strong>{row.city}</strong> · {choices.find(c=>c.code===row.code)?.name}<br/>
          <time dateTime={row.date}>{format(new Date(row.date+'T12:00:00Z'))}</time></span>
        <button type="button" className="secondary-wide" onClick={()=>confirm===row?save(row,true):setConfirm(row)}>
          {confirm===row?t('Silmeyi onayla','Confirm removal','Konfirmo fshirjen','Confirmă ștergerea'):t('Sil','Remove','Fshi','Șterge')}
        </button>
      </div>)}
    </>}
  </details>;
}
