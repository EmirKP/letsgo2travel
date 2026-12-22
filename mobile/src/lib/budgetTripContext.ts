import { CITY_BENCHMARKS } from '../../../lib/country-intelligence/city-benchmarks';
import { BUDGET_CITY_LABELS } from '../data/budgetCityLabels';
import type { BudgetCockpitIntent } from './budgetCockpitIntent';
import type { CockpitTrip } from './supabaseData';
import { normalizeSearchText } from './searchText';

/** Compare context only; a saved estimate must never be recalculated implicitly. */
export function budgetTripContext(budget: BudgetCockpitIntent, trip: Pick<CockpitTrip, 'destinationCode' | 'destinationCity' | 'startDate' | 'endDate'>) {
  const legs = budget.comparison?.legs ?? [{ id: budget.sourceBenchmarkId, city: budget.city, countryCode: budget.countryCode }];
  const tripCity = trip.destinationCity || '';
  const tripDays = Math.round((Date.parse(trip.endDate) - Date.parse(trip.startDate)) / 86400000) + 1;
  const country = Boolean(trip.destinationCode && !legs.some(leg => leg.countryCode === trip.destinationCode));
  const city = Boolean(tripCity.trim() && !legs.some(leg => {
    if (legs.length > 1 && trip.destinationCode && trip.destinationCode !== leg.countryCode) return false;
    const source = CITY_BENCHMARKS.find(row => row.id === leg.id);
    return [leg.city, ...Object.values(source?.city || {}), ...Object.values(BUDGET_CITY_LABELS[leg.id] || {})]
      .some(name => normalizeSearchText(name) === normalizeSearchText(tripCity));
  }));
  const days = Number.isFinite(tripDays) && tripDays !== budget.estimate.days;
  const dates = Boolean(budget.personalPreferences?.startDate && (budget.personalPreferences.startDate !== trip.startDate || budget.personalPreferences.endDate !== trip.endDate));
  return { country, city, days, dates, tripDays, differs: country || city || days || dates };
}
