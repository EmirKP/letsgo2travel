import type { SupabaseClient } from "@supabase/supabase-js";
import { isPushConfigured } from "./index";
import { apnsEnvironment, sendApnsNotification } from "./apns";
import { sendFcmNotification } from "./fcm";
import {
  isPushId, isUpdateLanguage, updateMessages, type UpdateLanguage, type UpdatePlatform,
} from "./update-contract";

type Recipient = { device_id: string; device_token: string; language: UpdateLanguage };

export function updateProviderConfigured(platform: UpdatePlatform) {
  const cfg = isPushConfigured();
  return platform === "ios" ? cfg.apns && apnsEnvironment() === "production" : cfg.fcm;
}

// Never call sendPushToUser here. A person's second phone may not have opted in.
export async function sendUpdateBatch(
  db: SupabaseClient, actor: string, platform: UpdatePlatform, version: string, previewId: string,
) {
  const claim = await db.rpc("claim_app_update", {
    p_preview_id: previewId, p_actor: actor, p_platform: platform, p_version: version,
  });
  if (claim.error?.code === "P0001") return "invalid-preview";
  if (claim.error || !Array.isArray(claim.data)) throw new Error("Claim failed");
  const targets: Recipient[] = claim.data;
  if (targets.length > 10 || targets.some(row => !isPushId(row?.device_id) ||
      !isUpdateLanguage(row.language) || typeof row.device_token !== "string" || !row.device_token)) {
    throw new Error("Invalid claim");
  }
  if (targets.length === 0) return "ok";

  const send = platform === "ios" ? sendApnsNotification : sendFcmNotification;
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
