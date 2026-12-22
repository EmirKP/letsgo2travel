// Input is one aggregate period, never a list of people or events.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const retention = ["return1d", "return7d", "return30d"];
const signals = [
  ...retention, "routeCreate", "routeSave", "tripComplete", "stamp", "share",
  "community", "tutorial", "webToApp", "premiumConversion", "sessionCrash", "adInstall",
];
const counters = ["dau", "mau", "sessionUsers", "acquiredUsers", "cohortUsers", "adViews"];
const amounts = ["acquisitionSpend", "revenue", "cohortContribution"];
const durations = ["sumUserMeanSeconds", "adWatchSeconds"];
const services = ["hosting", "flights", "maps", "ai", "storage", "support", "other"];
const real = v => typeof v === "number" && Number.isFinite(v) && v >= 0;
const count = v => Number.isSafeInteger(v) && v >= 0;
const object = (value, fields) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).every(k => fields.includes(k));
const invalid = () => { throw new Error("Geçersiz veya fazladan alan. Yalnız toplu ölçüm ve tek para birimi kullan."); };

function measures(totals, scale, minor) {
  if (!object(totals, [...counters, ...amounts, ...durations, "cohortComplete"])) invalid();
  const t = totals;
  for (const key of counters) if (t[key] != null && !count(t[key])) invalid();
  for (const key of durations) {
    if (t[key] != null && (!real(t[key]) || t[key] > Number.MAX_SAFE_INTEGER)) invalid();
  }
  for (const key of amounts) {
    const n = t[key];
    if (n != null && (!Number.isFinite(n) || Math.abs(n) > 1e12 || (key !== "cohortContribution" && n < 0))) invalid();
  }
  if (t.cohortComplete != null && typeof t.cohortComplete !== "boolean") invalid();
  if (t.mau != null && (t.dau > t.mau || t.sessionUsers > t.mau)) invalid();
  if ((t.sessionUsers === 0 && t.sumUserMeanSeconds > 0) ||
      (t.adViews === 0 && t.adWatchSeconds > 0) ||
      (t.cohortUsers === 0 && t.cohortContribution)) invalid();
  const seconds = (sum, base) => sum == null || !base ? null : Number((sum / base).toFixed(2));
  const perUser = (sum, base) => {
    if (sum == null || !base) return null;
    const units = Math.round(minor(Math.abs(sum)) / base);
    return units && sum < 0 ? -units / scale : units / scale;
  };
  return {
    dau:t.dau ?? null, mau:t.mau ?? null,
    // A frequent traveller must not carry more weight than a one-session user.
    meanSessionSeconds:seconds(t.sumUserMeanSeconds, t.sessionUsers),
    cac:perUser(t.acquisitionSpend, t.acquiredUsers),
    ltv:t.cohortComplete ? perUser(t.cohortContribution, t.cohortUsers) : null,
    arpu:perUser(t.revenue, t.mau),
    adViewing:t.adViews == null || t.adWatchSeconds == null ? null : {
      views:t.adViews, watchSeconds:t.adWatchSeconds, meanSeconds:seconds(t.adWatchSeconds,t.adViews),
    }
  };
}

// A decision aid for a free, voluntary experiment. It cannot activate a product.
function premiumPilot(rates, criteria) {
  const required = [...retention, "routeSave", "sessionCrash"];
  const absent = required.filter(key => !rates[key]?.eligible);
  const small = [], missed = [];
  if (criteria == null) absent.push("pilotCriteria");
  else {
    if (!object(criteria, ["minUsers","minSessions",...required]) ||
        !count(criteria.minUsers) || !criteria.minUsers ||
        !count(criteria.minSessions) || !criteria.minSessions ||
        !required.every(key => real(criteria[key]) && criteria[key] <= 100)) invalid();
    for (const key of required) {
      if (absent.includes(key)) continue;
      const {hits, eligible} = rates[key];
      const crash = key === "sessionCrash";
      if (eligible < (crash ? criteria.minSessions : criteria.minUsers)) small.push(key);
      else {
        // Compare unrounded rates so that 99.999% cannot pass a 100% target.
        const pct = hits * 100 / eligible;
        if (crash ? pct > criteria[key] : pct < criteria[key]) missed.push(key);
      }
    }
  }
  const status = absent.length || small.length ? "insufficient" : missed.length ? "hold" : "reviewFreePilot";
  return {status, absent, small, missed};
}

export function assessPeriod(input) {
  if (!object(input, ["consentedAggregates","currency","rates","totals","pilotCriteria","costs","scenarios"]) ||
      input.consentedAggregates !== true || typeof input.currency !== "string" || !/^[A-Z]{3}$/.test(input.currency) ||
      !object(input.rates, signals) || !object(input.costs, services) ||
      !Array.isArray(input.scenarios) || input.scenarios.length > 20) invalid();

  const digits = new Intl.NumberFormat("en", {style:"currency",currency:input.currency}).resolvedOptions().maximumFractionDigits;
  const scale = 10 ** digits;
  const safe = n => { if (!Number.isSafeInteger(n)) invalid(); return n; };
  // Round once in the currency's native precision before calculating per-user amounts.
  const money = new Intl.NumberFormat("en",{minimumFractionDigits:digits,maximumFractionDigits:digits,useGrouping:false});
  const minor = n => safe(Number(money.format(n).replace(".", "")));
  const percentages = {};
  for (const key of signals) {
    const item = input.rates[key];
    if (item == null) { percentages[key] = null; continue; }
    if (!object(item, ["hits","eligible"]) || !count(item.hits) || !count(item.eligible) || item.hits > item.eligible) invalid();
    percentages[key] = item.eligible ? Math.round(10000 * item.hits / item.eligible) / 100 : null;
  }
  // Same intake window. Older, observable cohorts are subsets of the younger ones.
  let observed = Infinity;
  for (const key of retention) {
    if (input.rates[key] == null) continue;
    const {eligible} = input.rates[key];
    if (eligible > observed) invalid();
    observed = eligible;
  }
  const values = measures(input.totals ?? {}, scale, minor);
  const missingMetrics = Object.entries({...percentages,...values})
    .filter(([,value]) => value === null).map(([key]) => key);
  const pilot = premiumPilot(input.rates, input.pilotCriteria);
  const missing = services.filter(key => input.costs[key] == null);
  const known = Object.values(input.costs).filter(v => v != null);
  if (!known.every(v => real(v) && v <= 1e12)) invalid();
  const costUnits = missing.length ? null : safe(known.reduce((sum,v)=>sum+minor(v),0));
  const costs = costUnits === null ? null : costUnits / scale;
  const scenarios = input.scenarios.map(row => {
    if (!object(row, ["payers","netPerPayer","extraCostPerPayer"]) ||
        !count(row.payers) || row.payers > 1e9 || !real(row.netPerPayer) || !real(row.extraCostPerPayer) ||
        row.netPerPayer > 100000 || row.extraCostPerPayer > 100000) invalid();
    const units = minor(row.netPerPayer) - minor(row.extraCostPerPayer);
    const balance = costUnits === null ? null : safe(safe(row.payers * units) - costUnits) / scale;
    return { payers:row.payers, contribution:units / scale, periodBalance:balance,
      breakEvenPayers: costUnits === null || units <= 0 ? null : Math.ceil(costUnits / units) };
  });
  return { currency: input.currency, percentages, measures:values, missingMetrics,
    premiumPilot:pilot, costs, missing, scenarios };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const input = readFileSync(0, "utf8");
    if (input.length > 16000) invalid();
    console.log(JSON.stringify(assessPeriod(JSON.parse(input)), null, 2));
  } catch {
    console.error("Toplu dönem verisi okunamadı. Kişisel veri veya eksik onay içeren girdileri kullanma.");
    process.exitCode = 1;
  }
}
