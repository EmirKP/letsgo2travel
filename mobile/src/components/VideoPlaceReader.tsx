import { useEffect, useRef, useState } from 'react';
import { isNativePlatform, plugin } from '../lib/capacitor';
import type { AppLocale } from '../lib/locale';
import { normalizeSearchText } from '../lib/searchText';
import { suggestedPlaceName } from '../lib/socialPlaceImport';
import './video-place-reader.css';

const labels = {
  tr: {
    title: 'Videodaki yer adlarını oku · Deneme',
    privacy: 'Kullanım iznin olan bir video seç. Cihazında en fazla 8 kare okunur. Video yüklenmez. Yalnızca seçtiğin adı düzenleyip arayabilirsin.',
    pick: 'Video seç', reading: 'Yer adları okunuyor…', review: 'Arama alanına eklemek için bir yer seç.',
    empty: 'Net bir yer adı okunamadı. Başka bir video deneyebilirsin.',
    limit: 'En fazla 3 dakika ve 150 MB boyutunda bir video seç.',
    error: 'Video okunamadı. Başka bir video dene.',
  },
  en: {
    title: 'Read place names from video · Beta',
    privacy: 'Choose a video you have permission to use. Up to 8 frames are read on your device. The video is never uploaded. Choose a name to edit before searching.',
    pick: 'Choose video', reading: 'Reading place names…', review: 'Choose a place to fill in the search field.',
    empty: 'No clear place name found. Try another video.',
    limit: 'Choose a video up to 3 minutes and 150 MB.',
    error: 'Could not read this video. Try another one.',
  },
  sq: {
    title: 'Lexo emrat e vendeve nga videoja · Beta',
    privacy: 'Zgjidh një video që ke leje ta përdorësh. Lexohen deri në 8 kuadro në pajisjen tënde. Videoja nuk ngarkohet. Zgjidh një emër dhe korrigjoje para kërkimit.',
    pick: 'Zgjidh video', reading: 'Po lexohen emrat…', review: 'Zgjidh një vend për të plotësuar fushën e kërkimit.',
    empty: 'Emri i vendit nuk u lexua qartë. Provo një video tjetër.',
    limit: 'Zgjidh një video deri në 3 minuta dhe 150 MB.',
    error: 'Videoja nuk u lexua. Provo një tjetër.',
  },
  ro: {
    title: 'Citește locuri dintr-un videoclip · Beta',
    privacy: 'Alege un videoclip pe care ai permisiunea să îl folosești. Sunt citite până la 8 cadre pe dispozitivul tău. Videoclipul nu este încărcat. Alege un nume și corectează-l înainte de căutare.',
    pick: 'Alege un videoclip', reading: 'Se citesc numele…', review: 'Alege un loc pentru a completa câmpul de căutare.',
    empty: 'Nu s-a putut citi clar un nume de loc. Încearcă alt videoclip.',
    limit: 'Alege un videoclip de cel mult 3 minute și 150 MB.',
    error: 'Nu s-a putut citi videoclipul. Încearcă altul.',
  },
};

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
  const active = useRef(false);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const bridge = isNativePlatform() ? plugin('TicketImport') : undefined;
  const t = labels[locale];
  useEffect(() => () => { active.current = false; }, []);
  if (!bridge?.pickVideoPlaces) return null;

  async function read() {
    if (!bridge || disabled || active.current) return;
    active.current = true;
    setNames([]);
    setPhase('reading');
    try {
      const result = await bridge.pickVideoPlaces() as { cancelled?: boolean; labels?: unknown };
      if (!active.current) return;
      if (!disclosure.current?.open) { setPhase('idle'); return; }
      const choices = result.cancelled ? [] : namesFromLabels(result.labels);
      setNames(choices);
      setPhase(result.cancelled ? 'idle' : choices.length ? 'review' : 'empty');
    } catch (error) {
      if (active.current) setPhase(!disclosure.current?.open ? 'idle' : (error as { code?: string })?.code === 'video_limit' ? 'limit' : 'error');
    } finally {
      active.current = false;
    }
  }

  return <details className="video-place-reader" ref={disclosure} onToggle={event => {
    if (!event.currentTarget.open && !active.current) { setNames([]); setPhase('idle'); }
  }}>
    <summary>{t.title}</summary>
    <p>{t.privacy}</p>
    <button type="button" disabled={disabled || phase === 'reading'} onClick={() => void read()}>{t.pick}</button>
    <p role="status">{phase === 'idle' ? '' : t[phase]}</p>
    {names.map(name => <button key={name} type="button" disabled={disabled} onClick={() => {
      onSelect(name);
      if (disclosure.current) {
        disclosure.current.open = false;
        disclosure.current.querySelector('summary')?.focus({ preventScroll: true });
      }
    }}>{name}</button>)}
  </details>;
}
