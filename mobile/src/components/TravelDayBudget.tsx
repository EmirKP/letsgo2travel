import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { readAmount } from '../lib/travelDay';
import { dayPocket, samePocket, saveDayPocket, subscribeDayPocket } from '../lib/dayPocket';
import { CURRENCIES } from '../../../lib/travel-assistant/money';
import { localBudgetCurrencies } from '../data/dayCurrencies';
import { alpha2FromAlpha3 } from '../data/countryIso';
import type { TravelDayView } from '../hooks/useTravelDay';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import './travel-day-budget.css';

type Amounts = { currency: string; limit: number; spent: number };
type BudgetError = { field:'limit'|'spent'|'storage' } | { field:'changed'; latest:Amounts|undefined };

// Keystrokes in the draft must not reformat the saved amounts underneath it.
function useAmounts(locale: string, value?: Amounts | null) {
  const { currency, limit = 0, spent = 0 } = value ?? {};
  return useMemo(() => {
    if (!currency) return null;
    const money = new Intl.NumberFormat(locale, {
      style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
    });
    return {
      balance: money.format(Math.abs(limit - spent) / 100),
      spent: money.format(spent / 100),
      limit: money.format(limit / 100),
    };
  }, [currency, limit, spent, locale]);
}

// When the keyboard changes the available height, keep the amount and its
// explanation together. Scroll the sheet only, never the trip underneath it.
function revealAmount(field: HTMLElement, message?: HTMLElement | null) {
  const body = field.closest('.sheet-body');
  if (!body) return;
  const viewport = body.getBoundingClientRect();
  const box = field.getBoundingClientRect();
  const end = message?.getBoundingClientRect().bottom ?? box.bottom;
  const bottom = end - box.top <= viewport.height - 6 ? end : box.bottom;
  const margin = Math.min(12, Math.max(0, Math.floor((viewport.height - (bottom - box.top)) / 2)));
  if (box.top < viewport.top + margin) body.scrollTop += box.top - viewport.top - margin;
  else if (bottom > viewport.bottom - margin) body.scrollTop += bottom - viewport.bottom + margin;
}

export function TravelDayBudget({view,owner,scope,preview}:{view:TravelDayView;owner?:string|null;scope:string;preview?:Amounts}){
  const {copy,locale,dateLocale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==='ro'?ro:copy(tr,en,sq);
  const [open,setOpen]=useState(false);
  const [manual,setManual]=useState(()=>preview||dayPocket(owner,scope,view.local.date));
  const [limit,setLimit]=useState(''),[spent,setSpent]=useState(''),[currency,setCurrency]=useState('');
  const [error,setError]=useState<BudgetError|null>(null);
  const [revision,setRevision]=useState(0);
  const form=useRef<HTMLFormElement>(null);
  const warning=useRef<HTMLParagraphElement>(null);
  const alertId=useId();
  const issue=error?.field ?? (manual===null ? 'storage' : null);
  const date=view.local.date;

  useLayoutEffect(()=>{
    if(preview||open||typeof window==='undefined')return;
    return subscribeDayPocket(owner,()=>{
      const latest=dayPocket(owner,scope,date);
      setManual(previous=>latest!==null&&samePocket(previous,latest)?previous:latest);
    });
  },[preview,open,owner,scope,date]);

  useLayoutEffect(()=>{
    const editor=form.current;
    const body=editor?.closest('.sheet-body');
    if (!open || !editor || !body || typeof ResizeObserver==='undefined') return;
    const observer=new ResizeObserver(()=>{
      const field=document.activeElement;
      if (field instanceof HTMLElement && editor.contains(field) && field.matches('input,select')) {
        revealAmount(field,field.hasAttribute('aria-invalid') ? warning.current : null);
      }
    });
    observer.observe(body);
    return ()=>observer.disconnect();
  },[open]);

  useLayoutEffect(()=>{
    if (!open || !error) return;
    const field=error.field==='storage'||error.field==='changed' ? warning.current : form.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    if (!field) return;
    field.focus({preventScroll:true});
    revealAmount(field,error.field==='changed'?form.current?.querySelector<HTMLElement>('.td-use-latest'):warning.current);
  },[error,open]);
  const title=t('Günlük bütçe','Daily budget','Buxheti ditor','Buget zilnic');
  const auto=view.budget;
  const budget=manual||auto;
  const group=!manual&&auto?.kind==='group';
  const estimate=!manual&&auto?.kind==='estimate';
  const left=budget?budget.limit-budget.spent:0;
  // Compare the saved minor units. An estimate alone is not spending.
  const usage = !estimate && budget && budget.limit > 0 ? Math.floor(budget.spent * 100 / budget.limit) : 0;
  const nearLimit = usage >= 80 && left >= 0;
  const warningText = left === 0
    ? t('Sınırına ulaştın','Limit reached','Arrite kufirin','Ai atins limita')
    : t(`%${usage} harcandı`,`${usage}% spent`,`${usage}% shpenzuar`,`${usage}% cheltuit`);
  const autoText=useAmounts(dateLocale,auto);
  const personalText=useAmounts(dateLocale,manual);
  const latestText=useAmounts(dateLocale,error?.field==='changed'?error.latest:null);
  const display=personalText || autoText;
  const country=view.city?.countryCode||view.trip?.destinationCode||'';
  const localUnits=useMemo(()=>localBudgetCurrencies(country.length===3?alpha2FromAlpha3(country):country),[country]);
  const savedUnit=budget?.currency;
  const options=useMemo(()=>[...new Set([...localUnits,...CURRENCIES,'BGN',savedUnit,currency])]
    .filter(Boolean).map(unit=><option key={unit}>{unit}</option>),[localUnits,savedUnit,currency]);
  const label=!budget?title:estimate?t('Günlük tahmin','Daily estimate','Parashikimi ditor','Estimare zilnică')
    :group&&left<0?t('Grup · Aşım','Group · Over','Grupi · Tejkalim','Grup · Depășire')
    :group?t('Grup · Kalan','Group · Left','Grupi · Mbetur','Grup · Rămas')
    :left<0?t('Bütçe aşımı','Over budget','Mbi buxhet','Buget depășit')
    :t('Bugün kalan','Left today','Mbetur sot','Disponibil azi');
  function edit(){
    const latest=preview?manual:dayPocket(owner,scope,date);
    if(open&&latest===null){setError({field:'storage'});return;}
    setManual(latest);
    setCurrency(latest?.currency||auto?.currency||localUnits[0]||'EUR');
    setLimit(latest?String(latest.limit/100):auto?.kind==='estimate'?String(auto.limit/100):'');
    setSpent(latest?String(latest.spent/100):'');
    setError(latest===null?{field:'storage'}:null);
    if(open)form.current?.querySelector('input')?.focus();
    setOpen(true);
  }
  function close(){
    if(!preview)setManual(dayPocket(owner,scope,date));
    setOpen(false);
  }
  function save(clear=false,replace=false){
    if(error?.field==='changed'&&!replace)return;
    let next:Amounts|undefined;
    if (!clear) {
      const target=readAmount(limit),used=readAmount(spent.trim()||'0');
      if (!target) {setError({field:'limit'});return;}
      if (used===undefined) {setError({field:'spent'});return;}
      next={currency,limit:target,spent:used};
    }
    const previous=error?.field==='changed'?error.latest:manual??undefined;
    if (!preview && !saveDayPocket(owner,scope,date,next,{previous})) {
      const latest=dayPocket(owner,scope,date);
      setError(latest!==null&&!samePocket(previous,latest)?{field:'changed',latest}:{field:'storage'});
      return;
    }
    setManual(next);
    setError(null);
    setRevision(n=>n+1);
    setOpen(false);
  }
  function amountField(name:'limit'|'spent',caption:string){
    const invalid=issue===name;
    return <div className="td-amount">
      <label>{caption}<input inputMode="decimal" autoComplete="off" required={name==='limit'}
        value={name==='limit'?limit:spent} maxLength={12} placeholder={name==='spent'?'0':undefined}
        aria-invalid={invalid || undefined} aria-describedby={invalid?alertId:undefined}
        onChange={event=>{
          (name==='limit'?setLimit:setSpent)(event.target.value);
          if (invalid) setError(null);
        }}/></label>
      {invalid&&<p role="alert" id={alertId} ref={warning}>{name==='limit'
        ?t('Sıfırdan büyük bir tutar gir.','Enter an amount above zero.','Vendos një shumë mbi zero.','Introdu o sumă mai mare decât zero.')
        :t('12,50 gibi geçerli bir tutar gir.','Enter a valid amount, e.g. 12.50','Vendos një shumë të vlefshme, p.sh. 12,50','Introdu o sumă validă, de exemplu 12,50')}</p>}
    </div>;
  }
  return <>
    <button className="td-metric td-budget-button" type="button" onClick={edit}
      data-wide={display&&Math.max(display.spent.length,display.balance.length)>12||undefined}
      onFocus={event=>event.currentTarget.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})} aria-haspopup="dialog">
      <span><Icon name="wallet" size={17}/>{label}</span>
      <strong key={revision} data-updated={revision>0||undefined} className={left<0?'td-over':''}>{display?display.balance:t('Belirle','Set budget','Vendos','Setează')}</strong>
      {budget&&!estimate&&budget.limit>0&&<>
        <progress max={budget.limit} value={Math.min(budget.spent,budget.limit)} aria-label={t('Harcanan pay','Share spent','Pjesa e shpenzuar','Proporție cheltuită')}/>
        <small role="status" className={nearLimit?'td-budget-near':undefined}>
          {nearLimit ? warningText : t('Harcanan','Spent','Shpenzuar','Cheltuit')+' '+display?.spent}
        </small>
      </>}
    </button>
    {open&&<Sheet open title={title} onClose={close}>
      <form ref={form} className="td-budget-form" noValidate onSubmit={event=>{event.preventDefault();save();}}>
        {nearLimit&&<p className="td-budget-near">{warningText} · {display?.spent} / {display?.limit}</p>}
        {auto&&<p>{auto.kind==='group'?t('Grup hedefinin günlük payı','Daily share of the group target','Pjesa ditore e synimit të grupit','Cota zilnică din bugetul grupului')
          :t('Tahmini günlük tutar','Estimated daily amount','Vlera ditore e vlerësuar','Valoare zilnică estimată')} · {autoText?.limit}
          {auto.kind==='group'&&<> · {t('Bugün harcanan','Spent today','Shpenzuar sot','Cheltuit azi')} {autoText?.spent}</>}</p>}
        <p>{preview?t('Bu örnek tutarlar yalnızca simülasyonda kullanılır.','Sample amounts stay in the simulation.','Shumat vlejnë vetëm për simulimin.','Sumele sunt valabile doar în simulare.'):t('Bugün için kişisel bütçeni ve şu ana kadar harcadığın toplamı gir. Sadece bu cihazda saklanır, ortak masraflar değişmez.',
          'Enter your personal limit and total spent so far today. Saved only on this device. Shared expenses stay unchanged.',
          'Vendos kufirin personal dhe totalin e shpenzuar sot. Ruhet vetëm në këtë pajisje. Shpenzimet e grupit nuk ndryshojnë.',
          'Introdu limita personală și totalul cheltuit azi. Se salvează doar pe acest dispozitiv. Cheltuielile comune rămân neschimbate.')}</p>
        <label>{t('Para birimi','Currency','Monedha','Monedă')}<select value={currency} onChange={e=>setCurrency(e.target.value)}>
          {options}</select></label>
        {amountField('limit',t('Bugünkü sınırım','My limit today','Kufiri im sot','Limita mea de azi'))}
        {amountField('spent',t('Bugünkü toplam harcamam','My total spend today','Shpenzimi im sot','Total cheltuit azi'))}
        {issue==='storage'&&<p role="alert" ref={warning} tabIndex={-1}>{t(
          'Cihazdaki bütçeye erişilemedi. Depolamayı kontrol et.',
          'Could not access the budget on this device. Check device storage.',
          'Buxheti në pajisje nuk është i arritshëm. Kontrollo hapësirën e ruajtjes.',
          'Bugetul de pe dispozitiv nu poate fi accesat. Verifică spațiul de stocare.')}</p>}
        {issue==='changed'?<>
          <p role="alert" ref={warning} tabIndex={-1}>
            {latestText?<>{t('Başka bir pencerede değişti. Son kayıt','Changed in another window. Latest version','Ndryshoi në një dritare tjetër. Versioni i ruajtur','Modificat în altă fereastră. Versiunea salvată')} · {latestText.limit} · {t('Harcanan','Spent','Shpenzuar','Cheltuit')} {latestText.spent}</>
              :t('Kişisel bütçe başka bir pencerede sıfırlandı.','The personal budget was reset in another window.','Buxheti personal u rivendos në një dritare tjetër.','Bugetul personal a fost resetat în altă fereastră.')}
          </p>
          <button className="td-go td-use-latest" type="button" onClick={edit}>{t('Son kaydı kullan','Use latest values','Përdor vlerat e fundit','Folosește valorile recente')}</button>
          <button className="td-reset" type="button" onClick={()=>save(false,true)}>{t('Taslağımı kaydet','Save my draft','Ruaj draftin tim','Salvează versiunea mea')}</button>
        </>:<>
          <button className="td-go" type="submit">{t('Kaydet','Save','Ruaj','Salvează')}</button>
          {manual&&<button type="button" className="td-reset" onClick={()=>save(true)}>{t('Bugünkü kişisel bütçeyi sıfırla','Reset today’s personal budget','Rivendos buxhetin personal të sotëm','Resetează bugetul personal de azi')}</button>}
        </>}
      </form>
    </Sheet>}
  </>;
}
