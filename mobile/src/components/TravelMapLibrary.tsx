import { useEffect, useId, useState } from 'react';
import type { Place } from '../../../lib/travel-assistant/types';
import {
  MAX_PERSONAL_PIN_NAME, MAX_PERSONAL_PIN_NOTE, personalPinPlace, readPersonalMapPins,
  removePersonalMapPin, restorePersonalMapPin, subscribePersonalMapPins, updatePersonalMapPin,
  type PersonalMapPin, type PersonalMapPinsState, type RemovedPersonalMapPin,
} from '../lib/personalMapPins';
import { useI18n } from '../lib/i18n';
import { Icon } from './Icon';
import { TravelSavedPlaces } from './TravelSavedPlaces';
import './travel-map-library.css';

type LibraryProps = {
  ownerId?: string | null;
  onSelectPlace: (place: Place) => void;
  onDirections: (place: Place) => void;
  onExplore: () => void;
};

export function TravelMapLibrary(props: LibraryProps) {
  return <MapLibraryForOwner key={props.ownerId || 'guest'} {...props}/>;
}

// Keep the next control in reach when a row is inserted or replaced. Do not
// steal focus from a new screen or a different action during a fast switch.
function followPin(find: () => HTMLElement | null | undefined) {
  const previous = document.activeElement;
  requestAnimationFrame(() => {
    if (document.activeElement !== previous && document.activeElement !== document.body) return;
    const target = find();
    if (!target?.isConnected || target.closest('[inert]')) return;
    target.focus({ preventScroll: true });
    const bounds = target.getBoundingClientRect();
    const top = (document.querySelector('.shared-topbar')?.getBoundingClientRect().bottom ?? 0) + 8;
    const bottom = (document.querySelector('.bottom-nav')?.getBoundingClientRect().top ?? window.innerHeight) - 8;
    if (bounds.top >= top && bounds.bottom <= bottom) return;
    target.scrollIntoView({
      block: 'center', inline: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  });
}

// A successful write normally dispatches its own change synchronously. Read
// once even if a webview cannot dispatch the event, and still observe other writes.
function pinSync(ownerId?: string | null) {
  let writing = false;
  return {
    subscribe(refresh: () => void) {
      return subscribePersonalMapPins(() => { if (!writing) refresh(); }, ownerId);
    },
    write(action: () => unknown) {
      writing = true;
      try { action(); } finally { writing = false; }
    },
  };
}

// The owner-keyed component is reset on account changes. A transient read
// failure must not unmount its editors and discard what the user typed.
function refreshPins(ownerId?: string | null) {
  const next = readPersonalMapPins(ownerId);
  return (previous: PersonalMapPinsState) => next.error ? { items: previous.items, error: next.error } : next;
}

function MapLibraryForOwner({ ownerId, onSelectPlace, onDirections, onExplore }: LibraryProps) {
  const { copy, locale } = useI18n();
  const [sync] = useState(() => pinSync(ownerId));
  const [state, setState] = useState(() => readPersonalMapPins(ownerId));
  const [visible, setVisible] = useState(3);
  const [error, setError] = useState<{ id: string; message: string; conflict: boolean } | null>(null);
  const [status, setStatus] = useState('');
  const [removed, setRemoved] = useState<RemovedPersonalMapPin | null>(null);
  useEffect(() => sync.subscribe(() => setState(refreshPins(ownerId))), [ownerId, sync]);

  function change(id: string, action: () => unknown, message: string) {
    try {
      sync.write(action); setState(refreshPins(ownerId)); setError(null); setStatus(message); return true;
    } catch (failure) {
      setStatus('');
      const conflict = failure instanceof Error && failure.message === 'changed-pin';
      setError({ id, conflict, message: conflict
        ? locale === 'ro' ? 'Modificat în altă fereastră. Versiunea salvată' : copy('Başka bir pencerede değişti. Son kayıt', 'Changed in another window. Latest version', 'Ndryshoi në një dritare tjetër. Versioni i ruajtur')
        : failure instanceof Error && failure.message === 'city-exists'
        ? locale === 'ro' ? 'Orașul este deja salvat.' : copy('Bu şehir zaten kayıtlı.', 'This city is already saved.', 'Ky qytet është ruajtur tashmë.')
        : failure instanceof Error && failure.message === 'missing'
        ? copy('Bu işaret artık bulunmuyor. Listeyi yeniden aç.', 'This pin is no longer available. Reopen the list.', 'Kjo shenjë nuk gjendet më. Hape sërish listën.')
        : copy('Değişiklik kaydedilemedi. Önceki kayıtların korunuyor; depolamayı kontrol edip tekrar dene.', 'The change could not be saved. Your previous records are preserved; check storage and retry.', 'Ndryshimi nuk u ruajt. Regjistrimet e mëparshme ruhen; kontrollo hapësirën dhe provo sërish.') });
      setState(refreshPins(ownerId)); return false;
    }
  }

  const shown = state.items.slice(0, visible);
  const rows = shown.map(item => <PersonalPinRow key={item.id} item={item}
    conflict={error?.id === item.id && error.conflict}
    error={error?.id === item.id ? error.message : ''} onClearError={() => { if (error?.id === item.id) setError(null); }}
    onSelect={() => onSelectPlace(personalPinPlace(item))} onDirections={() => onDirections(personalPinPlace(item))}
    onSave={(name, note, original = item, replace = false) => change(item.id, () => updatePersonalMapPin(item.id, {
      ...(name.trim() !== original.name ? { name } : {}),
      ...(note.trim() !== original.note ? { note } : {}),
    }, ownerId, replace ? item : original), copy('İşaret kaydedildi.', 'Pin saved.', 'Shenja u ruajt.'))}
    onDay={() => change(item.id, () => updatePersonalMapPin(item.id, { inDay: !item.inDay }, ownerId), item.inDay ? copy('Gezi işareti kaldırıldı.', 'Trip mark removed.', 'Shenja e udhëtimit u hoq.') : copy('Gezi için işaretlendi.', 'Marked for trip.', 'U shënua për udhëtim.'))}
    onRemove={panel => {
      let token: RemovedPersonalMapPin | null = null;
      if (change(item.id, () => { token = removePersonalMapPin(item.id, ownerId); }, '')) {
        setRemoved(token);
        if (panel) followPin(() => panel.querySelector('.tml-undo button'));
      } else if (panel) followPin(() => panel.querySelector('.tml-error'));
    }}/>);
  const message = error && <p tabIndex={-1} role="alert" className="tml-error">{error.message}</p>;
  if (removed) {
    rows.splice(Math.min(removed.index, rows.length), 0, <li key="undo" className="tml-undo">
      <span role="status">{copy('İşaret kaldırıldı.', 'Pin removed.', 'Shenja u hoq.')}</span>
      <button type="button" onClick={event => {
        const panel = event?.currentTarget.closest('.tml-personal');
        if (change(removed.item.id, () => restorePersonalMapPin(removed, ownerId), copy('İşaretin ve notun geri alındı.', 'Your pin and note were restored.', 'Shenja dhe shënimi yt u rikthyen.'))) {
          setRemoved(null);
          if (panel) followPin(() => panel.querySelector<HTMLElement>(`[data-pin-id="${removed.item.id}"] .tml-pin-select`));
        } else if (panel) followPin(() => panel.querySelector('.tml-error'));
      }}>{copy('Geri al', 'Undo', 'Zhbëj')}</button>
      {error?.id === removed.item.id && message}
    </li>);
  }
  return <div className="tml-library">
    <section className="tml-personal" aria-labelledby="personal-map-pins-title">
      <header><h3 id="personal-map-pins-title">{copy('Kendi işaretlerim', 'My personal pins', 'Shenjat e mia')}</h3><span>{state.items.length}</span></header>
      <p className="tml-storage-note">{ownerId
        ? copy('Bu hesaba özel · Yalnız bu cihazda', 'Private to this account · Only on this device', 'Private për këtë llogari · Vetëm në këtë pajisje')
        : copy('Kişisel işaretlerin yalnız bu cihazda saklanır.', 'Your personal pins are stored only on this device.', 'Shenjat e tua personale ruhen vetëm në këtë pajisje.')}</p>
      {state.error && !error && <p role="alert" className="tml-error">{state.error === 'corrupt'
        ? copy('İşaretler okunamadı. Mevcut kayıtların silinmedi veya değiştirilmedi.', 'Pins could not be read. Existing records were not deleted or changed.', 'Shenjat nuk u lexuan. Regjistrimet ekzistuese nuk u fshinë apo ndryshuan.')
        : copy('Cihaz depolamasına erişilemiyor. İşaretlerini görmek için uygulamayı yeniden açmayı dene.', 'Device storage is unavailable. Try reopening the app to view your pins.', 'Nuk ka qasje te ruajtja në pajisje. Provo të rihapësh aplikacionin për të parë shenjat.')}</p>}
      {error && error.id !== removed?.item.id && !shown.some(item => item.id === error.id) && message}
      <p role="status" aria-live="polite" className="tml-status sr-only">{status}</p>
      {!state.error && !state.items.length && <p className="tml-empty">{copy('Haritada istediğin noktayı işaretleyip burada saklayabilirsin.', 'Mark a point on the map to keep it here.', 'Shëno një pikë në hartë për ta ruajtur këtu.')}</p>}
      <ul className="tml-pins">{rows}</ul>
      {visible < state.items.length && <button type="button" className="tml-more" onClick={event => {
        const panel = event.currentTarget.closest('.tml-personal');
        setVisible(value => value + 5);
        followPin(() => panel?.querySelectorAll<HTMLElement>('.tml-pin-select')[visible]);
      }}>{copy('Diğer işaretler', 'More pins', 'Shenja të tjera')} · {state.items.length - visible}</button>}
    </section>
    <div className="tml-provider-library"><TravelSavedPlaces ownerId={ownerId} hideMap onSelectPlace={onSelectPlace} onDirections={onDirections} onExplore={onExplore} onExploreLabel={copy('Haritada yer ara', 'Find places on the map', 'Gjej vende në hartë')}/></div>
  </div>;
}

function PersonalPinRow({ item, error, conflict, onClearError, onSelect, onDirections, onSave, onDay, onRemove }: {
  item: PersonalMapPin; error: string; conflict: boolean; onClearError: () => void; onSelect: () => void; onDirections: () => void;
  onSave: (name: string, note: string, original?: PersonalMapPin, replace?: boolean) => boolean;
  onDay: () => boolean; onRemove: (panel?: Element | null) => void;
}) {
  const { copy, locale } = useI18n(), id = useId();
  const [editing, setEditing] = useState<PersonalMapPin | null>(null), [name, setName] = useState(item.name), [note, setNote] = useState(item.note);
  function closeEditor(form: HTMLElement) {
    const row = form.closest('.tml-pin');
    setEditing(null);
    onClearError();
    followPin(() => row?.querySelector('.tml-edit'));
  }
  function save(form: HTMLFormElement, replace = false) {
    if (!editing) return;
    if (!name.trim()) { form.querySelector('input')?.focus(); return; }
    const panel = form.closest('.tml-personal');
    if (onSave(name, note, editing, replace)) closeEditor(form);
    else followPin(() => panel?.querySelector('.tml-error'));
  }
  const alert = error && <p tabIndex={-1} role="alert" className="tml-error">{error}
    {conflict && <span className="tml-latest"><strong>{item.name}</strong>{item.note && '\n' + item.note}</span>}
  </p>;
  return <li className="tml-pin" data-pin-id={item.id}>
    <button type="button" className="tml-pin-select" onClick={onSelect}><Icon name="flag" size={19}/><span><strong>{item.name}</strong><small>{item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}</small></span><Icon name="chevron" size={16}/></button>
    {item.note && !editing && <p className="tml-pin-note">{item.note}</p>}
    {editing ? <form className="tml-pin-editor" onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      closeEditor(event.currentTarget);
    }} onSubmit={event => {
      event.preventDefault();
      if (!conflict) save(event.currentTarget);
    }}>
      <label htmlFor={`${id}-name`}>{copy('İşaretin adı', 'Pin name', 'Emri i shenjës')}</label><input id={`${id}-name`} autoFocus required pattern=".*\S.*" maxLength={MAX_PERSONAL_PIN_NAME} value={name} onChange={event => setName(event.target.value)}/>
      <label htmlFor={`${id}-note`}>{copy('Notum', 'My note', 'Shënimi im')}</label><textarea id={`${id}-note`} maxLength={MAX_PERSONAL_PIN_NOTE} rows={2} value={note} onChange={event => setNote(event.target.value)}/>
      {alert}
      <div>{conflict
        ? <button type="button" className="tml-replace" onClick={event => {
          const form = event.currentTarget.form;
          if (form?.reportValidity()) save(form, true);
        }}>{locale === 'ro' ? 'Salvează versiunea mea' : copy('Taslağımı kaydet', 'Save my draft', 'Ruaj draftin tim')}</button>
        : <button type="submit">{copy('Kaydet', 'Save', 'Ruaj')}</button>}
        <button type="button" onClick={event => closeEditor(event.currentTarget)}>{conflict
          ? locale === 'ro' ? 'Păstrează versiunea salvată' : copy('Son kaydı koru', 'Keep latest', 'Mbaj të fundit')
          : copy('Vazgeç', 'Cancel', 'Anulo')}</button>
      </div>
    </form> : <div className="tml-pin-actions">
      <button type="button" onClick={onDirections}><Icon name="route" size={15}/>{copy('Yol tarifi', 'Directions', 'Udhëzime')}</button>
      <button type="button" aria-pressed={item.inDay} onClick={event => {
        const panel = event.currentTarget.closest('.tml-personal');
        if (!onDay()) followPin(() => panel?.querySelector('.tml-error'));
      }}>{item.inDay ? copy('Gezi için işaretli', 'Marked for trip', 'Shënuar për udhëtim') : copy('Gezi için işaretle', 'Mark for trip', 'Shëno për udhëtim')}</button>
      <button type="button" className="tml-edit" onClick={() => { onClearError(); setName(item.name); setNote(item.note); setEditing(item); }}>{copy('Düzenle', 'Edit', 'Ndrysho')}</button>
      <button type="button" onClick={event => onRemove(event.currentTarget.closest('.tml-personal'))} aria-label={copy(`${item.name} işaretini kaldır`, `Remove pin ${item.name}`, `Hiq shenjën ${item.name}`)}><Icon name="trash" size={16}/></button>
    </div>}
    {!editing && alert}
  </li>;
}
