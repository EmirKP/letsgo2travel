import { useEffect, useRef, useState } from 'react';
import { CATEGORY_LABELS, coarseLocation, distanceKm } from '../../../lib/travel-assistant/places';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import { getTravelNow } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { DATE_LOCALES, translateTuple } from '../lib/locale';
import { formatAppDate } from '../lib/localeFormatting';
import { formatJourneyTime, type JourneyStop, type MapJourney } from '../lib/mapJourney';
import { discoverJourneyPlaces } from '../lib/mapJourneyClient';
import {
  adaptPlace, discoveryGroup, localMinute, rainTarget, rankedAlternatives, remainingDay,
  shorterVisits, sunsetSlot, type ChangeKind, type DayContext,
} from '../lib/journeyAdapt';
import type { TravelNowResult } from '../types';
import { Icon, type IconName } from './Icon';
import './journey-adapt.css';

type Props = DayContext & { location?: Coordinates; onClose: () => void; onApply: (journey: MapJourney) => void };
type Mode = ChangeKind | 'short';
type Candidate = NonNullable<ReturnType<typeof adaptPlace>> & { km: number; place: JourneyStop['place'] };
type Options = { kind: ChangeKind; target?: JourneyStop; from: string; sunset?: ReturnType<typeof sunsetSlot>;
  candidates?: Candidate[]; source?: string; stale?: boolean; error?: boolean; };
type Weather = TravelNowResult['weather'];

function useDestinationWeather(center: Coordinates) {
  const { locale } = useI18n();
  const [reading, setReading] = useState<Weather | null>();
  const {latitude, longitude} = coarseLocation(center);
  useEffect(() => {
    let active = true;
    async function update() {
      try {
        const response = await getTravelNow({latitude, longitude, interest:'culture', budget:'flexible', locale});
        const weather = response.data.weather;
        const local = localMinute(weather.timeZone, Date.now());
        const timestamp = Date.parse(weather.localTime + 'Z');
        const age = local ? Date.parse(local.date) + local.minute * 60_000 - timestamp : NaN;
        if (active) setReading([weather.precipitation, weather.weatherCode, weather.temperature, age].every(Number.isFinite)
          && age >= -5 * 60_000 && age <= 60 * 60_000 ? weather : null);
      } catch { if (active) setReading(null); }
    }
    void update();
    const timer = setInterval(() => { if(!document.hidden) void update(); }, 15 * 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [latitude, longitude, locale]);
  return reading;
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
  const controller = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const container = panel.current?.closest('.jt-panel');
    if (container) container.scrollTop = 0;
  }, [mode]);
  const { stops, next, flexible } = remainingDay(props);
  const weather = useDestinationWeather(journey.center);
  const isRaining = weather && (weather.precipitation > 0 || (weather.weatherCode >= 51 && weather.weatherCode <= 67)
    || (weather.weatherCode >= 80 && weather.weatherCode <= 82) || weather.weatherCode >= 95);
  const outdoor = flexible.filter(rainTarget);
  const targets = mode === 'rain' ? outdoor : flexible;
  const minutes = t('dk','min','min','min');
  const labels: Record<Mode, [IconName, string]> = {
    rain:['cloud',t('Kapalı yer bul','Find indoor stops','Gjej vende të mbyllura','Găsește locuri acoperite')],
    break:['smile',t('Mola ver','Take a break','Bëj një pushim','Ia o pauză')],
    swap:['swap',t('Durağı değiştir','Swap a stop','Ndrysho ndalesën','Schimbă o oprire')],
    short:['clock',t('Vaktim az','Short on time','Kam pak kohë','Am puțin timp')],
    sunset:['sun',t('Gün batımını yakala','Catch the sunset','Shijo perëndimin','Prinde apusul')],
  };
  const title = mode ? labels[mode][1] : t('Planı uyarla','Adjust your day','Përshtat ditën','Adaptează ziua');
  const slot = weather ? sunsetSlot(props, weather.timeZone) : undefined;
  const time = mode === 'short' ? shorterVisits(props, cut) : undefined;
  const back = () => {
    controller.current?.abort();
    if (!mode) { onClose(); return; }
    setMode(undefined);
    setOptions(undefined);
  };

  async function suggest(kind: Mode, selected?: JourneyStop) {
    controller.current?.abort();
    setMode(kind);
    setChoice(0);
    if (kind === 'short') return;
    const eligible = kind === 'rain' ? outdoor : flexible;
    const target = kind === 'swap' || kind === 'rain'
      ? selected ?? eligible.find(s => s.id === next?.id) ?? eligible[0] : undefined;
    const anchor = target ?? (kind === 'sunset' ? stops.at(-1) : next);
    const here = kind === 'break' && location && distanceKm(location, anchor?.place ?? journey.center) <= 5;
    const from = here ? t('Konumun','Your location','Vendndodhja jote','Locația ta') : anchor?.place.name || journey.city;
    const center = here ? location : anchor?.place ?? journey.center;
    const pending: Options = { kind, target, from, sunset: kind === 'sunset' ? slot : undefined };
    if ((kind === 'swap' || kind === 'rain') && !target || kind === 'sunset' && !slot) {
      setOptions({...pending,candidates:[]}); return;
    }
    const request = new AbortController();
    controller.current = request;
    setOptions(pending);
    try {
      const group = discoveryGroup(kind, target);
      const nearby = async (category: typeof group) => {
        const data = await discoverJourneyPlaces(coarseLocation(center), category, request.signal);
        const candidates: Candidate[] = [];
        if (!request.signal.aborted) {
          const ranked = rankedAlternatives(kind, data.places, center, journey);
          for (const {place,km} of ranked.slice(0, 10)) {
            const draft = adaptPlace(props, kind, place, target?.place.id, pending.sunset?.start);
            if (draft) candidates.push({...draft,place,km});
            if (candidates.length === 3) break;
          }
        }
        return { ...pending, candidates, source:data.attribution, stale:data.stale };
      };
      let result = await nearby(group);
      if (!request.signal.aborted && !result.candidates.length && kind === 'rain') result = await nearby('food');
      if (!request.signal.aborted) setOptions(result);
    } catch {
      if (!request.signal.aborted) setOptions({...pending, error:true});
    }
  }

  const current = options?.candidates?.[choice];
  const alt = mode === 'swap' || mode === 'rain';
  const locked = t('Tamamlanan, saati sabit veya öncelikli duraklar korunur.',
    'Completed, fixed-time and priority stops stay intact.',
    'Ndalesat e përfunduara, me orar fiks dhe me përparësi ruhen.',
    'Opririle finalizate, cu oră fixă și cele prioritare rămân neschimbate.');
  const apply = (plan: MapJourney) => <button type="button" className="ja-apply" onClick={() => onApply(plan)}>
    <Icon name="check" size={18}/>{t('Plana uygula','Apply to plan','Zbato në plan','Aplică în plan')}
  </button>;

  return <section className="jt-adapt" aria-label={title} ref={panel}>
    <div className="ja-title">
      <button type="button" aria-label={t('Geri','Back','Kthehu','Înapoi')} onClick={back}><Icon name="back" size={21}/></button>
      <h3>{title}</h3>
    </div>
    {!mode ? <>
      {weather && <p className="ja-now" role="status">
        <Icon name={isRaining?'cloud':'clock'} size={17}/>
        <span>{journey.city} · {weather.localTime.slice(11,16)} · {weather.temperature}°C
          {isRaining ? ' · '+t('Yağış var','Rain now','Po bie shi','Plouă acum') : ''}
        </span>
      </p>}
      {weather === null && <p>{t('Anlık hava alınamadı.','Live weather unavailable.','Moti aktual nuk është i disponueshëm.','Vremea curentă nu este disponibilă.')}</p>}
      <div className="ja-grid">{(Object.keys(labels) as Mode[]).map(kind =>
        <button key={kind} type="button" onClick={()=>void suggest(kind)}
          className={kind==='rain' && isRaining && outdoor.length ? 'ja-best' : ''}>
          <Icon name={labels[kind][0]} size={20}/><span>{labels[kind][1]}</span>
          {kind==='sunset' && slot && <small>≈ {formatJourneyTime(slot.sunset)}</small>}
        </button>)}</div>
      <small>{locked}{weather && ' · Open-Meteo'}</small>
    </> : mode === 'short' ? time ? <>
      <p>{t('Ziyaretlerden kaç dakika kazanalım?','How much visit time should we save?','Sa kohë të kursejmë nga vizitat?','Cât timp economisim din vizite?')}</p>
      <div className="ja-chips">{[...new Set([15,30,60,90].map(value=>Math.min(value,time.total)))].map(value =>
        <button type="button" key={value} aria-pressed={time.saving===value} onClick={()=>setCut(value)}>{value} {minutes}</button>)}</div>
      <ul className="ja-short" aria-live="polite">{time.changes.map((entry,i)=><li key={i}>
        <span>{entry.name}</span><b>{entry.before} → {entry.after} {minutes}</b></li>)}</ul>
      <small>{t('Yürüyüş ve molalar hariç.','Excludes walks and breaks.','Pa ecjen dhe pushimet.','Fără mers și pauze.')} {locked}</small>
      {apply(time.preview)}
    </> : <p role="status">{t('Kısaltılabilecek ziyaret yok.','No visits can be shortened.','Nuk ka vizita për t’u shkurtuar.','Nu sunt vizite care pot fi scurtate.')} {locked}</p> :
    <>
      {alt && options?.target && <label className="ja-target">
        {t('Değişecek durak','Replace','Ndalesa për ndryshim','Oprirea de înlocuit')}
        <select value={options.target.id} onChange={e=>void suggest(mode,targets.find(s=>s.id===e.target.value))}>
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
          {slot && <button type="button" className="ja-apply" onClick={()=>void suggest('sunset')}>{t('Manzara bul','Find a view','Gjej një pamje','Caută o priveliște')}</button>}
        </>
      : options?.error ? <>
          <p role="alert">{t('Yakındaki yerler alınamadı. Planın aynı kaldı.','Nearby places unavailable. Your plan is unchanged.','Nuk u gjetën vendet pranë. Plani mbeti i njëjtë.','Locurile din apropiere nu sunt disponibile. Planul nu s-a schimbat.')}</p>
          <button type="button" className="ja-retry" onClick={()=>void suggest(mode,options.target)}><Icon name="refresh" size={17}/>{t('Tekrar dene','Retry','Riprovo','Reîncearcă')}</button>
        </>
      : !options?.candidates ? <p role="status">{t('Yakındaki yerler aranıyor…','Looking nearby…','Po kërkohet pranë…','Se caută în apropiere…')}</p>
      : !current ? <p role="status">{t('Bu programa uygun bir yer bulunamadı.','No nearby place fits this itinerary.','Nuk u gjet vend i përshtatshëm për këtë program.','Nu s-a găsit un loc potrivit pentru acest program.')}</p>
      : <>
          <article className="ja-place" aria-live="polite">
            <div><strong>{current.place.name}</strong>
              <p>{translateTuple(locale,CATEGORY_LABELS[current.place.category])} · {current.fixedTime && current.fixedTime+' · '}{current.duration} {minutes}</p>
            </div>
            {options.candidates.length>1 && <button type="button" aria-label={t('Başka öneri','Another suggestion','Sugjerim tjetër','Altă sugestie')}
              onClick={()=>setChoice((choice+1)%options.candidates!.length)}>{choice+1}/{options.candidates.length}<Icon name="refresh" size={17}/></button>}
            <small>{options.from} · {Math.round(current.km*1000)} m {t('kuş uçuşu','straight line','në vijë të drejtë','în linie dreaptă')}</small>
          </article>
          {mode==='break' && next && <p>{t('Öncesinde mola','Break before','Pushim para','Pauză înainte de')} · {next.place.name}</p>}
          {mode==='sunset' && <p>{t('Manzarayı ve erişimi gitmeden kontrol et.','Check the view and access before leaving.','Kontrollo pamjen dhe hyrjen para nisjes.','Verifică priveliștea și accesul înainte să pleci.')}</p>}
          <small>{options.source} · {options.stale && t('Önbellek · ','Cached · ','Në kujtesë · ','Din cache · ')}
            {t('Saatleri ve yol süresini kontrol et.','Check opening hours and travel time.','Kontrollo oraret dhe kohën e udhëtimit.','Verifică programul și durata drumului.')}</small>
          {apply(current.preview)}
        </>}
    </>}
  </section>;
}
