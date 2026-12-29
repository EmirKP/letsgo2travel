// Derin bağlantı ayrıştırma (saf; birim testli).
// Desteklenen biçimler:
//   letsgo2travel://cockpit?tripId=<uuid>
//   https://www.letsgo2travel.com.tr/...?tripId=<uuid>
//   #cockpit?tripId=<uuid> (hash yönlendirmeleri)
const TRIP_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type TripItineraryIntent = { tripId: string; open: "itinerary" | "legacy" };

// The original web QR and flight activities shared the exact same URL.
// Only consider that legacy form after checking the signed-in trip for a flight.
export function tripItineraryFromUrl(value: string): TripItineraryIntent | null {
  if (typeof value !== "string" || value.length > 160) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "letsgo2travel:" || url.hostname !== "cockpit" || url.username || url.password ||
      url.port || url.hash || !["", "/"].includes(url.pathname)) return null;
    const params = url.searchParams;
    const tripId = params.get("tripId") || "";
    if (!TRIP_ID_PATTERN.test(tripId) || params.getAll("tripId").length !== 1) return null;
    const keys = Array.from(params.keys());
    if (keys.length === 1) return { tripId: tripId.toLowerCase(), open: "legacy" };
    return keys.length === 2 && params.get("open") === "itinerary"
      ? { tripId: tripId.toLowerCase(), open: "itinerary" } : null;
  } catch {
    return null;
  }
}

// Distinguish an ordinary page from an invalid trip request. A rejected QR
// must not be retried as a generic link to the first matching flight.
export function tripLinkFromUrl(value: string): { tripId: string | null; itinerary: TripItineraryIntent | null } | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = new URL(value, "https://app.local");
    const query = parsed.hash.indexOf("?");
    const hash = query < 0 ? null : new URLSearchParams(parsed.hash.slice(query + 1));
    const ids = [...parsed.searchParams.getAll("tripId"), ...hash?.getAll("tripId") ?? []];
    if (parsed.protocol === "letsgo2travel:" && parsed.hostname === "cockpit" &&
        (ids.length || parsed.searchParams.has("open") || hash?.has("open"))) {
      const itinerary = tripItineraryFromUrl(value);
      return itinerary ? { tripId: itinerary.tripId, itinerary } : null;
    }
    if (!ids.length) return { tripId: null, itinerary: null };
    const normalized = ids[0].trim();
    if (ids.length !== 1 || !TRIP_ID_PATTERN.test(normalized)) return null;
    return { tripId: normalized.toLowerCase(), itinerary: null };
  } catch {
    return null;
  }
}

/** URL'den güvenli Kokpit kayıt kimliği çıkarır; yoksa/bozuksa null. */
export function tripIdFromUrl(value: string): string | null {
  return tripLinkFromUrl(value)?.tripId ?? null;
}
