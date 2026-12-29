import { ISO_3166 } from '../data/countries';
import { appRegionName } from './localeFormatting';
import { normalizeSearchText } from './searchText';
import type { AppLocale } from './locale';

export type DestinationCountryMatch = { alpha2: string; alpha3: string; name: string };
const languages: AppLocale[] = ['tr', 'en', 'sq', 'ro'];
function buildCountryIndex() {
  return ISO_3166.map(country => ({
    ...country,
    names: [country.name, ...languages.map(locale => appRegionName(country.alpha2, locale, country.name))].map(normalizeSearchText),
  }));
}
let countryIndex: ReturnType<typeof buildCountryIndex> | undefined;

/** Local ISO matches remain available offline in every supported language.
 * Country records have no invented city coordinates or ready-made itinerary. */
export function destinationCountryMatches(query: string, locale: AppLocale): DestinationCountryMatch[] {
  const term = normalizeSearchText(query.slice(0, 120));
  if (term.length < 2) return [];
  // Explore also imports this module on an empty screen. Defer the four
  // language lookups per country until the first searchable term.
  const index = countryIndex ??= buildCountryIndex();
  const words = term.split(' ');
  const code = term.toUpperCase();
  const byCode = (country: typeof index[number]) => country.alpha2 === code || country.alpha3 === code;
  const rank = (country: typeof index[number]) => byCode(country) ? 0 : country.names.includes(term) ? 1
    : country.names.some(name => name.startsWith(term)) ? 2 : 3;
  return index.filter(country => byCode(country) || country.names.some(name => words.every(word => name.includes(word))))
    .sort((a, b) => rank(a) - rank(b) || appRegionName(a.alpha2, locale, a.name).localeCompare(appRegionName(b.alpha2, locale, b.name), locale))
    .slice(0, 8).map(country => ({ alpha2: country.alpha2, alpha3: country.alpha3, name: appRegionName(country.alpha2, locale, country.name) }));
}

export function destinationQueryIssue(query: string) {
  const value = query.trim();
  if (value.length > 120) return 'long';
  if (/[<>]/.test(value) || [...value].some(character => character.charCodeAt(0) < 32)) return 'characters';
  return value.length < 3 ? 'short' : null;
}

export function canSearchDestinationPlaces(query: string, hasReadyResult = false) {
  return !hasReadyResult && destinationQueryIssue(query) === null;
}
