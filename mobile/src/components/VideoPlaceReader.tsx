import { useEffect, useRef, useState } from 'react';
import { isIOSNative, isNativePlatform, plugin } from '../lib/capacitor';
import type { AppLocale } from '../lib/locale';
import { normalizeSearchText } from '../lib/searchText';
import { suggestedPlaceName } from '../lib/socialPlaceImport';
import './video-place-reader.css';

const labels = {
  tr: {
    scan: 'Videoda yer bul · Deneme',
    scope: 'Yazı olmasa da Paris, İstanbul, Roma, Brüksel, Budapeşte, Helsinki ve Oslo’daki 8 simge için görsel eşleşme aranır.',
    match: 'Olası görsel eşleşme',
    scanning: 'Görüntüler ve yer adları inceleniyor…',
    noMatch: 'Net bir ad veya görsel eşleşme bulunamadı.',
    title: 'Videodaki yer adlarını oku · Deneme',
    privacy: 'Kullanım iznin olan bir video seç. Cihazında en fazla 8 kare okunur. Video yüklenmez. Yalnızca seçtiğin adı düzenleyip arayabilirsin.',
    pick: 'Video seç', reading: 'Yer adları okunuyor…', review: 'Arama alanına eklemek için bir yer seç.',
    empty: 'Net bir yer adı okunamadı. Başka bir video deneyebilirsin.',
    limit: 'En fazla 3 dakika ve 150 MB boyutunda bir video seç.',
    error: 'Video okunamadı. Başka bir video dene.',
  },
  en: {
    scan: 'Find places in video · Beta',
    scope: 'Even without text, we check for 8 landmarks in Paris, Istanbul, Rome, Brussels, Budapest, Helsinki and Oslo.',
    match: 'Possible visual match',
    scanning: 'Checking images and place names…',
    noMatch: 'No clear name or visual match found.',
    title: 'Read place names from video · Beta',
    privacy: 'Choose a video you have permission to use. Up to 8 frames are read on your device. The video is never uploaded. Choose a name to edit before searching.',
    pick: 'Choose video', reading: 'Reading place names…', review: 'Choose a place to fill in the search field.',
    empty: 'No clear place name found. Try another video.',
    limit: 'Choose a video up to 3 minutes and 150 MB.',
    error: 'Could not read this video. Try another one.',
  },
  sq: {
    scan: 'Gjej vende në video · Beta',
    scope: 'Edhe pa tekst, kërkojmë 8 objekte të njohura në Paris, Stamboll, Romë, Bruksel, Budapest, Helsinki dhe Oslo.',
    match: 'Përputhje e mundshme pamore',
    scanning: 'Po shqyrtohen pamjet dhe emrat e vendeve…',
    noMatch: 'Nuk u gjet emër i qartë ose përputhje pamore.',
    title: 'Lexo emrat e vendeve nga videoja · Beta',
    privacy: 'Zgjidh një video që ke leje ta përdorësh. Lexohen deri në 8 kuadro në pajisjen tënde. Videoja nuk ngarkohet. Zgjidh një emër dhe korrigjoje para kërkimit.',
    pick: 'Zgjidh video', reading: 'Po lexohen emrat…', review: 'Zgjidh një vend për të plotësuar fushën e kërkimit.',
    empty: 'Emri i vendit nuk u lexua qartë. Provo një video tjetër.',
    limit: 'Zgjidh një video deri në 3 minuta dhe 150 MB.',
    error: 'Videoja nuk u lexua. Provo një tjetër.',
  },
  ro: {
    scan: 'Găsește locuri în videoclip · Beta',
    scope: 'Chiar și fără text, căutăm 8 obiective din Paris, Istanbul, Roma, Bruxelles, Budapesta, Helsinki și Oslo.',
    match: 'Posibilă potrivire vizuală',
    scanning: 'Se verifică imaginile și numele locurilor…',
    noMatch: 'Nu am găsit un nume clar sau o potrivire vizuală.',
    title: 'Citește locuri dintr-un videoclip · Beta',
    privacy: 'Alege un videoclip pe care ai permisiunea să îl folosești. Sunt citite până la 8 cadre pe dispozitivul tău. Videoclipul nu este încărcat. Alege un nume și corectează-l înainte de căutare.',
    pick: 'Alege un videoclip', reading: 'Se citesc numele…', review: 'Alege un loc pentru a completa câmpul de căutare.',
    empty: 'Nu s-a putut citi clar un nume de loc. Încearcă alt videoclip.',
    limit: 'Alege un videoclip de cel mult 3 minute și 150 MB.',
    error: 'Nu s-a putut citi videoclipul. Încearcă altul.',
  },
};

// Only known reference IDs can become a visual suggestion. Localized search
// terms include the city to disambiguate landmarks in other countries.
const landmarks = [
  { id: 'eiffel', tr: 'Eyfel Kulesi, Paris', en: 'Eiffel Tower, Paris', sq: 'Kulla Eifel, Paris', ro: 'Turnul Eiffel, Paris' },
  { id: 'ayasofya', tr: 'Ayasofya, İstanbul', en: 'Hagia Sophia, Istanbul', sq: 'Shën Sofia, Stamboll', ro: 'Sfânta Sofia, Istanbul' },
  { id: 'colosseum', tr: 'Kolezyum, Roma', en: 'Colosseum, Rome', sq: 'Koloseu, Romë', ro: 'Colosseum, Roma' },
  { id: 'pantheon', tr: 'Pantheon, Roma', en: 'Pantheon, Rome', sq: 'Panteoni, Romë', ro: 'Panteonul, Roma' },
  { id: 'mont-des-arts', tr: 'Mont des Arts, Brüksel', en: 'Mont des Arts, Brussels', sq: 'Mont des Arts, Bruksel', ro: 'Mont des Arts, Bruxelles' },
  { id: 'fishermans-bastion', tr: 'Balıkçı Tabyası, Budapeşte', en: 'Fisherman’s Bastion, Budapest', sq: 'Bastioni i Peshkatarëve, Budapest', ro: 'Bastionul Pescarilor, Budapesta' },
  { id: 'helsinki-cathedral', tr: 'Helsinki Katedrali, Helsinki', en: 'Helsinki Cathedral, Helsinki', sq: 'Katedralja e Helsinkit, Helsinki', ro: 'Catedrala din Helsinki, Helsinki' },
  { id: 'oslo-opera-house', tr: 'Oslo Opera Binası, Oslo', en: 'Oslo Opera House, Oslo', sq: 'Opera e Oslos, Oslo', ro: 'Opera din Oslo, Oslo' },
];

function visualMatches(raw: unknown, names: string[]) {
  if (!Array.isArray(raw)) return [];
  const keys = new Set(names.map(normalizeSearchText));
  return landmarks.filter(({ id, ...translations }) =>
    raw.slice(0, landmarks.length).includes(id) && !Object.values(translations).some(label =>
      keys.has(normalizeSearchText(label)) || keys.has(normalizeSearchText(label.split(',')[0]))
    )
  );
}

// Only a selected name goes back to the search form. No OCR block or video URL.
function namesFromLabels(raw: unknown): string[] {
  const unique = new Map<string, string>();
  if (!Array.isArray(raw)) return [];
  for (const line of raw.slice(0, 32)) {
    if (typeof line !== 'string' || line.length > 100 || /[\r\n@#|;/\\]/.test(line)) continue;
    const name = suggestedPlaceName(line);
    const key = normalizeSearchText(name);
    if (name && !unique.has(key)) unique.set(key, name);
    if (unique.size === 8) break;
  }
  return [...unique.values()];
}

type Props = { locale: AppLocale; onSelect: (name: string) => void; disabled?: boolean };
export function VideoPlaceReader({ locale, onSelect, disabled }: Props) {
  const [phase, setPhase] = useState<'idle'|'reading'|'review'|'empty'|'limit'|'error'>('idle');
  const [names, setNames] = useState<string[]>([]);
  const [matches, setMatches] = useState<typeof landmarks>([]);
  const active = useRef(false);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const bridge = isNativePlatform() ? plugin('TicketImport') : undefined;
  const visual = isIOSNative();
  const t = labels[locale];
  useEffect(() => () => { active.current = false; }, []);
  if (!bridge?.pickVideoPlaces) return null;

  async function read() {
    if (!bridge || disabled || active.current) return;
    active.current = true;
    setNames([]);
    setMatches([]);
    setPhase('reading');
    try {
      const result = await bridge.pickVideoPlaces() as { cancelled?: boolean; labels?: unknown; landmarkIDs?: unknown };
      if (!active.current) return;
      if (!disclosure.current?.open) { setPhase('idle'); return; }
      const choices = result.cancelled ? [] : namesFromLabels(result.labels);
      const suggestions = visual && !result.cancelled ? visualMatches(result.landmarkIDs, choices) : [];
      setNames(choices);
      setMatches(suggestions);
      setPhase(result.cancelled ? 'idle' : choices.length || suggestions.length ? 'review' : 'empty');
    } catch (error) {
      if (active.current) setPhase(!disclosure.current?.open ? 'idle' : (error as { code?: string })?.code === 'video_limit' ? 'limit' : 'error');
    } finally {
      active.current = false;
    }
  }

  function choose(name: string) {
    onSelect(name);
    if (disclosure.current) {
      disclosure.current.open = false;
      disclosure.current.querySelector('summary')?.focus({ preventScroll: true });
    }
  }

  const feedback = phase === 'idle' ? '' : visual && phase === 'reading' ? t.scanning
    : visual && phase === 'empty' ? t.noMatch : t[phase];
  return <details className="video-place-reader" ref={disclosure} onToggle={event => {
    if (!event.currentTarget.open && !active.current) { setNames([]); setMatches([]); setPhase('idle'); }
  }}>
    <summary>{visual ? t.scan : t.title}</summary>
    <p>{t.privacy}</p>
    {visual && <p className="video-coverage">{t.scope}</p>}
    <button type="button" disabled={disabled || phase === 'reading'} onClick={() => void read()}>{t.pick}</button>
    <p role="status">{feedback}</p>
    {visual && matches.map(match => <button key={match.id} type="button" className="video-match"
      disabled={disabled} onClick={() => choose(match[locale])}>
      <small>{t.match}</small>{match[locale]}
    </button>)}
    {names.map(name => <button key={name} type="button" disabled={disabled} onClick={() => choose(name)}>{name}</button>)}
  </details>;
}
