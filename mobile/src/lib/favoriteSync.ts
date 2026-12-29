import { profileIdsForAlpha3 } from "../data/countryCodes";
import { onAccountResume } from "./accountResume";
import { reconcileProfileCountries } from "./profileCountries";
import { markFavoriteSettled, trackProfileWrite } from "./profileSync";
import { applyFavoriteEdits, getFavoriteDestinations, getPendingGuestDataSync, readFavoriteEdits, settleFavoriteEdits, type FavoriteEdit } from "./storage";
import { getUserProfile, updateUserProfile } from "./supabaseData";

type Result = "idle" | { saved: string[] } | "pending" | "rejected";
type Session = { token: string; screenCalls?: number };
type Batch = { session: Session; revisions: string[]; result: Promise<Result> };
const sessions = new Map<string, Session>();
const running = new Map<string, Batch>();

async function commit(owner: string, token: string, edits: FavoriteEdit[], active: () => boolean, snapshot?: string[]): Promise<Result> {
  // The guest import is an additive merge. Let it finish first so an older
  // in-flight merge cannot restore a newly deleted country after this PATCH.
  const paused = () => !active() || getPendingGuestDataSync(owner)?.profile;
  if (paused()) return "pending";
  // Another tab can finish this batch (and a newer one) during our PATCH.
  // Never replace its base once those countries have left the local queue.
  // A new tap for the same country remains an overlay with its own revision.
  const visible = () => new Set(getFavoriteDestinations(owner).map(item => item.alpha3));
  let before: Set<string>;
  const superseded = (): "idle" | "pending" | undefined => {
    const latest = readFavoriteEdits(owner);
    if (!latest.length) return "idle";
    if (latest.length === edits.length && latest.every((item,i) => item.revision === edits[i].revision)) return;
    const pending = new Set(latest.map(edit => edit.alpha3));
    if (edits.some(edit => !pending.has(edit.alpha3))) return "pending";
    // Repeated taps can reintroduce the same country after another tab
    // committed the old batch. Check for changes outside the current queue.
    const after = visible();
    for (const code of before) if (!pending.has(code) && !after.has(code)) return "pending";
    for (const code of after) if (!pending.has(code) && !before.has(code)) return "pending";
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    let submitting = false;
    let fetched: string[] | undefined;
    try {
      if (!snapshot) {
        const profile = await getUserProfile(owner, token);
        if (!profile || (profile.id !== undefined && profile.id !== owner) || paused()) return "pending";
        fetched = profile.wishlistCountries;
        // The request may span more taps or a save in a second tab. Submit
        // only the latest outstanding edits against this confirmed base.
        edits = readFavoriteEdits(owner);
        if (!edits.length) return "idle";
      }
      const original = snapshot ?? fetched;
      if (!original) return "pending";
      // Never replace other countries with a cached list after an offline edit.
      const base = reconcileProfileCountries(original, [], false);
      const target = applyFavoriteEdits(base, edits);
      const ids = profileIdsForAlpha3(original, target.map(item => item.alpha3));
      if (ids.length > 250) return "pending";
      before = visible();
      submitting = true;
      const updated = await updateUserProfile(owner, { wishlistCountries: ids }, token, original);
      submitting = false;
      if (!updated || (updated.id !== undefined && updated.id !== owner) || paused()) return "pending";
      const stale = superseded();
      if (stale) return stale;
      // A successful HTTP response can still carry a stale representation.
      // Compare the actual account list, never a locally overlaid guest import.
      const countries = reconcileProfileCountries(updated.wishlistCountries, [], false);
      const acknowledged = new Set(countries.map(item => item.alpha3));
      const confirmedIds = new Set(updated.wishlistCountries);
      if (confirmedIds.size !== ids.length || ids.some(id => !confirmedIds.has(id)) ||
          edits.some(edit => acknowledged.has(edit.alpha3) !== edit.saved)) {
        snapshot = undefined;
        continue;
      }
      markFavoriteSettled(owner);
      settleFavoriteEdits(owner, edits, countries);
      return { saved: updated.wishlistCountries };
    } catch (error) {
      if (!active()) return "pending";
      const code = (error as { code?: string })?.code;
      if (code === "conflict") { snapshot = undefined; continue; }
      // A refused edit rolls back to the base. Network, session and service
      // failures keep the desired state durable until a retry is possible.
      if (!submitting || code === "network" || code === "not_authenticated" ||
          code === "service_unavailable" || code === "not_configured") return "pending";
      // A previous PATCH may have succeeded despite a lost response. On a
      // refused retry, use this attempt's GET, never an older screen snapshot.
      if (paused()) return "pending";
      const stale = superseded();
      if (stale) return stale;
      const confirmed = fetched && reconcileProfileCountries(fetched, [], false);
      markFavoriteSettled(owner);
      settleFavoriteEdits(owner, edits, confirmed);
      if (fetched && confirmed && edits.every(edit => confirmed.some(item => item.alpha3 === edit.alpha3) === edit.saved)) {
        return { saved: fetched };
      }
      return "rejected";
    }
  }
  return "pending";
}

function enqueue(owner: string, token: string, session: Session, snapshot?: string[]): Promise<Result> {
  const active = () => session === sessions.get(owner) && token === session.token;
  if (!active()) return Promise.resolve("pending");
  let edits: FavoriteEdit[];
  try { edits = readFavoriteEdits(owner); }
  catch { return Promise.resolve("pending"); }
  const revisions = edits.map(edit => edit.revision);
  const previous = running.get(owner);
  // A disconnected session can still be waiting for a network timeout.
  // It no longer owns the queue and may neither block nor clear its successor.
  if (previous?.session === session) {
    if (revisions.length === previous.revisions.length
      && revisions.every((id,i) => id === previous.revisions[i])) return previous.result;
    return previous.result.then(() => enqueue(owner, token, session));
  }
  if (!revisions.length) return Promise.resolve("idle");
  const operation = commit(owner, token, edits, active, snapshot).catch(() => "pending" as const)
    .finally(() => { if (running.get(owner)?.result === operation) running.delete(owner); });
  running.set(owner, { session, revisions, result: operation });
  return trackProfileWrite(owner, operation);
}

export function flushFavorites(owner: string, token: string, snapshot?: string[]): Promise<Result> {
  const current = sessions.get(owner);
  if (current && current.screenCalls === undefined) return enqueue(owner, token, current, snapshot);
  // A screen may save before the app's lazy account listener has loaded.
  // Give these calls a temporary session so login can still invalidate them.
  const session: Session = current?.token === token ? current : { token };
  sessions.set(owner, session);
  session.screenCalls = (session.screenCalls ?? 0) + 1;
  const result = enqueue(owner, token, session, snapshot);
  const release = () => {
    session.screenCalls = (session.screenCalls ?? 1) - 1;
    if (!session.screenCalls && sessions.get(owner) === session) sessions.delete(owner);
  };
  void result.then(release, release);
  return result;
}

export function startFavoriteSync(owner: string, token: string, notify: (status: "pending" | "rejected") => void) {
  const session = { token };
  sessions.set(owner, session);
  let stopped = false, busy = false, again = false, failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    if (stopped || session !== sessions.get(owner)) return;
    if (busy) { again = true; return; }
    busy = true;
    clearTimeout(timer);
    const outcome = await enqueue(owner, token, session);
    busy = false;
    if (stopped || session !== sessions.get(owner)) return;
    if (outcome === "rejected" || (outcome === "pending" && failures === 0)) notify(outcome);
    failures = outcome === "pending" ? failures + 1 : 0;
    if (again || failures) {
      timer = setTimeout(() => void run(), again ? 0 : Math.min(300_000, 5_000 * 2 ** Math.min(failures - 1, 6)));
      again = false;
    }
  };
  const edited = (event: Event) => {
    if ((event as CustomEvent).detail?.ownerId !== owner) return;
    if (busy) { again = true; return; }
    clearTimeout(timer);
    // Batch rapid taps. Explore can also commit immediately using its
    // existing server snapshot. The queue is checked again before writing.
    timer = setTimeout(() => void run(), 400);
  };
  window.addEventListener("l2t:favorite-edit", edited);
  const stopResume = onAccountResume(() => void run());
  void run();
  return () => {
    stopped = true;
    if (sessions.get(owner) === session) sessions.delete(owner);
    stopResume();
    clearTimeout(timer);
    window.removeEventListener("l2t:favorite-edit", edited);
  };
}
