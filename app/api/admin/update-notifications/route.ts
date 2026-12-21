import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { adminPrincipalFromRequest } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { isAppVersion, isPushId, updateMessages } from "@/lib/push/update-contract";
import { activeUpdateSchedules, sendUpdateBatch, updateProviderConfigured, updateSchedulingEnabled } from "@/lib/push/update-delivery";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers });
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin ||
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return failure(403, "İsteğin kaynağı doğrulanamadı.");
    }
    const principal = await adminPrincipalFromRequest(request, ["super_admin"]);
    if (!principal) return failure(403, "Bu işlem için yetkin yok.");
    const actor = createHash("sha256").update(principal.subject ?? "legacy-admin").digest("hex");
    const body = await request.json().catch(() => null);
    const { platform, version, action } = body ?? {};
    if ((platform !== "ios" && platform !== "android") || !isAppVersion(version) ||
        (action !== "preview" && action !== "send" && action !== "schedule" && action !== "cancel")) {
      return failure(400, "Platform, işlem veya sürüm geçersiz.");
    }
    const db = getSupabaseAdmin();
    if (!db) return failure(503, "Duyuru hizmetine ulaşılamadı.");
    // Cancellation must work even if the provider or scheduler is disabled.
    if (action === "cancel") {
      if (!isPushId(body.scheduleId)) return failure(400, "Planlanan duyuruyu seç.");
      const { data, error } = await db.rpc("cancel_app_update", {
        p_id: body.scheduleId, p_platform: platform, p_version: version,
      });
      if (error) return failure(503, "İptal işlemi doğrulanamadı.");
      if (data !== true) return failure(409, "Duyuru artık planlı değil. Sayfayı yenile.");
      return NextResponse.json({ cancelled: body.scheduleId }, { headers });
    }
    const configured = updateProviderConfigured(platform);
    const enabled = updateSchedulingEnabled();
    const canSchedule = enabled && isPushId(principal.subject);
    const schedules = enabled ? await activeUpdateSchedules(db) : undefined;
    let previewId: string;
    if (action === "preview") {
      const { data, error } = await db.rpc("preview_app_update", {
        p_actor: actor, p_platform: platform, p_version: version,
      });
      if (error || !isPushId(data)) return failure(503, "Önizleme hazırlanamadı.");
      previewId = data;
    } else {
      if (body.confirm !== true || !isPushId(body.previewId)) {
        return failure(400, "Geçerli bir önizleme ve açık gönderim onayı gerekli.");
      }
      if (!configured) return failure(503, "Bu platform için bildirim gönderimi etkin değil.");
      previewId = body.previewId;
      if (schedules?.some(job => job.platform === platform && job.version === version)) {
        return failure(409, "Bu sürüm için zaten bir duyuru planlandı. Sayfayı yenile.");
      }
      if (action === "schedule") {
        if (!canSchedule) return failure(403, "Bu oturumda zamanlama etkin değil.");
        const when = typeof body.sendAt === "string" ? Date.parse(body.sendAt) : NaN;
        const delay = when - Date.now();
        if (!Number.isFinite(when) || new Date(when).toISOString() !== body.sendAt ||
            delay <= 0 || delay > 7 * 86400000) return failure(400, "Önümüzdeki yedi gün içinden bir saat seç.");
        const { data, error } = await db.rpc("schedule_app_update", {
          p_preview_id: previewId, p_actor: actor, p_admin_id: principal.subject,
          p_platform: platform, p_version: version, p_send_at: body.sendAt,
        });
        if (error?.code === "23505" || error?.code === "P0001") {
          return failure(409, "Planlama yapılamadı. Zamanı kontrol edip yeniden önizle.");
        }
        if (error || data !== previewId) return failure(503, "Planlama doğrulanamadı. Sayfayı yenile.");
        return NextResponse.json({ id: data, platform, version, sendAt: body.sendAt, state: "queued" }, { headers });
      }
      if (body.sendAt !== undefined) return failure(400, "Zamanlı gönderim için planlama işlemini seç.");
      const result = await sendUpdateBatch(db, platform, version, { actor, previewId });
      if (result === "invalid-preview") return failure(409, "Önizleme geçersiz veya süresi dolmuş.");
      if (result === "provider-error") return failure(502, "Bildirim sağlayıcısı grubu kabul etmedi veya yanıt vermedi. Gönderim durdu.");
    }
    const { data, error } = await db.rpc("app_update_counts", { p_preview_id: previewId }).single();
    if (error || !data) return failure(503, "Gönderim sonuçları alınamadı.");
    const { accepted, failed, pending, remaining } = data as Record<string, number>;
    if (![accepted, failed, pending, remaining].every(n => Number.isSafeInteger(n) && n >= 0)) {
      return failure(503, "Gönderim sonuçları doğrulanamadı.");
    }
    return NextResponse.json({
      platform, version, previewId, configured, accepted, failed, pending, remaining, canSchedule, schedules,
      eligible: accepted + failed + pending + remaining, messages: updateMessages(version),
    }, { headers });
  } catch {
    // Provider and database errors may contain credentials or device identifiers.
    return failure(503, "Duyuru işlemi tamamlanamadı.");
  }
}
