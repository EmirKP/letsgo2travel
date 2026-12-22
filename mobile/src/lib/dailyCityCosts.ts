// Reported per-person daily spend. Local and USD amounts are a pair from
// each dated report, not conversions at today's rate. Never use these as
// substitutes for the separate lodging, meal and transport basket.
type CityDay = {
  code: string;
  id: string;
  city: { tr: string; en: string };
  local: number;
  currency: string;
  usd: number;
  updated: string;
  source: string;
};

const reports: readonly CityDay[] = [
  { code:"TR", id:"TR-istanbul", city:{ tr:"İstanbul", en:"Istanbul" }, local:7394, currency:"TRY", usd:145,
    updated:"2026-12-06", source:"https://www.budgetyourtrip.com/Turkey/istanbul" },
  { code:"TR", id:"TR-ankara", city:{ tr:"Ankara", en:"Ankara" }, local:4535, currency:"TRY", usd:89,
    updated:"2026-12-04", source:"https://www.budgetyourtrip.com/Turkey/ankara" },
  { code:"TR", id:"TR-antalya", city:{ tr:"Antalya", en:"Antalya" }, local:5354, currency:"TRY", usd:105,
    updated:"2026-11-29", source:"https://www.budgetyourtrip.com/turkey/antalya/" },
  { code:"TR", id:"TR-izmir", city:{ tr:"İzmir", en:"Izmir" }, local:3960, currency:"TRY", usd:78,
    updated:"2026-11-29", source:"https://www.budgetyourtrip.com/turkey/izmir" },
  { code:"FR", id:"FR-paris", city:{ tr:"Paris", en:"Paris" }, local:265, currency:"EUR", usd:290,
    updated:"2026-12-03", source:"https://www.budgetyourtrip.com/france/paris/" },
  { code:"IT", id:"IT-rome", city:{ tr:"Roma", en:"Rome" }, local:207, currency:"EUR", usd:226,
    updated:"2026-11-24", source:"https://www.budgetyourtrip.com/Italy/rome" },
  { code:"GR", id:"GR-athens", city:{ tr:"Atina", en:"Athens" }, local:154, currency:"EUR", usd:168,
    updated:"2026-11-26", source:"https://www.budgetyourtrip.com/greece/athens/" },
  { code:"RO", id:"RO-bucharest", city:{ tr:"Bükreş", en:"Bucharest" }, local:840, currency:"RON", usd:176,
    updated:"2026-10-30", source:"https://www.budgetyourtrip.com/romania/bucharest/" },
  { code:"BA", id:"BA-sarajevo", city:{ tr:"Saraybosna", en:"Sarajevo" }, local:170, currency:"BAM", usd:94,
    updated:"2026-12-06", source:"https://www.budgetyourtrip.com/bosnia-and-herzegowina/sarajevo" },
  { code:"RS", id:"RS-belgrade", city:{ tr:"Belgrad", en:"Belgrade" }, local:5617, currency:"RSD", usd:52,
    updated:"2026-11-26", source:"https://www.budgetyourtrip.com/serbia/belgrade/" },
  { code:"HU", id:"HU-budapest", city:{ tr:"Budapeşte", en:"Budapest" }, local:40590, currency:"HUF", usd:119,
    updated:"2026-12-03", source:"https://www.budgetyourtrip.com/hungary/budapest/" },
  { code:"CZ", id:"CZ-prague", city:{ tr:"Prag", en:"Prague" }, local:3044, currency:"CZK", usd:135,
    updated:"2026-11-24", source:"https://www.budgetyourtrip.com/czech-republic/prague" },
];

export function dailyCityCosts(code: string) {
  const cities = reports.filter(row => row.code === code).sort((a, b) => a.usd - b.usd);
  if (!cities.length) return null;
  return { cities, min: cities[0].usd, max: cities[cities.length - 1].usd };
}
