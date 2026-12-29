import { isCalendarDate, localIsoDate } from "./dates";

export type JournalEntry = {
  id: string; remoteId?: string | number; title: string; note: string;
  place: string; countryCode: string; entryDate: string; mood: string;
};
export type JournalStore = { entries: JournalEntry[]; deleted: Array<{ id: string; remoteId?: string | number }> };
const key = (ownerId?: string | null) => `l2t.mobile.travel-journal.v2:${ownerId || "guest"}`;
const legacyKey = (ownerId?: string | null) => `l2t.mobile.travel-journal.v1:${ownerId || "guest"}`;

export function isJournalStorageKey(changed: string | null, ownerId?: string | null) {
  return changed === null || changed === key(ownerId) || changed === legacyKey(ownerId);
}

export function isJournalRemoteId(id: unknown): id is number | string {
  return typeof id === "number" ? Number.isSafeInteger(id) && id > 0 : typeof id === "string" && /^[1-9]\d*$/.test(id);
}

function assertJournal({ entries, deleted }: JournalStore, legacy = false) {
  // One key must never simultaneously identify a live note and a deletion.
  const keys = new Set<string>();
  const remoteIds = new Set<string>();
  const unique = (item: JournalStore["deleted"][number]) => {
    if (typeof item?.id !== "string" || !item.id.trim() || keys.has(item.id)) return false;
    keys.add(item.id);
    if (item.remoteId !== undefined) {
      if (!isJournalRemoteId(item.remoteId) || remoteIds.has(String(item.remoteId))) return false;
      remoteIds.add(String(item.remoteId));
    }
    return true;
  };
  if (!Array.isArray(entries) || !Array.isArray(deleted) || !deleted.every(unique)
    || !entries.every(entry => unique(entry) && typeof entry.title === "string"
      && (typeof entry.note === "string" || (legacy && entry.note === undefined)))) {
    throw new Error("Invalid journal data");
  }
}

export function readJournal(ownerId?: string | null): JournalStore {
  const raw = localStorage.getItem(key(ownerId)) ?? localStorage.getItem(legacyKey(ownerId)) ?? "[]";
  const value = JSON.parse(raw);
  const legacy = Array.isArray(value);
  const entries = legacy ? value : value?.entries;
  const deleted = legacy ? [] : value?.deleted;
  // A partial read must not turn into an empty store on the next save or sync.
  assertJournal({ entries, deleted }, legacy);
  return {
    entries: entries.map((entry: JournalEntry) => ({
      ...entry, note: entry.note ?? "",
      entryDate: isCalendarDate(entry.entryDate) ? entry.entryDate : "", mood: String(entry.mood || "✨"),
    })),
    deleted,
  };
}

export function writeJournal(ownerId: string | null | undefined, value: JournalStore, fromSync = false) {
  // One write commits entries and tombstones together. Never truncate memories.
  assertJournal(value);
  localStorage.setItem(key(ownerId), JSON.stringify(value));
  window.dispatchEvent(new CustomEvent("l2t:journal-change", { detail: { ownerId: ownerId || null, fromSync } }));
}

export function validJournalDraft(title: string, note: string, date: string, today = localIsoDate()) {
  return title.trim().length >= 2 && note.trim().length >= 2 && isCalendarDate(date) && date <= today;
}

export function journalPayload(entry: JournalEntry) {
  return { title: entry.title, destination: entry.place || "Seyahat günlüğü", mobileKind: "travel_journal" as const, clientKey: entry.id,
    tripData: { title: entry.title, note: entry.note, entry_date: entry.entryDate, mood: entry.mood, place: entry.place, country_code: entry.countryCode } };
}

export function reconcileJournal(local: JournalStore, remote: JournalEntry[], snapshotIds: Set<string>): JournalStore {
  const deletedIds = new Set(local.deleted.map(item => item.id));
  const localById = new Map(local.entries.map(item => [item.id,item]));
  const remoteById = new Map(remote.map(item => [item.id, item]));
  // An upload can commit before the connection drops. A later local deletion
  // then knows only the client key. Match it before the deletion queue runs.
  const deleted = local.deleted.map(item => {
    const remoteId = remoteById.get(item.id)?.remoteId;
    return item.remoteId === undefined && remoteId !== undefined ? { ...item, remoteId } : item;
  });
  return { deleted, entries: [
    ...remote.filter(item => !deletedIds.has(item.id)).map(item => localById.get(item.id)?.remoteId === undefined && localById.has(item.id) ? { ...localById.get(item.id)!, remoteId: item.remoteId } : item),
    ...local.entries.filter(item => !deletedIds.has(item.id) && !remoteById.has(item.id) && (item.remoteId === undefined || !snapshotIds.has(item.id))),
  ].sort((a,b) => b.entryDate.localeCompare(a.entryDate)) };
}
