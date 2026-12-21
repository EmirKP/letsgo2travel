import type { AppLocale } from './locale';
import { SQ_REGIONS } from './locales/sq-regions';

// Some WebViews ship without Albanian Intl data and silently use the device
// language. Keep visible currency/region names and dates in the selected language.
const SQ_CURRENCIES: Record<string, string> = {
  RON: 'Leu rumun',
  TRY: 'Lira turke', EUR: 'Euroja', USD: 'Dollari amerikan', GBP: 'Sterlina britanike',
  AED: 'Dirhami i Emirateve të Bashkuara Arabe', JPY: 'Jeni japonez', CHF: 'Franga zvicerane',
  CAD: 'Dollari kanadez', AUD: 'Dollari australian', THB: 'Bata tajlandeze', GEL: 'Laria gjeorgjiane',
  BAM: 'Marka e konvertueshme e Bosnjë-Hercegovinës', RSD: 'Dinari serb', ALL: 'Leku shqiptar',
  AZN: 'Manata azerbajxhanase', PLN: 'Zllota polake', CZK: 'Koruna çeke', HUF: 'Forinta hungareze',
  SEK: 'Korona suedeze', NOK: 'Korona norvegjeze', DKK: 'Korona daneze', KRW: 'Uoni koreano-jugor',
  CNY: 'Juani kinez', INR: 'Rupia indiane', BRL: 'Reali brazilian', SAR: 'Riali saudit',
  SGD: 'Dollari i Singaporit', HKD: 'Dollari i Hong-Kongut', NZD: 'Dollari i Zelandës së Re', ZAR: 'Randi afrikano-jugor',
};
const MONTHS = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];
const SHORT_MONTHS = ['jan', 'shk', 'mar', 'pri', 'maj', 'qer', 'korr', 'gush', 'sht', 'tet', 'nën', 'dhj'];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['e diel', 'e hënë', 'e martë', 'e mërkurë', 'e enjte', 'e premte', 'e shtunë'];
const SHORT_WEEKDAYS = ['die', 'hën', 'mar', 'mër', 'enj', 'pre', 'sht'];
const EN_WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function appCurrencyName(code: string, locale: AppLocale): string {
  if (locale === 'sq') return SQ_CURRENCIES[code.toUpperCase()] || code;
  try { return new Intl.DisplayNames(locale, { type: 'currency' }).of(code) || code; } catch { return code; }
}

// A formatter contains no user data and works for every region in this language.
const regionFormatters = new Map<AppLocale, Intl.DisplayNames>();
export function appRegionName(code: string, locale: AppLocale, fallback = code): string {
  if (locale === 'sq') return SQ_REGIONS[code.toUpperCase()] || fallback;
  if (code.toUpperCase() === 'XK') return locale === 'tr' ? 'Kosova' : 'Kosovo';
  try {
    let names = regionFormatters.get(locale);
    if (!names) {
      // Missing support affects every row. Avoid throwing once per country.
      if (typeof Intl === 'undefined' || typeof Intl.DisplayNames !== 'function') return fallback;
      names = new Intl.DisplayNames(locale, { type: 'region' });
      if (locale === 'en' || locale === 'ro' || locale === 'tr') regionFormatters.set(locale, names);
    }
    return names.of(code) || fallback;
  } catch { return fallback; }
}

export function formatAppDate(date: Date, locale = 'tr-TR', options: Intl.DateTimeFormatOptions = {}): string {
  return createAppDateFormatter(locale, options)(date);
}

// Reuse the formatter within a single list, never across time zone changes.
export function createAppDateFormatter(locale: string, options: Intl.DateTimeFormatOptions): (date: Date) => string {
  const identifier = locale === 'sq' ? 'sq-AL' : locale;
  if (!/^sq(?:-|$)/i.test(identifier)) {
    const formatter = new Intl.DateTimeFormat(identifier, options);
    return date => formatter.format(date);
  }
  try {
    const formatter = new Intl.DateTimeFormat(identifier, options);
    if (Intl.DateTimeFormat.supportedLocalesOf(['sq-AL']).length && formatter.resolvedOptions().locale.toLowerCase().startsWith('sq')) {
      return date => formatter.format(date);
    }
  } catch { /* Use bundled labels on older or reduced-locale WebViews. */ }
  // en-GB preserves day/month/year order and the caller's timezone and clock
  // options. Replace only textual date parts; never shift the actual instant.
  const formatter = new Intl.DateTimeFormat('en-GB', options);
  return date => formatter.formatToParts(date).map(part => {
    if (part.type === 'month') {
      const index = EN_MONTHS.indexOf(part.value.slice(0, 3).toLowerCase());
      if (index >= 0) return options.month === 'long' || options.dateStyle === 'full' || options.dateStyle === 'long' ? MONTHS[index] : SHORT_MONTHS[index];
    }
    if (part.type === 'weekday') {
      const index = EN_WEEKDAYS.indexOf(part.value.slice(0, 3).toLowerCase());
      if (index >= 0) return options.weekday === 'long' || options.dateStyle === 'full' ? WEEKDAYS[index] : SHORT_WEEKDAYS[index];
    }
    return part.value;
  }).join('');
}

/** A calendar date is a day, not a UTC instant. Keep it stable on every device. */
export function formatCalendarDate(value: string, locale: AppLocale): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return '';
  return formatAppDate(date, locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// Display labels only; canonical IANA values and flight-time arithmetic stay intact.
const ZONE_CITY_LABELS: Record<string, Record<AppLocale, string>> = {
  'Asia/Kabul': { tr: 'Kabil', en: 'Kabul', sq: 'Kabul', ro: 'Kabul' },
  'Europe/Bucharest': { tr: 'Bükreş', en: 'Bucharest', sq: 'Bukuresht', ro: 'București' },
  'Europe/Istanbul': { tr: 'İstanbul', en: 'Istanbul', sq: 'Stamboll', ro: 'Istanbul' },
  'Europe/Tirane': { tr: 'Tiran', en: 'Tirana', sq: 'Tiranë', ro: 'Tirana' },
  'Europe/London': { tr: 'Londra', en: 'London', sq: 'Londër', ro: 'Londra' },
};

export function localTimeZoneLabel(zone: string, locale: AppLocale, city = ''): string {
  const name = ZONE_CITY_LABELS[zone]?.[locale] || city.trim() || zone.split('/').at(-1)?.replaceAll('_', ' ') || 'UTC';
  return locale === 'tr' ? `${name} yerel saati` : locale === 'sq' ? `Ora lokale · ${name}` : locale === 'ro' ? `Ora locală · ${name}` : `${name} local time`;
}
