import type { personalTripBudget } from "../../../lib/country-intelligence/personal-budget";

type Estimate = NonNullable<ReturnType<typeof personalTripBudget>>;
export type ManualBudget = Record<"target" | "flight" | "visa" | "transfer" | "other", string>;

export const EMPTY_MANUAL_BUDGET: ManualBudget = { target: "", flight: "", visa: "", transfer: "", other: "" };

// All manual amounts use the selected display currency. Add fixed costs once,
// outside the benchmark uncertainty range and the local contingency percentage.
function cents(input: string) {
  if (input === "") return 0;
  if (!/^\d{1,9}(?:[.,]\d{1,2})?$/.test(input)) return null;
  return Math.round(Number(input.replace(",", ".")) * 100);
}
export function budgetComparisonInputs(draft: ManualBudget, people: number) {
  const target = cents(draft.target), flight = cents(draft.flight), visa = cents(draft.visa);
  const transfer = cents(draft.transfer), other = cents(draft.other);
  if (target === null || flight === null || visa === null || transfer === null || other === null ||
      target === 0 && draft.target !== "" || !Number.isInteger(people) || people < 1 || people > 20) return null;
  return { target: target > 0 ? target / 100 : null, extras: ((flight + visa) * people + transfer + other) / 100 };
}

export function comparisonTotal(estimate: Estimate, rate: number, extras: number) {
  const total = (amount: number) => Math.round((amount * rate + extras) * 100) / 100;
  return { amount: total(estimate.total), low: total(estimate.totalRange.low), high: total(estimate.totalRange.high) };
}

// Exclude partial estimates from recommendations. Otherwise a missing cost
// could incorrectly make a city look like the best fit.
export function closestCities<T extends { amount: number; partial: boolean }>(cities: T[], target: number) {
  return cities.filter(city => !city.partial && Number.isFinite(city.amount)).sort((a, b) =>
    Number(a.amount > target) - Number(b.amount > target) ||
    Math.abs(target - a.amount) - Math.abs(target - b.amount)
  ).slice(0, 3);
}
