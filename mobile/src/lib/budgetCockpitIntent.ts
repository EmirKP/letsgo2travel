import { CITY_BENCHMARKS, CITY_PRICE_MONTH, CITY_PRICE_SOURCE, type CityBenchmark } from "../../../lib/country-intelligence/city-benchmarks";
import { BUDGET_CURRENCIES, tripBudget, usableBudgetRate, type BudgetCurrency } from "../../../lib/country-intelligence/trip-budget";
import { personalTripBudget, type PersonalBudgetInput } from "../../../lib/country-intelligence/personal-budget";
import { budgetComparisonInputs, comparisonTotal, splitTripEstimate, type ManualBudget } from "./budgetComparison";

type Prices = Pick<CityBenchmark, "hotel" | "meal" | "travel">;
type SavedStay = { id: string; city: string; countryCode: string; nights: number; row: Prices };
export type BudgetSelection = { row: CityBenchmark; label: string; nights: number };
type SavedComparison = {
  version: 1;
  currency: BudgetCurrency;
  manual: ManualBudget;
  extras: number;
  legs: (SavedStay & { days: number; arrival: string; departure: string; amount: number })[];
  amount: number; low: number; high: number;
};

export type BudgetCockpitIntent = {
  kind: "city-budget";
  ownerId: string | null;
  sourceBenchmarkId: string;
  city: string;
  countryCode: string;
  createdAt: string;
  sourceMonth: string;
  sourceUrl: string;
  sourceCurrency: "GBP";
  sourcePrices: Prices;
  estimate: NonNullable<ReturnType<typeof tripBudget>> | NonNullable<ReturnType<typeof personalTripBudget>>;
  displayCurrency: BudgetCurrency;
  displayTotal: number | null;
  exchangeRate: { rate: number; date: string; provider: "Frankfurter" } | null;
  model: "hotel-dinner-transit-v1" | "personal-budget-v1";
  personalPreferences?: PersonalBudgetInput;
  // Keep the original first-city fields readable for existing clients.
  // When present, comparison is the complete quote in the display currency.
  comparison?: SavedComparison;
};

// JSONB reorders object properties. Array order, including the sequence of cities, matters.
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) =>
    Object.hasOwn(b, key) && sameData(value, (b as Record<string, unknown>)[key]));
}

export function savedBudgetMatches(requested: BudgetCockpitIntent, returned: BudgetCockpitIntent | null) {
  return !!returned && sameData(requested, returned);
}

function priceComparison(base: BudgetCockpitIntent, stays: SavedStay[], manual: ManualBudget): SavedComparison | null {
  const prefs = base.personalPreferences;
  const fx = base.exchangeRate;
  const rate = usableBudgetRate(fx && { ...fx, base: "GBP", quote: base.displayCurrency }, base.displayCurrency, Date.parse(base.createdAt));
  if (!prefs || !rate || base.model !== "personal-budget-v1" || !Array.isArray(stays) || !stays.length ||
      stays.length > 29 || !manual || Object.keys(manual).length !== 5) return null;
  const fields = budgetComparisonInputs(manual, base.estimate.people);
  if (!fields) return null;
  const clean: SavedStay[] = [];
  for (const stay of stays) {
    if (!stay || typeof stay.id !== "string" || !/^[A-Z]{2}-[a-z0-9-]{1,80}$/.test(stay.id) ||
        stay.countryCode !== stay.id.slice(0, 2) || typeof stay.city !== "string" || !stay.city.trim() || stay.city.length > 80 ||
        !stay.row || ![stay.row.hotel, stay.row.meal, stay.row.travel].every(value => Number.isFinite(value) && value >= 0)) return null;
    const { id, city, countryCode, nights, row: { hotel, meal, travel } } = stay;
    const row = { hotel, meal, travel };
    // New price tables must not retroactively alter a recorded estimate.
    if (base.sourceMonth === CITY_PRICE_MONTH) {
      const known = CITY_BENCHMARKS.find(c => c.id === id);
      if (!known || known.code !== countryCode || known.hotel !== hotel || known.meal !== meal || known.travel !== travel) return null;
    }
    clean.push({ id, city, countryCode, nights, row });
  }
  const first = clean[0];
  if (first.id !== base.sourceBenchmarkId || first.city !== base.city || first.countryCode !== base.countryCode ||
      !sameData(first.row, base.sourcePrices)) return null;
  const common = { version: 1 as const, currency: base.displayCurrency, manual: { ...manual }, extras: fields.extras };
  if (clean.length === 1) {
    const estimate = base.estimate;
    if (!("totalRange" in estimate) || estimate.partial || first.nights !== estimate.nights) return null;
    const { amount } = comparisonTotal(estimate, rate, 0);
    return { ...common, ...comparisonTotal(estimate, rate, fields.extras),
      legs: [{ ...first, amount, days: estimate.days, arrival: prefs.startDate, departure: prefs.endDate }] };
  }
  const split = splitTripEstimate(clean, prefs, rate, fields.extras);
  if (!split) return null;
  const legs = split.legs.map(({ days, arrival, departure, amount }, i) => ({ ...clean[i], days, arrival, departure, amount }));
  return { ...common, amount: split.amount, low: split.low, high: split.high, legs };
}

export function createComparisonBudgetIntent(stays: BudgetSelection[], manual: ManualBudget, preferences: PersonalBudgetInput,
  currency: BudgetCurrency, quote: Parameters<typeof createPersonalBudgetCockpitIntent>[3], ownerId: string | null, now = Date.now()) {
  if (!stays.length) return null;
  const base = createPersonalBudgetCockpitIntent(stays[0].row, preferences, currency, quote, ownerId, stays[0].label, now);
  if (!base || base.displayTotal === null) return null;
  const comparison = priceComparison(base, stays.map(({ row, label, nights }) => ({
    id: row.id, countryCode: row.code, city: label, nights, row,
  })), manual);
  if (!comparison) return null;
  const result = { ...base, comparison };
  return validateBudgetCockpitIntent(result) ? result : null;
}

export function validateBudgetCockpitIntent(value: unknown): value is BudgetCockpitIntent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as BudgetCockpitIntent;
  let sourceTrusted = false;
  try {
    const source = new URL(item.sourceUrl);
    sourceTrusted = source.protocol === "https:" && source.hostname === "www.postoffice.co.uk" && source.pathname.startsWith("/dam") && source.pathname.endsWith(".pdf");
  } catch { /* Invalid source cannot be attached. */ }
  if (item.kind !== "city-budget" || !(item.ownerId === null || typeof item.ownerId === "string" && item.ownerId.length > 0 && item.ownerId.length <= 80)
    || typeof item.sourceBenchmarkId !== "string" || item.sourceBenchmarkId.length > 100 || !item.sourceBenchmarkId
    || typeof item.city !== "string" || !item.city || item.city.length > 240 || !/^[A-Z]{2}$/.test(item.countryCode)
    || typeof item.createdAt !== "string" || item.createdAt.length > 40 || !Number.isFinite(Date.parse(item.createdAt))
    || typeof item.sourceMonth !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(item.sourceMonth) || typeof item.sourceUrl !== "string" || item.sourceUrl.length > 2000 || !sourceTrusted
    || item.sourceCurrency !== "GBP" || !["hotel-dinner-transit-v1", "personal-budget-v1"].includes(item.model) || !BUDGET_CURRENCIES.includes(item.displayCurrency) || !item.sourcePrices || !item.estimate) return false;
  const estimate = item.model === "personal-budget-v1" && item.personalPreferences ? personalTripBudget(item.sourcePrices, item.personalPreferences)
    : item.model === "hotel-dinner-transit-v1" ? tripBudget(item.sourcePrices, item.estimate.days, item.estimate.people) : null;
  if (!estimate || !sameData(estimate, item.estimate)) return false;
  if (item.comparison !== undefined) {
    const saved = item.comparison;
    if (!saved || item.displayTotal === null || !Number.isSafeInteger(Math.round(saved.high * 100)) ||
        !sameData(priceComparison(item, saved.legs, saved.manual), saved)) return false;
  }
  if (item.displayCurrency === "GBP") return item.exchangeRate === null && item.displayTotal === estimate.total;
  if (item.exchangeRate === null) return item.displayTotal === null;
  const fx = item.exchangeRate;
  return !!fx && Number.isFinite(fx.rate) && fx.rate > 0 && typeof fx.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fx.date)
    && Number.isFinite(Date.parse(fx.date)) && new Date(fx.date).toISOString().slice(0, 10) === fx.date && fx.provider === "Frankfurter"
    && item.displayTotal === estimate.total * fx.rate;
}

export function createPersonalBudgetCockpitIntent(row: CityBenchmark, preferences: PersonalBudgetInput, currency: BudgetCurrency,
  quote: { base: string; quote: string; date: string; rate: number } | null, ownerId: string | null, city = row.city.en, now = Date.now()): BudgetCockpitIntent | null {
  const estimate = personalTripBudget(row, preferences);
  if (!estimate) return null;
  const rate = usableBudgetRate(quote, currency, now);
  return { kind: "city-budget", ownerId, sourceBenchmarkId: row.id, city, countryCode: row.code, createdAt: new Date(now).toISOString(),
    sourceMonth: CITY_PRICE_MONTH, sourceUrl: CITY_PRICE_SOURCE, sourceCurrency: "GBP", sourcePrices: { hotel: row.hotel, meal: row.meal, travel: row.travel },
    estimate, personalPreferences: { ...preferences }, displayCurrency: currency, displayTotal: rate === null ? null : estimate.total * rate,
    exchangeRate: currency !== "GBP" && rate !== null && quote ? { rate, date: quote.date, provider: "Frankfurter" } : null, model: "personal-budget-v1" };
}

export function createBudgetCockpitIntent(row: CityBenchmark, days: string | number, people: string | number, currency: BudgetCurrency,
  quote: { base: string; quote: string; date: string; rate: number } | null, ownerId: string | null, city = row.city.en, now = Date.now()): BudgetCockpitIntent | null {
  const estimate = tripBudget(row, days, people);
  if (!estimate) return null;
  const rate = usableBudgetRate(quote, currency, now);
  return {
    kind: "city-budget", ownerId, sourceBenchmarkId: row.id, city, countryCode: row.code, createdAt: new Date(now).toISOString(),
    sourceMonth: CITY_PRICE_MONTH, sourceUrl: CITY_PRICE_SOURCE, sourceCurrency: "GBP", sourcePrices: { hotel: row.hotel, meal: row.meal, travel: row.travel }, estimate,
    displayCurrency: currency, displayTotal: rate === null ? null : estimate.total * rate,
    exchangeRate: currency !== "GBP" && rate !== null && quote ? { rate, date: quote.date, provider: "Frankfurter" } : null, model: "hotel-dinner-transit-v1",
  };
}
