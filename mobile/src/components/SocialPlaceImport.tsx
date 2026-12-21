import { useEffect, useRef, useState } from 'react';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import type { AppLocale } from '../lib/locale';
import type { JourneyPlace } from '../lib/mapJourney';
import { normalizeSearchText } from '../lib/searchText';
import { mapPlaceForReview, placeSearchText, readSharedPlace, suggestedPlaceName } from '../lib/socialPlaceImport';
import type { IncomingPlace } from '../lib/travelShare';
import { Icon } from './Icon';
import './social-place-import.css';

const labels = {
  tr: {
    open: 'Instagram veya TikTok’tan yer ekle', share: 'Paylaşım bağlantısı ve açıklaması',
    hint: 'Gönderi açılmaz. Bağlantıyı ve varsa 📍 ile başlayan yer adını birlikte yapıştır.',
    bad: 'Tek bir Instagram gönderisi veya TikTok videosunun HTTPS bağlantısını yapıştır.',
    name: 'Mekân adı ve şehir', missing: 'Bağlantıda yer adı yok. Mekânı aşağıya yaz.',
    privacy: 'Bağlantı cihazda kalır. Aramada yalnızca kontrol ettiğin ad, rota merkezi ve dil kullanılır.',
    invalid: 'Yalnızca mekân adını ve şehri yaz. Bağlantı, kullanıcı adı ve telefon numarasını çıkar.',
    search: 'Haritada ara', saved: 'Cihazındaki eşleşmeler', searching: 'Aranıyor…',
    empty: 'Mekân bulunamadı. Şehir veya semt ekleyip tekrar ara.', error: 'Haritaya ulaşılamadı. Bağlantını kontrol edip tekrar dene.',
    review: 'Adresini kontrol etmek için bir yer seç. Plana eklemeden önce günü sen belirleyeceksin.',
  },
  en: {
    open: 'Add a place from Instagram or TikTok', share: 'Post link and caption',
    hint: 'We don’t open the post. Paste the link and include the 📍 place name if available.',
    bad: 'Paste one HTTPS link to an Instagram post or TikTok video.',
    name: 'Place name and city', missing: 'No place name in the link. Enter it below.',
    privacy: 'The link stays on your device. Search uses only the reviewed name, route center and language.',
    invalid: 'Enter just the place name and city. Remove links, usernames and phone numbers.',
    search: 'Search the map', saved: 'Matches on this device', searching: 'Searching…',
    empty: 'No places found. Add the city or neighborhood and try again.', error: 'Map unavailable. Check your connection and try again.',
    review: 'Select a place to check the address. You’ll choose a day before adding it to your plan.',
  },
  sq: {
    open: 'Shto një vend nga Instagram ose TikTok', share: 'Lidhja dhe përshkrimi i postimit',
    hint: 'Postimi nuk hapet. Ngjit lidhjen me emrin e vendit pas 📍 nëse ka.',
    bad: 'Ngjit një lidhje HTTPS të një postimi në Instagram ose videoje në TikTok.',
    name: 'Emri i vendit dhe qyteti', missing: 'Lidhja nuk ka emër vendi. Shkruaje më poshtë.',
    privacy: 'Lidhja mbetet në pajisje. Kërkimi përdor vetëm emrin e kontrolluar, qendrën e itinerarit dhe gjuhën.',
    invalid: 'Shkruaj vetëm vendin dhe qytetin. Hiq lidhjet, emrat e përdoruesve dhe numrat e telefonit.',
    search: 'Kërko në hartë', saved: 'Përputhjet në pajisje', searching: 'Po kërkohet…',
    empty: 'Nuk u gjet asnjë vend. Shto qytetin ose lagjen dhe provo përsëri.', error: 'Harta nuk hapet. Kontrollo lidhjen dhe provo përsëri.',
    review: 'Zgjidh një vend për të kontrolluar adresën. Zgjidh ditën para se ta shtosh në plan.',
  },
  ro: {
    open: 'Adaugă un loc de pe Instagram sau TikTok', share: 'Linkul și descrierea postării',
    hint: 'Postarea nu se deschide. Lipește linkul împreună cu numele locului marcat cu 📍, dacă există.',
    bad: 'Lipește un singur link HTTPS către o postare Instagram sau un videoclip TikTok.',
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
  center: Coordinates;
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

export function ImportFields({ locale, center, openMap, localPlaces, onPick, incoming }: Props & { incoming?: IncomingPlace }) {
  const t = labels[locale];
  const [known] = useState(() => localPlaces().filter(place => !openMap || !place.id.startsWith('apple/')));
  const [raw, setRaw] = useState('');
  const [name, setName] = useState(() => incoming ? incoming.suggestion || suggestedPlaceName(incoming.caption, known) : '');
  const [results, setResults] = useState<JourneyPlace[]>([]);
  const [phase, setPhase] = useState<'idle' | 'searching' | 'empty' | 'error'>('idle');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const shared = incoming || readSharedPlace(raw, known);
  const query = shared ? placeSearchText(name) : '';
  const local = query ? known.filter(place => normalizeSearchText(place.name).includes(normalizeSearchText(query))).slice(0, 4) : [];
  const remote = results.filter(place => !local.some(item => item.id === place.id));
  function resetResults() {
    request.current?.abort();
    request.current = null;
    setPhase('idle');
    setResults([]);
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
      setResults(places);
      setPhase(places.length ? 'idle' : 'empty');
    } catch {
      if (!controller.signal.aborted) setPhase('error');
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  const row = (place: JourneyPlace) => (
    <button type="button" className="mj-import-option" key={place.id} onClick={() => onPick(place)}>
      <strong>{place.name}</strong>
      <span>{place.address || [place.latitude.toFixed(4), place.longitude.toFixed(4)].join(', ')}</span>
      <small>{place.id.startsWith('apple/') ? 'Apple Maps' : '© OpenStreetMap contributors'}</small>
    </button>
  );

  return <form autoComplete="off" onSubmit={event => { event.preventDefault(); void search(); }}>
    {!incoming && <label>{t.share}
      <textarea rows={3} maxLength={4096} spellCheck={false} value={raw} onChange={event => {
        const value = event.target.value;
        resetResults();
        setRaw(value);
        setName(readSharedPlace(value, known)?.suggestion ?? '');
      }}/>
    </label>}
    {!shared ? <p role="status">{raw.trim() ? t.bad : t.hint}</p> : <>
      <p role="status">{shared.platform} · {shared.suggestion || name ? t.privacy : t.missing}</p>
      <label>{t.name}
        <input type="text" maxLength={80} value={name} spellCheck={false} enterKeyHint="search"
          aria-invalid={!!name && !query} onChange={event => { resetResults(); setName(event.target.value); }}/>
      </label>
      {name && !query && <p role="alert">{t.invalid}</p>}
      <button type="submit" className="mj-primary" disabled={!query || phase === 'searching'}>
        <Icon name="search" size={18}/>{phase === 'searching' ? t.searching : t.search}
      </button>
      {phase === 'error' && <p role="alert">{t.error}</p>}
      {phase === 'empty' && <p role="status">{t.empty}</p>}
      {(local.length > 0 || remote.length > 0) && <p role="status">{t.review}</p>}
      {local.length > 0 && <><strong>{t.saved}</strong>{local.map(row)}</>}
      {remote.map(row)}
    </>}
  </form>;
}
