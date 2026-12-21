import { requireAuthenticatedUser } from "@/lib/authenticated-user";
import { boundedWait } from "@/lib/bounded-wait";
import { boundedJson } from "@/lib/travel-assistant/http";
import { flightBackgroundAvailable, flightLookupProtocol, flightLookupSettings } from "@/lib/flight-lookup-access";

export const runtime = "nodejs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const reply = (body: object, status = 200) => Response.json({ protocol: 3, ...body }, { status, headers: { "Cache-Control": "private, no-store" } });

// No flight details, credentials or owner identifiers in URLs. Omitting
// enabled reads the preference. A disabled rollout still permits revocation.
export async function POST(request: Request) {
  if (flightLookupProtocol(request) !== 3) return reply({ code: "update-required" }, 426);
  try {
    const auth = await boundedWait(requireAuthenticatedUser(request), AbortSignal.timeout(4000));
    if (!auth.ok) { auth.response.headers.set("Cache-Control", "private, no-store"); return auth.response; }
    let input: Record<string, unknown>;
    try { input = await boundedWait(boundedJson(request, 1024), AbortSignal.timeout(3000)) as Record<string, unknown>; }
    catch { return reply({ code: "invalid" }, 400); }
    if (typeof input?.tripId !== "string" || !uuid.test(input.tripId)
      || (input.enabled !== undefined && typeof input.enabled !== "boolean")) return reply({ code: "invalid" }, 400);
    const available = flightBackgroundAvailable(flightLookupSettings());
    if (input.enabled === true && !available) return reply({ code: "unavailable" }, 503);
    const signal = AbortSignal.timeout(3000);
    const result = await boundedWait(auth.supabase.rpc("flight_change_alert_preference", {
      p_user: auth.user.id, p_trip_id: input.tripId, p_enabled: input.enabled ?? null,
    }).abortSignal(signal), signal);
    if (result.error) return reply({ code: "unavailable" }, 503);
    if (typeof result.data !== "boolean") return reply({ code: "not-found" }, 404);
    return reply({ enabled: result.data, available });
  } catch { return reply({ code: "unavailable" }, 503); }
}
