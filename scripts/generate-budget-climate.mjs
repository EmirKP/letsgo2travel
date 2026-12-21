// Run explicitly to refresh the offline comparison table. No device requests.
// World Bank Group Climate Change Knowledge Portal, CRU TS4.09 (CC BY 4.0).
// Climatic Research Unit (University of East Anglia) and Met Office.
// https://climateknowledgeportal.worldbank.org/download-data
// https://crudata.uea.ac.uk/cru/data/hrg/cru_ts_4.09/
import { readFile, writeFile } from "node:fs/promises";

const countries = JSON.parse(await readFile(new URL("../mobile/src/data/iso3166.json", import.meta.url), "utf8"));
const destination = new URL("../mobile/src/data/budgetClimate.json", import.meta.url);

async function download(variable, group) {
  const dataset = `cru-x0.5_climatology_${variable}_climatology_monthly_1991-2020_mean_historical_cru_ts4.09_mean`;
  const codes = group.map(row => row.alpha3);
  const response = await fetch(`https://cckpapi.worldbank.org/cckp/v1/${dataset}/${codes.join(",")}?_format=json`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`CCKP returned ${response.status}`);
  const payload = await response.json();
  if (payload.metadata?.status !== "success" || !payload.data || !Object.keys(payload.data).length ||
      Object.keys(payload.data).some(code => !codes.includes(code))) throw new Error("Unexpected country data");
  return payload.data;
}

// CCKP identifies the 12 normal months by the first year of the period.
// Copy only complete country pairs without substitutions or interpolation.
const months = Array.from({ length: 12 }, (_, index) => "1991-" + String(index + 1).padStart(2, "0"));
const table = {};
for (let i = 0; i < countries.length; i += 50) {
  const group = countries.slice(i, i + 50);
  const [tas, pr] = await Promise.all([download("tas", group), download("pr", group)]);
  for (const { alpha3, alpha2 } of group) {
    const temperatureC = months.map(month => tas[alpha3]?.[month]);
    const precipitationMm = months.map(month => pr[alpha3]?.[month]);
    if (!temperatureC.every(value => Number.isFinite(value) && Math.abs(value) < 90) ||
      !precipitationMm.every(value => Number.isFinite(value) && value >= 0 && value < 5000)) continue;
    table[alpha2] = { temperatureC, precipitationMm };
  }
}
if (Object.keys(table).length < 180) throw new Error("Incomplete CCKP response. Existing table preserved.");
await writeFile(destination, "{\n" + Object.entries(table).sort(([a], [b]) => a.localeCompare(b))
  .map(([code, row]) => `  "${code}": ${JSON.stringify(row)}`).join(",\n") + "\n}\n");
console.log(Object.keys(table).length, "complete regions. Unavailable:", countries.filter(row => !table[row.alpha2]).map(row=>row.alpha2).join(", "));
