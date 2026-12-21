import { useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { isCalendarDate, localIsoDate } from '../lib/dates';
import { formatAppDate } from '../lib/localeFormatting';
import { copySupportText } from '../lib/native';
import { beforeDay, exportPrepCalendar, suggestedTasks, taskName, travelIntent, type PrepTask } from '../lib/travelPrep';
import { DateTimeField } from './DateTimeField';
import { Icon } from './Icon';
import './travel-prep.css';

export default function TravelPrep({travelDate}: {travelDate: string}) {
  const { locale, copy } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [letter, openLetter] = useState(false);
  const today = localIsoDate();
  const [departure, setDeparture] = useState(() => isCalendarDate(travelDate) && travelDate >= today ? travelDate : '');
  return <div className="tp-planner">
    <div className="tp-options">
      <button type="button" aria-pressed={!letter} onClick={() => openLetter(false)}>
        <Icon name="calendar" size={17}/>{t('Takvim', 'Calendar', 'Kalendari', 'Calendar')}
      </button>
      <button type="button" aria-pressed={letter} onClick={() => openLetter(true)}>
        <Icon name="mail" size={17}/>{t('Niyet mektubu', 'Visa letter', 'Letër motivimi', 'Scrisoare de intenție')}
      </button>
    </div>
    <p className="tp-hint">{t('Bilgiler bu ekranı kapatınca silinir.', 'Your entries are cleared when you close this sheet.', 'Të dhënat fshihen kur mbyll këtë ekran.', 'Datele se șterg la închiderea acestei ferestre.')}</p>
    <DateTimeField type="date" label={t('Gidiş tarihi', 'Departure date', 'Data e nisjes', 'Data plecării')}
      value={departure} min={today} onChange={setDeparture} required={letter}/>
    <div hidden={letter}><PreparationCalendar today={today} departure={departure}/></div>
    <div hidden={!letter}><IntentDraft today={today} departure={departure}/></div>
  </div>;
}

type DateProps = { departure: string; today: string };

function PreparationCalendar({ departure, today }: DateProps) {
  const { locale, copy, dateLocale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [edits, edit] = useState<Partial<Record<PrepTask['kind'], string>>>({});
  const [expiry, setExpiry] = useState('');
  const [lead, choose] = useState(90);
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const [notice, setNotice] = useState<{snapshot:string;ok:boolean} | null>(null);

  const visa = suggestedTasks(departure, today).map(({kind, date}) => ({kind, date:edits[kind] ?? date}));
  const tasks = visa.filter(task => task.date);
  const renewal = beforeDay(expiry, lead);
  const invalidRenewal = !!expiry && (!renewal || renewal < today);
  const invalidVisa = tasks.some(task => task.date > departure || task.date < today);
  if (renewal && !invalidRenewal) tasks.push({kind:'renew', date:renewal});
  const snapshot = JSON.stringify([tasks, departure, expiry, lead]);
  const disabled = !tasks.length || invalidVisa || invalidRenewal || sending;
  const exportTasks = async () => {
    if (disabled || pending.current) return;
    pending.current = true;
    setSending(true);
    setNotice(null);
    try {
      if (await exportPrepCalendar(tasks, locale)) setNotice({snapshot,ok:true});
    } catch { setNotice({snapshot,ok:false}); }
    finally { pending.current = false; setSending(false); }
  };
  return <div className="tp-body">
    {visa.length ? <details className="tp-group">
      <summary>{t('Vize hazırlığı', 'Visa preparation', 'Përgatitja e vizës', 'Pregătirea pentru viză')} · {visa.filter(task => task.date).length}/3</summary>
      <p>{t('Önerilen günleri değiştir veya tarihi boş bırakarak görevi çıkar. Resmî süreler için başvuru makamına bak.',
        'Adjust these suggested dates or clear one to omit it. Check official deadlines with the issuing authority.',
        'Ndrysho datat e sugjeruara ose fshiji për të hequr detyrat. Verifiko afatet me autoritetin përkatës.',
        'Modifică datele propuse sau șterge data ca să omiți sarcina. Verifică termenele oficiale la autoritatea emitentă.')}</p>
      {visa.map(({kind,date}) => <DateTimeField key={kind} type="date" value={date} min={today} max={departure}
        label={taskName(kind, locale)} onChange={value => edit(old => ({...old,[kind]:value}))}/>)}
      <button type="button" className="secondary-wide" onClick={() => edit({})}>
        {t('Önerilen günlere dön', 'Restore suggested dates', 'Rikthe datat e sugjeruara', 'Restabilește datele propuse')}
      </button>
    </details> : <p>{t('Vize hazırlık takvimi için bir gidiş tarihi seç.', 'Choose a departure date for your visa checklist.',
      'Zgjidh datën e nisjes për listën e vizës.', 'Alege data plecării pentru lista de pregătire a vizei.')}</p>}
    {invalidVisa && <p role="alert">{t('Görevleri bugün ve gidiş tarihi arasına taşı.', 'Choose dates between today and departure.',
      'Vendos datat nga sot deri në nisje.', 'Alege date între azi și plecare.')}</p>}
    <DateTimeField type="date" value={expiry} min={today} onChange={setExpiry}
      label={t('Pasaportun son geçerlilik tarihi', 'Passport expiry date', 'Skadimi i pasaportës', 'Data expirării pașaportului')}/>
    {expiry && <>
      <label className="tp-field">
        {t('Yenilemeyi hatırlat', 'Renewal reminder', 'Kujtesë për rinovim', 'Memento pentru reînnoire')}
        <select value={lead} onChange={event => choose(Number(event.target.value))}>
          {[180,90,30,7,1].map(days => <option key={days} value={days}>
            {t(`${days} gün önce`, days === 1 ? '1 day before' : `${days} days before`, `${days} ditë më parë`, days === 1 ? 'Cu o zi înainte' : `Cu ${days} zile înainte`)}
          </option>)}
        </select>
      </label>
      {invalidRenewal && <p role="alert">{t('Bu gün geçmiş. Daha kısa bir süre seç veya tarihi temizle.', 'That date is past. Shorten the lead time or clear the expiry date.',
        'Data ka kaluar. Zgjidh një afat më të shkurtër ose fshi datën.', 'Data a trecut. Alege o perioadă mai scurtă sau șterge data.')}</p>}
    </>}
    {!!tasks.length && <ol className="tp-events">
      {[...tasks].sort((a,b) => a.date.localeCompare(b.date)).map(task => <li key={task.kind}>
        <time dateTime={task.date}>{formatAppDate(new Date(task.date + 'T12:00:00Z'), dateLocale, {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})}</time>
        {taskName(task.kind,locale)}
      </li>)}
    </ol>}
    <button type="button" className="primary-wide" disabled={disabled} onClick={() => void exportTasks()}>
      <Icon name="calendar" size={18}/>{t('Takvim dosyasını al', 'Export calendar', 'Eksporto kalendarin', 'Exportă calendarul')} (.ics)
    </button>
    <p>{t('Dosyayı takvimine ekle ve uyarıları kontrol et. Yalnızca görev adları ve günleri dışa aktarılır.',
      'Import the file into your calendar and check alerts. Only task names and dates are included.',
      'Importoje skedarin te kalendari dhe kontrollo njoftimet. Përmban vetëm detyrat dhe datat.',
      'Importă fișierul în calendar și verifică alertele. Include doar sarcinile și datele lor.')}</p>
    {notice?.snapshot === snapshot && <p role="status">{notice.ok
      ? t('Takvim dosyası hazır.', 'Calendar file ready.', 'Kalendari është gati.', 'Fișierul este gata.')
      : t('Dosya hazırlanamadı. Tekrar dene.', 'Could not export. Try again.', 'Eksporti dështoi. Provo përsëri.', 'Exportul a eșuat. Încearcă din nou.')}</p>}
  </div>;
}

function IntentDraft({ departure, today }: DateProps) {
  const { locale, copy } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [end,setEnd] = useState('');
  const [place,setPlace] = useState('');
  const [reason,setReason] = useState('');
  const [draft,setDraft] = useState<{text:string;inputs:string} | null>(null);
  const [status,setStatus] = useState('');
  const text = useRef<HTMLTextAreaElement>(null);
  const generated = travelIntent(place,reason,departure,end,locale);
  const inputs = JSON.stringify([place,reason,departure,end,locale]);
  const copyDraft = async () => {
    if (!draft || !draft.text.trim()) return;
    if (await copySupportText(draft.text)) {
      setStatus(t('Taslak kopyalandı.', 'Draft copied.', 'Drafti u kopjua.', 'Ciorna a fost copiată.'));
    } else {
      text.current?.focus(); text.current?.select();
      setStatus(t('Seçili metni kopyalayabilirsin.', 'You can copy the selected text.', 'Kopjo tekstin e zgjedhur.', 'Poți copia textul selectat.'));
    }
  };
  return <div className="tp-body">
    <DateTimeField type="date" label={t('Dönüş tarihi','Return date','Data e kthimit','Data întoarcerii')}
      value={end} min={departure || today} onChange={setEnd} required/>
    {end && end < (departure || today) && <p role="alert">{t('Dönüş tarihini kontrol et.', 'Check your return date.', 'Kontrollo datën e kthimit.', 'Verifică data întoarcerii.')}</p>}
    <label className="tp-field">{t('Gideceğin yer','Destination','Destinacioni','Destinația')}
      <input autoComplete="off" maxLength={90} value={place} onChange={event => setPlace(event.target.value)}/>
    </label>
    <label className="tp-field">{t('Seyahat amacın','Purpose of travel','Qëllimi i udhëtimit','Scopul călătoriei')}
      <textarea autoComplete="off" maxLength={500} rows={3} value={reason} onChange={event => setReason(event.target.value)}/>
    </label>
    <p>{t('Bu bir taslaktır. Yalnızca doğru bilgileri kullan ve resmî talimatları kontrol et. Belge numarası yazma.',
      'This is a draft. Use accurate information and check official instructions. Do not include document numbers.',
      'Ky është një draft. Përdor të dhëna të sakta dhe kontrollo udhëzimet zyrtare. Mos shkruaj numra dokumentesh.',
      'Acesta este un model. Folosește informații corecte și verifică instrucțiunile oficiale. Nu scrie numere de documente.')}</p>
    {!draft ? <button type="button" className="primary-wide" disabled={!generated || departure < today}
      onClick={() => setDraft({text:generated,inputs})}>{t('Taslak oluştur', 'Create draft', 'Krijo draftin', 'Creează ciorna')}</button> : <>
      {draft.inputs !== inputs && <p role="alert">{t('Bilgiler değişti. Kopyalamadan önce taslağı güncelle.', 'Details changed. Review your draft before copying.',
        'Të dhënat ndryshuan. Kontrollo draftin para kopjimit.', 'Datele s-au schimbat. Verifică ciorna înainte de copiere.')}</p>}
      <label className="tp-field">{t('Mektubu düzenle','Edit your letter','Ndrysho letrën','Editează scrisoarea')}
        <textarea ref={text} autoComplete="off" spellCheck={false} maxLength={5000} rows={12} value={draft.text}
          onChange={event => {setDraft({...draft,text:event.target.value});setStatus('');}}/>
      </label>
      <button type="button" className="primary-wide" disabled={!draft.text.trim()} onClick={() => void copyDraft()}>
        {t('Taslağı kopyala','Copy draft','Kopjo draftin','Copiază ciorna')}
      </button>
      {status && <p role="status">{status}</p>}
      <button className="secondary-wide" type="button" onClick={() => {setDraft(null);setStatus('');}}>
        {t('Taslağı sil','Discard draft','Hiq draftin','Șterge ciorna')}
      </button>
    </>}
  </div>;
}
