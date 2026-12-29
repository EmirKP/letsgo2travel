import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CATEGORY_LABELS, coarseLocation, distanceKm } from '../../../lib/travel-assistant/places';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import { canVisit, planDelta, raining, type WalkContext } from '../lib/journeyAdvice';
import { useJourneyAdvice } from '../lib/useJourneyAdvice';
import { useI18n } from '../lib/i18n';
import { DATE_LOCALES, translateTuple } from '../lib/locale';
import { formatAppDate } from '../lib/localeFormatting';
import { carryRemainingStops, formatJourneyTime, type JourneyStop, type MapJourney } from '../lib/mapJourney';
import { discoverJourneyPlaces } from '../lib/mapJourneyClient';
import {
  adaptPlace, dinnerSlot, discoveryGroup, rainTarget, rankedAlternatives, remainingDay,
  shorterVisits, sunsetSlot, type ChangeKind,
} from '../lib/journeyAdapt';
import { understandRequest, type EditIntent, type RequestMode } from '../lib/journeyRequests';
import { Icon, type IconName } from './Icon';
import './journey-adapt.css';

type Props = WalkContext & { initial?:EditIntent; location?: Coordinates; onClose: () => void; onApply: (journey: MapJourney) => void };
type Mode = RequestMode;
type Candidate = NonNullable<ReturnType<typeof adaptPlace>> & { km: number; place: JourneyStop['place'] };
type Options = { kind: ChangeKind; target?: JourneyStop; from: string; sunset?: ReturnType<typeof sunsetSlot>; dinner?: number;
  candidates?: Candidate[]; source?: string; stale?: boolean; error?: boolean; };
type Advice=ReturnType<typeof useJourneyAdvice>['advice'];

function Tip({item,onPreview,onApply}:{item:Advice;onPreview:(edit:EditIntent)=>void;onApply:Props['onApply']}) {
  const {locale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>({tr,en,sq,ro})[locale];
  if (!item) return null;
  const {time,minutes,edit,reason,order}=item;
  const indoor=t('Kapalı yer bul','Find an indoor stop','Gjej një vend të mbuluar','Caută la interior');
  const alternative=edit?t('Alternatif bul','Find another stop','Gjej alternativë','Caută alternative'):t('Gitmeden doğrula','Check before visiting','Verifiko para vizitës','Verifică înainte');
  const hint:Record<typeof reason,[IconName,string,string]>={
    closing:['clock',t('Kayıtlı kapanış','Listed closing time','Mbyllja e listuar','Închidere afișată')+' '+time,alternative],
    closed:['clock',t('Kapalı görünüyor','Listed as closed','Duket mbyllur','Apare închis'),alternative],
    rain:['cloud',t('Şehirde yağış var','Precipitation in town','Reshje në qytet','Precipitații în oraș'),indoor],
    heat:['sun',t('Hava sıcak','Hot weather','Mot i nxehtë','Vreme caldă'),indoor],
    delay:['clock',t('Plandan '+minutes+' dk geridesin',minutes+' min behind schedule',minutes+' min me vonesë',minutes+' min întârziere'),
      t('Zaman kazan','Save time','Kurse kohë','Economisește timp')],
    walk:['smile',minutes+' '+t('dk yürüyüş','min walk','min ecje','min pe jos'),
      t('Kahve molası ekle','Add a coffee break','Shto pushim për kafe','Adaugă o pauză de cafea')],
    lunch:['smile',t('Öğle vakti','Lunchtime','Koha e drekës','Ora prânzului'),
      t('Yakında restoran bul','Find lunch nearby','Gjej restorant afër','Caută un restaurant')],
    budget:['wallet',t('Bütçeni koru','Save money','Kurse para','Economisește bani'),
      t('Ücretsiz alternatif bul','Find free entry','Gjej hyrje falas','Caută intrare gratuită')],
    sunset:['sun',t('Gün batımı','Sunset','Perëndimi','Apus')+' ≈ '+time,
      t('Manzara bul','Find a view','Gjej një pamje','Caută o priveliște')],
  };
  const [icon,headline,action]=hint[reason];
  if(order&&edit)return <details className="ja-order" key={JSON.stringify([reason,order.first.id,order.second.id])}
    onToggle={event=>{if(event.currentTarget.open)event.currentTarget.scrollIntoView({block:'nearest',behavior:'instant'});}}>
    <summary className="ja-tip"><Icon name={icon} size={19}/><span><b>{headline}</b> · {t('Önce kapalı mekâna git','Visit indoors first','Vizito fillimisht vendin e mbuluar','Mergi întâi la interior')}</span><Icon name="chevron" size={16}/></summary>
    <div>
      <p>{t('Önerilen sıra','Suggested order','Rendi i sugjeruar','Ordine propusă')}</p>
      <ol><li>{order.first.place.name}</li><li>{order.second.place.name}</li></ol>
      <small>{t('İki durak da planda kalır. Gitmeden önce saatleri kontrol et.','Both stops stay on your route. Check hours before leaving.','Të dyja ndalesat mbeten në plan. Kontrollo oraret para nisjes.','Ambele opriri rămân în plan. Verifică programul înainte de plecare.')}</small>
      <button type="button" className="jt-primary" onClick={()=>onApply(order.preview)}>{t('Sırayı değiştir','Swap stops','Ndrysho rendin','Schimbă ordinea')}</button>
      <button type="button" className="jt-retry" onClick={()=>onPreview(edit)}>{indoor}</button>
    </div>
  </details>;
  const body=<><Icon name={icon} size={19}/><span><b>{headline}</b> · {action}</span></>;
  return edit?<button type="button" className="ja-tip" onClick={()=>onPreview(edit)}>{body}<Icon name="chevron" size={16}/></button>
    :<p className="ja-tip" role="status">{body}</p>;
}

export function JourneyTip(props:WalkContext & {onPreview:(edit:EditIntent)=>void;onApply:Props['onApply']}) {
  const {advice}=useJourneyAdvice(props);
  return <Tip item={advice} onPreview={props.onPreview} onApply={props.onApply}/>;
}

export default function JourneyAdapt(props: Props) {
  const { locale } = useI18n();
  const { journey, day, completedIds, nextId } = props;
  const key = [locale, journey.id, journey.updatedAt, day, nextId, ...completedIds].join('|');
  return <AdaptPanel key={key} {...props}/>;
}

function AdaptPanel(props: Props) {
  const { journey, location, onApply, onClose } = props;
  const { locale } = useI18n();
  const t = (tr:string, en:string, sq:string, ro:string) => ({tr,en,sq,ro})[locale];
  const [mode, setMode] = useState<Mode>();
  const [options, setOptions] = useState<Options>();
  const [choice, setChoice] = useState(0);
  const [cut, setCut] = useState(30);
  const [carryIds, setCarryIds] = useState<string[]>();
  const [draft, setDraft] = useState('');
  const [heard, setHeard] = useState('');
  const [request, setRequest] = useState<EditIntent>();
  const [clarify, setClarify] = useState('');
  const prompt = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement>(null);
  const origin = useRef<{ kind: Mode; panel: number; inner: number } | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useLayoutEffect(() => {
    const section = panel.current;
    if (!section) return;
    // Native maps scroll the panel, open maps scroll its inner list.
    // A new answer starts at its heading, Back returns to the same choice.
    const previous = !mode && !heard && !clarify ? origin.current : null;
    if (!mode) origin.current = null;
    const outer = section.closest('.jt-panel');
    const inner = section.closest('.jt-inner');
    if (outer) outer.scrollTop = previous?.panel ?? 0;
    if (inner) inner.scrollTop = previous?.inner ?? 0;
    const button = previous && section.querySelector<HTMLButtonElement>(`[data-adjust="${previous.kind}"]`);
    if (button) {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    } else section.querySelector('h3')?.focus({ preventScroll: true });
  }, [mode,heard,clarify]);
  const { stops, next, flexible } = remainingDay(props);
  const {weather,local,now,advice}=useJourneyAdvice(props);
  const isRaining = weather && raining(weather);
  const outdoor = flexible.filter(rainTarget);
  const targets = mode === 'rain' ? outdoor : flexible;
  const minutes = t('dk','min','min','min');
  const labels: Record<Mode, [IconName, string]> = {
    free:['wallet',t('Ücretsiz alternatif','Free entry','Hyrje falas','Intrare gratuită')],
    rain:['cloud',t('Kapalı yer bul','Find indoor stops','Gjej vende të mbyllura','Găsește locuri acoperite')],
    break:['smile',t('Mola ver','Take a break','Bëj një pushim','Ia o pauză')],
    swap:['swap',t('Durağı değiştir','Swap a stop','Ndrysho ndalesën','Schimbă o oprire')],
    short:['clock',t('Vaktim az','Short on time','Kam pak kohë','Am puțin timp')],
    sunset:['sun',t('Gün batımını yakala','Catch the sunset','Shijo perëndimin','Prinde apusul')],
    shopping:['suitcase',t('Alışveriş','Shopping','Blerje','Cumpărături')],
    dinner:['heart',t('Akşam yemeği','Dinner','Darka','Cină')],
  };
  const title = mode ? labels[mode][1] : t('Planı uyarla','Adjust your day','Përshtat ditën','Adaptează ziua');
  const {day,completedIds,nextId,scheduleLegs}=props;
  const lastDay = day === journey.dayCount;
  const canMove = day < 14 && (!lastDay || !props.tripId);
  const tomorrow=useMemo(()=>{
    if(!canMove||!carryIds?.length)return;
    try { return carryRemainingStops(journey,day,completedIds,lastDay,carryIds); }
    catch { return null; }
  },[journey,day,completedIds,lastDay,canMove,carryIds]);
  const slot = weather ? sunsetSlot(props, weather.timeZone,now) : undefined;
  const time = useMemo(()=>mode==='short'?shorterVisits({journey,day,completedIds,nextId},cut):undefined,
    [mode,journey,day,completedIds,nextId,cut]);
  const back = () => {
    controller.current?.abort();
    if (!mode) { onClose(); return; }
    setDraft('');setHeard('');setClarify('');setRequest(undefined);
    setMode(undefined);
    setOptions(undefined);
  };

  function rememberChoice(kind: Mode) {
    origin.current = {
      kind,
      panel: panel.current?.closest('.jt-panel')?.scrollTop ?? 0,
      inner: panel.current?.closest('.jt-inner')?.scrollTop ?? 0,
    };
  }

  async function suggest(kind: Mode, selected?: JourneyStop, edit?: EditIntent) {
    controller.current?.abort();
    if (!edit) {setDraft('');setHeard('');setClarify('');}
    setRequest(edit);
    setMode(kind);
    setChoice(0);
    if (kind === 'short') {setOptions(undefined);setCut(edit?.minutes ?? 30);return;}
    const eligible = kind === 'rain' ? outdoor : flexible;
    const target = kind === 'swap' || kind === 'rain' || kind==='free'
      ? selected ?? eligible.find(s => s.id === next?.id&&(kind!=='free'||s.place.free!==true))
        ?? (kind==='free'?eligible.find(s=>s.place.free!==true):undefined) ?? eligible[0] : undefined;
    const anchor = target ?? (kind === 'sunset' || kind === 'dinner' ? stops.at(-1) : next);
    const here = (kind === 'break' || kind==='shopping') && location && distanceKm(location, anchor?.place ?? journey.center) <= 5;
    const from = here ? t('Konumun','Your location','Vendndodhja jote','Locația ta') : anchor?.place.name || journey.city;
    const center = here ? location : anchor?.place ?? journey.center;
    const pending: Options = { kind, target, from, sunset: kind === 'sunset' ? slot : undefined,
      dinner: kind==='dinner' ? dinnerSlot(props,weather?.timeZone,edit?.at) : undefined };
    if ((kind === 'swap' || kind === 'rain' || kind==='free') && !target || kind === 'sunset' && !slot || kind==='dinner' && !pending.dinner) {
      setOptions({...pending,candidates:[]}); return;
    }
    const search = new AbortController();
    controller.current = search;
    setOptions(pending);
    try {
      const group = discoveryGroup(kind, target, edit);
      const nearby = async (category: typeof group) => {
        const data = await discoverJourneyPlaces(coarseLocation(center), category, search.signal);
        const candidates: Candidate[] = [];
        if (!search.signal.aborted) {
          const ranked = rankedAlternatives(kind, data.places, center, journey, edit);
          for (const {place,km} of ranked.slice(0, 10)) {
            const draft = adaptPlace(props, kind, place, target?.place.id, pending.sunset?.start ?? pending.dinner, edit);
            if (draft && canVisit(props,draft.preview,draft.inserted,local)) candidates.push({...draft,place,km});
            if (candidates.length === 3) break;
          }
        }
        return { ...pending, candidates, source:data.attribution, stale:data.stale };
      };
      let result = await nearby(group);
      if (!search.signal.aborted && !result.candidates.length && kind === 'rain') result = await nearby('food');
      if (!search.signal.aborted && !result.candidates.length && !edit?.preferred
        && (kind==='free'||kind==='swap'&&(edit?.avoid||edit?.freeOnly)))
        result = await nearby(group==='nature'?'culture':'nature');
      if (!search.signal.aborted) setOptions(result);
    } catch {
      if (!search.signal.aborted) setOptions({...pending, error:true});
    }
  }

  const startPreview = useEffectEvent((edit:EditIntent)=>{void suggest(edit.mode,edit.target,edit);});
  const initial=useRef(props.initial);
  useEffect(()=>{
    const seed=initial.current;
    let cancelled=false;
    // Only a tap on the active guide's suggestion can seed this preview.
    if(seed)queueMicrotask(()=>{if(!cancelled)startPreview(seed);});
    return ()=>{cancelled=true;};
  },[]);
  const current = options?.candidates?.[choice];
  const alt = mode === 'swap' || mode === 'rain'||mode==='free';
  const change=current&&planDelta(props,current.preview);
  const context=useMemo(()=>({journey,day,completedIds,nextId,scheduleLegs,active:props.active}),[journey,day,completedIds,nextId,scheduleLegs,props.active]);
  const expired=useMemo(()=>!!current&&(!canVisit(context,current.preview,current.inserted,local)
    || (options?.kind==='sunset'&&options.sunset?.start!==slot?.start)
    || (options?.kind==='dinner'&&options.dinner!==dinnerSlot(context,weather?.timeZone,options.dinner,now))),
    [context,current,local,options,slot?.start,weather?.timeZone,now]);
  const locked = t('Tamamlanan, saati sabit veya öncelikli duraklar korunur.',
    'Completed, fixed-time and priority stops stay intact.',
    'Ndalesat e përfunduara, me orar fiks dhe me përparësi ruhen.',
    'Opririle finalizate, cu oră fixă și cele prioritare rămân neschimbate.');
  const send = () => {
    const sentence = draft.trim();
    if (!sentence) return;
    const previous = request ?? (mode && {mode,target:options?.target});
    const response = understandRequest(sentence,props,previous,options?.candidates?.length);
    prompt.current?.blur();
    setHeard(sentence);setDraft('');setClarify('');
    if ('another' in response) {setChoice((choice+1)%options!.candidates!.length);return;}
    if ('edit' in response) {void suggest(response.edit.mode,response.edit.target,response.edit);return;}
    controller.current?.abort();setOptions(undefined);setMode(undefined);setRequest(undefined);
    setClarify({
      protected:locked,
      target:t('Hangi durak? Adını veya sıra numarasını yaz.','Which stop? Include its name or number.','Cila ndalesë? Jep emrin ose numrin.','Care oprire? Indică numele sau numărul.'),
      time:t('Süreyi dakika olarak, akşam yemeği saatini 19.30 gibi yaz.','Use minutes for durations and a time like 19:30 for dinner.','Shkruaj minuta për kohëzgjatjen dhe orën si 19:30 për darkën.','Scrie durata în minute și ora cinei în formatul 19:30.'),
      day:t('Önce değiştirmek istediğin günü seç.','Select the day you want to change first.','Fillimisht zgjidh ditën për ndryshim.','Alege mai întâi ziua de modificat.'),
      multiple:t('Her seferinde bir değişiklik iste.','Ask for one change at a time.','Kërko një ndryshim në herë.','Cere câte o modificare.'),
      unknown:t('Bunu anlayamadım. “20 dakika mola” ya da “Müzeyi değiştir” yazabilirsin.','Try “Take a 20 minute break” or “Swap the museum”.','Provo “Pushim 20 minuta” ose “Ndrysho muzeun”.','Încearcă „Pauză 20 de minute” sau „Schimbă muzeul”.'),
    }[response.clarify]);
  };
  const apply = (plan: MapJourney) => <button type="button" className="ja-apply" disabled={!!draft.trim()||expired} onClick={() => onApply(plan)}>
    <Icon name="check" size={18}/>{t('Plana uygula','Apply to plan','Zbato në plan','Aplică în plan')}
  </button>;

  return <section className="jt-adapt" aria-label={title} ref={panel}>
    <div className="ja-title">
      <button type="button" aria-label={t('Geri','Back','Kthehu','Înapoi')} onClick={back}><Icon name="back" size={21}/></button>
      <h3 tabIndex={-1}>{title}</h3>
    </div>
      {heard && <p className="ja-said" dir="auto">{heard}</p>}
      {clarify && <p role="status" className="ja-clarify">{clarify}</p>}
      <div className="ja-prompt">
        <Icon name="message" size={19}/>
        <input ref={prompt} type="text" enterKeyHint="send" maxLength={240} autoComplete="off"
          aria-label={t('Rotanda ne değişsin?','What would you change?','Çfarë do të ndryshosh?','Ce vrei să schimbi?')}
          placeholder={!mode?t('Örn. Akşama restoran bul','Try “Find dinner”','P.sh. Gjej një restorant','Ex. Caută un restaurant'):
            mode==='dinner'?t('Örn. 20.30 olsun','Try “At 20:30”','P.sh. Në 20:30','Ex. La 20:30'):
            mode==='break' || mode==='short' || mode==='shopping'?t('Örn. 30 dakika olsun','Try “30 minutes”','P.sh. 30 minuta','Ex. 30 de minute'):
            t('Başka bir isteğin?','Any changes?','Kërkesë tjetër?','Alte modificări?')}
          value={draft} onChange={e=>setDraft(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing){e.preventDefault();send();}}}/>
        <button type="button" onClick={send} disabled={!draft.trim()} aria-label={t('Öneri al','Get suggestion','Merr sugjerim','Cere o sugestie')}><Icon name="chevron" size={21}/></button>
      </div>
    {!mode ? <>
      {weather && <p className="ja-now" role="status">
        <Icon name={isRaining?'cloud':'clock'} size={17}/>
        <span>{journey.city} · {weather.localTime.slice(11,16)} · {weather.temperature}°C
          {isRaining ? ' · '+t('Yağış var','Precipitation','Reshje','Precipitații') : ''}
        </span>
      </p>}
      {weather === null && <p>{t('Anlık hava alınamadı.','Live weather unavailable.','Moti aktual nuk është i disponueshëm.','Vremea curentă nu este disponibilă.')}</p>}
      {!draft.trim()&&!clarify&&<Tip item={advice} onApply={onApply} onPreview={edit=>void suggest(edit.mode,edit.target,edit)}/>}
      {flexible.length > 0 && !draft.trim() && <details className="ja-tomorrow" onToggle={event => {
        if (event.currentTarget.open && canMove && !carryIds) setCarryIds(flexible.map(stop=>stop.id));
      }}>
        <summary>{t('Kalanları sonraki güne taşı','Move stops to the next day','Kalo ndalesat në ditën tjetër','Mută opririle în ziua următoare')} · {flexible.length}</summary>
        {!canMove ? <small>{t('Son gündesin. Seyahat tarihlerini değiştirmedik. Duraklar planında kalacak.','This is the last day. Your trip dates and stops will stay unchanged.','Kjo është dita e fundit. Datat dhe ndalesat nuk ndryshojnë.','Este ultima zi. Datele și opririle rămân neschimbate.')}</small>
          : carryIds && <>
            <small>{locked}</small>
            {flexible.map(stop=><label key={stop.id}>
              <input type="checkbox" checked={carryIds.includes(stop.id)} onChange={event=>setCarryIds(
                event.target.checked?[...carryIds,stop.id]:carryIds.filter(id=>id!==stop.id)
              )}/>
              <span>{stop.place.name}</span><span>{stop.durationMinutes} {minutes}</span>
            </label>)}
            {!carryIds.length&&<small role="status">{t('Taşımak istediğin durakları seç.','Select stops to move.','Zgjidh ndalesat për të lëvizur.','Alege opririle de mutat.')}</small>}
          </>}
        {tomorrow === null ? <small role="alert">{t('Plan değişmedi. Tekrar dene.','No change. Try again.','Nuk ndryshoi. Provo sërish.','Nicio modificare. Încearcă din nou.')}</small>
          : tomorrow && <>
            <small>{lastDay
              ? t('Rotana bir gün eklenecek. Rezervasyonların değişmez.','This adds a day to your route. Bookings stay unchanged.','Shtohet një ditë në itinerar. Rezervimet nuk ndryshojnë.','Se adaugă o zi la traseu. Rezervările nu se schimbă.')
              : t('Sonraki günün durak sayısı','Next day’s stop count','Ndalesat e ditës tjetër','Opriri în ziua următoare') + ' · ' + tomorrow.previousCount + ' → ' + (tomorrow.previousCount + tomorrow.moving.length)}</small>
            {tomorrow.issues.length > 0 && <small role="status">{tomorrow.issues.some(issue => ['outside-day','closed','reservation-conflict'].includes(issue))
              ? t('Saat çakışması veya kapalı durak olabilir. Sonraki günü kontrol et.','Possible overlap or closure. Check the next day.','Mund të ketë përplasje orari ose mbyllje. Kontrollo ditën tjetër.','Pot exista suprapuneri sau opriri închise. Verifică ziua următoare.')
              : t('Yol süresini ve açılış saatlerini kontrol et.','Check travel times and opening hours.','Kontrollo kohën e udhëtimit dhe oraret.','Verifică durata drumului și orarul.')}</small>}
            <button type="button" className="ja-apply" onClick={() => onApply(tomorrow.result)}>
              {lastDay ? t('Gün ekle ve taşı','Add day and move','Shto ditë dhe zhvendos','Adaugă ziua și mută') : t(tomorrow.moving.length+' durağı '+(day+1)+'. güne taşı','Move to day '+(day+1),'Kalo në ditën '+(day+1),'Mută în ziua '+(day+1))}
            </button>
          </>}
      </details>}
      <div className="ja-grid">{(['rain','break','swap','short','shopping','dinner','sunset','free'] as const).map(kind =>
        <button key={kind} type="button" data-adjust={kind} onClick={()=>{rememberChoice(kind);void suggest(kind);}}
          className={kind==='rain' && isRaining && outdoor.length && advice?.reason==='rain' ? 'ja-best' : ''}>
          <Icon name={labels[kind][0]} size={20}/><span>{labels[kind][1]}</span>
          {kind==='sunset' && slot && <small>≈ {formatJourneyTime(slot.sunset)}</small>}
        </button>)}</div>
      <small>{locked}{weather && ' · Open-Meteo'}</small>
    </> : mode === 'short' ? time ? <>
      <p>{t('Ziyaretlerden kaç dakika kazanalım?','How much visit time should we save?','Sa kohë të kursejmë nga vizitat?','Cât timp economisim din vizite?')}</p>
      <div className="ja-chips">{[...new Set([15,30,60,90,cut].map(value=>Math.min(value,time.total)))].sort((a,b)=>a-b).map(value =>
        <button type="button" key={value} aria-pressed={time.saving===value} onClick={()=>setCut(value)}>{value} {minutes}</button>)}</div>
      <ul className="ja-short" aria-live="polite">{time.changes.map((entry,i)=><li key={i}>
        <span>{entry.name}</span><b>{entry.before} → {entry.after} {minutes}</b></li>)}</ul>
      <small>{t('Yürüyüş ve molalar hariç.','Excludes walks and breaks.','Pa ecjen dhe pushimet.','Fără mers și pauze.')} {locked}</small>
      {apply(time.preview)}
    </> : <p role="status">{t('Kısaltılabilecek ziyaret yok.','No visits can be shortened.','Nuk ka vizita për t’u shkurtuar.','Nu sunt vizite care pot fi scurtate.')} {locked}</p> :
    <>
      {alt && options?.target && <label className="ja-target">
        {t('Değişecek durak','Replace','Ndalesa për ndryshim','Oprirea de înlocuit')}
        <select value={options.target.id} onChange={e=>{
          const selected=targets.find(s=>s.id===e.target.value);
          void suggest(mode,selected,request&&{...request,target:selected,avoid:request.avoid ? selected?.place.category : undefined});
        }}>
          {targets.map(s=><option key={s.id} value={s.id}>{s.order+1}. {s.place.name}</option>)}
        </select></label>}
      {mode === 'sunset' && options?.sunset && <p>
        {formatAppDate(new Date(options.sunset.date), DATE_LOCALES[locale], {timeZone:'UTC',day:'numeric',month:'short'})}
        {' · '}{t('Yerel gün batımı','Local sunset','Perëndimi lokal','Apus local')} ≈ {formatJourneyTime(options.sunset.sunset)}
      </p>}
      {alt && !options?.target ?
        <p role="status">{mode==='rain' ? t('Değiştirilebilir açık hava durağı yok.','No outdoor stop is available to swap.','Nuk ka ndalesa në ajër të hapur për të ndryshuar.','Nu există opriri în aer liber de înlocuit.')
          : t('Değiştirilebilir durak yok.','No stops can be swapped.','Nuk ka ndalesa për të ndërruar.','Nu există opriri de înlocuit.')} {locked}</p>
      : mode==='sunset' && !options?.sunset ? <>
          <p role="status">{weather === undefined ? t('Yerel saat alınıyor…','Checking local time…','Po merret ora lokale…','Se verifică ora locală…') :
            slot ? t('Gün batımı','Sunset','Perëndimi','Apus')+' ≈ '+formatJourneyTime(slot.sunset) :
            t('Bu gün için yaklaşan bir gün batımı hesaplanamadı.','No upcoming sunset was found for this day.','Nuk u gjet perëndim i ardhshëm për këtë ditë.','Nu s-a găsit un apus viitor pentru această zi.')}</p>
          {slot && <button type="button" className="ja-apply" onClick={()=>void suggest('sunset',undefined,request)}>{t('Manzara bul','Find a view','Gjej një pamje','Caută o priveliște')}</button>}
        </>
      : mode==='dinner' && !options?.dinner ? <p role="status">{t('Bu akşam o saate yer yok. Daha geç bir saat veya başka bir gün dene.','That time does not fit. Try a later time or another day.','Kjo orë nuk përshtatet. Provo më vonë ose një ditë tjetër.','Ora nu se potrivește. Încearcă mai târziu sau în altă zi.')}</p>
      : options?.error ? <>
          <p role="alert">{t('Yakındaki yerler alınamadı. Planın aynı kaldı.','Nearby places unavailable. Your plan is unchanged.','Nuk u gjetën vendet pranë. Plani mbeti i njëjtë.','Locurile din apropiere nu sunt disponibile. Planul nu s-a schimbat.')}</p>
          <button type="button" className="ja-retry" onClick={()=>void suggest(mode,options.target,request)}><Icon name="refresh" size={17}/>{t('Tekrar dene','Retry','Riprovo','Reîncearcă')}</button>
        </>
      : !options?.candidates ? <p role="status">{t('Yakındaki yerler aranıyor…','Looking nearby…','Po kërkohet pranë…','Se caută în apropiere…')}</p>
      : !current ? <p role="status">{mode==='free'||request?.freeOnly?
          t('Yakında ücretsiz girişi doğrulanan uygun bir yer bulunamadı.','No suitable place with confirmed free entry was found nearby.','Nuk u gjet një vend i përshtatshëm me hyrje falas.','Nu s-a găsit un loc potrivit cu intrare gratuită confirmată.'):
          t('Bu programa uygun bir yer bulunamadı.','No nearby place fits this itinerary.','Nuk u gjet vend i përshtatshëm për këtë program.','Nu s-a găsit un loc potrivit pentru acest program.')}</p>
      : <>
          <article className="ja-place" aria-live="polite">
            <div>
              {current.target&&<small>{current.target.place.name} →</small>}
              <strong>{current.place.name}</strong>
              <p>{translateTuple(locale,CATEGORY_LABELS[current.place.category])} · {current.fixedTime && current.fixedTime+' · '}{current.duration} {minutes}</p>
              {current.place.free===true&&<p>{t('Ücretsiz giriş','Free admission','Hyrje falas','Intrare gratuită')}</p>}
            </div>
            {options.candidates.length>1 && <button type="button" aria-label={t('Başka öneri','Another suggestion','Sugjerim tjetër','Altă sugestie')}
              onClick={()=>setChoice((choice+1)%options.candidates!.length)}>{choice+1}/{options.candidates.length}<Icon name="refresh" size={17}/></button>}
            <small>{options.from} · {Math.round(current.km*1000)} m {t('kuş uçuşu','straight line','në vijë të drejtë','în linie dreaptă')}</small>
          </article>
          {change&&<p className="ja-delta">{t('Toplam ziyaret süresi','Total visit time','Koha e vizitave','Durata vizitelor')} <b>{change.before} → {change.after} {minutes}</b></p>}
          {mode==='break' && next && <p>{t('Öncesinde mola','Break before','Pushim para','Pauză înainte de')} · {next.place.name}</p>}
          {mode==='shopping' && next && <p>{t('Öncesinde alışveriş','Shopping before','Blerje para','Cumpărături înainte de')} · {next.place.name}</p>}
          {mode==='dinner' && <p>{t('Günün sonuna eklenir. Rezervasyon yapılmaz.','Added at the end of your day. No booking is made.','Shtohet në fund të ditës. Nuk bëhet rezervim.','Se adaugă la finalul zilei. Nu se face rezervare.')}
            {request?.romantic && ' '+t('Romantik atmosferi mekândan doğrula.','Check the ambience with the venue.','Konfirmo atmosferën romantike me lokalin.','Verifică atmosfera romantică la restaurant.')}</p>}
          {mode==='sunset' && <p>{t('Manzarayı ve erişimi gitmeden kontrol et.','Check the view and access before leaving.','Kontrollo pamjen dhe hyrjen para nisjes.','Verifică priveliștea și accesul înainte să pleci.')}</p>}
          <small>{options.source} · {options.stale && t('Önbellek · ','Cached · ','Në kujtesë · ','Din cache · ')}
            {t('Saatleri ve yol süresini kontrol et.','Check opening hours and travel time.','Kontrollo oraret dhe kohën e udhëtimit.','Verifică programul și durata drumului.')}</small>
          {expired?<button type="button" className="ja-retry" onClick={()=>void suggest(mode,options.target,request)}>
            <Icon name="refresh" size={17}/>{t('Saatler değişti. Yeniden ara','Timing changed. Search again','Orari ndryshoi. Kërko sërish','Orarul s-a schimbat. Caută din nou')}
          </button>:apply(current.preview)}
        </>}
    </>}
  </section>;
}
