import { randomUUID } from "node:crypto";
import { currentFlightTime, FLIGHT_STATUS_FRESHNESS_MS } from "./flight-progress";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LiveActivityUpdatePayload, LiveActivityEndPayload } from "./push/apns";
import type { FlightMatch } from "./flight-lookup";
import type { flightLookupSettings } from "./flight-lookup-access";
import { boundedWait } from "./bounded-wait";
import { refreshFlight } from "./flight-refresh-service";

type Settings = NonNullable<ReturnType<typeof flightLookupSettings>>;
type Job = { trip_id: string; user_id: string; lease_id: string; generation: number };
type Envelope = { tripId: string; userId: string; generation: number; terminal: boolean; flight: FlightMatch | null; expiresAt: string | null; language: string; tokens: { id: string }[] };
type Transport = (token: string, payload: LiveActivityUpdatePayload | LiveActivityEndPayload) => Promise<{ ok: boolean; shouldDisableToken: boolean }>;

const alertCopy = {
  tr: { title: "Uçuş güncellemesi", gate: "Biniş kapısı değişti.", time: "Uçuş saati değişti.", status: "Uçuş durumu değişti.", check: "Havayolundan doğrula." },
  en: { title: "Flight update", gate: "Your boarding gate changed.", time: "Your flight time changed.", status: "Your flight status changed.", check: "Check with your airline." },
  sq: { title: "Përditësim fluturimi", gate: "Porta e imbarkimit ndryshoi.", time: "Orari i fluturimit ndryshoi.", status: "Statusi i fluturimit ndryshoi.", check: "Konfirmo me kompaninë ajrore." },
  ro: { title: "Actualizare zbor", gate: "Poarta de îmbarcare s-a schimbat.", time: "Ora zborului s-a schimbat.", status: "Starea zborului s-a schimbat.", check: "Verifică la compania aeriană." },
};

// Keep the itinerary, actual times and gate out of the lock-screen alert.
function flightChange(before: FlightMatch | null, after: FlightMatch, language: string) {
  const a = before?.progress, b = after.progress;
  if (!before || !a?.sourceUpdatedAt || !b?.sourceUpdatedAt || !(Date.parse(b.sourceUpdatedAt) > Date.parse(a.sourceUpdatedAt))) return;
  const gate = a.departureGate && b.departureGate && a.departureGate !== b.departureGate && b.phase === "upcoming";
  const time = (["departure", "arrival"] as const).some(movement => {
    if (movement === "departure" && b.phase === "en-route") return false;
    const delta = Date.parse(currentFlightTime(after, movement)) - Date.parse(currentFlightTime(before, movement));
    return Math.abs(delta) >= 60_000;
  });
  const copy = alertCopy[language === "tr" || language === "ro" || language === "sq" ? language : "en"];
  const changes = [gate && copy.gate, time && copy.time, !gate && !time && a.status !== b.status && copy.status].filter(Boolean);
  if (changes.length) return { title: copy.title, body: [...changes, copy.check].join(" ") };
}

/** This worker only updates existing activities. A lease, token/session fence and
 * monotonic APNs timestamp prevent delayed work from restarting a closed card. */
export async function runFlightRefreshCron(supabase: SupabaseClient, settings: Settings, send: Transport,
  options: { refresh?: typeof refreshFlight; clock?: () => number; softDeadlineMs?: number } = {}) {
  const summary = { claimed: 0, refreshed: 0, sent: 0, ended: 0, skipped: 0, failed: 0, deferred: 0 };
  if (settings.mode !== "commercial" || !settings.nativeDisplayAllowed) return summary;
  const clock = options.clock || Date.now, deadline = clock() + Math.min(45000, Math.max(1, options.softDeadlineMs ?? 45000));
  const refresh = options.refresh || refreshFlight;
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const signal = AbortSignal.timeout(3000);
    const result = await boundedWait(supabase.rpc(name, args).abortSignal(signal), signal);
    if (result.error) throw new Error("flight-background-storage");
    return result.data;
  };
  const jobs = await rpc("claim_flight_change_refresh_batch", { p_limit: 10 }) as Job[];
  if (!Array.isArray(jobs) || jobs.length > 10) throw new Error("flight-background-batch");
  summary.claimed = jobs.length;
  const work = async (job: Job) => {
    if (clock() > deadline - 25000) { summary.deferred++; return; }
    try {
      const read = async () => {
        const entry = await rpc("read_flight_native_refresh", { p_trip_id: job.trip_id, p_lease_id: job.lease_id }) as Envelope | null;
        return entry && entry.tripId === job.trip_id && entry.userId === job.user_id && Array.isArray(entry.tokens) && entry.tokens.length ? entry : null;
      };
      const before = await read();
      if (!before) { summary.skipped++; return; }
      if (!before.terminal) {
        const result = await refresh(supabase, job.user_id, job.trip_id, job.lease_id, settings, async () => {
          const current = await read();
          return !!current && !current.terminal && current.generation === before.generation && current.flight?.nativeDisplayAllowed === true;
        });
        if (result.body.code === "refresh-inactive") { summary.skipped++; return; }
        if (result.status !== 200) { summary.failed++; return; }
        if (result.body.cached !== true) summary.refreshed++;
      }
      const latest = await read();
      if (!latest) { summary.skipped++; return; }
      const f = latest.flight, p = f?.progress, now = clock();
      if (!Number.isSafeInteger(latest.generation) || latest.generation * 1000 > now + 30000) { summary.skipped++; return; }
      // Retrieval does not make an old source fresh. Unknown/stale provider
      // status does not refresh an OS card as though it were a new observation.
      if (!latest.terminal && (!f || f.nativeDisplayAllowed !== true || !p?.sourceUpdatedAt || !p.freshUntil
        || !(Date.parse(p.freshUntil) > now) || !latest.expiresAt || !(Date.parse(latest.expiresAt) > now)
        || !(Date.parse(p.sourceUpdatedAt) > now - FLIGHT_STATUS_FRESHNESS_MS && Date.parse(p.sourceUpdatedAt) <= now + 30_000)
        || (before.flight?.progress?.sourceUpdatedAt && Date.parse(p.sourceUpdatedAt) < Date.parse(before.flight.progress.sourceUpdatedAt))
        || (p.phase !== "upcoming" && p.phase !== "en-route"))) { summary.skipped++; return; }
      const alert = f && !latest.terminal && flightChange(before.flight, f, latest.language);
      const payload: LiveActivityUpdatePayload | LiveActivityEndPayload = latest.terminal
        ? { event: "end", collapseId: `fl-${job.trip_id}`, timestampMs: latest.generation * 1000, departureAtMs: 0 }
        : { event: "update", collapseId: `fl-${job.trip_id}`, timestampMs: latest.generation * 1000,
          departureAtMs: Date.parse(f!.departureAt), arrivalAtMs: Date.parse(f!.arrivalAt),
          provider: { status: p!.status, updatedAtMs: Date.parse(p!.sourceUpdatedAt!), freshUntilMs: Date.parse(p!.freshUntil!), expiresAtMs: Date.parse(latest.expiresAt!),
            ...(p!.departure.revisedAt ? { revisedDepartureAtMs: Date.parse(p!.departure.revisedAt), departureKind: p!.departure.revisedKind || "unknown" } : {}),
            ...(p!.arrival.revisedAt ? { revisedArrivalAtMs: Date.parse(p!.arrival.revisedAt), arrivalKind: p!.arrival.revisedKind || "unknown" } : {}) },
          ...(alert ? { alert } : {}) };
      const deliver = async (token: { id: string }) => {
        if (clock() > deadline - 12000) { summary.deferred++; return; }
        const claim = randomUUID();
        const value = await rpc("claim_flight_native_delivery", { p_trip_id: job.trip_id, p_lease_id: job.lease_id, p_generation: latest.generation, p_token_id: token.id, p_claim_id: claim });
        if (typeof value !== "string" || !value) { summary.skipped++; return; }
        let result = { ok: false, shouldDisableToken: false };
        try {
          // A withdrawal can invalidate the lease while the claim response is
          // in transit. Recheck this specific device and observation before send.
          const current = await read();
          const sendingAt = clock();
          if (!current || current.generation !== latest.generation || current.terminal !== latest.terminal
            || !current.tokens.some(item => item.id === token.id)
            || (!latest.terminal && !(Date.parse(p!.freshUntil!) > sendingAt && Date.parse(latest.expiresAt!) > sendingAt))) {
            summary.skipped++;
            return;
          }
          if (sendingAt > deadline - 12000) { summary.deferred++; return; }
          result = await boundedWait(send(value, payload), AbortSignal.timeout(11000));
        } catch { /* a failed recheck or transport must never count as sent */ }
        finally {
          await rpc("settle_flight_native_delivery", { p_trip_id: job.trip_id, p_token_id: token.id, p_claim_id: claim, p_sent: result.ok, p_disable: result.shouldDisableToken });
        }
        if (result.ok) { summary.sent++; if (latest.terminal) summary.ended++; } else summary.failed++;
      };
      const tokens = latest.tokens.slice(0, 10);
      for (let i = 0; i < tokens.length; i += 2) {
        const results = await Promise.allSettled(tokens.slice(i, i + 2).map(deliver));
        for (const result of results) if (result.status === "rejected") summary.failed++;
      }
    } catch { summary.failed++; }
    finally {
      try { await rpc("release_flight_native_refresh", { p_trip_id: job.trip_id, p_lease_id: job.lease_id }); } catch { /* bounded lease expires without a false success */ }
    }
  };
  for (let i = 0; i < jobs.length; i += 2) await Promise.allSettled(jobs.slice(i, i + 2).map(work));
  return summary;
}
