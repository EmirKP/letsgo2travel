import { useRef, useState, type ComponentProps, type MouseEvent } from 'react';
import colosseum from '../assets/destination-artwork/rome.webp';
import pantheon from '../assets/city-destinations/rome-pantheon.webp';
import { useI18n } from '../lib/i18n';
import { countStep } from '../lib/localStepCounts';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { RouteExampleLesson } from './RouteExampleLesson';
import './route-practice.css';

type Phase = 0 | 1 | 2 | 3 | 'save';
type Props = ComponentProps<typeof RouteExampleLesson> & { saveOnly?: boolean };

// Schematic, intentionally not a live map. Keep each stop readable in the
// list below and do not access the network, device position or route draft.
function PracticeDiagram({ firstDay, started, completed }: { firstDay: boolean; started: boolean; completed: boolean }) {
  const points = firstDay ? [[52, 86], [134, 33], [251, 70]] : [[49, 39], [149, 78], [247, 29]];
  const path = firstDay ? 'M52 86 Q55 29 134 33 C190 34 183 109 251 70' : 'M49 39 C90 8 103 79 149 78 Q232 73 247 29';
  return <svg aria-hidden="true" className="practice-map" viewBox="0 0 300 118">
    <path className="practice-park" d="M-10 -4H72L57 27L19 49L-9 36Z M191 116L224 81L244 92L271 118Z"/>
    <path className="practice-river" d="M170 -10 Q154 32 209 42 Q264 58 259 85 Q255 103 306 108"/>
    <path className="practice-street" d="M0 10L153 119M0 62L87 118M80 0L218 118M137 0L276 118M202 0L300 73M31 118L88 0M75 118L155 0M145 118L238 0M178 118L300 18M0 77L300 5M5 113L300 63"/>
    <path className="practice-track" d={path}/>
    <path key={String(started)} className="practice-route" d={path} pathLength="1"/>
    {points.map(([x,y],i) => <g key={i} transform={`translate(${x} ${y})`}>
      {started && i === Number(completed) && <circle className="practice-pulse" r="22"/>}
      <circle r="14" className={completed && !i ? 'practice-done' : 'practice-pin'}/>
      <text y="5" textAnchor="middle">{completed && !i ? '✓' : i + 1}</text>
    </g>)}
  </svg>;
}

/** Practice is a local simulation. The separate save exercise is always opt-in. */
export function GuidedRouteExampleLesson(props: Props) {
  const { open, onClose, onPlanOwn } = props;
  const { locale, copy } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [phase, setPhase] = useState<Phase>(props.saveOnly ? 'save' : 0);
  const [day, setDay] = useState(0);
  const tap = useRef<{ at: number; x: number; y: number; phase: Phase } | null>(null);
  if (phase === 'save') return <RouteExampleLesson {...props} initialDay={day}/>;
  const stops = [
    [t('Kolezyum', 'Colosseum', 'Koloseu', 'Colosseum'), t('Roma Forumu', 'Roman Forum', 'Forumi Romak', 'Forul Roman'), 'Monti'],
    ['Pantheon', 'Piazza Navona', 'Trastevere'],
  ];
  const days = [t('1. gün','Day 1','Dita 1','Ziua 1'), t('2. gün','Day 2','Dita 2','Ziua 2')];
  const city = t('Roma','Rome','Romë','Roma');
  const titles = [
    t('İlk durağını seç', 'Pick your first stop', 'Zgjidh ndalesën e parë', 'Alege prima oprire'),
    t('Rotan hazır', 'Your route is ready', 'Itinerari është gati', 'Traseul e gata'),
    t('İlk durağa geldin', 'You reached the first stop', 'Arrite në ndalesën e parë', 'Ai ajuns la prima oprire'),
    t('İlk durağı tamamladın', 'First stop complete', 'Përfundove ndalesën e parë', 'Ai bifat prima oprire'),
  ];
  const hints = [
    t('Roma için iki gün ayırdık. Denemek istediğin yürüyüşü seç.', 'We have two days in Rome. Choose a walk to try.', 'Kemi dy ditë në Romë. Zgjidh një shëtitje për ta provuar.', 'Avem două zile în Roma. Alege plimbarea pe care vrei să o încerci.'),
    t('Numaralar gezi sıranı gösterir. Günü değiştir veya rotayı başlat.', 'The numbers show the order of stops. Switch days or start the route.', 'Numrat tregojnë radhën e ndalesave. Ndërro ditën ose nis rrugën.', 'Numerele arată ordinea opririlor. Schimbă ziua sau pornește pe traseu.'),
    t('Gezdiğin durağı tamamla. Sıradaki yer otomatik olarak öne çıkar.', 'Mark this stop complete to reveal the next one.', 'Shënoje ndalesën si të përfunduar për të parë tjetrën.', 'Bifează oprirea pentru a o vedea pe următoarea.'),
    t('Sıradaki durak', 'Next stop', 'Ndalesa tjetër', 'Următoarea oprire') + ' · ' + stops[day][1],
  ];
  const actions = [
    t('Örnek rotayı oluştur', 'Build practice route', 'Krijo itinerarin shembull', 'Creează traseul demonstrativ'),
    t('Rotayı başlat','Start route','Nis rrugën','Pornește pe traseu'),
    t('Durağı tamamla','Complete stop','Përfundo ndalesën','Bifează oprirea'),
    t('Kendi rotamı planla','Plan my own route','Planifiko itinerarin tim','Planifică ruta mea'),
  ];
  function change(next: Phase) {
    if (phase !== 'save' && phase < 3 && next !== 'save') countStep('practice', phase, next > phase ? 'next' : 'back');
    setPhase(next);
  }
  function leave(action: () => void) {
    if (phase !== 'save' && phase < 3) countStep('practice', phase, 'exit');
    action();
  }
  function guardRepeat(event: MouseEvent<HTMLDivElement>) {
    if (!event.detail || !(event.target as Element).closest('button')) return;
    const last = tap.current;
    if (last && last.phase !== phase && event.timeStamp >= last.at && event.timeStamp - last.at < 290 &&
        Math.hypot(event.clientX-last.x, event.clientY-last.y) < 28) {
      event.preventDefault(); event.stopPropagation(); return;
    }
    tap.current = { at: event.timeStamp, x: event.clientX, y: event.clientY, phase };
  }
  const finish = phase === 3;
  const own = onPlanOwn || onClose;
  return <Sheet open={open} title={t('Örnek rota','Practice route','Itinerar shembull','Traseu demonstrativ')} onClose={() => leave(onClose)} size="large" className="practice-sheet" step={String(phase)}>
    <div className="route-practice" data-stage={phase} data-guide="route-example" onClickCapture={guardRepeat}
      onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
      <div className="practice-meta">
        <span><Icon name="sparkles" size={17}/>{t('AI hakkın harcanmaz', 'Uses no AI allowance', 'Nuk harxhon kuotën e AI', 'Nu consumă cota AI')}</span>
        <strong>{Math.min(phase + 1,3)} / 3</strong>
      </div>
      <div className="practice-progress" aria-hidden="true">{[0,1,2].map(i => <span key={i} className={i <= phase ? 'reached' : ''}/>)}</div>
      <div className="practice-intro" role="status" aria-atomic="true">
        <h3>{titles[phase]}</h3>
        <p>{hints[phase]}</p>
      </div>
      {phase === 0 ? <>
        <div className="practice-cover">
          <img src={day === 0 ? colosseum : pantheon} alt="" width="840" height="630"/>
          <strong>{city}</strong>
        </div>
        <div className="practice-options" role="group" aria-label={titles[phase]}>
          {days.map((label,i) => <button type="button" key={i} aria-pressed={i === day} onClick={() => setDay(i)}>
            <small>{label}</small><strong>{stops[i][0]}</strong>
            {i === day && <Icon name="check" size={18}/>}
          </button>)}
        </div>
      </> : <div className="practice-card">
        <div className="practice-days">
          <strong>{city}</strong>
          {phase === 1 ? days.map((label, i) => <button type="button" key={i} aria-pressed={day === i} onClick={() => setDay(i)}>{label}</button>) : <span>{days[day]}</span>}
        </div>
        <PracticeDiagram key={day} firstDay={!day} started={phase >= 2} completed={finish}/>
        <ol className="practice-stops" aria-live="polite" aria-atomic="true">{stops[day].map((name,i) =>
          <li key={name} aria-current={phase >= 2 && Number(finish) === i ? 'step' : undefined} className={finish && !i ? 'finished' : ''}>
            <span aria-hidden="true">{finish && !i ? <Icon name="check" size={15}/> : i+1}</span>{name}
          </li>)}
        </ol>
      </div>}
      <div className="practice-actions">
        {phase > 0 && !finish && <button type="button" className="practice-back" onClick={() => change(phase === 2 ? 1 : 0)}
          aria-label={t('Geri','Back','Prapa','Înapoi')}><Icon name="back" size={20}/></button>}
        <button key={phase} type="button" className="practice-primary" onClick={() => finish ? own() : change(phase === 0 ? 1 : phase === 1 ? 2 : 3)}>
          <Icon name={phase === 0 ? 'sparkles' : phase === 2 ? 'check' : 'route'} size={20}/>{actions[phase]}
        </button>
      </div>
      {finish ? <button type="button" className="practice-link" onClick={() => change('save')}>
        <Icon name="bookmark" size={17}/>{t('Kaydetmeyi de dene','Practise saving too','Provo edhe ruajtjen','Încearcă și salvarea')}
      </button> : <button type="button" className="practice-link" onClick={() => leave(own)}>{actions[3]}</button>}
    </div>
  </Sheet>;
}
