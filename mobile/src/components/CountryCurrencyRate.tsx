import { useEffect, useState } from 'react';
import type { FxQuote } from '../../../lib/travel-assistant/types';
import { readMoneyPair } from '../lib/moneyPreferences';
import { storedQuote, loadQuote } from '../lib/travelAssistant';
import { formatAppDate } from '../lib/localeFormatting';
import { useI18n } from '../lib/i18n';

type Result = { quote: FxQuote | null; state: 'loading' | 'saved' | 'online' };

// Respect the user's converter choice without persisting a new preference.
export default function CountryCurrencyRate({ base, now }: { base: string; now: number }) {
  const { copy, locale, dateLocale } = useI18n();
  const label = (tr: string, en: string, sq: string, ro: string) => locale === "ro" ? ro : copy(tr, en, sq);
  const utcDay = new Date(now).toISOString().slice(0, 10);
  const [target] = useState(() => {
    const preferred = readMoneyPair()?.quote;
    return preferred && preferred !== base ? preferred : base === 'TRY' ? 'EUR' : 'TRY';
  });
  const [result, setResult] = useState<Result>(() => ({ quote: storedQuote(base, target), state: 'loading' }));
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    function refresh() {
      if (document.hidden || inFlight) return;
      inFlight = true;
      void loadQuote(base, target).then(quote => {
        if (!cancelled) setResult({ quote, state: 'online' });
      }).catch(() => {
        if (!cancelled) setResult({ quote: storedQuote(base, target), state: 'saved' });
      }).finally(() => { inFlight = false; });
    }
    // Avoid requesting abandoned countries while quickly switching the selector.
    const id = window.setTimeout(refresh, 350);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [base, target, utcDay]);

  const { quote, state } = result;
  // Keep the same seven-day freshness policy as the full converter. The day is
  // the underlying published rate, never the time it was read from the cache.
  const age = quote ? now - Date.parse(quote.date) : NaN;
  if (!quote || quote.base !== base || quote.quote !== target || !(age >= 0 && age <= 7 * 86400000)) {
    if (state === 'loading') return null;
    return <span className="country-guide-rate">{label('Güncel kur alınamadı', 'Rate unavailable', 'Kursi nuk është i disponueshëm', 'Curs indisponibil')}</span>;
  }
  const rate = new Intl.NumberFormat(locale, { maximumSignificantDigits: 5 }).format(quote.rate);
  const date = formatAppDate(new Date(quote.date + 'T12:00:00Z'), dateLocale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const cached = label('Kayıtlı', 'Saved', 'I ruajtur', 'Salvat');
  return <span className="country-guide-rate">
    <bdi>1 {base} ≈ {rate} {target}</bdi>
    <span>{state !== 'online' && cached + ' · '}<time dateTime={quote.date}>{date}</time></span>
  </span>;
}
