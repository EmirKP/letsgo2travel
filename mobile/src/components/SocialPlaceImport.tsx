import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import type { AppLocale } from '../lib/locale';
import type { JourneyPlace } from '../lib/mapJourney';
import { normalizeSearchText } from '../lib/searchText';
import { mapPlaceForReview, placeChoices, placeSearchText, readSharedPlace, suggestedPlaceName } from '../lib/socialPlaceImport';
import { readSavedPlaces } from '../lib/savedPlaces';
import { usesOpenJourneyMap } from '../lib/journeyMapRequest';
import type { IncomingPlace } from '../lib/travelShare';
import { Icon } from './Icon';
import { VideoPlaceReader } from './VideoPlaceReader';
import './social-place-import.css';

const labels = {
  tr: {
    open: 'Paylaşımdan yer ekle', share: 'Paylaşım bağlantısı ve açıklaması',
    hint: 'Instagram, TikTok, Apple Maps veya Google Maps bağlantısını varsa 📍 etiketleriyle yapıştır. Bağlantı açılmaz.',
    bad: 'Instagram, TikTok, Apple Maps veya Google Maps için tek bir HTTPS bağlantısı yapıştır.',
    choose: 'Paylaşımdaki yerlerden birini seç',
    name: 'Mekân adı ve şehir', missing: 'Bağlantıda yer adı yok. Mekânı aşağıya yaz.',
    privacy: 'Bağlantı cihazda kalır. Aramada yalnızca kontrol ettiğin ad, rota merkezi ve dil kullanılır.',
    invalid: 'Yalnızca mekân adını ve şehri yaz. Bağlantı, kullanıcı adı ve telefon numarasını çıkar.',
    search: 'Haritada ara', saved: 'Cihazındaki eşleşmeler', searching: 'Aranıyor…',
    empty: 'Mekân bulunamadı. Şehir veya semt ekleyip tekrar ara.', error: 'Haritaya ulaşılamadı. Bağlantını kontrol edip tekrar dene.',
    review: 'Adresini kontrol etmek için bir yer seç. Plana eklemeden önce günü sen belirleyeceksin.',
  },
  en: {
    open: 'Add a shared place', share: 'Post link and caption',
    hint: 'Paste an Instagram, TikTok, Apple Maps or Google Maps link with any 📍 labels. The link stays unopened.',
    bad: 'Paste one HTTPS link from Instagram, TikTok, Apple Maps or Google Maps.',
    choose: 'Choose a place from the post',
    name: 'Place name and city', missing: 'No place name in the link. Enter it below.',
    privacy: 'The link stays on your device. Search uses only the reviewed name, route center and language.',
    invalid: 'Enter just the place name and city. Remove links, usernames and phone numbers.',
    search: 'Search the map', saved: 'Matches on this device', searching: 'Searching…',
    empty: 'No places found. Add the city or neighborhood and try again.', error: 'Map unavailable. Check your connection and try again.',
    review: 'Select a place to check the address. You’ll choose a day before adding it to your plan.',
  },
  sq: {
    open: 'Shto një vend të ndarë', share: 'Lidhja dhe përshkrimi i postimit',
    hint: 'Ngjit lidhjen nga Instagram, TikTok, Apple Maps ose Google Maps me etiketat 📍 nëse ka. Lidhja nuk hapet.',
    bad: 'Ngjit vetëm një lidhje HTTPS nga Instagram, TikTok, Apple Maps ose Google Maps.',
    choose: 'Zgjidh një vend nga postimi',
    name: 'Emri i vendit dhe qyteti', missing: 'Lidhja nuk ka emër vendi. Shkruaje më poshtë.',
    privacy: 'Lidhja mbetet në pajisje. Kërkimi përdor vetëm emrin e kontrolluar, qendrën e itinerarit dhe gjuhën.',
    invalid: 'Shkruaj vetëm vendin dhe qytetin. Hiq lidhjet, emrat e përdoruesve dhe numrat e telefonit.',
    search: 'Kërko në hartë', saved: 'Përputhjet në pajisje', searching: 'Po kërkohet…',
    empty: 'Nuk u gjet asnjë vend. Shto qytetin ose lagjen dhe provo përsëri.', error: 'Harta nuk hapet. Kontrollo lidhjen dhe provo përsëri.',
    review: 'Zgjidh një vend për të kontrolluar adresën. Zgjidh ditën para se ta shtosh në plan.',
  },
  ro: {
    open: 'Adaugă un loc distribuit', share: 'Linkul și descrierea postării',
    hint: 'Lipește un link Instagram, TikTok, Apple Maps sau Google Maps cu etichetele 📍, dacă există. Linkul nu se deschide.',
    bad: 'Lipește un singur link HTTPS din Instagram, TikTok, Apple Maps sau Google Maps.',
    choose: 'Alege un loc din postare',
    name: 'Numele locului și orașul', missing: 'Linkul nu include numele locului. Scrie-l mai jos.',
    privacy: 'Linkul rămâne pe dispozitiv. Căutarea folosește doar numele verificat, centrul traseului și limba.',
    invalid: 'Scrie doar locul și orașul. Elimină linkurile, numele de utilizator și numerele de telefon.',
    search: 'Caută pe hartă', saved: 'Potriviri pe dispozitiv', searching: 'Se caută…',
    empty: 'Niciun loc găsit. Adaugă orașul sau cartierul și încearcă din nou.', error: 'Harta nu este disponibilă. Verifică conexiunea și încearcă din nou.',
    review: 'Selectează locul pentru a verifica adresa. Alege o zi înainte de a-l adăuga în plan.',
  },
};

type Props = {
  locale: AppLocale;
  center?: Coordinates;
  openMap: boolean;
  localPlaces: () => JourneyPlace[];
  onPick: (place: JourneyPlace) => void;
};

export function SocialPlaceImport(props: Props) {
  const [open, setOpen] = useState(false);
  return <section className="mj-social-import">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="plus" size={17}/>{labels[props.locale].open}
    </button>
    {open && <ImportFields {...props}/>}
  </section>;
}

export function SocialMapLookup({ locale, center, name, onPick, ownerId }: Pick<Props, 'locale' | 'center' | 'onPick'> & {
  name: string;
  ownerId?: string | null;
}) {
  return <section className="mj-social-import">
    <ImportFields locale={locale} center={center} openMap={usesOpenJourneyMap()} onPick={onPick} socialName={name}
      localPlaces={() => readSavedPlaces(ownerId).items.map(entry => entry.place)}/>
  </section>;
}

export function ImportFields({ locale, center, openMap, localPlaces, onPick, incoming, draft, onEdit, socialName }: Props & {
  incoming?: IncomingPlace;
  draft?: string;
  onEdit?: (value: string) => void;
  socialName?: string;
}) {
  const t = labels[locale];
  const social = socialName !== undefined;
  const [snapshot] = useState(localPlaces);
  const known = useMemo(() => snapshot.filter(place => !openMap || !place.id.startsWith('apple/')), [snapshot, openMap]);
  const [raw, setRaw] = useState('');
  const [videoName, setVideoName] = useState<string | null>(null);
  const [videoSelected, setVideoSelected] = useState(false);
  const [localName, setName] = useState(() => social ? placeSearchText(socialName) :
    incoming ? incoming.suggestion || suggestedPlaceName(incoming.caption, known) : '');
  const name = videoSelected ? videoName ?? '' : draft ?? localName;
  const [results, setResults] = useState<JourneyPlace[]>([]);
  const [phase, setPhase] = useState<'idle' | 'searching' | 'empty' | 'error'>('idle');
  const request = useRef<AbortController | null>(null);
  // Keep the user's text but never show matches from another provider or centre.
  useLayoutEffect(() => {
    setPhase('idle');
    setResults(previous => previous.length ? [] : previous);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [openMap, locale, center?.latitude, center?.longitude]);

  const shared = videoSelected || social ? { platform: videoSelected ? 'Video' : '', suggestion: name } : incoming || readSharedPlace(raw, known);
  const query = shared ? placeSearchText(name) : '';
  const candidates = shared && !videoSelected && !social
    ? placeChoices(incoming?.caption ?? raw, incoming?.linkSuggestion || shared.suggestion) : [];
  const canChoose = candidates.length > 0;
  const terms = normalizeSearchText(query).split(/[\s,]+/).filter(Boolean);
  const local = terms.length ? known.filter(place => {
    const text = normalizeSearchText([place.name, place.address].join(' '));
    return terms.every(term => text.includes(term));
  }).slice(0, 4) : [];
  const remote = results.filter(place => !local.some(item => item.id === place.id));
  function resetResults() {
    request.current?.abort();
    request.current = null;
    setPhase('idle');
    setResults([]);
  }
  function editName(value: string) {
    resetResults();
    if (videoSelected) setVideoName(value);
    else if (onEdit) onEdit(value);
    else setName(value);
  }
  async function search() {
    if (!query || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setResults([]);
    setPhase('searching');
    try {
      const { searchMapAreas } = await import('../lib/travelMapClient');
      if (controller.signal.aborted) return;
      const matches = await searchMapAreas(query, center, locale, controller.signal, openMap);
      if (controller.signal.aborted) return;
      const fetchedAt = new Date().toISOString();
      const places = matches.flatMap(result => mapPlaceForReview(result, fetchedAt) ?? []);
      setResults(places.filter((place, index) => places.findIndex(row => row.id === place.id) === index));
      setPhase(places.length ? 'idle' : 'empty');
    } catch {
      if (!controller.signal.aborted) setPhase('error');
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  const row = (place: JourneyPlace) => (
    <button type="button" className="mj-import-option" key={place.id} onClick={() => {
      // A local result can be chosen while the network is still pending.
      // Keep already displayed results for Back, discard late responses.
      if (request.current) resetResults();
      onPick(place);
    }}>
      <strong>{place.name}</strong>
      <span>{place.address || [place.latitude.toFixed(4), place.longitude.toFixed(4)].join(', ')}</span>
      <small>{place.id.startsWith('apple/') ? 'Apple Maps' : '© OpenStreetMap contributors'}</small>
    </button>
  );

  return <form autoComplete="off" onSubmit={event => { event.preventDefault(); void search(); }}>
    {!incoming && !social && !videoSelected && <label>{t.share}
      <textarea rows={3} maxLength={4096} spellCheck={false} value={raw} onChange={event => {
        const value = event.target.value;
        resetResults();
        setRaw(value);
        setName(readSharedPlace(value, known)?.suggestion ?? '');
      }}/>
    </label>}
    {!incoming && !social && <VideoPlaceReader locale={locale} disabled={phase === 'searching'} onSelect={value => {
      resetResults();
      setVideoName(value);
      setVideoSelected(true);
    }}/>}
    {(videoSelected || videoName) && <button type="button" className="secondary-wide" onClick={() => {
      resetResults();
      setVideoSelected(!videoSelected);
    }}>{videoSelected ? t.share : ['Video', placeSearchText(videoName || '')].filter(Boolean).join(' · ')}</button>}
    {!shared ? <p role="status">{raw.trim() ? t.bad : t.hint}</p> : <>
      <p role="status">{!incoming && shared.platform && shared.platform+' · '}{videoSelected || social ? {
        tr:'Seçtiğin adı kontrol et. Aramaya yalnızca ad, rota merkezi ve dil gönderilir.',
        en:'Check the selected name. Search uses only the name, route center and language.',
        sq:'Kontrollo emrin. Kërkimi përdor vetëm emrin, qendrën e itinerarit dhe gjuhën.',
        ro:'Verifică numele ales. Căutarea folosește doar numele, centrul traseului și limba.',
      }[locale] : shared.suggestion || name || canChoose ? center ? t.privacy : {
        tr:'Bağlantı cihazda kalır. Yalnızca kontrol ettiğin ad ve dil ile arama yapılır.',
        en:'The link stays on your device. Only the reviewed name and language are used for search.',
        sq:'Lidhja mbetet në pajisje. Kërkohet vetëm me emrin e kontrolluar dhe gjuhën.',
        ro:'Linkul rămâne pe dispozitiv. Se caută doar după numele verificat și limbă.',
      }[locale] : t.missing}</p>
      {canChoose && <fieldset className="mj-import-labels">
        <legend>{t.choose}</legend>
        {candidates.map(label => <button type="button" key={label} aria-pressed={name === label}
          onClick={() => editName(label)}>{label}</button>)}
      </fieldset>}
      <label>{t.name}
        <input type="text" maxLength={80} value={name} spellCheck={false} enterKeyHint="search"
          aria-invalid={!!name && !query} onChange={event => editName(event.target.value)}/>
      </label>
      {name && !query && <p role="alert">{t.invalid}</p>}
      <button type="submit" className="mj-primary" disabled={!query || phase === 'searching'}>
        <Icon name="search" size={18}/>{phase === 'searching' ? t.searching : t.search}
      </button>
      {phase === 'error' && <p role="alert">{t.error}</p>}
      {phase === 'empty' && !local.length && <p role="status">{t.empty}</p>}
      {(local.length > 0 || remote.length > 0) && <p role="status">{center ? t.review : {
        tr:'Kaydetmeden önce adresi kontrol etmek için bir yer seç.',
        en:'Select a place to check the address before saving.',
        sq:'Zgjidh një vend për të kontrolluar adresën para ruajtjes.',
        ro:'Alege un loc pentru a verifica adresa înainte de salvare.',
      }[locale]}</p>}
      {local.length > 0 && <><strong>{t.saved}</strong>{local.map(row)}</>}
      {remote.map(row)}
    </>}
  </form>;
}
