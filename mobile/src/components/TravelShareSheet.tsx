import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { createAppDateFormatter, formatAppDate } from '../lib/localeFormatting';
import { DATE_LOCALES } from '../lib/locale';
import type { JourneyPlace } from '../lib/mapJourney';
import { usePlaceRoute } from './usePlaceRoute';
import { usesOpenJourneyMap } from '../lib/journeyMapRequest';
import { readSavedPlaces, saveTravelPlace } from '../lib/savedPlaces';
import { placeChoices, placeLabels } from '../lib/socialPlaceImport';
import { LINK_LIFETIME, shareKey, type IncomingPlace } from '../lib/travelShare';
import { ImportFields } from './SocialPlaceImport';
import { JourneyMap } from './JourneyMap';
import { Sheet } from './Sheet';
import './travel-share.css';

type Props = {
  ownerId: string | null;
  title: string;
  items: IncomingPlace[];
  onClose: () => void;
  onCreate: () => void;
  onFinish: (id: string, routeId?: string, bookmarked?: boolean, keepLink?: boolean) => void;
};

export default function TravelShareSheet(props: Props) {
  const [id, setId] = useState(props.items[0].id);
  // Keep edits when moving between links, only for this open sheet and owner.
  const [drafts, setDrafts] = useState(() => new Map<string,string>());
  const item = props.items.find(entry => entry.id === id) || props.items[0];
  // A re-share after expiry uses the same URL-derived ID. Never revive the
  // old draft or an already selected place from the previous 30-day window.
  const key = shareKey(item);
  const activeKeys = useMemo(() => new Set(props.items.map(shareKey)), [props.items]);
  if (item.id !== id) setId(item.id);
  if ([...drafts.keys()].some(draft => !activeKeys.has(draft))) {
    setDrafts(new Map([...drafts].filter(([draft]) => activeKeys.has(draft))));
  }
  return <PlaceReview key={key} {...props} item={item} onSelect={setId} draft={drafts.get(key)}
    onEdit={value => setDrafts(previous => new Map(previous).set(key, value))}/>;
}

function PlaceReview({ item, items, title, ownerId, onSelect, onClose, onCreate, onFinish, draft, onEdit }: Props & {
  item: IncomingPlace;
  onSelect: (id: string) => void;
  draft?: string;
  onEdit: (value: string) => void;
}) {
  const { locale } = useI18n();
  const t = (tr:string, en:string, sq:string, ro:string) => ({tr,en,sq,ro})[locale];
  const route = usePlaceRoute(ownerId, true);
  const { journey } = route;
  const [place, setPlace] = useState<JourneyPlace | null>(null);
  const [multiple] = useState(() => placeChoices(item.caption, item.linkSuggestion || item.suggestion).length > 1);
  const [keepLink, setKeepLink] = useState(multiple);
  const [alreadySaved, setAlreadySaved] = useState(false);
  const [error, setError] = useState('');
  const [discarding, setDiscarding] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const wasDiscarding = useRef(false);
  useLayoutEffect(() => {
    // Both views replace the focused control. Keep keyboard focus inside
    // the sheet and make the non-destructive choice the default.
    if (discarding) cancelButton.current?.focus();
    else if (wasDiscarding.current) removeButton.current?.focus();
    wasDiscarding.current = discarding;
  }, [discarding]);
  const labels = useMemo(() => {
    const format = createAppDateFormatter(DATE_LOCALES[locale], { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });
    return items.map(entry => [
      entry.platform, entry.suggestion || (items.length>1 ? placeLabels(entry.caption).slice(0,2).join(', ') : ''),
      format(new Date(entry.createdAt)),
    ].filter(Boolean).join(' · '));
  },[items,locale]);
  const expires = useMemo(() => formatAppDate(new Date(item.createdAt+LINK_LIFETIME), DATE_LOCALES[locale],
    {day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}),[item.createdAt,locale]);
  const duplicate = journey?.stops.find(stop => stop.place.id === place?.id);
  const retry = t('Tekrar dene', 'Retry', 'Provo sërish', 'Încearcă din nou');
  const cancel = t('Vazgeç', 'Cancel', 'Anulo', 'Anulează');
  function bookmark() {
    if (!place) return;
    try {
      // “Done” acknowledges an existing bookmark. It must not recreate one
      // deleted elsewhere while the review was still on screen.
      const saved = alreadySaved ? readSavedPlaces(ownerId) : saveTravelPlace(place, ownerId);
      if (saved.error) throw new Error('unavailable');
      if (!saved.items.some(entry => entry.place.id === place.id)) {
        if (!alreadySaved) throw new Error('unavailable');
        setAlreadySaved(false);
        setError(t('Bu yer artık kayıtlı değil. Yeniden eklemek için kaydet.', 'This place is no longer saved. Save it again to add it back.', 'Ky vend nuk është më i ruajtur. Ruaje sërish për ta shtuar.', 'Acest loc nu mai este salvat. Salvează-l din nou pentru a-l adăuga.'));
        return;
      }
      onFinish(item.id, undefined, true, keepLink);
    } catch (cause) {
      setError(cause instanceof Error && cause.message === 'full'
        ? t('Yerlerim dolu. Bir yer kaldırıp tekrar dene. Paylaşım burada kalacak.', 'My places is full. Remove a place and retry. Your link stays here.', 'Lista e vendeve është plot. Hiq një vend dhe provo sërish. Lidhja mbetet këtu.', 'Lista de locuri este plină. Elimină un loc și încearcă din nou. Linkul rămâne aici.')
        : t('Mekân kaydedilemedi. Paylaşım burada kalacak. Listeyi ve cihaz alanını kontrol et.', 'Could not save this place. The link is still here. Check your list and device storage.', 'Vendi nuk u ruajt. Lidhja mbetet këtu. Kontrollo listën dhe hapësirën.', 'Locul nu a fost salvat. Linkul rămâne aici. Verifică lista și spațiul disponibil.'));
    }
  }
  const reviewing = !!place;
  const remove = t('Listeden kaldır', 'Remove from list', 'Hiqe nga lista', 'Elimină din listă');
  return <Sheet open size="large" title={reviewing ? t('Mekânı kontrol et', 'Review place', 'Kontrollo vendin', 'Verifică locul') : title}
    step={reviewing ? 'review' : item.id} className={reviewing ? 'share-places share-review' : 'share-places'} onClose={onClose}>
    <div hidden={reviewing}>
      <div className="share-form">
        {items.length > 1 ? <label>{t('Paylaşım', 'Shared item', 'Ndarja', 'Distribuire')}
          <select value={item.id} onChange={event => onSelect(event.target.value)}>
            {items.map((entry, index) => <option key={entry.id} value={entry.id}>{index + 1}. {labels[index]}</option>)}
          </select>
        </label> : <strong>{labels[0]}</strong>}
        {discarding ? <>
          <p>{t('Bu paylaşım cihazdan kaldırılsın mı?', 'Remove this shared item from this device?', 'Ta heq këtë ndarje nga pajisja?', 'Elimini această distribuire de pe dispozitiv?')}</p>
          <button type="button" className="primary-wide" onClick={() => onFinish(item.id)}>{remove}</button>
          <button type="button" ref={cancelButton} className="secondary-wide" onClick={() => setDiscarding(false)}>{cancel}</button>
        </> : <>
          {route.choice}
          <section className="mj-social-import">
            <ImportFields key={journey?.id || 'bookmark'} incoming={item} locale={locale} center={journey?.center} openMap={usesOpenJourneyMap()}
              draft={draft} onEdit={onEdit} localPlaces={() => readSavedPlaces(ownerId).items.map(entry => entry.place)}
              onPick={value => {
                setError('');
                setAlreadySaved(readSavedPlaces(ownerId).items.some(saved => saved.place.id === value.id));
                setPlace(value);
              }}/>
          </section>
          {!route.choice && <button type="button" className="secondary-wide" onClick={onCreate}>{t('Rota oluştur', 'Create a route', 'Krijo itinerar', 'Creează un traseu')}</button>}
          <p>{t('Bağlantının silineceği tarih', 'Link expires', 'Lidhja skadon më', 'Linkul expiră la')} · {expires}</p>
          <button type="button" className="secondary-wide" onClick={onClose}>{t('Daha sonra', 'Later', 'Më vonë', 'Mai târziu')}</button>
          <button type="button" ref={removeButton} className="share-remove" onClick={() => setDiscarding(true)}>{remove}</button>
        </>}
      </div>
    </div>
    {place && <>
      <div className="share-map">
        <JourneyMap ownerId={ownerId} center={{latitude:place.latitude,longitude:place.longitude}}
          stops={[]} selectedPlaceId={place.id} discoveredPlaces={[{id:place.id,name:place.name,category:place.category,latitude:place.latitude,longitude:place.longitude}]}
          onSelectPlace={() => {}} labels={{
            map:place.name, tilesUnavailable:t('Harita açılamadı.', 'Map unavailable.', 'Harta nuk u hap.', 'Harta nu s-a deschis.'), retryTiles:retry,
            zoomIn:t('Yakınlaştır','Zoom in','Zmadho','Mărește'), zoomOut:t('Uzaklaştır','Zoom out','Zvogëlo','Micșorează'),
            stop:(_order,_day,name)=>name, place:name=>name, cluster:count=>String(count),
          }}/>
      </div>
      <div className="share-form">
        <div><strong>{place.name}</strong><p>{place.address || [place.latitude.toFixed(5), place.longitude.toFixed(5)].join(', ')}</p></div>
        {multiple && <label className="share-keep">
          <input type="checkbox" checked={keepLink} onChange={event => setKeepLink(event.target.checked)}/>
          <span>{t('Diğer yerler için bağlantıyı sakla', 'Keep the link for other places', 'Ruaj lidhjen për vendet e tjera', 'Păstrează linkul pentru celelalte locuri')}</span>
        </label>}
        {journey ? <strong>{route.routeName(journey)}</strong> : route.choice}
        {route.assignment(place, id => onFinish(item.id, id, false, keepLink))}
        {duplicate && !keepLink && <button type="button" className="secondary-wide" onClick={() => onFinish(item.id)}>{remove}</button>}
        {error && <p role="alert">{error}</p>}
        {alreadySaved && <p role="status">{t('Bu mekân zaten kayıtlı.', 'This place is already saved.', 'Ky vend është ruajtur tashmë.', 'Acest loc este deja salvat.')}</p>}
        <button type="button" className={journey ? 'secondary-wide' : 'primary-wide'} onClick={bookmark}>
          {alreadySaved ? t('Tamam', 'Done', 'U krye', 'Gata') : t('Kaydettiklerim’e ekle', 'Save to My places', 'Ruaj te Vendet e mia', 'Salvează în Locurile mele')}
        </button>
        <button type="button" className="secondary-wide" onClick={() => { setPlace(null); setError(''); }}>{t('Geri', 'Back', 'Kthehu', 'Înapoi')}</button>
      </div>
    </>}
  </Sheet>;
}
