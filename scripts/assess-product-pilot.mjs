// Input is one aggregate period, never a list of people or events.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const signals = ["return7d", "routeSave", "stamp", "share", "sessionCrash"];
const services = ["hosting", "flights", "maps", "ai", "storage", "support", "other"];
const real = v => typeof v === "number" && Number.isFinite(v) && v >= 0;
const count = v => Number.isSafeInteger(v) && v >= 0;
const object = (value, fields) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).every(k => fields.includes(k));
const invalid = () => { throw new Error("Geçersiz veya fazladan alan. Yalnız toplu ölçüm ve tek para birimi kullan."); };

export function assessPeriod(input) {
  if (!object(input, ["consentedAggregates","currency","rates","costs","scenarios"]) ||
      input.consentedAggregates !== true || typeof input.currency !== "string" || !/^[A-Z]{3}$/.test(input.currency) ||
      !object(input.rates, signals) || !object(input.costs, services) ||
      !Array.isArray(input.scenarios) || input.scenarios.length > 20) invalid();

  const digits = new Intl.NumberFormat("en", {style:"currency",currency:input.currency}).resolvedOptions().maximumFractionDigits;
  const scale = 10 ** digits;
  const safe = n => { if (!Number.isSafeInteger(n)) invalid(); return n; };
  const minor = n => safe(Math.round(n * scale));
  const percentages = {};
  for (const key of signals) {
    const item = input.rates[key];
    if (item == null) { percentages[key] = null; continue; }
    if (!object(item, ["hits","eligible"]) || !count(item.hits) || !count(item.eligible) || item.hits > item.eligible) invalid();
    percentages[key] = item.eligible ? Math.round(10000 * item.hits / item.eligible) / 100 : null;
  }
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
  return { currency: input.currency, percentages, costs, missing, scenarios };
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
