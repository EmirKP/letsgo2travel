import { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import { DATE_LOCALES } from '../lib/locale';
import { addJourneyStop, type JourneyPlace, type MapJourney } from '../lib/mapJourney';
import { readMapJourneys, saveMapJourney } from '../lib/mapJourneyStorage';
import { readSavedPlaces } from '../lib/savedPlaces';
import type { IncomingPlace } from '../lib/travelShare';
import { ImportFields } from './SocialPlaceImport';
import { NativeJourneyMap } from './NativeJourneyMap';
import { Sheet } from './Sheet';
import './travel-share.css';

type Props = {
  ownerId: string | null;
  title: string;
  items: IncomingPlace[];
  onClose: () => void;
  onCreate: () => void;
  onFinish: (id: string, routeId?: string) => void;
};

export default function TravelShareSheet(props: Props) {
  const [id, setId] = useState(props.items[0].id);
  const item = props.items.find(entry => entry.id === id) || props.items[0];
  return <PlaceReview key={item.id} {...props} item={item} onSelect={setId}/>;
}

function PlaceReview({ item, items, title, ownerId, onSelect, onClose, onCreate, onFinish }: Props & {
  item: IncomingPlace;
  onSelect: (id: string) => void;
}) {
  const { locale } = useI18n();
  const t = (tr:string, en:string, sq:string, ro:string) => ({tr,en,sq,ro})[locale];
  const [library, setLibrary] = useState(() => readMapJourneys(ownerId));
  const [routeId, setRouteId] = useState(library.items.length === 1 ? library.items[0].id : '');
  const [place, setPlace] = useState<JourneyPlace | null>(null);
  const [day, setDay] = useState(1);
  const [error, setError] = useState('');
  const [discarding, setDiscarding] = useState(false);
  const journey = library.items.find(route => route.id === routeId);
  const routeName = (route: MapJourney) => [route.title, route.startDate, t(route.dayCount+' gün',route.dayCount+' days',route.dayCount+' ditë',route.dayCount+' zile')].filter(Boolean).join(' · ');
  const label = (entry: IncomingPlace) => [entry.platform, entry.suggestion, formatAppDate(new Date(entry.createdAt),DATE_LOCALES[locale],{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})].filter(Boolean).join(' · ');
  const duplicate = journey?.stops.find(stop => stop.place.id === place?.id);
  const retry = t('Tekrar dene', 'Retry', 'Provo sërish', 'Încearcă din nou');
  const dayName = (n: number) => t(n+'. gün','Day '+n,'Dita '+n,'Ziua '+n);
  const cancel = t('Vazgeç', 'Cancel', 'Anulo', 'Anulează');
  function confirm() {
    if (!place || !journey || duplicate) return;
    try {
      // Work from the current stored document. Never overwrite another edit,
      // restore a tombstone, or convert a legacy route to a map itinerary.
      const latest = readMapJourneys(ownerId);
      const current = latest.items.find(route => route.id === journey.id);
      if (latest.error) throw new Error('unavailable');
      if (!current || JSON.stringify(current) !== JSON.stringify(journey)) {
        setLibrary(latest);
        setRouteId(current?.id || '');
        setDay(1);
        setPlace(null);
        setError(t('Rota değişti. Güncel rotayı kontrol edip tekrar seç.', 'Route changed. Review the updated plan and select again.', 'Itinerari ndryshoi. Kontrolloje dhe zgjidh sërish.', 'Traseul s-a schimbat. Verifică planul și selectează din nou.'));
        return;
      }
      const next = addJourneyStop(current, place, day);
      if (next === current) return;
      const saved = saveMapJourney(next, ownerId, locale);
      onFinish(item.id, saved.journey.id);
    } catch {
      setError(t('Durak kaydedilemedi. Paylaşım bekliyor. Rotayı ve cihaz alanını kontrol et.', 'Stop not saved. The link is still pending. Check the route and device storage.', 'Ndalesa nuk u ruajt. Lidhja mbetet në pritje. Kontrollo itinerarin dhe hapësirën.', 'Oprirea nu s-a salvat. Linkul a rămas în listă. Verifică traseul și spațiul disponibil.'));
    }
  }
  const reviewing = !!(place && journey);
  const remove = t('Listeden kaldır', 'Remove from list', 'Hiqe nga lista', 'Elimină din listă');
  return <Sheet open size="large" title={reviewing ? t('Durağı kontrol et', 'Review stop', 'Kontrollo ndalesën', 'Verifică oprirea') : title}
    step={reviewing ? 'review' : item.id} className={reviewing ? 'share-places share-review' : 'share-places'} onClose={onClose}>
    <div hidden={reviewing}>
      <div className="share-form">
        {items.length > 1 ? <label>{t('Paylaşım', 'Shared item', 'Ndarja', 'Distribuire')}
          <select value={item.id} onChange={event => onSelect(event.target.value)}>
            {items.map((entry, index) => <option key={entry.id} value={entry.id}>{index + 1}. {label(entry)}</option>)}
          </select>
        </label> : <strong>{label(item)}</strong>}
        {discarding ? <>
          <p>{t('Bu paylaşım cihazdan kaldırılsın mı?', 'Remove this shared item from this device?', 'Ta heq këtë ndarje nga pajisja?', 'Elimini această distribuire de pe dispozitiv?')}</p>
          <button type="button" className="primary-wide" onClick={() => onFinish(item.id)}>{remove}</button>
          <button type="button" className="secondary-wide" onClick={() => setDiscarding(false)}>{cancel}</button>
        </> : <>
          {library.error ? <button type="button" className="secondary-wide" onClick={() => setLibrary(readMapJourneys(ownerId))}>
            {t('Rotalar okunamadı', 'Routes unavailable', 'Itineraret nuk u lexuan', 'Traseele nu au putut fi citite')} · {retry}
          </button> : library.items.length === 0 ? <>
            <p>{t('Önce bir harita rotası kaydet. Paylaşımın burada bekleyecek.', 'Save a map route first. Your shared item will wait here.', 'Ruaj fillimisht një itinerar në hartë. Lidhja do të presë këtu.', 'Salvează întâi un traseu pe hartă. Linkul rămâne aici.')}</p>
            <button type="button" className="primary-wide" onClick={onCreate}>{t('Rota oluştur', 'Create a route', 'Krijo itinerar', 'Creează un traseu')}</button>
          </> : <label>{t('Kayıtlı rota', 'Saved route', 'Itinerari i ruajtur', 'Traseu salvat')}
            <select value={routeId} onChange={event => { setError(''); setRouteId(event.target.value); setDay(1); }}>
              <option value="">{t('Rota seç', 'Choose a route', 'Zgjidh itinerarin', 'Alege traseul')}</option>
              {library.items.map((route, index) => <option key={route.id} value={route.id}>{index+1}. {routeName(route)}</option>)}
            </select>
          </label>}
          {error && !reviewing && <p role="alert">{error}</p>}
          {journey && <section className="mj-social-import">
            <ImportFields key={journey.id} incoming={item} locale={locale} center={journey.center} openMap={false}
              localPlaces={() => readSavedPlaces(ownerId).items.map(entry => entry.place)}
              onPick={value => { setError(''); setPlace(value); }}/>
          </section>}
          <p>{t('Paylaşım 30 gün bu cihazda kalır.', 'Shared items stay on this device for 30 days.', 'Ndarjet ruhen në këtë pajisje për 30 ditë.', 'Distribuirile rămân pe acest dispozitiv timp de 30 de zile.')}</p>
          <button type="button" className="secondary-wide" onClick={onClose}>{t('Daha sonra', 'Later', 'Më vonë', 'Mai târziu')}</button>
          <button type="button" className="share-remove" onClick={() => setDiscarding(true)}>{remove}</button>
        </>}
      </div>
    </div>
    {place && journey && <>
      <div className="share-map">
        <NativeJourneyMap ownerId={ownerId} center={{latitude:place.latitude,longitude:place.longitude}}
          stops={[]} selectedPlaceId={place.id} discoveredPlaces={[{id:place.id,name:place.name,category:place.category,latitude:place.latitude,longitude:place.longitude}]}
          onSelectPlace={() => {}} labels={{
            map:place.name, tilesUnavailable:t('Harita açılamadı.', 'Map unavailable.', 'Harta nuk u hap.', 'Harta nu s-a deschis.'), retryTiles:retry,
            zoomIn:t('Yakınlaştır','Zoom in','Zmadho','Mărește'), zoomOut:t('Uzaklaştır','Zoom out','Zvogëlo','Micșorează'),
            stop:(_order,_day,name)=>name, place:name=>name, cluster:count=>String(count),
          }}/>
      </div>
      <div className="share-form">
        <div><strong>{place.name}</strong><p>{place.address || [place.latitude.toFixed(5), place.longitude.toFixed(5)].join(', ')}</p></div>
        <strong>{routeName(journey)}</strong>
        {duplicate ? <>
          <p role="status">{t('Bu durak zaten rotanda.', 'Already in your itinerary.', 'Kjo ndalesë është në itinerar.', 'Oprirea este deja în traseu.')} · {dayName(duplicate.day)}</p>
          <button type="button" className="secondary-wide" onClick={() => onFinish(item.id)}>{remove}</button>
        </> : <>
          <label>{t('Gün', 'Day', 'Dita', 'Ziua')}<select value={day} onChange={event => setDay(Number(event.target.value))}>
            {Array.from({length:journey.dayCount}, (_, index) => <option key={index} value={index+1}>{dayName(index+1)}</option>)}
          </select></label>
          {error && <p role="alert">{error}</p>}
          <button type="button" className="primary-wide" onClick={confirm}>{t('Rotaya ekle ve kaydet', 'Add to route and save', 'Shto në itinerar dhe ruaj', 'Adaugă la traseu și salvează')}</button>
        </>}
        <button type="button" className="secondary-wide" onClick={() => { setPlace(null); setError(''); }}>{t('Geri', 'Back', 'Kthehu', 'Înapoi')}</button>
      </div>
    </>}
  </Sheet>;
}
