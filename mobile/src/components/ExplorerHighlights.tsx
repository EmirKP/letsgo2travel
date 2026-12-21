import { lazy, Suspense, useMemo, useState } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import type { CardTotals, ExplorerCollection } from '../lib/explorerCollection';
import { useI18n } from '../lib/i18n';
import { createAppDateFormatter } from '../lib/localeFormatting';
import { CountryFlag } from './CountryFlag';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

const ExplorerShare = lazy(() => import('./ExplorerShare'));
const names = new Map(COUNTRY_LIST.map(country => [country.alpha3, country.name]));

export type ExplorerHighlightsProps = {
  collection: ExplorerCollection;
  totals: CardTotals;
  handle: string;
  level: string;
};

export function ExplorerHighlights(props: ExplorerHighlightsProps) {
  const { collection } = props;
  const { locale, copy, dateLocale, countryName } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [open, setOpen] = useState(false);
  const format = useMemo(() => createAppDateFormatter(dateLocale, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }), [dateLocale]);
  const label = t('Kaşif kartım', 'My explorer card', 'Karta ime e eksploruesit', 'Cardul meu de explorator');
  const badges = {
    manual: t('Elle eklendi', 'Added manually', 'Shtuar manualisht', 'Adăugată manual'),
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

  return <>
    {entries.length > 0 && <ul className="ec-stamps" tabIndex={0}
      aria-label={t('Pasaportumdan', 'From my passport', 'Nga pasaporta ime', 'Din pașaportul meu')}>
      {entries.map(({ name, code, source, date }, index) => <li key={code || 'city-' + index}>
        <span aria-hidden="true">{code ? <CountryFlag code={code}/> : <Icon name="compass" size={23}/>}</span>
        <span>
          <strong>{name}</strong>
          <small>{badges[source]}{date && <> · <time dateTime={date}>{format(new Date(date + 'T12:00:00Z'))}</time></>}</small>
        </span>
      </li>)}
    </ul>}
    <button className="ec-make" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Icon name="camera" size={18}/>
      {t('Hikâye kartı hazırla', 'Create story card', 'Krijo kartën e historisë', 'Creează cardul pentru poveste')}
      <Icon name="chevron" size={15}/>
    </button>
    {open && <Sheet open title={label} size="large" className="ec-share-sheet" onClose={() => setOpen(false)}>
      <Suspense fallback={<p role="status">{label}…</p>}>
        <ExplorerShare {...props}/>
      </Suspense>
    </Sheet>}
  </>;
}
