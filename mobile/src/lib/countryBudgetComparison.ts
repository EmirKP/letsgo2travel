import { CITY_BENCHMARKS } from "../../../lib/country-intelligence/city-benchmarks.ts";
import { personalBudgetDuration, personalTripBudget, type PersonalBudgetInput } from "../../../lib/country-intelligence/personal-budget.ts";
import { comparisonTotal } from "./budgetComparison.ts";

type Climate = { temperatureC: number[]; precipitationMm: number[] };

export function climateMonth(row: Climate | undefined, month: number) {
  if (!row || !Number.isInteger(month) || month < 1 || month > 12) return null;
  const temperature = row.temperatureC[month - 1];
  const precipitation = row.precipitationMm[month - 1];
  return Number.isFinite(temperature) && Number.isFinite(precipitation) && precipitation >= 0
    ? { temperature, precipitation } : null;
}

// Compare the same trip in each researched city. The endpoints describe the
// observed coverage of our scenarios, without extrapolating a national price.
export function countryTripCosts(code: string, month: number, preferences: PersonalBudgetInput, rate: number, extras: number | null) {
  const cities = CITY_BENCHMARKS.filter(row => row.code === code);
  const duration = personalBudgetDuration(preferences);
  if (!duration || !Number.isInteger(month) || month < 1 || month > 12 || !cities.length ||
      !Number.isFinite(rate) || rate <= 0 || extras === null || !Number.isFinite(extras) || extras < 0) return { cities, prices: null };

  // The shared engine uses arrival month for automatic season and date span
  // for duration. Anchor those inputs locally without changing saved dates.
  const date = (day: number) => new Date(Date.UTC(2000, month - 1, day)).toISOString().slice(0, 10);
  const scenario = { ...preferences, startDate: date(1), endDate: date(duration.days) };
  const amounts: number[] = [];
  for (const city of cities) {
    const estimate = personalTripBudget(city, scenario);
    if (!estimate || estimate.partial) return { cities, prices: null };
    const { amount } = comparisonTotal(estimate, rate, extras);
    if (!Number.isFinite(amount)) return { cities, prices: null };
    amounts.push(amount);
  }
  return { cities, prices: { min: Math.min(...amounts), max: Math.max(...amounts) } };
}
