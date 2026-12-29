import { countries } from '../../../lib/travel-assistant/world-country-core.json';

// Spending limits don't require currency conversion. Use the offline guide's
// primary currency and offer its other local units before the common ones.
export function localBudgetCurrencies(country: string): string[] {
  const code = country.toUpperCase();
  if (!Object.hasOwn(countries, code)) return [];
  const { primaryCode, codes } = countries[code as keyof typeof countries].currency;
  return primaryCode ? [primaryCode, ...codes.filter(unit => unit !== primaryCode)] : [];
}
