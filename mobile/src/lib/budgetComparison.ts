import { personalBudgetDuration, personalTripBudget, type PersonalBudgetInput } from "../../../lib/country-intelligence/personal-budget.ts";

type Estimate = NonNullable<ReturnType<typeof personalTripBudget>>;
export type ManualBudget = Record<"target" | "flight" | "visa" | "transfer" | "other", string>;

export const EMPTY_MANUAL_BUDGET: ManualBudget = { target: "", flight: "", visa: "", transfer: "", other: "" };

// All manual amounts use the selected display currency. Add fixed costs once,
// outside the benchmark uncertainty range and the local contingency percentage.
function cents(input: string) {
  if (typeof input !== "string") return null;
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

export function cityBudgetFields(common: ManualBudget, changes?: Partial<Omit<ManualBudget,"target">>) {
  const values={...common};
  for (const key of ["flight","visa","transfer","other"] as const) {
    const value=changes?.[key];
    if (value !== undefined && value !== "") values[key]=value;
  }
  return values;
}

export function cityBudgetInputs(common:ManualBudget, changes: Partial<Omit<ManualBudget,"target">> | undefined, people:number) {
  return budgetComparisonInputs(cityBudgetFields(common, changes), people);
}

export function comparisonTotal(estimate: Pick<Estimate, "total" | "totalRange">, rate: number, extras: number) {
  // Round the converted city before adding already rounded manual costs.
  const total = (amount: number) => (Math.round(amount * rate * 100) + Math.round(extras * 100)) / 100;
  return { amount: total(estimate.total), low: total(estimate.totalRange.low), high: total(estimate.totalRange.high) };
}

// A traveller can adjust any stop except the final stop, which takes the
// remainder. Reserve at least one night for each subsequent city.
export function allocateNights(nights: number, ids: string[], choices: ReadonlyMap<string, number>) {
  if (!Number.isInteger(nights) || nights > 29 || ids.length < 2 || ids.length > nights ||
      new Set(ids).size !== ids.length || ids.some(id => !id)) return [];
  let left = nights;
  return ids.map((id, index) => {
    const remaining = ids.length - index;
    const max = left - remaining + 1;
    const requested = choices.get(id);
    const count = remaining === 1 ? left : requested && Number.isInteger(requested) && requested > 0
      ? Math.min(max, requested) : Math.ceil(left / remaining);
    left -= count;
    return { id, nights: count, max };
  });
}

type Stay = { id: string; nights: number; row: Parameters<typeof personalTripBudget>[0] };

// Keep the single-city engine's currency, seasonal and range assumptions.
// A move day belongs to the receiving city. Hotel nights still belong to
// the city slept in, and each new city starts its own 48-hour transit pass.
export function splitTripEstimate(stays: Stay[], preferences: PersonalBudgetInput, rate: number, extras: number) {
  const duration = personalBudgetDuration(preferences);
  if (!duration || !Number.isFinite(rate) || rate <= 0 || !Number.isFinite(extras) || extras < 0 ||
      stays.length < 2 || new Set(stays.map(s=>s.id)).size !== stays.length ||
      stays.some(s=>!s.id || !Number.isInteger(s.nights) || s.nights<1 || !(s.row.hotel>0) || !(s.row.meal>0)) ||
      stays.reduce((sum,s)=>sum+s.nights,0)!==duration.nights) return null;
  const midnight = Date.parse(preferences.startDate + "T00:00:00Z");
  const date = (offset:number) => preferences.startDate ? new Date(midnight + offset*86400000).toISOString().slice(0,10) : "";
  const legs: Array<{id:string; arrival:string; departure:string; days:number; nights:number} & ReturnType<typeof comparisonTotal>> = [];
  let offset=0;
  for (const [index, stay] of stays.entries()) {
    const days = stay.nights + Number(index === stays.length - 1);
    const arrival = date(offset);
    const departure = date(offset + stay.nights);
    // Use separate baskets to avoid counting the food, activity allowance
    // and city pass for the day of transfer in both cities.
    const lodging = personalTripBudget({ ...stay.row, meal:0, travel:0 }, {
      ...preferences, startDate:arrival, endDate:departure, days:String(stay.nights + 1),
      transport:"walk", activities:"free",
    });
    const daily = personalTripBudget({ ...stay.row, hotel:0 }, {
      ...preferences, startDate:arrival, endDate:date(offset + days - 1), days:String(days),
    });
    if (!lodging || !daily || daily.partial || lodging.partial) return null;
    const price = comparisonTotal({
      total: lodging.total + daily.total,
      totalRange: { low: lodging.totalRange.low + daily.totalRange.low, high: lodging.totalRange.high + daily.totalRange.high },
    }, rate, 0);
    if (![price.amount,price.low,price.high].every(Number.isFinite)) return null;
    legs.push({ id:stay.id, arrival, departure, days, nights:stay.nights, ...price });
    offset += stay.nights;
  }
  // Round city amounts before adding to keep the displayed breakdown exact.
  const sum = (key:"amount"|"low"|"high") => legs.reduce((cents, leg) =>
    cents + Math.round(leg[key]*100), Math.round(extras*100))/100;
  return { legs, amount:sum("amount"), low:sum("low"), high:sum("high") };
}

// Exclude partial estimates from recommendations. Otherwise a missing cost
// could incorrectly make a city look like the best fit.
export function closestCities<T extends { amount: number; partial: boolean }>(cities: T[], target: number) {
  return cities.filter(city => !city.partial && Number.isFinite(city.amount)).sort((a, b) =>
    Number(a.amount > target) - Number(b.amount > target) ||
    Math.abs(target - a.amount) - Math.abs(target - b.amount)
  ).slice(0, 3);
}
