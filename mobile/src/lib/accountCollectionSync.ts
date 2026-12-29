import { requestJson, ApiError } from "./api";
import { config } from "./config";
import { onAccountResume } from "./accountResume";
import { COLLECTION_CHANGE, applyCollectionOperations, emptyCollection, readCollection, validateCollection, writeCollection, type CollectionKind, type CollectionDocument } from "./accountCollections";
import { readSavedPlaces, validateAccountPlaces } from "./savedPlaces";
import { getSavedTravelEvents, validateAccountEvents } from "./storage";

type Remote = { revision: number; document: CollectionDocument };
type RemoteRow = Remote & { owner_id: string; kind: CollectionKind };
type Batch = { token: string; active: () => boolean; reading: boolean; task: Promise<void> };
const chains = new Map<string, Batch>();
const alwaysActive = () => true;
const validated = (kind: CollectionKind, value: unknown): value is CollectionDocument => validateCollection(value)
  && (kind === "saved_places" ? validateAccountPlaces(value) : validateAccountEvents(value));

// A JSONB round trip may reorder object keys. Day and stop order, values,
// notes and all unrelated bookmarks must still match what was submitted.
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value,i) => sameData(value,b[i]));
  if (Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b,key)
    && sameData((a as Record<string, unknown>)[key],(b as Record<string, unknown>)[key]));
}

export function syncAccountCollection(owner: string, token: string, kind: CollectionKind, active: () => boolean = alwaysActive): Promise<void> {
  const key = `${owner}:${kind}`;
  // A GET takes its edit snapshot only after the reply, so concurrent
  // callers can share it. A POST already has a fixed batch and cannot.
  const previous = chains.get(key);
  if (previous?.reading && previous.active === active && previous.token === token) return previous.task;
  const ready = previous?.active() ? previous.task : Promise.resolve();
  const task = ready.catch(() => undefined).then(async () => {
    if (!active()) return;
    // Only events had a trustworthy account-scoped legacy store. The places
    // reader never imports the old shared device list into an account.
    if (kind === "saved_events") getSavedTravelEvents(owner);
    else if (readSavedPlaces(owner).error) throw new Error("corrupt");
    const base = `${config.supabaseUrl.replace(/\/$/, "")}/rest/v1`;
    const headers = { apikey: config.supabaseAnonKey, Authorization: `Bearer ${token}` };
    for (let attempt = 0; attempt < 4 && active(); attempt++) {
      const rows = await requestJson<RemoteRow[]>(`${base}/account_collections?${new URLSearchParams({ owner_id: `eq.${owner}`, kind: `eq.${kind}`, select: "owner_id,kind,revision,document", limit: "1" })}`, { headers, cache: "no-store" });
      if (!active()) return;
      if (!Array.isArray(rows) || rows.length > 1 || (rows.length && (
        rows[0]?.owner_id !== owner || rows[0].kind !== kind || !Number.isSafeInteger(rows[0].revision)
        || rows[0].revision < 1 || !validated(kind, rows[0].document)))) throw new Error("invalid_remote");
      const remote: Remote = rows[0] ?? { revision: 0, document: emptyCollection() };
      batch.reading = false;
      const snapshot = readCollection(owner, kind);
      if (snapshot.revision !== null && snapshot.revision > remote.revision) throw new Error("stale_remote");
      if (!snapshot.pending.length && snapshot.revision === remote.revision) {
        if (!sameData(snapshot.document, remote.document)) throw new Error("inconsistent_remote");
        return;
      }
      const document = applyCollectionOperations(remote.document, snapshot.pending);
      if (!validated(kind, document)) throw new Error("invalid_local");
      let saved = remote;
      // A previous save may have succeeded just before the network failed.
      if (snapshot.pending.length && !sameData(document, remote.document)) {
        try {
          const result = await requestJson<Remote[]>(`${base}/rpc/save_account_collection`, { method: "POST", headers,
            body: { p_owner_id: owner, p_kind: kind, p_expected_revision: remote.revision, p_document: document } });
          if (!Array.isArray(result) || result.length !== 1 || !result[0]
            || !Number.isSafeInteger(result[0].revision) || result[0].revision !== remote.revision + 1
            || !sameData(result[0].document, document)) throw new Error("invalid_remote");
          saved = result[0];
        } catch (error) {
          if (!active()) return;
          if (error instanceof ApiError && (error.status === 409 || error.code === "40001") && attempt < 3) continue;
          throw error;
        }
      }
      if (!active()) return;
      const latest = readCollection(owner, kind);
      // Another tab may already have stored a later acknowledged version.
      if (latest.revision !== null && latest.revision > saved.revision) return;
      const acknowledged = new Set(snapshot.pending.map(op => op.id));
      const pending = latest.pending.filter(op => !acknowledged.has(op.id));
      const merged = pending.length ? applyCollectionOperations(saved.document, pending) : saved.document;
      if (pending.length && !validated(kind, merged)) throw new Error("invalid_local");
      writeCollection(owner, kind, { version: 1, revision: saved.revision, document: merged, pending }, true);
      return;
    }
  });
  const batch = { token, active, task, reading:true };
  chains.set(key, batch);
  void task.finally(() => { if (chains.get(key) === batch) chains.delete(key); }).catch(() => undefined);
  return task;
}
export function startAccountCollectionSync(owner: string, token: string) {
  let stopped = false;
  // Each collection has its own request and retry timer. Editing a place
  // should neither block behind nor refresh the account's event library.
  function worker(kind: CollectionKind) {
    let busy = false, edited = false, resume = false, failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async (foreground = false) => {
      if (stopped) return;
      if (busy) {
        if (foreground) resume = true;
        else edited = true;
        return;
      }
      clearTimeout(timer);
      busy = true;
      let delay: number | undefined;
      try {
        await syncAccountCollection(owner, token, kind, () => !stopped);
        // Edits arriving during the GET are already in the outgoing batch.
        if (!stopped && edited && readCollection(owner, kind).pending.length) delay = 0;
        failures = 0;
      } catch {
        delay = Math.min(300_000, 5000 * 2 ** Math.min(failures++, 6));
      } finally {
        busy = false;
        if (resume) delay = 0;
        edited = resume = false;
        if (!stopped && delay !== undefined) timer = setTimeout(() => void run(), delay);
      }
    };
    return { run, stop: () => clearTimeout(timer) };
  }
  const workers = { saved_places: worker("saved_places"), saved_events: worker("saved_events") };
  const change = (event: Event) => {
    const detail = (event as CustomEvent<{ ownerId: string; fromSync: boolean; kind: CollectionKind }>).detail;
    if (detail?.ownerId === owner && !detail.fromSync) void workers[detail.kind]?.run();
  };
  const refresh = () => { void workers.saved_places.run(true); void workers.saved_events.run(true); };
  window.addEventListener(COLLECTION_CHANGE, change);
  const stopResume = onAccountResume(refresh);
  refresh();
  return () => {
    stopped = true;
    workers.saved_places.stop();
    workers.saved_events.stop();
    stopResume();
    window.removeEventListener(COLLECTION_CHANGE, change);
  };
}
