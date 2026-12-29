import { lazy, Suspense, useMemo, useState } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import type { CardTotals, ExplorerCollection } from '../lib/explorerCollection';
import { useI18n } from '../lib/i18n';
import { createAppDateFormatter } from '../lib/localeFormatting';
import { passportSummary } from '../lib/memoryPassport';
import { CountryFlag } from './CountryFlag';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

const ExplorerShare = lazy(() => import('./ExplorerShare'));
const StoryPreview = lazy(() => import('./TravelStory').then(module => ({ default: module.StoryPreview })));
const names = new Map(COUNTRY_LIST.map(country => [country.alpha3, country.name]));

export type ExplorerHighlightsProps = {
  collection: ExplorerCollection;
  totals: CardTotals;
  handle: string;
  level: string;
};

export function ExplorerStamps({ collection }: Pick<ExplorerHighlightsProps, 'collection'>) {
  const { locale, copy, dateLocale, countryName } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const format = useMemo(() => createAppDateFormatter(dateLocale, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }), [dateLocale]);
  const badges = {
    manual: '',
    local: t('Cihazda', 'On device', 'Në pajisje', 'Pe dispozitiv'),
    server: t('Doğrulandı', 'Verified', 'Verifikuar', 'Verificat'),
    document: t('Belgeli', 'Documented', 'Me dokument', 'Documentat'),
    city: t('Şehir damgası', 'City stamp', 'Vulë qyteti', 'Ștampilă de oraș'),
  };
  const entries = useMemo(() => [
    ...collection.countries.slice(0, 8).map(row => ({
      ...row, name: countryName(row.code, names.get(row.code) || row.code),
    })),
    ...collection.cities.slice(0, 8).map(row => ({
      code: '', date: row.date, name: row.city, source: row.manual ? 'manual' as const : 'city' as const,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8), [collection, countryName]);

  if (!entries.length) return null;
  return <ul className="ec-stamps" tabIndex={0}
      aria-label={t('Pasaportumdan', 'From my passport', 'Nga pasaporta ime', 'Din pașaportul meu')}>
      {entries.map(({ name, code, source, date }, index) => <li key={code || 'city-' + index}>
        <span aria-hidden="true">{code ? <CountryFlag code={code}/> : <Icon name="compass" size={23}/>}</span>
        <span>
          <strong>{name}</strong>
          {(badges[source] || date) && <small>{badges[source]}{date && <>
            {badges[source] && ' · '}<time dateTime={date}>{format(new Date(date + 'T12:00:00Z'))}</time>
          </>}</small>}
        </span>
      </li>)}
    </ul>;
}

export function ExplorerHighlights({ storyCodes, ...card }: ExplorerHighlightsProps & { storyCodes: string[] }) {
  const { locale, copy } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [mode, setMode] = useState<'card' | 'map' | null>(null);
  // Only profile visits belong on the shared map. Private seals stay in the passport.
  const world = useMemo(() => ({ kind: 'world' as const, codes: passportSummary(storyCodes).codes }), [storyCodes]);
  const showMap = mode === 'map' && world.codes.length > 0;
  const title = t('Hikâye önizlemesi', 'Story preview', 'Parapamje e historisë', 'Previzualizare poveste');
  return <>
    <button className="ec-make" type="button" aria-haspopup="dialog" onClick={() => setMode('card')}
      aria-label={t('Hikâyemi hazırla', 'Create my story', 'Krijo historinë time', 'Creează povestea mea')}>
      <Icon name="camera" size={18}/>
      {t('Hikâye', 'Story', 'Historia', 'Poveste')}
    </button>
    {mode && <Sheet open title={title} size="large" className="ec-share-sheet" onClose={() => setMode(null)}>
      {world.codes.length > 0 && <div className="ec-story-modes" role="group"
        aria-label={t('Hikâye türü', 'Story type', 'Lloji i historisë', 'Tipul poveștii')}>
        <button type="button" aria-pressed={!showMap} onClick={() => setMode('card')}>
          {t('Kaşif Kartı', 'Explorer card', 'Karta e eksploruesit', 'Card de explorator')}
        </button>
        <button type="button" aria-pressed={showMap} onClick={() => setMode('map')}>
          {t('Gezi haritası', 'Travel map', 'Harta e udhëtimeve', 'Harta călătoriilor')}
        </button>
      </div>}
      <Suspense fallback={<p role="status">{title}…</p>}>
        {showMap ? <StoryPreview key={JSON.stringify([locale, world.codes])} source={world}/> : <ExplorerShare {...card}/>}
      </Suspense>
    </Sheet>}
  </>;
}
