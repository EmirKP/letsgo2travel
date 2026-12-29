import { useEffect, useState } from 'react';
import type { FxQuote } from '../../../lib/travel-assistant/types';
import { readMoneyPair } from '../lib/moneyPreferences';
import { storedQuote, loadQuote } from '../lib/travelAssistant';
import { formatAppDate } from '../lib/localeFormatting';
import { useI18n } from '../lib/i18n';
import './country-currency-rate.css';

type Result = { target: string; quote: FxQuote | null; state: 'loading' | 'saved' | 'online' | 'memory' };

function targetFor(base: string) {
  const preferred = readMoneyPair()?.quote;
  return preferred && preferred !== base ? preferred : base === 'TRY' ? 'EUR' : 'TRY';
}

function initialResult(base: string, target: string): Result {
  return { target, quote: storedQuote(base, target), state: navigator.onLine === false ? 'saved' : 'loading' };
}

// Respect the user's converter choice without persisting a new preference.
export default function CountryCurrencyRate({ base, now }: { base: string; now: number }) {
  const { copy, locale, dateLocale } = useI18n();
  const label = (tr: string, en: string, sq: string, ro: string) => locale === "ro" ? ro : copy(tr, en, sq);
  const utcDay = new Date(now).toISOString().slice(0, 10);
  const [{ target, quote, state }, setResult] = useState(() => initialResult(base, targetFor(base)));
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let retryOnFailure = false;

    function syncTarget() {
      // The converter may have changed in a different tab while this guide was open.
      const next = targetFor(base);
      if (next === target) return false;
      setResult(initialResult(base, next));
      return true;
    }
    function display(next: Result) {
      if (cancelled) return;
      setResult(previous => {
        if (previous.target !== target) return previous;
        // Storage can be full. Do not regress to an older disk copy after
        // successfully showing a newer validated quote in this session.
        const current = previous.quote;
        if (current?.base === base && (!next.quote || current.date > next.quote.date ||
          (current.date === next.quote.date && current.fetchedAt > next.quote.fetchedAt))) {
          return { ...previous, state: 'memory' };
        }
        return next;
      });
    }
    function showSaved() {
      display({ target, quote: storedQuote(base, target), state: 'saved' });
    }
    function offline() {
      window.clearTimeout(id);
      retryOnFailure = false;
      showSaved();
    }
    function refresh() {
      window.clearTimeout(id);
      if (cancelled || document.hidden || syncTarget()) return;
      if (navigator.onLine === false) return offline();
      if (inFlight) {
        // Connectivity can return before the interrupted request rejects.
        retryOnFailure = true;
        return;
      }
      inFlight = true;
      retryOnFailure = false;
      void loadQuote(base, target).then(value => {
        retryOnFailure = false;
        if (cancelled) return;
        if (navigator.onLine === false) showSaved();
        else display({ target, quote: value, state: 'online' });
      }).catch(() => {
        if (!cancelled) showSaved();
      }).finally(() => {
        inFlight = false;
        if (!cancelled && retryOnFailure) refresh();
      });
    }
    // Avoid requesting abandoned countries while quickly switching the selector.
    const id = navigator.onLine === false ? undefined : window.setTimeout(refresh, 350);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', offline);
    window.addEventListener('storage', syncTarget);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', offline);
      window.removeEventListener('storage', syncTarget);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [base, target, utcDay]);

  // Keep the same seven-day freshness policy as the full converter. The day is
  // the underlying published rate, never the time it was read from the cache.
  const age = quote ? now - Date.parse(quote.date) : NaN;
  if (!quote || quote.base !== base || quote.quote !== target || !(age >= 0 && age <= 7 * 86400000)) {
    if (state === 'loading') return null;
    return <span className="country-guide-rate">{label('Güncel kur alınamadı', 'Rate unavailable', 'Kursi nuk është i disponueshëm', 'Curs indisponibil')}</span>;
  }
  const rate = new Intl.NumberFormat(locale, { maximumSignificantDigits: 5 }).format(quote.rate);
  const date = formatAppDate(new Date(quote.date + 'T12:00:00Z'), dateLocale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const cached = state === 'memory'
    ? label('Kaydedilmedi', 'Not saved', 'Nuk u ruajt', 'Nesalvat')
    : label('Kayıtlı', 'Saved', 'I ruajtur', 'Salvat');
  return <span className="country-guide-rate">
    <bdi>1 {base} ≈ <span>{rate} {target}</span></bdi>
    <span>{state !== 'online' && cached + ' · '}<time dateTime={quote.date}>{date}</time></span>
  </span>;
}
