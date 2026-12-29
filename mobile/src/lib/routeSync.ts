import type { SavedRoutePlan } from "../types";
import { onAccountResume } from "./accountResume";
import { getSavedRoutePlans } from "./storage";
import { acknowledgeRoute, queueRouteSave, readableSavedRoute, readRouteOutbox, writeRouteOutbox } from "./routeOutbox";
import { deleteUserRouteByClientKey, deleteUserTrip, listUserTrips, upsertUserTrip, type UserTripData } from "./supabaseData";

// All route writers, including guest imports, share one chain per account.
const chains = new Map<string, Promise<unknown>>();
function serial<T>(owner: string, run: () => Promise<T>): Promise<T> {
  const previous = chains.get(owner) || Promise.resolve();
  const operation = previous.catch(() => undefined).then(run);
  chains.set(owner, operation);
  void operation.finally(() => { if (chains.get(owner) === operation) chains.delete(owner); }).catch(() => undefined);
  return operation;
}

function remoteRoute(item: UserTripData): SavedRoutePlan | null {
  const plan = item.tripData?.plan as SavedRoutePlan["plan"] | undefined;
  if (!item.clientKey || !Array.isArray(plan?.routes) || !plan.routes.length) return null;
  const savedAt = item.tripData.saved_at;
  const route = { id: item.clientKey, createdAt: typeof savedAt === "string" && savedAt ? savedAt : item.createdAt || "", input: item.tripData.input as SavedRoutePlan["input"], plan };
  // A malformed server row must not make the whole local queue unreadable.
  return readableSavedRoute(route) ? route : null;
}

function routeTime(route: SavedRoutePlan): number | null {
  // Editing a map preserves its creation date. Never substitute that date for
  // an unknown edit time. Legacy text-only plans still use their original date.
  const map = route.plan.routes[0]?.mapJourney;
  const stamp = map ? map.updatedAt : route.createdAt;
  if (typeof stamp !== "string") return null;
  const time = Date.parse(stamp);
  if (!Number.isFinite(time)) return null;
  if (map) {
    const iso = new Date(time).toISOString();
    if (stamp !== iso && stamp !== iso.replace(".000Z", "Z")) return null;
  }
  return time;
}

function routeVersion(route: SavedRoutePlan) {
  return { time: routeTime(route), hasMap: Boolean(route.plan.routes[0]?.mapJourney) };
}

function canReplace(previous: ReturnType<typeof routeVersion> | undefined, route: SavedRoutePlan) {
  if (previous?.time == null) return true;
  const incoming = routeVersion(route);
  return incoming.time !== null && incoming.time >= previous.time && (!previous.hasMap || incoming.hasMap);
}

async function readAccountRoutes(owner: string, token: string) {
  const rows = await listUserTrips(owner, token, "route_plan");
  // A mixed response is not evidence of any additions or removals for this account.
  if (rows.some(row => row.userId !== owner)) throw new Error("Unexpected route owner");
  return rows;
}

async function flush(owner: string, token: string, active: () => boolean) {
  // Older versions did not keep a retry queue. Adopt their local copies once.
  const tracked = readRouteOutbox(owner);
  for (const route of getSavedRoutePlans(owner)) {
    if (!tracked[route.id] && !readRouteOutbox(owner)[route.id]) queueRouteSave(owner, route);
  }
  let failure: unknown;
  // Re-read before every operation. A delete made during an upload wins.
  for (let pass = 0; pass < 3 && active(); pass++) {
    const pending = Object.entries(readRouteOutbox(owner)).filter(([, item]) => item.pending);
    if (!pending.length) break;
    for (const [id, snapshot] of pending) {
      if (!active()) return;
      const current = readRouteOutbox(owner)[id];
      if (!current || current.revision !== snapshot.revision) continue;
      try {
        if (current.kind === "delete") {
          if (current.remoteId !== undefined) {
            try { await deleteUserTrip(owner, current.remoteId, token); }
            catch (error) { if ((error as { status?: number }).status !== 404) throw error; }
          } else await deleteUserRouteByClientKey(owner, id, token);
        } else {
          const { route } = current;
          await upsertUserTrip(owner, {
            title: route.plan.routes.map(item => item.name).join(" · ").slice(0, 160),
            // Map itineraries know their city without necessarily having a
            // country. Keep that genuine label valid for the shared trip RPC.
            destination: route.plan.routes.map(item => item.country?.trim() || item.cityOrRegion?.trim() || item.name).join(" · ").slice(0, 160),
            mobileKind: "route_plan", clientKey: id,
            tripData: { input: route.input, plan: route.plan, source: "mobile", saved_at: route.createdAt },
          }, token);
        }
        if (!active()) return;
        acknowledgeRoute(owner, id, current.revision);
      } catch (error) { failure = error; }
    }
    if (failure) break;
  }
  if (failure) throw failure;
}

export function syncRoutePlan(owner: string, token: string, route: SavedRoutePlan) {
  // A pending delete is intentional, including when a guest-import retry arrives.
  if (!readRouteOutbox(owner)[route.id]) queueRouteSave(owner, route);
  return serial(owner, () => flush(owner, token, () => true));
}

export function syncSavedRoutes(owner: string, token: string, active: () => boolean = () => true) {
  return serial(owner, async () => {
    if (!active()) return;
    await flush(owner, token, active);
    if (!active()) return;
    const snapshot = readRouteOutbox(owner);
    let rows = await readAccountRoutes(owner, token);
    if (!active()) return;
    const remoteIds = new Set(rows.map(row => row.clientKey));
    // Recheck an unexpected omission once before hiding a previously visible
    // route. Normal syncs and newly acknowledged writes need no extra request.
    if (Object.entries(snapshot).some(([id, op]) => op.kind === "save" && !op.pending && !op.newlyUploaded && !remoteIds.has(id))) {
      const confirmation = await readAccountRoutes(owner, token);
      if (!active()) return;
      // Either list can be incomplete. Keep new plans and the freshest valid
      // edit from both reads, not just their IDs. Only use the confirmation
      // to replay an explicit delete against a reappearing server record.
      const combined = new Map<string, UserTripData>();
      for (const row of rows) {
        if (!row.clientKey) continue;
        const op = snapshot[row.clientKey];
        if (op?.kind !== "delete" || op.observedOnly) combined.set(row.clientKey, row);
      }
      for (const row of confirmation) {
        if (!row.clientKey) continue;
        remoteIds.add(row.clientKey);
        const earlier = combined.get(row.clientKey);
        const previous = earlier && remoteRoute(earlier);
        if (previous) {
          const next = remoteRoute(row);
          if (!next || !canReplace(routeVersion(previous), next)) continue;
        }
        combined.set(row.clientKey, row);
      }
      rows = [...combined.values()];
    }
    const box = readRouteOutbox(owner);
    for (const [id, operation] of Object.entries(snapshot)) {
      if (box[id]?.revision !== operation.revision || operation.pending) continue;
      if (operation.kind === "save" && !remoteIds.has(id)) {
        // The first list after an acknowledged upsert can predate the write.
        // Later absences hide local copies, but never authorize a server DELETE.
        box[id] = operation.newlyUploaded
          ? { kind: "save", route: operation.route, revision: operation.revision, pending: false }
          : { kind: "delete", observedOnly: true, pending: false, revision: operation.revision, lastSeen: routeVersion(operation.route) };
      }
    }
    for (const row of rows) {
      const route = remoteRoute(row);
      if (!route) continue;
      const operation = box[route.id];
      if (operation?.kind === "delete" && !operation.observedOnly) {
        // Only explicit user deletes are replayed against a late upload.
        box[route.id] = { ...operation, remoteId: row.id, pending: true };
      } else if (!operation?.pending && operation?.revision === snapshot[route.id]?.revision) {
        // Missing snapshots may be followed by an older page after reconnect.
        const previous = operation?.kind === "save" ? routeVersion(operation.route) : operation?.lastSeen;
        if (!canReplace(previous, route)) continue;
        box[route.id] = { kind: "save", route, revision: operation?.revision || `remote:${row.id}`, pending: false };
      }
    }
    writeRouteOutbox(owner, box, true);
    await flush(owner, token, active);
  });
}

export function startRouteSync(owner: string, token: string) {
  let stopped = false, running = false, again = false, failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true; clearTimeout(timer);
    let failed = false;
    try { await syncSavedRoutes(owner, token, () => !stopped); failures = 0; }
    catch { failed = true; failures++; }
    finally {
      running = false;
      if (!stopped && (failed || again)) {
        again = false;
        timer = setTimeout(() => void run(), failed ? Math.min(300_000, 5000 * 2 ** Math.min(failures - 1, 6)) : 0);
      }
    }
  };
  const changed = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.ownerId === owner && !detail.fromSync) void run();
  };
  window.addEventListener("l2t:route-change", changed);
  const stopResume = onAccountResume(() => { void run(); });
  void run();
  return () => { stopped = true; clearTimeout(timer); stopResume(); window.removeEventListener("l2t:route-change", changed); };
}
