import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import { taskName, type PrepTask } from '../lib/travelPrep';
import { calendarChange, calendarChoices, createLinkedTask, loadLinks, restoreLinkedTask, storeLink, syncTask,
  type CalendarChoice, type CalendarScope, type Link, type PrepKind } from '../lib/prepCalendarSync';

type Props = {
  scope: CalendarScope & {title:string};
  tasks: PrepTask[];
  invalid: boolean;
  onDay: (kind:PrepKind, date:string) => void;
};

export function PrepCalendarPanel({scope,tasks,invalid,onDay}:Props) {
  const { locale, copy, dateLocale } = useI18n();
  const t = (tr:string,en:string,sq:string,ro:string) => locale === 'ro' ? ro : copy(tr,en,sq);
  const format = (day:string) => day ? formatAppDate(new Date(day+'T12:00:00Z'), dateLocale,
    {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}) : '—';
  const [links, setLinks] = useState<Link[]>(() => {
    try { return loadLinks(scope); } catch { return []; }
  });
  const [choices,setChoices] = useState<CalendarChoice[]>([]);
  const [calendar,select] = useState('');
  const [remote,setRemote] = useState<Record<string,string>>({});
  const [alarms,setAlarms] = useState<Record<string,boolean | undefined>>({});
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  const [confirm,setConfirm] = useState('');
  const running = useRef(false);
  const alive = useRef(true);
  const latestTasks = useRef(tasks);
  useLayoutEffect(() => {
    // A confirmation only covers the date the user was looking at when
    // they requested removal. Editing the day requires fresh confirmation.
    const kind = confirm && links.find(link => link.key === confirm)?.kind;
    if (kind && latestTasks.current.find(task => task.kind === kind)?.date !==
      tasks.find(task => task.kind === kind)?.date) setConfirm('');
    latestTasks.current = tasks;
  }, [tasks, links, confirm]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  async function run(operation:()=>Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    setConfirm('');
    try {
      await operation();
    } catch {
      // Permission may have been revoked since the previous successful check.
      // Don't retain calendar names or offer writes until access is rechecked.
      if (alive.current) { setFailed(true); setRemote({}); setChoices([]); select(''); }
    } finally {
      if (alive.current) {
        try { setLinks(loadLinks(scope)); } catch { setFailed(true); }
        setBusy(false);
      }
      running.current = false;
    }
  }

  const check = () => run(async()=>{
    const options = await calendarChoices();
    if (!alive.current) return;
    setChoices(options);
    if (!options.some(c => c.id===calendar)) select('');
    const dates: Record<string,string> = {};
    const reminders: Record<string,boolean | undefined> = {};
    for (const link of loadLinks(scope)) {
      if (!alive.current) return;
      if (!options.some(c=>c.id===link.calendar)) { dates[link.key]=''; continue; }
      const event = await syncTask(scope,link,'read');
      dates[link.key] = event?.date ?? '';
      reminders[link.key] = event?.alarm;
    }
    if (alive.current) { setRemote(dates); setAlarms(reminders); }
  });

  const change = (link:Link, action:'move'|'accept'|'remove'|'unlink', date:string) => run(async()=>{
    if (action==='unlink') {
      storeLink(scope, link, null);
      return;
    }
    const appDay = tasks.find(task=>task.kind===link.kind)?.date;
    const result = await syncTask(scope,link,action,remote[link.key],date);
    if (!alive.current) return;
    if (result) {
      setRemote(old=>({...old,[link.key]:result.date}));
      setAlarms(old=>({...old,[link.key]:result.alarm}));
    }
    // The date picker stays editable while Calendar is working. Keep the
    // confirmed calendar day, but never replace or clear a newer local edit.
    if (latestTasks.current.find(task=>task.kind===link.kind)?.date !== appDay) return;
    if (result) onDay(link.kind,result.date);
    else if (action==='remove') onDay(link.kind,'');
  });

  const add = (task:PrepTask) => run(async()=>{
    const result = await createLinkedTask(scope,calendar,task,locale);
    if (!alive.current) return;
    const linked = loadLinks(scope).find(row=>row.kind===task.kind);
    if (linked) {
      setRemote(old=>({...old,[linked.key]:task.date}));
      setAlarms(old=>({...old,[linked.key]:result.alarm}));
    }
  });

  const repair = (link:Link, restore:boolean) => run(async()=>{
    const reply = restore ? await restoreLinkedTask(scope, link, locale)
      : await syncTask(scope, link, 'alarm', link.date, link.date);
    if (!alive.current || !reply) return;
    setRemote(old=>({...old,[link.key]:reply.date}));
    setAlarms(old=>({...old,[link.key]:reply.alarm}));
  });

  const available = tasks.filter(task=>!links.some(row=>row.kind===task.kind));
  // EventKit can return a writable calendar with an empty title. Its identifier
  // still grants the same actions as any other calendar returned by the check.
  const calendars = choices.map(({id,title},index)=>({
    id, title: title.trim() || t('Adsız takvim','Untitled calendar','Kalendar pa emër','Calendar fără nume') + ' ' + (index + 1),
  }));
  return <details className="tp-group" onToggle={event => { if (!event.currentTarget.open) setConfirm(''); }}>
    <summary>{t('Apple Takvim ile eşitle','Sync with Apple Calendar','Sinkronizo me Apple Calendar','Sincronizează cu Apple Calendar')}</summary>
    <div className="tp-body tp-sync">
      <strong>{scope.title}</strong>
      <p>{t('Yeni etkinliklere görev günü saat 09.00 için uyarı eklenir. Bildirimleri Takvim ayarlarında kontrol et.',
        'New events request an alert at 09:00 on the task day. Check Calendar notification settings.',
        'Ngjarjet e reja kërkojnë njoftim në 09:00 ditën e detyrës. Kontrollo njoftimet e kalendarit.',
        'Evenimentele noi solicită o alertă la 09:00 în ziua sarcinii. Verifică notificările din Calendar.')}</p>
      <p>{t('Tarihleri iki yönde kontrol etmek için iOS tam takvim erişimi ister. Yalnız seçtiğin görevler bağlanır. Görev adları ve günleri seçtiğin takvimde görünür. Seyahat tarihin değişmez.',
        'iOS needs full calendar access to check dates both ways. Only selected tasks are linked. Their titles and days are visible in your chosen calendar. Trip dates stay unchanged.',
        'iOS kërkon qasje të plotë për të krahasuar datat. Lidhen vetëm detyrat e përzgjedhura. Kalendari tregon emrin dhe ditën. Datat e udhëtimit nuk ndryshojnë.',
        'iOS cere acces complet la calendar pentru compararea datelor. Se conectează doar sarcinile selectate. Numele și zilele apar în calendar. Datele călătoriei rămân neschimbate.')}</p>
      <button className="secondary-wide" type="button" disabled={busy} onClick={()=>void check()}>
        {t('Takvimleri ve tarihleri kontrol et','Check calendars and dates','Kontrollo kalendarët dhe datat','Verifică calendarele și datele')}
      </button>
      {busy && <p role="status">{t('İşleniyor…','Working…','Po përpunohet…','Se procesează…')}</p>}
      {failed && <p role="alert">{t('Eşitleme doğrulanamadı. Takvim iznini ve tarihleri kontrol et. Dosya paylaşımını kullanabilirsin.',
        'Could not verify sync. Check Calendar permission and dates. You can still export a file.',
        'Sinkronizimi nuk u verifikua. Kontrollo lejen dhe datat. Mund të eksportosh skedarin.',
        'Sincronizarea nu a fost confirmată. Verifică permisiunea și datele. Poți exporta fișierul.')}</p>}
      {!!choices.length && !!available.length && <>
        <label className="tp-field">{t('Yeni görevler için takvim','Calendar for new tasks','Kalendari për detyrat e reja','Calendar pentru sarcini noi')}
          <select disabled={busy} value={calendar} onChange={event=>select(event.target.value)}>
            <option value="">{t('Takvim seç','Choose a calendar','Zgjidh kalendarin','Alege calendarul')}</option>
            {calendars.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}
          </select>
        </label>
        {calendar && available.map(task=><button key={task.kind} type="button" disabled={invalid||busy}
          className="secondary-wide" onClick={()=>void add(task)}>
          {t('Ekle','Add','Shto','Adaugă')} · {taskName(task.kind,locale)} · {format(task.date)}
        </button>)}
      </>}
      {!!links.length && <ul className="tp-events">
        {links.map(link=>{
          const app = tasks.find(task=>task.kind===link.kind)?.date ?? '';
          const outside = remote[link.key];
          const state = calendarChange(link.date,app,outside);
          const calendarTitle = calendars.find(c=>c.id===link.calendar)?.title;
          const taskHint = <span className="sr-only"> · {taskName(link.kind,locale)}</span>;
          const confirming = confirm === link.key;
          return <li key={link.key}>
            <strong>{taskName(link.kind,locale)}</strong>
            <p>LetsGo2Travel · {format(app)}</p>
            {outside && <p>{calendarTitle} · {format(outside)}</p>}
            {outside==='' && <p role="alert">{t('Etkinlik bulunamadı veya erişilemiyor. Otomatik eklenmeyecek.',
              'Event missing or unavailable. It will not be recreated automatically.', 'Ngjarja mungon ose nuk është e arritshme. Nuk do të rikrijohet automatikisht.', 'Eveniment lipsă sau inaccesibil. Nu va fi recreat automat.')}</p>}
            {outside==='' && calendarTitle && app && <>
              {app!==link.date && <p>{calendarTitle} · {t(
                'Önce eski tarih kontrol edilir. Yeni tarihi daha sonra gönderebilirsin.',
                'The original day is checked first. You can send the new date afterwards.',
                'Fillimisht kontrollohet data e vjetër. Pastaj mund të dërgosh datën e re.',
                'Se verifică întâi data inițială. Apoi poți trimite data nouă.',
              )}</p>}
              <button type="button" className="secondary-wide" disabled={busy||invalid}
                onClick={()=>void repair(link,true)}>
                {app===link.date
                  ? t('Tekrar kontrol et ve eksikse ekle','Check again and add if missing','Kontrollo sërish dhe shto nëse mungon','Verifică din nou și adaugă dacă lipsește')
                  : t(`${format(link.date)} tarihine geri ekle`,`Restore on ${format(link.date)}`,`Rikthe më ${format(link.date)}`,`Restabilește pe ${format(link.date)}`)}
                {taskHint}
              </button>
            </>}
            {outside && alarms[link.key]===true && <small>{t('Takvimde uyarı var','Calendar alert set','Njoftimi u vendos në kalendar','Alertă setată în calendar')}</small>}
            {outside && alarms[link.key]===false && state==='same' && link.date===app && <button type="button" className="secondary-wide"
              disabled={busy||invalid} onClick={()=>void repair(link,false)}>
              {t('09.00 uyarısı ekle','Add 09:00 alert','Shto njoftim në 09:00','Adaugă alertă la 09:00')}{taskHint}
            </button>}
            {state==='same' && link.date===app && <p role="status">{t('Güncel','Up to date','Përditësuar','La zi')}</p>}
            {state==='conflict' && <p role="alert">{t('İki taraf da değişti. Tarihi seç.','Both changed. Choose a date.','Të dyja ndryshuan. Zgjidh datën.','Ambele s-au schimbat. Alege data.')}</p>}
            {outside && (app!==outside || link.date!==app) && <div className="tp-body">
              <button type="button" className="secondary-wide" disabled={busy}
                onClick={()=>void change(link,'accept',outside)}>
                {t('Takvim tarihini al','Use Calendar date','Merr datën nga kalendari','Preia data din calendar')}{taskHint}
              </button>
              {app && app!==outside && <button type="button" className="secondary-wide" disabled={busy||invalid}
                onClick={()=>void change(link,'move',app)}>
                {t('Uygulamadaki tarihi gönder','Use app date','Përdor datën e aplikacionit','Trimite data din aplicație')}{taskHint}
              </button>}
            </div>}
            <button type="button" className="text-button" disabled={busy} onClick={()=>void change(link,'unlink','')}>
              {t('Yalnız bağlantıyı kaldır','Unlink only','Vetëm shkëpute','Doar deconectează')}{taskHint}
            </button>
            {outside && <button type="button" className="text-button" disabled={busy} onClick={()=>setConfirm(confirming?'':link.key)}>
              {confirming ? t('Vazgeç','Cancel','Anulo','Renunță') : t('İki taraftan kaldır','Remove from both','Hiq nga të dyja','Elimină din ambele')}{taskHint}
            </button>}
            {outside && confirming && <>
              <p role="alert">{t('Seçilen görev ve takvim etkinliği silinsin mi?', 'Remove the task and its calendar event?', 'Fshi detyrën dhe ngjarjen e kalendarit?', 'Ștergi sarcina și evenimentul din calendar?')}</p>
              <button type="button" className="secondary-wide" disabled={busy} onClick={()=>void change(link,'remove','')}>
                {t('İkisini de sil','Delete both','Fshi të dyja','Șterge ambele')}{taskHint}
              </button>
            </>}
          </li>;
        })}
      </ul>}
    </div>
  </details>;
}
