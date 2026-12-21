import { timingSafeEqual } from "node:crypto";
import { isAppVersion, isPushId } from "@/lib/push/update-contract";
import { sendUpdateBatch, updateSchedulingEnabled } from "@/lib/push/update-delivery";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const reply = (code: string, status = 200) =>
  Response.json({ code }, { status, headers: { "Cache-Control": "private, no-store" } });

// Explicitly prevent Next's implicit HEAD -> GET dispatch from doing any work.
export function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET" } });
}

// Intentionally not in the default deployment schedule. At most ten recipients
// per tick. A time trigger can never supply a platform, version or device list.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = secret ? Buffer.from(`Bearer ${secret}`) : null;
  const supplied = Buffer.from(request.headers.get("authorization") || "");
  if (!expected || expected.length !== supplied.length || !timingSafeEqual(expected, supplied) ||
      new URL(request.url).search) return reply("unauthorized", 401);
  if (!updateSchedulingEnabled()) return reply("disabled", 503);
  try {
    const db = getSupabaseAdmin();
    if (!db) return reply("unavailable", 503);
    const { data, error } = await db.rpc("due_app_update").maybeSingle();
    if (error) return reply("unavailable", 503);
    if (!data) return reply("idle");
    const { id, platform, version } = data as Record<string, unknown>;
    if (!isPushId(id) || (platform !== "ios" && platform !== "android") || !isAppVersion(version)) {
      return reply("unavailable", 503);
    }
    const result = await sendUpdateBatch(db, platform, version, { scheduleId: id });
    if (result === "provider-error") return reply("provider-error", 502);
    if (result === "disabled") return reply("disabled", 503);
    return reply(result === "invalid-preview" ? "skipped" : "processed");
  } catch {
    return reply("unavailable", 503);
  }
}
