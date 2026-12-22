export interface TravelpayoutsPriceInfo {
  price: number;
  currency: string;
  airline?: string;
  flight_number?: string;
  departure_at?: string;
  return_at?: string;
}

/**
 * Gets the cheapest flight price using Travelpayouts Data API v2.
 * Missing credentials or provider failures never produce synthetic prices.
 */
export async function fetchCheapestPrice(params: {
  origin: string;
  destination: string;
  departDate: string; // YYYY-MM-DD
  returnDate?: string | null;
  currency?: string;
}): Promise<TravelpayoutsPriceInfo | null> {
  const token = process.env.TRAVELPAYOUTS_TOKEN;
  if (!token) {
    console.warn("TRAVELPAYOUTS_TOKEN is missing. Returning null for flight price.");
    return null;
  }

  try {
    // Travelpayouts Prices API v2 - Latest prices
    // Docs: https://travelpayouts.github.io/slate/
    const url = new URL("https://api.travelpayouts.com/v2/prices/latest");
    url.searchParams.set("currency", params.currency || "TRY");
    url.searchParams.set("origin", params.origin);
    url.searchParams.set("destination", params.destination);
    url.searchParams.set("depart_date", params.departDate);
    if (params.returnDate) {
      url.searchParams.set("return_date", params.returnDate);
    }
    url.searchParams.set("limit", "1");
    url.searchParams.set("show_to_affiliates", "false"); // We want raw latest
    url.searchParams.set("token", token);

    const res = await fetch(url.toString(), {
      method: "GET",
      headers: { "Accept": "application/json" },
      next: { revalidate: 3600 }, // Avoid hammering API
    } as RequestInit);

    if (!res.ok) {
      console.error(`Travelpayouts API error: ${res.statusText}`);
      return null;
    }

    const data = await res.json();

    // API returns { success: true, data: [ { value: 2500, trip_class: 0, ... } ] }
    if (data.success && data.data && data.data.length > 0) {
      const bestTicket = data.data[0];
      // A cached fare for a neighbouring day or a one-way ticket is not proof
      // of the selected round-trip price. Never trigger a return alert with it.
      if (params.returnDate && (bestTicket.depart_date !== params.departDate || bestTicket.return_date !== params.returnDate)) return null;
      if (!Number.isFinite(bestTicket.value) || bestTicket.value <= 0) return null;
      return {
        price: bestTicket.value,
        currency: params.currency || "TRY",
        airline: bestTicket.gate,
        departure_at: bestTicket.depart_date,
        return_at: bestTicket.return_date,
      };
    }

    return null;
  } catch (error) {
    console.error("Failed to fetch price from Travelpayouts:", error);
    return null;
  }
}
