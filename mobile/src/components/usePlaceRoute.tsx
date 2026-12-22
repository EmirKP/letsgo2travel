import { useMemo, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { DATE_LOCALES } from '../lib/locale';
import { createAppDateFormatter } from '../lib/localeFormatting';
import { addJourneyStop, MAX_JOURNEY_STOPS, type JourneyPlace, type MapJourney } from '../lib/mapJourney';
import { readMapJourneys, saveMapJourney } from '../lib/mapJourneyStorage';

type Owner = string | null;

export function usePlaceLabels() {
  const { locale } = useI18n();
  const t = (tr:string, en:string, sq:string, ro:string) => ({tr,en,sq,ro})[locale];
  const dayName = (n: number) => t(n+'. gün','Day '+n,'Dita '+n,'Ziua '+n);
  const format = useMemo(() => createAppDateFormatter(DATE_LOCALES[locale], { day:'numeric', month:'short', year:'numeric', timeZone:'UTC' }), [locale]);
  const dayDate = (route: MapJourney, day: number) => {
    if (!route.startDate) return '';
    const date = new Date(route.startDate+'T12:00:00Z');
    date.setUTCDate(date.getUTCDate()+day-1);
    return format(date);
  };
  const routeName = (route: MapJourney) => [
    route.title, dayDate(route,1),
    t(route.dayCount+' gün',route.dayCount+(route.dayCount===1?' day':' days'),route.dayCount+' ditë',route.dayCount+(route.dayCount===1?' zi':' zile')),
  ].filter(Boolean).join(' · ');
  return { t, dayName, dayDate, routeName, locale };
}

// Bookmarks and incoming links share the same duplicate and stale-route checks.
// Keep the library snapshot that the user actually reviewed until confirmation.
export function usePlaceRoute(ownerId: Owner, optional = false) {
  const { t, dayName, dayDate, routeName, locale } = usePlaceLabels();
  const [library, setLibrary] = useState(() => readMapJourneys(ownerId));
  const [routeId, setRouteId] = useState(library.items.length === 1 ? library.items[0].id : '');
  const [day, setDay] = useState(1);
  const [error, setError] = useState('');
  const journey = library.items.find(route => route.id === routeId);
  const choice = library.error ? <button type="button" className="secondary-wide" onClick={() => setLibrary(readMapJourneys(ownerId))}>
    {t('Rotaları tekrar yükle', 'Reload routes', 'Ringarko itineraret', 'Reîncarcă traseele')}
  </button> : !library.items.length ? null : <label>{t('Kayıtlı rota', 'Saved route', 'Itinerari i ruajtur', 'Traseu salvat')}
    <select value={routeId} onChange={event => { setError(''); setRouteId(event.target.value); setDay(1); }}>
      <option value="">{optional ? t('Rota seçmeden devam et', 'Continue without a route', 'Vazhdo pa itinerar', 'Continuă fără traseu') : t('Rota seç', 'Choose a route', 'Zgjidh itinerarin', 'Alege traseul')}</option>
      {library.items.map((route, index) => <option key={route.id} value={route.id}>{index+1}. {routeName(route)}</option>)}
    </select>
  </label>;

  function confirm(place: JourneyPlace, onSaved: (id: string) => void) {
    if (!journey) return;
    try {
      const latest = readMapJourneys(ownerId);
      if (latest.error) throw new Error('unavailable');
      const current = latest.items.find(route => route.id === journey.id);
      if (!current || JSON.stringify(current) !== JSON.stringify(journey)) {
        setLibrary(latest);
        setRouteId('');
        setDay(1);
        setError(t('Rota değişti. Güncel rotayı kontrol edip tekrar seç.', 'Route changed. Review the updated plan and select again.', 'Itinerari ndryshoi. Kontrolloje dhe zgjidh sërish.', 'Traseul s-a schimbat. Verifică planul și selectează din nou.'));
        return;
      }
      const next = addJourneyStop(current, place, day);
      if (next === current) return;
      const saved = saveMapJourney(next, ownerId, locale);
      onSaved(saved.journey.id);
    } catch {
      setError(t('Durak eklenemedi. Rotayı ve cihaz alanını kontrol et.', 'Could not add the stop. Check the route and device storage.', 'Ndalesa nuk u shtua. Kontrollo itinerarin dhe hapësirën.', 'Oprirea nu a fost adăugată. Verifică traseul și spațiul disponibil.'));
    }
  }

  function assignment(place: JourneyPlace, onSaved: (id: string) => void) {
    const duplicate = journey?.stops.find(stop => stop.place.id === place.id);
    function dayOption(route:MapJourney, n:number) {
      const count = route.stops.filter(stop => stop.day===n).length;
      const unit = t('durak',count===1?'stop':'stops',count===1?'ndalesë':'ndalesa',count===1?'oprire':'opriri');
      return [dayName(n), dayDate(route,n), count+' '+unit].filter(Boolean).join(' · ');
    }
    return <>
      {error && <p role="alert">{error}</p>}
      {journey && (duplicate ? <p role="status">{t('Bu durak zaten rotanda.', 'Already in your itinerary.', 'Kjo ndalesë është në itinerar.', 'Oprirea este deja în traseu.')} · {dayOption(journey,duplicate.day)}</p>
        : journey.stops.length >= MAX_JOURNEY_STOPS ? <p role="status">{t('Bu rota dolu. Başka bir rota seç veya önce bir durak çıkar.', 'This route is full. Choose another route or remove a stop first.', 'Itinerari është plot. Zgjidh një tjetër ose hiq një ndalesë.', 'Traseul este plin. Alege alt traseu sau elimină o oprire.')}</p> : <>
        <label>{t('Gün', 'Day', 'Dita', 'Ziua')}<select value={day} onChange={event => setDay(Number(event.target.value))}>
          {Array.from({length:journey.dayCount}, (_, index) => <option key={index} value={index+1}>{dayOption(journey,index+1)}</option>)}
        </select></label>
        <button type="button" className="primary-wide" onClick={() => confirm(place, onSaved)}>{t('Rotaya ekle ve kaydet', 'Add to route and save', 'Shto në itinerar dhe ruaj', 'Adaugă la traseu și salvează')}</button>
      </>)}
    </>;
  }
  return { journey, routeName, choice, assignment, dayName, day };
}
