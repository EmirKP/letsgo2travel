import { requireAuthenticatedUser } from "@/lib/authenticated-user";

export const dynamic = "force-dynamic";

const send = (payload: object, status = 200) => Response.json(payload, { status, headers: { "Cache-Control": "private, no-store" } });
const invalid = () => send({ error: "Invalid shared itinerary", code: "ITINERARY_INVALID" }, 400);
const unavailable = () => send({ error: "Shared itinerary unavailable", code: "ITINERARY_UNAVAILABLE" }, 503);
const maxBytes = 64 * 1024;

async function handle(request: Request, write: boolean) {
  if (process.env.L2T_SHARED_ITINERARY !== "1") return send({ error: "Unavailable" }, 404);
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) return auth.response;
  let tripId: unknown = new URL(request.url).searchParams.get("tripId");
  let action = "read", revision = 0, stops: unknown[] = [];
  if (write) {
    if (Number(request.headers.get("content-length")) > maxBytes) return invalid();
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > maxBytes) return invalid();
      const body = JSON.parse(raw);
      if (!body || Object.keys(body).some(key => !["tripId","action","revision","stops"].includes(key))) return invalid();
      ({ tripId, action, revision, stops } = body);
      if (!Number.isInteger(revision) || revision > 2147483646 || !Array.isArray(stops) || stops.length > 80) return invalid();
      if (action === "create" ? revision !== 0 || stops.length > 0 : action !== "replace" || revision < 1) return invalid();
    } catch { return invalid(); }
  }
  if (typeof tripId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(tripId)) return invalid();
  // The RPC checks membership, dates and exact stop fields within the same transaction as the write.
  const { data, error } = await auth.supabase.rpc("shared_trip_itinerary", {
    p_trip_id: tripId, p_user_id: auth.user.id, p_action: action, p_revision: revision, p_stops: stops,
  });
  if (error?.message === "trip_forbidden") return send({ error: "Access denied", code: "TRIP_FORBIDDEN" }, 403);
  if (error?.message === "itinerary_invalid") return invalid();
  if (error?.message === "itinerary_conflict") return send({ error: "Shared route changed", code: "ITINERARY_CONFLICT" }, 409);
  return error || !data ? unavailable() : send({ data });
}

export async function GET(request: Request) { return handle(request, false); }
export async function POST(request: Request) { return handle(request, true); }
