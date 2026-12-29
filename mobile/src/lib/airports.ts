import { requestJson } from "./api";
import type { AirportLifecycle } from "../../../lib/airport-lifecycle";

// Havalimanı arama istemcisi: web ile AYNI ortak kaynak olan
// /api/airports ucunu kullanır (OurAirports veri seti, sunucu tarafı
// arama). Büyük liste cihaza indirilmez; sorgu başına en iyi 12 sonuç
// gelir ve bellek içinde cache'lenir.

export type AirportOption = {
  iata: string;
  name: string;
  city: string;
  country: string;
  countryCode: string;
  timeZone?: string | null;
  lifecycle?: AirportLifecycle | null;
};

const cache = new Map<string, AirportOption[]>();
const CACHE_LIMIT = 80;

export async function searchAirports(query: string): Promise<AirportOption[]> {
  const term = query.trim();
  if (term.length < 2) return [];
  const key = term.toLocaleLowerCase("tr-TR");
  const cached = cache.get(key);
  if (cached) return cached;
  const rows = await requestJson<AirportOption[]>(`/api/airports?q=${encodeURIComponent(term)}`, { timeoutMs: 10_000 });
  if (!Array.isArray(rows)) throw new Error("Invalid airport search response");
  const list = rows.filter(row =>
    typeof row?.iata === "string" && /^[A-Z]{3}$/.test(row.iata)
    && typeof row.name === "string" && row.name.trim()
    && typeof row.city === "string" && typeof row.country === "string"
    && typeof row.countryCode === "string" && (row.timeZone == null || typeof row.timeZone === "string")
  );
  // A malformed payload is a retryable failure, not a cached empty search.
  if (rows.length && !list.length) throw new Error("Invalid airport search results");
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, list);
  return list;
}

export function airportTitle(option: AirportOption) {
  return option.city && option.city !== option.name ? option.city : option.name;
}
