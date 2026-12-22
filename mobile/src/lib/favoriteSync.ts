import { profileIdsForAlpha3 } from "../data/countryCodes";
import { onAccountResume } from "./accountResume";
import { reconcileProfileCountries } from "./profileCountries";
import { markFavoriteSettled, trackProfileWrite } from "./profileSync";
import { applyFavoriteEdits, getFavoriteDestinations, getPendingGuestDataSync, readFavoriteEdits, settleFavoriteEdits } from "./storage";
import { getUserProfile, updateUserProfile } from "./supabaseData";

type Result = "idle" | { saved: string[] } | "pending" | "rejected";
const running = new Map<string, Promise<Result>>();

async function commit(owner: string, token: string, snapshot?: string[]): Promise<Result> {
  const edits = readFavoriteEdits(owner);
  if (!edits.length) return "idle";
  // The guest import is an additive merge. Let it finish first so an older
  // in-flight merge cannot restore a newly deleted country after this PATCH.
  if (getPendingGuestDataSync(owner)?.profile) return "pending";
  for (let attempt = 0; attempt < 2; attempt++) {
    let submitting = false;
    let fetched: string[] | undefined;
    try {
      if (!snapshot) fetched = (await getUserProfile(owner, token))?.wishlistCountries;
      const original = snapshot ?? fetched;
      if (!original) return "pending";
      // Never replace other countries with a cached list after an offline edit.
      const base = reconcileProfileCountries(original, [], false);
      const target = applyFavoriteEdits(base, edits);
      const ids = profileIdsForAlpha3(original, target.map(item => item.alpha3));
      if (ids.length > 250) return "pending";
      submitting = true;
      const updated = await updateUserProfile(owner, { wishlistCountries: ids }, token, original);
      submitting = false;
      if (!updated) return "pending";
      // A successful HTTP response can still carry a stale representation.
      // Compare the actual account list, never a locally overlaid guest import.
      const acknowledged = new Set(reconcileProfileCountries(updated.wishlistCountries, [], false).map(item => item.alpha3));
      if (edits.some(edit => acknowledged.has(edit.alpha3) !== edit.saved)) {
        snapshot = undefined;
        continue;
      }
      const countries = reconcileProfileCountries(updated.wishlistCountries, getFavoriteDestinations(owner), Boolean(getPendingGuestDataSync(owner)?.profile));
      markFavoriteSettled(owner);
      settleFavoriteEdits(owner, edits, countries);
      return { saved: updated.wishlistCountries };
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === "conflict") { snapshot = undefined; continue; }
      // A refused edit rolls back to the base. Network, session and service
      // failures keep the desired state durable until a retry is possible.
      if (!submitting || code === "network" || code === "not_authenticated" ||
          code === "service_unavailable" || code === "not_configured") return "pending";
      // A previous PATCH may have succeeded despite a lost response. On a
      // refused retry, use this attempt's GET, never an older screen snapshot.
      if (getPendingGuestDataSync(owner)?.profile) return "pending";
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

export function flushFavorites(owner: string, token: string, snapshot?: string[]): Promise<Result> {
  const previous = running.get(owner);
  if (previous) return previous.then(() => flushFavorites(owner, token));
  const operation = commit(owner, token, snapshot).catch(() => "pending" as const)
    .finally(() => running.delete(owner));
  running.set(owner, operation);
  return trackProfileWrite(owner, operation);
}

export function startFavoriteSync(owner: string, token: string, notify: (status: "pending" | "rejected") => void) {
  let stopped = false, busy = false, again = false, failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    if (stopped) return;
    if (busy) { again = true; return; }
    busy = true;
    clearTimeout(timer);
    const outcome = await flushFavorites(owner, token);
    busy = false;
    if (stopped) return;
    if (outcome === "rejected" || (outcome === "pending" && failures === 0)) notify(outcome);
    failures = outcome === "pending" ? failures + 1 : 0;
    if (again || failures) {
      timer = setTimeout(() => void run(), again ? 0 : Math.min(300_000, 5_000 * 2 ** Math.min(failures - 1, 6)));
      again = false;
    }
  };
  const edited = (event: Event) => {
    if ((event as CustomEvent).detail?.ownerId !== owner) return;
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
    stopResume();
    clearTimeout(timer);
    window.removeEventListener("l2t:favorite-edit", edited);
  };
}
