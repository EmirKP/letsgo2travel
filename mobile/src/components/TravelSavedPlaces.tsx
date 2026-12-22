import { translateTuple } from "../lib/locale";
import { formatAppDate } from "../lib/localeFormatting";
import { normalizeSearchText } from "../lib/searchText";
import { lazy, Suspense, useEffect, useId, useState } from 'react';
import { CATEGORY_LABELS, NEEDS, TOURING, DISCOVERY } from '../../../lib/travel-assistant/places';
import { useI18n } from '../lib/i18n';
import { openExternal } from '../lib/native';
import { directionsUrl } from '../lib/travelAssistant';
import {
  MAX_DAY_STOPS, MAX_PLACE_NOTE, MAX_SAVED_PLACES, removeTravelPlaceWithUndo, restoreTravelPlace, moveTravelDayStop,
  readSavedPlaces, resetSavedPlaces, setTravelDayStop, subscribeSavedPlaces, updateTravelPlaceNote,
} from '../lib/savedPlaces';
import type { RemovedTravelPlace, SavedPlace, SavedPlacesState } from '../lib/savedPlaces';
import type { Place } from '../../../lib/travel-assistant/types';
import { Icon } from './Icon';
import './saved-places.css';
import './travel-assistant.css';
const TravelPointMap = lazy(() => import('./TravelPointMap').then(module => ({default:module.TravelPointMap})));
const SavedPlaceRouteSheet = lazy(() => import('./PlaceRoutePicker'));

const PAGE_SIZE = 8;
// Every read produces new records, so a note change invalidates its own key.
// Keep the displayed category searchable alongside the three bundled labels.
const searchTerms = new WeakMap<SavedPlace, { category: string; text: string }>();
function matchesPlace(item: SavedPlace, category: string, terms: string[]) {
  let entry = searchTerms.get(item);
  if (!entry || entry.category !== category) {
    const fields = [item.place.name || category, item.place.address, item.note, ...CATEGORY_LABELS[item.place.category], category];
    entry = { category, text: normalizeSearchText(fields.join(' ')) };
    searchTerms.set(item, entry);
  }
  return terms.every(word => entry.text.includes(word));
}

// React may move or remove the pressed control. Follow it after the commit,
// without stealing focus if the user has already gone somewhere else.
function followAction(find: () => HTMLElement | null | undefined) {
  const previous = document.activeElement;
  requestAnimationFrame(() => {
    if (document.activeElement !== previous && document.activeElement !== document.body) return;
    const target = find();
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true });
    // Keyboard viewport adjustments can interrupt a smooth scroll back to search.
    const instant = target.tagName === 'INPUT' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: instant ? 'instant' : 'smooth' });
  });
}

export function TravelSavedPlaces({ onExplore, onExploreLabel, ownerId, hideMap = false, onSelectPlace, onDirections }: { onExplore?: () => void; onExploreLabel?: string; ownerId?: string|null; hideMap?: boolean; onSelectPlace?: (place: Place) => void; onDirections?: (place: Place) => void }) {
  const { copy, locale } = useI18n();
  const [state, setState] = useState(() => readSavedPlaces(ownerId));
  const [view, setView] = useState<'saved' | 'day'>('saved');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [adding, setAdding] = useState<{ owner: string | null; id: string } | null>(null);
  const selected = adding && adding.owner === (ownerId || null) ? state.items.find(item => item.place.id === adding.id) : null;
  const [removed, setRemoved] = useState<{ token: RemovedTravelPlace; index: number; view: string; query: string; category: string } | null>(null);
  useEffect(() => {
    setAdding(null);
    setRemoved(null);
    setLimit(PAGE_SIZE);
    setQuery('');
    setCategory('');
    setError('');
    setStatus('');
    setConfirmReset(false);
  }, [ownerId]);
  useEffect(() => { setState(readSavedPlaces(ownerId)); return subscribeSavedPlaces(() => setState(readSavedPlaces(ownerId)), ownerId); }, [ownerId]);
  const label = (item: SavedPlace) => item.place.name || translateTuple(locale, CATEGORY_LABELS[item.place.category]);
  const term = normalizeSearchText(query);
  const terms = term.split(/[\s,]+/).filter(Boolean);
  const visible = view === 'day'
    ? state.dayIds.flatMap(id => state.items.find(item => item.place.id === id) ?? [])
    : state.items.filter(item => (!category || item.place.category === category)
      && (!term || matchesPlace(item, translateTuple(locale, CATEGORY_LABELS[item.place.category]), terms)));
  // The map still receives every match. Keep the full day order available.
  const shown = view === 'day' ? visible : visible.slice(0, limit);

  function change(action: () => SavedPlacesState, message: string): boolean {
    try {
      setState(action());
      setError('');
      setStatus(message);
      return true;
    } catch (e) {
      setStatus('');
      const code = e instanceof Error ? e.message : '';
      setError(code === 'day-full'
        ? copy(`Gezi sırana en fazla ${MAX_DAY_STOPS} durak ekleyebilirsin. Önce bir durağı çıkar.`, `Your day list holds up to ${MAX_DAY_STOPS} stops. Remove one first.`)
        : code === 'missing'
          ? copy('Bu yer artık listede bulunmuyor. Listeyi yeniden aç.', 'This place is no longer in the list. Reopen the list.')
          : copy('Değişiklik kaydedilemedi. Cihaz depolamasını kontrol et; önceki listen korunuyor.', 'Could not save the change. Check device storage; your previous list is preserved.'));
      setState(readSavedPlaces(ownerId));
      return false;
    }
  }
  async function visit(url: string) {
    if (!await openExternal(url)) setError(copy('Bağlantı açılamadı. İnternetini kontrol edip tekrar dene.', 'Could not open the link. Check your connection and try again.'));
  }
  function removePlace(id: string, index: number) {
    return change(() => {
      const { state, removed: token } = removeTravelPlaceWithUndo(id, ownerId);
      setRemoved(token && { token, index, view, query, category });
      return state;
    }, copy('Yer, notu ve gezi sırasından kaldırıldı.', 'Place, note and day position removed.', 'Vendi, shënimi dhe rendi i vizitës u hoqën.'));
  }
  function undoRemoval(button?: HTMLButtonElement) {
    if (!removed) return;
    const panel = button?.closest('.tsp-panel');
    if (change(() => restoreTravelPlace(removed.token, ownerId), copy('Yer, notun ve gezi sıran geri alındı.', 'Place, note and day position restored.', 'Vendi, shënimi dhe rendi i vizitës u rikthyen.'))) {
      setRemoved(null);
      if (panel) followAction(() => Array.from(panel.querySelectorAll<HTMLElement>('.tsp-card'))
        .find(row => row.dataset.placeId === removed.token.item.place.id)?.querySelector<HTMLElement>('button'));
    } else if (panel) {
      followAction(() => panel.querySelector('.tsp-error'));
    }
  }
  const cards = shown.map((item, index) =>
    <SavedPlaceCard key={item.place.id} item={item} name={label(item)}
      dayIndex={view === 'day' ? index : null} dayTotal={state.dayIds.length} inDay={state.dayIds.includes(item.place.id)}
      onVisit={url => void visit(url)}
      onRoute={() => setAdding({owner: ownerId || null, id: item.place.id})}
      onSelect={onSelectPlace ? () => onSelectPlace(item.place) : undefined} onDirections={onDirections ? () => onDirections(item.place) : undefined}
      onNote={note => change(() => updateTravelPlaceNote(item.place.id, note, ownerId), copy('Not kaydedildi.', 'Note saved.'))}
      onDelete={() => removePlace(item.place.id, index)}
      onDay={() => change(() => setTravelDayStop(item.place.id, !state.dayIds.includes(item.place.id), ownerId), state.dayIds.includes(item.place.id) ? copy('Gezi sırasından çıkarıldı.', 'Removed from day list.') : copy('Gezi sırasına eklendi.', 'Added to day list.'))}
      onMove={direction => change(() => moveTravelDayStop(item.place.id, direction, ownerId), copy(`${label(item)} ${index + direction + 1}. sıraya taşındı.`, `${label(item)} moved to position ${index + direction + 1}.`))}
    />);
  const undo = removed && removed.token.ownerId === (ownerId || null) && <div className="tsp-undo" role="status">
    <span><strong>{label(removed.token.item)}</strong>{copy('Son kaldırdığın yeri notu ve gezi sırasıyla geri alabilirsin.', 'Restore the last removed place with its note and day position.', 'Rikthe vendin e fundit me shënimin dhe rendin e vizitës.')}</span>
    <button type="button" onClick={event => undoRemoval(event?.currentTarget)}>{copy('Geri al','Undo','Zhbëj')}</button>
    <button type="button" onClick={() => setRemoved(null)} aria-label={copy('Geri almayı kapat','Dismiss undo','Mbyll zhbërjen')}><Icon name="close" size={17}/></button>
  </div>;
  // Leave the undo action at the removed row. If filters change, keep it
  // available above the new results, even when there are no matches.
  const undoIndex = removed && removed.view === view && removed.query === query && removed.category === category && cards.length
    ? Math.min(removed.index, cards.length) : -1;
  if (undo && undoIndex >= 0) cards.splice(undoIndex, 0, <li key="undo" role="none">{undo}</li>);
  return <section className="ta-panel tsp-panel">
    {selected && <Suspense fallback={<p role="status">{copy('Rotalar yükleniyor…','Loading routes…','Po ngarkohen itineraret…')}</p>}>
      <SavedPlaceRouteSheet key={selected.place.id} ownerId={ownerId || null} place={selected.place} onClose={() => setAdding(null)}
        onSaved={message => { setAdding(null); setError(''); setStatus(message); }}/>
    </Suspense>}
    <header className="tsp-heading">
      <span className="tsp-heading-icon" aria-hidden="true"><Icon name="bookmark" size={26}/></span>
      <div><h3>{copy('Kaydet, sırala, keşfet', 'Save, arrange, explore')}</h3><p>{copy('Beğendiğin yerler ve sana özel gezi sıran, internet olmasa da yanında.', 'Your favourite places and personal day list stay with you, even offline.')}</p></div>
    </header>
    <details className="tsp-storage-details"><summary>{copy('Kayıtlarım nasıl saklanır?', 'How are my records stored?', 'Si ruhen regjistrimet e mia?')}</summary><p className="ta-muted">{ownerId ? copy(
      'Kaydettiğin yerler, notlar ve gezi sıran bu hesabınla diğer cihazlarına eşitlenir. Sildiğin kayıtlar eşitleme sonrası diğer cihazlarından da kaldırılır. İnternet yokken değişikliklerin bu cihazda bekler. Arama ve konum geçmişi kaydedilmez.',
      'Your saved places, notes and day list sync with this account on your other devices. Deleted records are also removed from other devices after syncing. Offline changes wait on this device. Search and location history are not saved.',
      'Vendet, shënimet dhe rendi i vizitave sinkronizohen me këtë llogari në pajisjet e tua. Regjistrimet e fshira hiqen edhe nga pajisjet e tjera pas sinkronizimit. Ndryshimet pa internet presin në këtë pajisje. Historiku i kërkimit dhe vendndodhjes nuk ruhet.',
    ) : copy(
      `Yalnız Kaydet dediğin yerler ve notların bu cihazda saklanır; arama ve konum geçmişi kaydedilmez. Hesabına yüklenmez ve giriş/çıkış yaptığında kalır. Aynı cihazı kullanan kişiler görebilir. Uygulama verilerini temizlemek kayıtları siler. En fazla ${MAX_SAVED_PLACES} yer.`,
      `Only places you tap Save on and your notes are stored on this device; search and location history are not saved. They are not uploaded to your account and remain when you sign in or out. Other people using this device can see them. Clearing app data deletes them. Up to ${MAX_SAVED_PLACES} places.`,
      `Vetëm vendet ku prek Ruaj dhe shënimet e tua ruhen në këtë pajisje; historiku i kërkimit dhe vendndodhjes nuk ruhet. Nuk ngarkohen në llogarinë tënde dhe mbeten kur hyn ose del. Personat e tjerë që përdorin këtë pajisje mund t'i shohin. Pastrimi i të dhënave të aplikacionit i fshin. Deri në ${MAX_SAVED_PLACES} vende.`,
    )}</p></details>
    {ownerId && <p className="ta-muted" role="status">{state.pending ? copy('Eşitleme bekliyor · Bu cihazdaki kopyan güvende.', 'Waiting to sync · Your copy on this device is safe.', 'Në pritje të sinkronizimit · Kopja në këtë pajisje është e sigurt.') : copy('Hesabındaki kayıtlı yerler', 'Saved places in your account', 'Vendet e ruajtura në llogarinë tënde')}</p>}
    <div className="tsp-views" data-view={view} role="group" aria-label={copy('Liste görünümü', 'List view')}>
      <button type="button" aria-pressed={view === 'saved'} onClick={() => setView('saved')}><Icon name="bookmark" size={17}/>{copy('Kaydettiğim yerler', 'Saved places')}<span>{state.items.length}</span></button>
      <button type="button" aria-pressed={view === 'day'} onClick={() => setView('day')}><Icon name="route" size={17}/>{copy('Gezi sıram', 'Day list')}<span>{state.dayIds.length}</span></button>
    </div>
    {state.error && <div className="ta-warning" role="alert">
      <p>{state.error === 'corrupt'
        ? ownerId ? copy('Cihazdaki kopya okunamıyor. Yeniden yüklemek eşitlenmemiş yerel değişiklikleri kaldırır; hesabındaki kayıtlar yeniden alınır.', 'The device copy could not be read. Reloading discards unsynced local changes and fetches the records in your account.', 'Kopja në pajisje nuk lexohet. Ringarkimi heq ndryshimet lokale të pasinkronizuara dhe merr regjistrimet nga llogaria.') : copy('Kayıtlı yer listesi okunamıyor. Verilerin kendiliğinden silinmedi. Listeyi sıfırlamak bu cihazdaki kayıtlı yerleri, gezi sırasını ve notlarını siler.', 'The saved list could not be read. Your data has not been deleted automatically. Resetting removes the saved places, day list and notes on this device.')
        : copy('Cihaz depolamasına erişilemiyor. Kayıtlarını görüntülemek için uygulamayı yeniden açmayı deneyebilirsin.', 'Device storage is unavailable. Try reopening the app to view your saved places.')}</p>
      {state.error === 'corrupt' && <div className="ta-actions">
        <button type="button" onClick={() => {
          if (!confirmReset) { setConfirmReset(true); return; }
          if (change(() => resetSavedPlaces(ownerId), ownerId ? copy('Yerel kopya temizlendi. Hesabındaki kayıtlar bağlantı kurulduğunda yeniden yüklenecek.', 'The local copy was cleared. Your account records will reload when connected.', 'Kopja lokale u pastrua. Regjistrimet e llogarisë do të ringarkohen kur të ketë lidhje.') : copy('Kayıtlı yer listesi sıfırlandı.', 'Saved list reset.', 'Lista e vendeve të ruajtura u rivendos.'))) setConfirmReset(false);
        }}>{ownerId ? (confirmReset ? copy('Yerel değişiklikleri kaldır ve yükle', 'Discard local changes and reload', 'Hiq ndryshimet lokale dhe ringarko') : copy('Hesaptan yeniden yükle', 'Reload from account', 'Ringarko nga llogaria')) : confirmReset ? copy('Yerleri ve notları silerek sıfırla', 'Delete places and notes to reset') : copy('Listeyi sıfırla', 'Reset list')}</button>
        {confirmReset && <button type="button" onClick={() => setConfirmReset(false)}>{copy('Vazgeç', 'Cancel')}</button>}
      </div>}
    </div>}
    {view === 'saved' && state.items.length > 0 && <div className="tsp-filters">
      <label>{copy('Yer, adres veya not ara', 'Search places, addresses or notes', 'Kërko vende, adresa ose shënime')}<input type="search" maxLength={100} value={query} onChange={event => { setLimit(PAGE_SIZE); setQuery(event.target.value); }} placeholder={copy('Müze, kahve molası…', 'Museum, coffee break…')}/></label>
      <label>{copy('Kategori', 'Category')}<select value={category} onChange={event => { setLimit(PAGE_SIZE); setCategory(event.target.value); }}><option value="">{copy('Tüm kategoriler', 'All categories')}</option>{[...NEEDS, ...TOURING, ...DISCOVERY].map(key => <option key={key} value={key}>{translateTuple(locale, CATEGORY_LABELS[key])}</option>)}</select></label>
    </div>}
    {view === 'day' && <p className="ta-muted">{copy(
      `Kaydettiğin yerlerden ${MAX_DAY_STOPS} durağa kadar seç, oklarla ziyaret sırasını ayarla. Bu kişisel bir sıralamadır; yol süresi hesaplamaz veya rotayı eniyilemez. Sıralaman sen değiştirene kadar kalır.`,
      `Choose up to ${MAX_DAY_STOPS} saved places and arrange them with the arrows. This is your personal sequence; it does not calculate travel time or optimise a route. Your list stays until you change it.`,
    )}</p>}
    {error && <p className="ta-warning tsp-error" role="alert" tabIndex={-1}>{error}</p>}
    <p className="tsp-status" role="status" aria-live="polite">{status}</p>
    {undoIndex < 0 && undo}
    {!state.error && visible.length === 0 && <div className="tsp-empty">
      <Icon name={view === 'day' ? 'route' : 'bookmark'} size={32}/>
      <h4>{view === 'day' ? copy('İlk durağını seç', 'Choose your first stop') : state.items.length ? copy('Eşleşen yer bulunamadı', 'No matching places') : copy('Yeni yerler seni bekliyor', 'New places are waiting')}</h4>
      <p>{view === 'day'
        ? copy('Kaydettiğim yerler sekmesinde bir yerin “Gezi sırama ekle” düğmesine dokun.', 'Tap “Add to day list” on a place in Saved places.')
        : state.items.length
          ? copy('Aramayı veya kategori filtresini değiştir.', 'Try another search or category.')
          : hideMap
            ? copy('Haritada bir yeri açıp Kaydet’e dokun. Burada not ekleyip gezi sıranı oluşturabilirsin.', 'Open a place on the map and tap Save. Add notes and arrange your day here.', 'Hap një vend në hartë dhe prek Ruaj. Shto shënime dhe rendit ditën këtu.')
            : copy('Gezi ya da İhtiyaç haritasında bir noktayı açıp Kaydet’e dokun. Sonra burada not ekleyip gezi sıranı oluşturabilirsin.', 'Open a place on the Sightseeing or Essentials map and tap Save. Then add notes and arrange your day here.')}</p>
      {view === 'day' ? <button type="button" className="secondary-wide" onClick={() => setView('saved')}>{copy('Kaydettiğim yerlere git', 'Go to saved places')}</button>
        : state.items.length ? <button type="button" className="secondary-wide" onClick={event => {
          setLimit(PAGE_SIZE); setCategory(''); setQuery('');
          const search = event?.currentTarget.closest('.tsp-panel')?.querySelector<HTMLInputElement>('.tsp-filters input');
          if (search) {
            search.focus({ preventScroll: true });
            followAction(() => search);
          }
        }}>{copy('Filtreleri temizle', 'Clear filters')}</button>
          : onExplore && <button type="button" className="primary-wide" onClick={onExplore}>{onExploreLabel || copy('Gezi haritasını aç', 'Open sightseeing map')}</button>}
    </div>}
    {!hideMap && visible.some(item => item.place.id.startsWith('apple/')) && <Suspense fallback={<p role="status">{copy('Harita yükleniyor…','Loading map…','Po ngarkohet harta…')}</p>}><TravelPointMap center={visible[0].place} places={visible.map(item => item.place)} ownerId={ownerId} onSelect={place => onSelectPlace ? onSelectPlace(place) : void visit(place.sourceUrl)}/></Suspense>}
    <ol className="tsp-list" aria-label={view === 'day' ? copy('Gezi sırası', 'Day sequence') : copy('Kaydettiğim yerler', 'Saved places')}>
      {cards}
    </ol>
    {shown.length < visible.length && <button type="button" className="tsp-more secondary-wide" onClick={event => {
      const panel = event.currentTarget.closest('.tsp-panel');
      setLimit(limit + PAGE_SIZE);
      followAction(() => panel?.querySelectorAll('.tsp-card')[shown.length]?.querySelector<HTMLElement>('button'));
    }}>{copy('Daha fazla göster', 'Show more', 'Shfaq më shumë')} · {shown.length}/{visible.length}</button>}
    {state.items.length > 0 && <p className="ta-muted">{copy('Kayıtlı bilgiler son alındığı hâliyle gösterilir; çalışma saatleri ve erişim değişebilir. Gitmeden önce kaynağı kontrol et. Yol tarifi ve dış bağlantılar internet veya başka bir harita uygulaması gerektirebilir.', 'Saved information is a snapshot; hours and access may change. Check the source before visiting. Directions and external links may need internet or another maps app.')}</p>}
  </section>;
}

function SavedPlaceCard({ item, name, dayIndex, dayTotal, inDay, onVisit, onNote, onDelete, onDay, onMove, onSelect, onDirections, onRoute }: {
  onRoute: () => void;
  item: SavedPlace; name: string; dayIndex: number | null; dayTotal: number; inDay: boolean;
  onVisit: (url: string) => void; onNote: (note: string) => boolean; onDelete: () => boolean;
  onDay: () => void; onMove: (direction: -1 | 1) => boolean;
  onSelect?: () => void; onDirections?: () => void;
}) {
  const { copy, locale } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const noteId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const p = item.place;
  function move(button: HTMLButtonElement, direction: -1 | 1) {
    if (onMove(direction)) followAction(() => button.disabled ? button.parentElement : button);
  }
  function closeEditor(button: HTMLElement) {
    const row = button.closest('.tsp-card');
    setEditing(false);
    followAction(() => row?.querySelector('.tsp-text-button'));
  }
  return <li className="tsp-card" data-place-id={p.id}>
    <div className="tsp-card-heading">
      {dayIndex !== null && <span className="tsp-stop-number" aria-label={copy(`${dayIndex + 1}. durak`, `Stop ${dayIndex + 1}`)}>{dayIndex + 1}</span>}
      <div><h4>{onSelect ? <button type="button" className="tsp-select-place" onClick={onSelect}>{name}<Icon name="map" size={15}/></button> : name}</h4><p>{translateTuple(locale, CATEGORY_LABELS[p.category])}{dayIndex === null && inDay && <span className="tsp-day-tag">{copy('Gezi sırasında', 'In day list')}</span>}</p></div>
    </div>
    {p.address && p.address !== name && <p className="tsp-address"><Icon name="map" size={15}/>{p.address}</p>}
    {item.note && !editing && <p className="tsp-note">{item.note}</p>}
    {editing ? <form className="tsp-note-editor" onSubmit={event => { event.preventDefault(); if (onNote(draft)) closeEditor(event.currentTarget); }}>
      <label htmlFor={noteId}>{copy('Bu yer için notum', 'My note for this place')}</label>
      <textarea id={noteId} rows={3} value={draft} maxLength={MAX_PLACE_NOTE} onChange={event => setDraft(event.target.value)} autoFocus/>
      <small>{draft.length}/{MAX_PLACE_NOTE}</small>
      <div className="ta-actions"><button type="submit">{copy('Notu kaydet', 'Save note')}</button><button type="button" onClick={event => closeEditor(event.currentTarget)}>{copy('Vazgeç', 'Cancel')}</button></div>
    </form> : <button type="button" className="tsp-text-button" onClick={() => { setDraft(item.note); setEditing(true); }}>{item.note ? copy('Notu düzenle', 'Edit note') : copy('Not ekle', 'Add note')}</button>}
    <div className="ta-actions tsp-main-actions">
      <button type="button" aria-haspopup="dialog" onClick={onRoute}><Icon name="plus" size={16}/>{copy('Rotaya ekle', 'Add to route', 'Shto në itinerar')}</button>
      <button type="button" onClick={() => onDirections ? onDirections() : onVisit(directionsUrl(`${p.latitude},${p.longitude}`))}><Icon name="route" size={16}/>{copy('Yol tarifi', 'Directions')}</button>
      <button type="button" onClick={onDay} aria-pressed={inDay}>{inDay ? copy('Gezi sırasından çıkar', 'Remove from day list') : copy('Gezi sırama ekle', 'Add to day list')}</button>
    </div>
    {dayIndex !== null && <div className="tsp-order" role="group" tabIndex={-1} aria-label={copy(`${name} ziyaret sırası`, `${name} visit order`)}>
      <button type="button" disabled={dayIndex === 0} onClick={event => move(event.currentTarget, -1)} aria-label={copy(`${name} bir sıra yukarı`, `Move ${name} up one position`)}><span aria-hidden="true">↑</span>{copy('Yukarı', 'Up')}</button>
      <button type="button" disabled={dayIndex === dayTotal - 1} onClick={event => move(event.currentTarget, 1)} aria-label={copy(`${name} bir sıra aşağı`, `Move ${name} down one position`)}><span aria-hidden="true">↓</span>{copy('Aşağı', 'Down')}</button>
    </div>}
    <details className="tsp-details" onToggle={event => setDetailsOpen(event.currentTarget.open)}><summary>{copy('Kaynak ve kayıt bilgileri', 'Source and saved information')}</summary>
      {p.description && <p>{p.description}</p>}
      <p>{copy('Kayıttaki çalışma saatleri', 'Hours in saved record')}: {p.hours || copy('Bilinmiyor', 'Unknown')}</p>
      {detailsOpen && <>
        <p>{copy('Veri alındı', 'Data retrieved')}: <time dateTime={p.fetchedAt}>{formatAppDate(new Date(p.fetchedAt), locale, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })}</time></p>
        <p>{copy('Kaydettin', 'Saved')}: <time dateTime={item.savedAt}>{formatAppDate(new Date(item.savedAt), locale, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })}</time></p>
      </>}
      <p>{p.latitude.toFixed(5)}, {p.longitude.toFixed(5)}</p>
      <div className="ta-actions"><button type="button" onClick={() => onVisit(p.sourceUrl)}>{p.id.startsWith('apple/') ? copy('Apple Maps kaynağı', 'Apple Maps source', 'Burimi Apple Maps') : copy('OpenStreetMap kaynağı', 'OpenStreetMap source')}</button>{p.website && <button type="button" onClick={() => onVisit(p.website!)}>{copy('Kayıttaki web sitesi', 'Listed website')}</button>}</div>
      <p className="ta-muted">{p.id.startsWith('apple/') ? 'Apple Maps' : '© OpenStreetMap contributors · ODbL'}</p>
    </details>
    <button type="button" className="tsp-delete" onClick={event => {
      const panel = event.currentTarget.closest('.tsp-panel');
      if (onDelete()) followAction(() => panel?.querySelector('.tsp-undo button'));
    }} aria-label={copy(`${name} kayıtlı yerlerden kaldır`, `Remove ${name} from saved places`)}><Icon name="trash" size={16}/>{copy('Kaydı kaldır', 'Remove saved place')}</button>
  </li>;
}
