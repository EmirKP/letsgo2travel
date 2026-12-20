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

/** URL'den güvenli Kokpit kayıt kimliği çıkarır; yoksa/bozuksa null. */
export function tripIdFromUrl(value: string): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = new URL(value, "https://app.local");
    const candidate = parsed.searchParams.get("tripId")
      // Hash yönlendirmesi (#cockpit?tripId=...) searchParams'a düşmez.
      || new URLSearchParams(parsed.hash.split("?")[1] || "").get("tripId")
      || "";
    const normalized = candidate.trim();
    return TRIP_ID_PATTERN.test(normalized) ? normalized.toLowerCase() : null;
  } catch {
    return null;
  }
}
