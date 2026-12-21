import type { SupabaseClient } from "@supabase/supabase-js";
import { isPushConfigured } from "./index";
import { apnsEnvironment, sendApnsNotification } from "./apns";
import { prepareFcmSender } from "./fcm";
import {
  isPushId, isUpdateLanguage, isUpdateSchedule, updateMessages, type UpdateLanguage, type UpdatePlatform, type UpdateSchedule,
} from "./update-contract";

type Recipient = { device_id: string; device_token: string; language: UpdateLanguage };

export function updateProviderConfigured(platform: UpdatePlatform) {
  const cfg = isPushConfigured();
  return platform === "ios" ? cfg.apns && apnsEnvironment() === "production" : cfg.fcm;
}

export function updateSchedulingEnabled() {
  return process.env.UPDATE_SCHEDULING_ENABLED === "true" && !!process.env.CRON_SECRET;
}

export async function activeUpdateSchedules(db: SupabaseClient): Promise<UpdateSchedule[]> {
  const { data, error } = await db.from("push_update_schedules")
    .select("id,platform,version,sendAt:send_at,state").in("state", ["queued", "running"]).order("send_at");
  if (error || !Array.isArray(data) || !data.every(isUpdateSchedule)) throw new Error("Schedule lookup failed");
  return data;
}

// Never call sendPushToUser here. A person's second phone may not have opted in.
export async function sendUpdateBatch(
  db: SupabaseClient, platform: UpdatePlatform, version: string,
  source: { actor: string; previewId: string } | { scheduleId: string },
) {
  const scheduled = "scheduleId" in source;
  if (scheduled && !updateSchedulingEnabled()) return "disabled";

  // No access-token round trip between the database permission check and handoff.
  const fcm = platform === "android" && updateProviderConfigured(platform) ? await prepareFcmSender() : null;
  const send = platform === "ios" && updateProviderConfigured(platform) ? sendApnsNotification : fcm?.ok ? fcm.send : null;
  if (!send) {
    if (scheduled) {
      const { error } = await db.rpc("finish_scheduled_app_update", { p_id: source.scheduleId, p_state: "unavailable" });
      if (error) throw new Error("Schedule settlement failed");
    }
    return "provider-error";
  }
  const common = { p_platform: platform, p_version: version };
  const claim = scheduled
    ? await db.rpc("claim_scheduled_app_update", { ...common, p_id: source.scheduleId })
    : await db.rpc("claim_app_update", { ...common, p_preview_id: source.previewId, p_actor: source.actor });
  if (claim.error?.code === "P0001") return "invalid-preview";
  if (claim.error || !Array.isArray(claim.data)) throw new Error("Claim failed");
  const targets: Recipient[] = claim.data;
  if (targets.length > 10 || targets.some(row => !isPushId(row?.device_id) ||
      !isUpdateLanguage(row.language) || typeof row.device_token !== "string" || !row.device_token)) {
    throw new Error("Invalid claim");
  }
  const result = targets.length ? await deliver(db, send, version, targets) : "ok";
  if (scheduled) {
    const { error } = await db.rpc("finish_scheduled_app_update", {
      p_id: source.scheduleId, p_state: result === "provider-error" ? "failed" : targets.length === 10 ? "queued" : "done",
    });
    if (error) throw new Error("Schedule settlement failed");
  }
  return result;
}

async function deliver(db: SupabaseClient, send: typeof sendApnsNotification, version: string, targets: Recipient[]) {
  const messages = updateMessages(version);
  const accepted: string[] = [], failed: string[] = [], expired: string[] = [];
  // Claim just before handoff, then start all transports without an intervening wait.
  // A timeout is not a rejection. Keep it pending and never automatically retry.
  await Promise.allSettled(targets.map(async target => {
    const result = await send(target.device_token, {
      ...messages[target.language], data: { screen: "app-update", version },
    });
    if (result.ok) {
      accepted.push(target.device_id);
    } else if (!["apns_timeout", "apns_connection_error", "apns_stream_error", "fcm_network_error"].includes(result.reason ?? "")) {
      failed.push(target.device_id);
      if (result.reason === "apns_Unregistered" || result.reason === "fcm_UNREGISTERED") {
        expired.push(target.device_id);
      }
    }
  }));
  const { error } = await db.rpc("finish_app_update", {
    p_version: version, p_accepted: accepted, p_failed: failed, p_expired: expired,
  });
  if (error) throw new Error("Settlement failed");
  // Do not burn through the rest of the audience during a provider outage.
  return accepted.length === 0 && expired.length !== targets.length ? "provider-error" : "ok";
}
