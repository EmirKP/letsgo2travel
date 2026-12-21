import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { requireUser } from "@/lib/push/device-auth";
import {
  isAppVersion, isPushId, isUpdateLanguage, UPDATE_CONSENT_VERSION,
} from "@/lib/push/update-contract";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers });
}

async function preference(request: Request, write: boolean) {
  try {
    const db = getSupabaseAdmin();
    if (!db) return failure(503, "Bildirim hizmetine ulaşılamadı.");
    const user = await requireUser(request, db);
    if (!user) return failure(401, "Oturum gerekli.");

    const body = write ? await request.json().catch(() => null) : null;
    const id = write ? body?.deviceId : new URL(request.url).searchParams.get("deviceId");
    if (!isPushId(id)) return failure(400, "Geçersiz cihaz.");
    if (write && (typeof body?.enabled !== "boolean" || (body.enabled &&
        (body.consentVersion !== UPDATE_CONSENT_VERSION || !isAppVersion(body.appVersion)
          || !isUpdateLanguage(body.language))))) {
      return failure(400, "Geçersiz bildirim tercihi.");
    }

    // Only explicit opt-in may set this purpose. Revocation must not depend
    // on having the latest consent text, language, or client version.
    const fields = "enabled, update_consent_version, update_consent_at";
    const devices = db.from("push_devices");
    const query = write
      ? devices.update(body.enabled ? {
        update_consent_version: UPDATE_CONSENT_VERSION,
        app_version: body.appVersion,
        app_language: body.language,
      } : { update_consent_version: null }).select(fields)
      : devices.select(fields);
    const owned = query.eq("id", id).eq("user_id", user.id);
    if (write && body.enabled) owned.eq("enabled", true);
    const { data, error } = await owned.maybeSingle();
    if (error) return failure(503, "Bildirim tercihine ulaşılamadı.");
    if (!data) return failure(404, "Bu cihaz için kayıt bulunamadı.");
    const enabled = data.enabled === true && data.update_consent_version === UPDATE_CONSENT_VERSION
      && Boolean(data.update_consent_at);
    if (write && enabled !== body.enabled) return failure(409, "Tercih kaydedilemedi.");
    return NextResponse.json({ enabled }, { headers });
  } catch {
    return failure(503, "Bildirim hizmetine ulaşılamadı.");
  }
}

export function GET(request: Request) {
  return preference(request, false);
}

export function PATCH(request: Request) {
  return preference(request, true);
}
