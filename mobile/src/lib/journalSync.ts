import { isJournalRemoteId, readJournal, writeJournal, journalPayload, reconcileJournal, type JournalEntry } from "./travelJournal";
import { deleteUserTrip, listUserTrips, upsertUserTrip } from "./supabaseData";
import { onAccountResume } from "./accountResume";

async function listJournal(ownerId: string, accessToken: string) {
  const rows = await listUserTrips(ownerId, accessToken, "travel_journal");
  const entries = new Map<string, JournalEntry>();
  for (const item of rows) {
    const id = item.clientKey || `journal-${item.id}`;
    const title = item.tripData.title || item.title;
    if (item.userId !== ownerId || item.mobileKind !== "travel_journal" || !isJournalRemoteId(item.id)
      || entries.has(id) || typeof title !== "string" || !title.trim() || typeof item.tripData.note !== "string") {
      throw new Error("Incomplete journal response");
    }
    entries.set(id, {
      id, remoteId: item.id, title, note: item.tripData.note,
      entryDate: String(item.tripData.entry_date || item.createdAt.slice(0,10)), mood: String(item.tripData.mood || "✨"),
      place: String(item.tripData.place ?? item.destination ?? ""), countryCode: String(item.tripData.country_code || ""),
    });
  }
  return entries;
}

// Owned by App, so changing screens does not stop the queue. Account changes
// stop callbacks from an earlier session from writing into the current store.
export function startJournalSync(ownerId: string, accessToken: string) {
  let stopped = false;
  let running = false;
  let again = false;
  let refreshRemote = true;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = async () => {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    clearTimeout(timer);
    let failed = false;
    try {
      if (refreshRemote) {
        // Consume before awaiting so a foreground/online event can request a new pass.
        refreshRemote = false;
        const known = readJournal(ownerId).entries.filter(item => item.remoteId !== undefined);
        const snapshotIds = new Set(known.map(item => item.id));
        const remote = await listJournal(ownerId, accessToken);
        if (stopped) return;
        if (known.some(item => !remote.has(item.id))) {
          // Only remove synced notes absent from two complete responses. A failed
          // confirmation leaves local data untouched until the next retry.
          const confirmed = await listJournal(ownerId, accessToken);
          if (stopped) return;
          for (const [id, entry] of confirmed) remote.set(id, entry);
        }
        writeJournal(ownerId, reconcileJournal(readJournal(ownerId), [...remote.values()], snapshotIds), true);
      }
      const snapshot = readJournal(ownerId);
      for (const tombstone of snapshot.deleted) {
        if (stopped) return;
        if (tombstone.remoteId !== undefined) {
          try { await deleteUserTrip(ownerId,tombstone.remoteId,accessToken); }
          catch (error) { if ((error as { status?: number }).status !== 404) throw error; }
        }
        if (stopped) return;
        // Keep the id as a tombstone; older remote snapshots cannot resurrect it.
        if (tombstone.remoteId !== undefined) {
          const latest = readJournal(ownerId);
          latest.deleted = latest.deleted.map(item => item.id === tombstone.id && item.remoteId === tombstone.remoteId ? { id:item.id } : item);
          writeJournal(ownerId,latest,true);
        }
      }
      for (const entry of snapshot.entries.filter(item => item.remoteId === undefined)) {
        if (stopped) return;
        const current = readJournal(ownerId);
        if (current.deleted.some(item => item.id === entry.id)
          || !current.entries.some(item => item.id === entry.id && item.remoteId === undefined)) continue;
        const saved = await upsertUserTrip(ownerId,journalPayload(entry),accessToken);
        if (stopped) return;
        if (!isJournalRemoteId(saved.id) || (saved.userId !== undefined && saved.userId !== ownerId)
          || (saved.mobileKind !== undefined && saved.mobileKind !== "travel_journal")
          || (saved.clientKey !== undefined && saved.clientKey !== entry.id)) {
          throw new Error("Unexpected journal confirmation");
        }
        const next = readJournal(ownerId);
        next.entries = next.entries.map(item => item.id === entry.id ? { ...item,remoteId:saved.id } : item);
        next.deleted = next.deleted.map(item => item.id === entry.id ? { ...item,remoteId:saved.id } : item);
        writeJournal(ownerId,next,true);
      }
      failures = 0;
    } catch {
      // A write may have landed even if the reply never arrived.
      refreshRemote = true;
      failed = true;
      failures += 1;
    }
    finally {
      running = false;
      if (!stopped && (again || failed)) {
        const delay = failed ? Math.min(300_000, 5000 * 2 ** Math.min(failures - 1,6)) : 0;
        again = false; timer = setTimeout(() => void flush(),delay);
      }
    }
  };
  const changed = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.ownerId === ownerId && !detail.fromSync) void flush();
  };
  window.addEventListener("l2t:journal-change",changed);
  const stopResume = onAccountResume(() => { refreshRemote = true; void flush(); });
  void flush();
  return () => { stopped = true; clearTimeout(timer); stopResume(); window.removeEventListener("l2t:journal-change",changed); };
}
