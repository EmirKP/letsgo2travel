import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { createGuideExample } from '../lib/guideExample';
import { getSavedRoutePlans, saveRoutePlan } from '../lib/storage';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import './app-guide.css';
import './guide-lesson.css';

/** The example is isolated from the user's planner. Only an explicit Save writes a real saved plan. */
export function RouteExampleLesson({ open, ownerId, onClose, onOpenSaved, onPlanOwn, initialDay = 0 }: {
  initialDay?: number;
  open: boolean;
  ownerId?: string | null;
  onClose: () => void;
  onOpenSaved: (routeId: string) => void;
  onPlanOwn?: () => void;
}) {
  const { locale, copy } = useI18n();
  const example = useMemo(() => createGuideExample(locale), [locale]);
  const days = example.plan.routes[0].dailyPlan;
  const feedback = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const saving = useRef(false);
  const [day, setDay] = useState(initialDay === 1 ? 1 : 0);
  const [reviewed, setReviewed] = useState(initialDay === 1);
  const [savedId, setSavedId] = useState('');
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    if (!savedId && !error) return;
    // Save is replaced on success. Keep the next action and its explanation together.
    if (savedId) openButton.current?.focus({ preventScroll: true });
    feedback.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [savedId, error]);

  function saveExample() {
    if (!reviewed || saving.current) return;
    saving.current = true;
    try {
      // Reopening a lesson must not overwrite edits to its previously saved example.
      const existing = getSavedRoutePlans(ownerId).find(item => item.id === example.id);
      const saved = existing || saveRoutePlan(example, ownerId)[0];
      setSavedId(saved.id);
      setError('');
    } catch {
      saving.current = false;
      setSavedId('');
      setError(copy('Örnek kaydedilemedi. Cihazda yer açıp tekrar deneyebilirsin; mevcut planların korunuyor.', 'The example could not be saved. Free some device storage and retry. Your existing plans are kept.', 'Shembulli nuk u ruajt. Liro hapësirë në pajisje dhe provo përsëri. Planet ekzistuese ruhen.'));
    }
  }

  return <Sheet open={open} title={copy('Örnekle öğren', 'Learn with an example', 'Mëso me një shembull')} onClose={onClose} size="large">
    <div className="guide-example" data-guide="route-example">
      <p className="guide-example-label"><Icon name="sparkles" size={18}/>{copy('Örnek plan · AI hakkını kullanmaz', 'Example plan · Uses no AI allowance', 'Plan shembull · Nuk përdor të drejtën e AI')}</p>
      <section className="guide-example-itinerary" aria-label={copy('Örnek günlük program', 'Example daily itinerary', 'Programi ditor shembull')}>
        <h2>{example.plan.routes[0].name}</h2>
        <div className="guide-example-days" role="group" aria-label={copy('Örnek günler', 'Example days', 'Ditët shembull')}>
          {days.map((_, index) => <button type="button" key={index} aria-pressed={day === index}
            onClick={() => { setDay(index); if (index === 1) setReviewed(true); }}>
            {copy(`${index + 1}. gün`, `Day ${index + 1}`, `Dita ${index + 1}`)}
          </button>)}
        </div>
        <p className="guide-example-day" aria-live="polite" aria-atomic="true">
          <span key={day} data-day={day}>{days[day]}</span>
          <span aria-hidden="true">{days[1 - day]}</span>
        </p>
      </section>
      <p id="guide-example-review-hint">
        <span aria-hidden={reviewed}>{copy('Yukarıdaki 2. gün düğmesine dokun; ardından kaydetmeyi deneyebilirsin.', 'Tap Day 2 above, then try saving the plan.', 'Prek Dita 2 më sipër, pastaj provo ta ruash planin.')}</span>
        <span aria-hidden={!reviewed}>{copy('Bu hazır Roma örneği, kendi rota taslağından ayrıdır. Yalnız Kaydet’e dokunursan Planlar’a eklenir.', 'This ready-made Rome example is separate from your own route draft. It is added to Plans only if you tap Save.', 'Ky shembull i Romës është i ndarë nga drafti yt. Shtohet te Planet vetëm nëse prek Ruaj.')}</span>
      </p>
      <div ref={feedback} className="guide-example-feedback">
        {error && <p id="guide-example-error" role="alert" className="guide-example-error">{error}</p>}
        {savedId ? <div className="guide-example-saved">
          <p role="status" id="guide-example-result"><Icon name="check" size={18}/>{copy('Örnek bu cihazda kayıtlı. Planlar → Rotalarım bölümünden açabilirsin.', 'Example saved on this device. Open it from Plans → My routes.', 'Shembulli u ruajt në këtë pajisje. Hape nga Planet → Itineraret e mia.')}</p>
          <button type="button" className="primary-wide" ref={openButton} aria-describedby="guide-example-result"
            onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}
            onClick={() => onOpenSaved(savedId)}>
            {copy('Kaydettiğim örneği aç', 'Open my saved example', 'Hap shembullin tim të ruajtur')}<Icon name="chevron" size={18}/>
          </button>
        </div> : <button type="button" className="primary-wide" disabled={!reviewed}
          aria-describedby={!reviewed ? 'guide-example-review-hint' : error ? 'guide-example-error' : undefined} onClick={saveExample}>
          <Icon name="bookmark" size={18}/>{copy('Örneği Planlar’a kaydet', 'Save example to Plans', 'Ruaj shembullin te Planet')}
        </button>}
      </div>
      <h2>{copy('Bir planı açmayı, kaydetmeyi ve tekrar bulmayı dene', 'Try reviewing, saving and finding a plan', 'Provo të shikosh, ruash dhe gjesh një plan')}</h2>
      <ol className="guide-example-checklist">
        <li aria-current={!reviewed ? 'step' : undefined} className={reviewed ? 'is-complete' : ''}><span aria-hidden="true">{reviewed ? '✓' : '1'}</span>{copy('İkinci günü aç ve programı incele', 'Open the second day and review the itinerary', 'Hap ditën e dytë dhe shiko programin')}</li>
        <li aria-current={reviewed && !savedId ? 'step' : undefined} className={savedId ? 'is-complete' : ''}><span aria-hidden="true">{savedId ? '✓' : '2'}</span>{copy('Örneği Planlar’a kaydet', 'Save the example to Plans', 'Ruaj shembullin te Planet')}</li>
        <li aria-current={savedId ? 'step' : undefined}><span aria-hidden="true">3</span>{copy('Kaydını tekrar aç', 'Open your saved plan', 'Hap përsëri planin e ruajtur')}</li>
      </ol>
      <button type="button" className="secondary-wide guide-example-own" onClick={onPlanOwn || onClose}>{copy('Kendi rotamı planla', 'Plan my own route', 'Planifiko itinerarin tim')}</button>
    </div>
  </Sheet>;
}
