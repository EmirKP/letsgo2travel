import { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { readAmount } from '../lib/travelDay';
import { dayPocket,saveDayPocket } from '../lib/dayPocket';
import type { TravelDayView } from '../hooks/useTravelDay';
import { Sheet } from './Sheet';
import { Icon } from './Icon';

const currencies=['TRY','EUR','USD','GBP','ALL','RON','JPY','CHF','AED','CAD','AUD','CZK','PLN','HUF','BGN','RSD','BAM','GEL','THB','CNY','INR','KRW'];
const symbols:Record<string,string>={TR:'TRY',RO:'RON',AL:'ALL',GB:'GBP',US:'USD',JP:'JPY',CH:'CHF',CA:'CAD',CZ:'CZK',PL:'PLN',TH:'THB',BA:'BAM',AE:'AED',RS:'RSD',HU:'HUF',GE:'GEL',AU:'AUD',KR:'KRW'};
export function TravelDayBudget({view,owner,scope,preview}:{view:TravelDayView;owner?:string|null;scope:string;preview?:{currency:string;limit:number;spent:number}}){
  const {copy,locale,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [open,setOpen]=useState(false);
  const [manual,setManual]=useState(()=>preview||dayPocket(owner,scope,view.local.date));
  const [limit,setLimit]=useState(''),[spent,setSpent]=useState(''),[currency,setCurrency]=useState('');
  const [error,setError]=useState(false);
  const title=t('Günlük bütçe','Daily budget','Buxheti ditor','Buget zilnic');
  const auto=view.budget;
  const budget=manual||auto;
  const group=!manual&&auto?.kind==='group';
  const estimate=!manual&&auto?.kind==='estimate';
  const left=budget?budget.limit-budget.spent:0;
  const money=(amount:number,unit:string)=>new Intl.NumberFormat(dateLocale,{style:'currency',currency:unit,minimumFractionDigits:0,maximumFractionDigits:2}).format(amount/100);
  const label=!budget?title:estimate?t('Günlük tahmin','Daily estimate','Parashikimi ditor','Estimare zilnică')
    :group&&left<0?t('Grup · Aşım','Group · Over','Grupi · Tejkalim','Grup · Depășire')
    :group?t('Grup · Kalan','Group · Left','Grupi · Mbetur','Grup · Rămas')
    :left<0?t('Bütçe aşımı','Over budget','Mbi buxhet','Buget depășit')
    :t('Bugün kalan','Left today','Mbetur sot','Disponibil azi');
  function edit(){
    setCurrency(budget?.currency||symbols[view.city?.countryCode||view.trip?.destinationCode||'']||'EUR');
    setLimit(manual?String(manual.limit/100):estimate&&auto?String(auto.limit/100):'');
    setSpent(manual?String(manual.spent/100):'');
    setError(false);setOpen(true);
  }
  function save(clear=false){
    const target=readAmount(limit),used=readAmount(spent.trim()||'0');
    if(!clear&&(!target||used===undefined)){setError(true);return;}
    if(preview){setManual(clear?undefined:{currency,limit:target!,spent:used!});setOpen(false);return;}
    const ok=saveDayPocket(owner,scope,view.local.date,clear?undefined:{currency,limit:target!,spent:used!});
    if(!ok){setError(true);return;}
    setManual(dayPocket(owner,scope,view.local.date));setOpen(false);
  }
  return <>
    <button className="td-metric" type="button" onClick={edit} aria-haspopup="dialog">
      <span><Icon name="wallet" size={17}/>{label}</span>
      <strong className={left<0?'td-over':''}>{budget?money(Math.abs(left),budget.currency):t('Belirle','Set budget','Vendos','Setează')}</strong>
      {budget&&!estimate&&budget.limit>0&&<>
        <progress max={budget.limit} value={Math.min(budget.spent,budget.limit)} aria-label={t('Harcanan pay','Share spent','Pjesa e shpenzuar','Proporție cheltuită')}/>
        <small>{t('Harcanan','Spent','Shpenzuar','Cheltuit')} {money(budget.spent,budget.currency)}</small>
      </>}
    </button>
    {open&&<Sheet open title={title} onClose={()=>setOpen(false)}>
      <form className="td-budget-form" onSubmit={event=>{event.preventDefault();save();}}>
        {auto&&<p>{auto.kind==='group'?t('Grup hedefinin günlük payı','Daily share of the group target','Pjesa ditore e synimit të grupit','Cota zilnică din bugetul grupului')
          :t('Tahmini günlük tutar','Estimated daily amount','Vlera ditore e vlerësuar','Valoare zilnică estimată')} · {money(auto.limit,auto.currency)}
          {auto.kind==='group'&&<> · {t('Bugün harcanan','Spent today','Shpenzuar sot','Cheltuit azi')} {money(auto.spent,auto.currency)}</>}</p>}
        <p>{preview?t('Bu örnek tutarlar yalnızca simülasyonda kullanılır.','Sample amounts stay in the simulation.','Shumat vlejnë vetëm për simulimin.','Sumele sunt valabile doar în simulare.'):t('Bugün için kişisel bütçeni ve şu ana kadar harcadığın toplamı gir. Sadece bu cihazda saklanır, ortak masraflar değişmez.',
          'Enter your personal limit and total spent so far today. Saved only on this device. Shared expenses stay unchanged.',
          'Vendos kufirin personal dhe totalin e shpenzuar sot. Ruhet vetëm në këtë pajisje. Shpenzimet e grupit nuk ndryshojnë.',
          'Introdu limita personală și totalul cheltuit azi. Se salvează doar pe acest dispozitiv. Cheltuielile comune rămân neschimbate.')}</p>
        <label>{t('Para birimi','Currency','Monedha','Monedă')}<select value={currency} onChange={e=>setCurrency(e.target.value)}>
          {[...new Set([...currencies,...(budget?[budget.currency]:[])])].map(unit=><option key={unit}>{unit}</option>)}</select></label>
        <label>{t('Bugünkü sınırım','My limit today','Kufiri im sot','Limita mea de azi')}<input inputMode="decimal" autoComplete="off" required value={limit} maxLength={12} onChange={e=>setLimit(e.target.value)}/></label>
        <label>{t('Bugünkü toplam harcamam','My total spend today','Shpenzimi im sot','Total cheltuit azi')}<input inputMode="decimal" autoComplete="off" placeholder="0" value={spent} maxLength={12} onChange={e=>setSpent(e.target.value)}/></label>
        {(error||manual===null)&&<p role="alert">{t('Kaydedilemedi. Tutarları ve cihaz depolamasını kontrol et.','Could not save. Check amounts and device storage.','Ruajtja dështoi. Kontrollo shumat dhe hapësirën.','Salvarea a eșuat. Verifică sumele și stocarea.')}</p>}
        <button className="td-go" type="submit">{t('Kaydet','Save','Ruaj','Salvează')}</button>
        {manual&&<button type="button" className="td-reset" onClick={()=>save(true)}>{t('Bugünkü kişisel bütçeyi sıfırla','Reset today’s personal budget','Rivendos buxhetin personal të sotëm','Resetează bugetul personal de azi')}</button>}
      </form>
    </Sheet>}
  </>;
}
