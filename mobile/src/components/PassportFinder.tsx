import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { normalizeSearchText } from '../lib/searchText';
import { CountryFlag } from './CountryFlag';
import { Icon } from './Icon';

type Match = { key: string; name: string; code: string; page: number; section: string; keywords: string };
type Props = { rows: Match[]; close: () => void; choose: (match: Match) => void };

// Keep searches local to the open picker, including any personally entered city names.
export function PassportFinder({ rows, close, choose }: Props) {
  const { locale, copy } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [query, search] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const term = normalizeSearchText(query);
  const results = term ? rows.filter(item => normalizeSearchText(item.name + ' ' + item.keywords).includes(term)) : rows;
  const title = t('Ülke veya şehir', 'Country or city', 'Shtet ose qytet', 'Țară sau oraș');
  useEffect(() => {
    field.current?.focus({preventScroll:true});
  }, []);
  return <div className="dp-finder" role="search" aria-label={title} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }}>
    <div className="dp-query">
      <Icon name="search" size={19}/>
      <input ref={field} type="search" autoComplete="off" maxLength={160} spellCheck={false}
        aria-label={title} placeholder={title} value={query}
        onChange={event => {
          search(event.target.value);
          if (list.current) list.current.scrollTop = 0;
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            list.current?.querySelector('button')?.focus();
          } else if (event.key === 'Enter' && term && results.length === 1) {
            event.preventDefault();
            choose(results[0]);
          }
        }}/>
      <button type="button" onClick={close} aria-label={t('Aramayı kapat','Close search','Mbyll kërkimin','Închide căutarea')}>
        <Icon name="close" size={18}/>
      </button>
    </div>
    <div ref={list} className="dp-find-results">
      {results.map(row => <button type="button" key={row.key} onClick={() => choose(row)}>
        {row.code ? <CountryFlag code={row.code}/> : <Icon name="compass" size={20}/>}
        <strong>{row.name}</strong><small>{row.section} · {row.page}</small>
      </button>)}
    </div>
    {results.length === 0 && <p role="status">{t('Pasaportunda eşleşme yok.', 'No matches in your passport.', 'Nuk u gjet asgjë në pasaportë.', 'Niciun rezultat în pașaport.')}</p>}
  </div>;
}
