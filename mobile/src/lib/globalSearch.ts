import { ISO_3166 } from "../data/countries";
import { DISCOVERY_DESTINATIONS, localizedDiscovery } from "../data/discovery";
import { homeSearchDestinations } from "../data/homeDestinations";
import { cityDirectory, type CityDestination } from "../data/cityDestinations";
import { routeByDestinationCode } from "../data/routes";
import { appRegionName, createAppDateFormatter } from "./localeFormatting";
import { normalizeSearchText } from "./searchText";
import { searchableAppTools, travelMapSectionForTool, type JourneyToolId, type TravelAssistantTool } from "./appTools";
import { hasLocaleMessages, translateCopy, type AppLocale } from "./locale";
import type { SavedRoutePlan, ViewId } from "../types";
import type { TravelToolArtworkKind } from "../components/TravelToolArtwork";
import type { CockpitTrip } from "./supabaseData";

export type SearchableTrip = Pick<CockpitTrip, "id" | "userId" | "destinationCountry" | "destinationCode" | "destinationCity" | "startDate" | "endDate">;

type BaseResult = { id: string; title: string; subtitle: string };
export type GlobalSearchResult = BaseResult & (
  | { kind: "country"; countryCode: string }
  | { kind: "city"; query: string; destinationCode?: string; photo?: string; photoCredit?: CityDestination["photoCredit"] }
  | { kind: "tool"; view: ViewId; tool?: TravelAssistantTool; journeyTool?: JourneyToolId; guide?: true; icon: TravelToolArtworkKind }
  | { kind: "saved-route"; routeId: string }
  | { kind: "saved-trip"; tripId: string }
);
export type GlobalSearchKind = GlobalSearchResult["kind"];
type Entry = { result: GlobalSearchResult; terms: string; names?: string[]; codes?: string[] };
type PublicCatalog = {
  entries: Entry[];
  romanianReady: boolean;
  cityNames: Map<string, string[]>;
  regions: Map<string, ReturnType<typeof indexCountries>[number]>;
};
const locales: AppLocale[] = ["tr", "en", "sq", "ro"];
const catalogs = new Map<AppLocale, PublicCatalog>();
const clean = (value: unknown) => typeof value === "string" ? value : "";

// Region labels come from Intl and the bundled Albanian list. Only their
// presentation changes with the UI language. Keep account data out of here.
function indexCountries() {
  return ISO_3166.map(({ alpha2, alpha3, name }) => {
    const labels = locales.map(language => appRegionName(alpha2, language, name));
    return {
      alpha2, alpha3, labels,
      names: [name, ...labels].map(normalizeSearchText),
      terms: normalizeSearchText([name, alpha2, alpha3, ...labels].join(" ")),
    };
  });
}
let countryIndex: ReturnType<typeof indexCountries> | undefined;

function normalizeEntry(entry: Entry): Entry {
  return { ...entry, terms: normalizeSearchText(entry.terms), names: entry.names?.map(normalizeSearchText) };
}

function catalog(locale: AppLocale): PublicCatalog {
  const cached = catalogs.get(locale);
  // Draft and discovery aliases depend on the lazy Romanian dictionary even
  // when searching in another language. Rebuild once after it arrives.
  const romanianReady = hasLocaleMessages("ro");
  if (cached && cached.romanianReady === romanianReady) return cached;
  const localeIndex = locales.indexOf(locale);
  const countryLabel = translateCopy(locale, "Ülke gündemi", "Country updates", "Lajme nga shteti");
  countryIndex ??= indexCountries();
  const regions: PublicCatalog["regions"] = new Map();
  for (const row of countryIndex) {
    const region = { ...row, names: [...new Set(row.names)] };
    for (const label of region.names) regions.set(label, region);
    regions.set(row.alpha2.toLowerCase(), region);
    regions.set(row.alpha3.toLowerCase(), region);
  }
  // Catalogue labels can differ from Intl (e.g. "and" vs "&"). Link
  // those public spellings by ISO code, never by fuzzy name matching.
  const rememberCountry = (code: string, label: string) => {
    const region = regions.get(code.toLowerCase());
    const name = normalizeSearchText(label);
    if (!region || !name || regions.has(name)) return;
    region.names.push(name);
    regions.set(name, region);
  };
  const countries: Entry[] = countryIndex.map(({ alpha2, alpha3, labels, names, terms }) => ({
    result: { kind: "country", id: `country:${alpha3}`, countryCode: alpha3, title: labels[localeIndex], subtitle: `${countryLabel} · ${alpha2}` },
    names, terms, codes: [alpha2.toLowerCase(), alpha3.toLowerCase()],
  }));
  const cities = new Map<string, Entry>();
  const discovery = DISCOVERY_DESTINATIONS.map(destination => {
    const translations = locales.map(language => localizedDiscovery(destination, language));
    for (const item of translations) rememberCountry(destination.alpha3, item.country);
    const local = translations[localeIndex];
    const names = translations.map(item => item.name);
    cities.set(destination.code, {
      result: { kind: "city", id: `city:${destination.code}`, title: local.name, subtitle: local.country, query: local.name },
      names,
      terms: [destination.code, ...translations.flatMap(item => [item.name, item.country])].join(" "),
    });
    return { code: destination.code, alpha3: destination.alpha3, names };
  });
  // Explore also serves these two ready routes without city detail pages.
  const drafts = locales.map(language => [
    ...homeSearchDestinations(language),
    ...["DXB", "BKK"].flatMap(code => routeByDestinationCode(code, language) ?? []),
  ]);
  const draftAliases = new Map<string, { names: string[]; terms: string[] }>();
  for (const items of drafts) for (const item of items) {
    if (!item.destinationCode) continue;
    const aliases = draftAliases.get(item.destinationCode) || { names: [], terms: [] };
    aliases.names.push(item.cityOrRegion);
    aliases.terms.push(item.cityOrRegion, item.name, item.country);
    draftAliases.set(item.destinationCode, aliases);
  }
  for (const route of drafts[localeIndex]) {
    if (!route.destinationCode) continue;
    const aliases = draftAliases.get(route.destinationCode)!;
    const existing = cities.get(route.destinationCode);
    if (existing) { existing.terms += ` ${aliases.terms.join(" ")}`; continue; }
    cities.set(route.destinationCode, {
      result: { kind: "city", id: `city:${route.destinationCode}`, title: route.cityOrRegion, subtitle: route.country, query: route.cityOrRegion },
      names: aliases.names,
      terms: [route.destinationCode, ...aliases.terms].join(" "),
    });
  }
  const cityAliases = new Map<string, { names: string[]; terms: string[] }>();
  const destinations = locales.map(language => cityDirectory(language));
  for (const items of destinations) for (const city of items) {
    rememberCountry(city.countryCode, city.country);
    const aliases = cityAliases.get(city.code) || { names: [], terms: [] };
    aliases.names.push(city.name); aliases.terms.push(city.name, city.country);
    cityAliases.set(city.code, aliases);
  }
  for (const destination of destinations[localeIndex]) {
    const aliases = cityAliases.get(destination.code)!;
    const alpha3 = regions.get(destination.countryCode.toLowerCase())?.alpha3;
    const legacyCodes = discovery.filter(item => item.alpha3 === alpha3
      && item.names.some(name => aliases.names.includes(name))).map(item => item.code);
    const existing = [...new Set([destination.code, ...legacyCodes])].flatMap(code => {
      const entry = cities.get(code); cities.delete(code); return entry ? [entry] : [];
    });
    cities.set(destination.code, {
      result: { kind: "city", id: `city:${destination.code}`, title: destination.name, subtitle: destination.country,
        query: destination.name, destinationCode: destination.code, photo: destination.photo, photoCredit: destination.photoCredit },
      names: [...existing.flatMap(entry => entry.names || []), ...aliases.names],
      terms: [...existing.map(entry => entry.terms), destination.code, ...legacyCodes, ...aliases.terms].join(" "),
    });
  }
  const tools: Entry[] = searchableAppTools(locale).map(tool => ({
    result: { kind: "tool", id: `tool:${tool.id}`, title: tool.label, subtitle: tool.text, view: tool.view, tool: "tool" in tool ? travelMapSectionForTool(tool.tool) ? 'map' : tool.tool : undefined, journeyTool: "journeyTool" in tool ? tool.journeyTool : undefined, guide: "guide" in tool ? tool.guide : undefined, icon: tool.icon },
    names: [tool.label, ...tool.title],
    terms: [tool.label, tool.text, ...tool.title, ...tool.caption, tool.keywords].join(" "),
  }));
  const cityNames = new Map<string, string[]>();
  const cityEntries = Array.from(cities, ([code, entry]) => {
    const normalized = normalizeEntry(entry);
    const region = regions.get(normalizeSearchText(entry.result.subtitle));
    if (region && normalized.names) {
      const aliases = [...new Set(normalized.names)];
      // A city name alone is ambiguous (e.g. London, GB and London, CA).
      for (const name of aliases) cityNames.set(region.alpha2 + ":" + name, aliases);
    }
    return { ...normalized, codes: [code.toLowerCase()] };
  });
  const entries = [...tools.map(normalizeEntry), ...countries, ...cityEntries];
  entries.sort((a, b) => a.result.title.localeCompare(b.result.title, locale));
  const result = { entries, romanianReady, cityNames, regions };
  catalogs.set(locale, result);
  return result;
}

function entriesForSearch(locale: AppLocale, savedRoutes: readonly SavedRoutePlan[], savedTrips: readonly SearchableTrip[]): Entry[] {
  const { entries: publicEntries, cityNames, regions } = catalog(locale);
  if (!savedRoutes.length && !savedTrips.length) return publicEntries;
  const saved = new Map<string, Entry>();
  for (const item of savedRoutes) {
    if (!item || typeof item.id !== "string" || !item.id || !Array.isArray(item.plan?.routes)) continue;
    const routes = item.plan.routes.filter(route => route && (clean(route.cityOrRegion) || clean(route.name)));
    if (!routes.length) continue;
    const title = clean(routes[0].cityOrRegion) || clean(routes[0].name);
    const subtitle = routes.map(route => clean(route.country)).filter(Boolean).filter((value, index, all) => all.indexOf(value) === index).join(" · ");
    const labels = routes.map(route => {
      const country = regions.get(normalizeSearchText(clean(route.country)));
      const name = normalizeSearchText(clean(route.cityOrRegion) || clean(route.name));
      return { cities: cityNames.get(country?.alpha2 + ":" + name) ?? [name], countries: country?.names ?? [] };
    });
    saved.set(item.id, {
      names: labels[0].cities,
      result: { kind: "saved-route", id: `saved:${item.id}`, routeId: item.id, title, subtitle },
      terms: normalizeSearchText([clean(item.plan.summary), ...routes.flatMap((route, index) =>
        [clean(route.name), clean(route.cityOrRegion), clean(route.country), clean(route.destinationCode), ...labels[index].cities, ...labels[index].countries])].join(" ")),
    });
  }
  const trips = new Map<string, Entry>();
  let formatDate: ((date: Date) => string) | undefined;
  const dateLabel = (value: string) => {
    const date = new Date(`${value}T12:00:00`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime())) return "";
    formatDate ??= createAppDateFormatter(locale, { day: "numeric", month: "short", year: "numeric" });
    return formatDate(date);
  };
  for (const item of savedTrips) {
    if (!item || typeof item.id !== "string" || !item.id) continue;
    const code = clean(item.destinationCode).toUpperCase();
    const region = regions.get(code.toLowerCase());
    const country = region?.labels[locales.indexOf(locale)] || clean(item.destinationCountry);
    const dates = [clean(item.startDate), clean(item.endDate)];
    const title = clean(item.destinationCity) || country || translateCopy(locale, "Seyahat", "Trip", "Udhëtim");
    const name = normalizeSearchText(title);
    const aliases = cityNames.get(code + ":" + name) ?? [name];
    const subtitle = [country, dates.map(dateLabel).filter(Boolean).join(" – ")].filter(Boolean).join(" · ");
    trips.set(item.id, {
      names: aliases,
      result: { kind: "saved-trip", id: `trip:${item.id}`, tripId: item.id, title, subtitle },
      terms: normalizeSearchText([...aliases, clean(item.destinationCountry), code, ...(region?.names ?? []), ...dates, subtitle].join(" ")),
    });
  }
  return [...publicEntries, ...saved.values(), ...trips.values()]
    .sort((a, b) => a.result.title.localeCompare(b.result.title, locale));
}

/** Only the public catalog is shared. The sheet owns its private index for one account snapshot. */
export function createAppSearch(locale: AppLocale, savedRoutes: readonly SavedRoutePlan[] = [], savedTrips: readonly SearchableTrip[] = []) {
  let entries: Entry[] | undefined;
  return (query: string, kind?: GlobalSearchKind) => {
    const term = normalizeSearchText(query.slice(0, 120));
    const results: GlobalSearchResult[] = [];
    const groupRanks = new Map<GlobalSearchKind, number>();
    if (!term) return { results, groupRanks, otherCategoryMatches: false };
    entries ??= entriesForSearch(locale, savedRoutes, savedTrips);
    const words = term.split(" ");
    // Entries are already in localized title order. Rank each match just once.
    const ranks: GlobalSearchResult[][] = [[], [], [], []];
    let otherCategoryMatches = false;
    for (const entry of entries) {
      const other = kind && entry.result.kind !== kind;
      if (other && otherCategoryMatches) continue;
      if (!words.every(word => entry.terms.includes(word))) continue;
      if (other) { otherCategoryMatches = true; continue; }
      const names = entry.names || [];
      const rank = names.includes(term) || entry.codes?.includes(term) ? 0 : names.some(name => name.startsWith(term)) ? 1 : names.some(name => name.includes(term)) ? 2 : 3;
      ranks[rank].push(entry.result);
      const group = entry.result.kind;
      if (rank < (groupRanks.get(group) ?? 4)) groupRanks.set(group, rank);
    }
    const counts = new Map<GlobalSearchKind, number>();
    for (const rank of ranks) for (const result of rank) {
      const count = counts.get(result.kind) || 0;
      if (count >= (kind ? 20 : 6)) continue;
      counts.set(result.kind, count + 1);
      results.push(result);
    }
    return { results, groupRanks, otherCategoryMatches };
  };
}

/** One-shot searches use the shared public catalog but never retain the caller's records. */
export function searchApp(query: string, locale: AppLocale, savedRoutes: readonly SavedRoutePlan[] = [], kind?: GlobalSearchKind, savedTrips: readonly SearchableTrip[] = []): GlobalSearchResult[] {
  return createAppSearch(locale, savedRoutes, savedTrips)(query, kind).results;
}
