import { translateCopy } from "./locale";
import { addPluginListener, isNativePlatform, plugin } from "./capacitor";
import { hasEventTime } from "../../../lib/event-time";
import type { TravelEvent } from "../types";
import { COLLECTION_CHANGE, readCollection } from "./accountCollections";

type LocalNotificationsSurface = {
  checkPermissions?: () => Promise<{ display?: string }>;
  requestPermissions?: () => Promise<{ display?: string }>;
  schedule?: (options: { notifications: Array<Record<string, unknown>> }) => Promise<void>;
  cancel?: (options: { notifications: Array<{ id: number }> }) => Promise<void>;
  getPending?: () => Promise<{ notifications: Array<{ id: number }> }>;
};
const REMINDER_STORE_KEY = "l2t.mobile.event-reminders.v1";
type StoredReminder = { id: number; eventId: string; startsAt: string; updatedAt: string; status: TravelEvent["status"]; ownerId?: string; pendingCancel?: boolean; timePrecision?: "exact" | "date" };
let revision = 0;
let session: { owner: string } | undefined;
const turningOff = new Map<string, symbol>();
// A device can run out of space while the native plugin is also offline.
// Preserve the intent in this session until a full registry write succeeds.
const unsavedCancellations = new Set<string>();
function recordKey(item: StoredReminder) {
  return JSON.stringify([item.ownerId || "guest", item.eventId, item.id, item.startsAt, item.updatedAt]);
}
function active(owner: string) {
  const started = session;
  return () => (!started || started === session) && (!session || session.owner === owner);
}
function announce() {
  revision++;
  window.dispatchEvent(new CustomEvent("l2t:event-reminders-change"));
}
function readReminders(): StoredReminder[] {
  const value = JSON.parse(window.localStorage.getItem(REMINDER_STORE_KEY) || "[]");
  if (!Array.isArray(value) || value.some(item => !Number.isInteger(item?.id) || typeof item.eventId !== "string"
      || (item.ownerId != null && typeof item.ownerId !== "string")
      || (item.pendingCancel !== undefined && typeof item.pendingCancel !== "boolean"))
    || new Set(value.map(item => item.id)).size !== value.length) throw new Error("Reminder registry cannot be read");
  if (!unsavedCancellations.size) return value;
  return value.map(item => unsavedCancellations.has(recordKey(item)) ? { ...item, pendingCancel: true } : item);
}
function writeReminders(reminders: StoredReminder[]) {
  window.localStorage.setItem(REMINDER_STORE_KEY, JSON.stringify(reminders));
  unsavedCancellations.clear();
  announce();
}
async function pendingIds() {
  const notifications = plugin("LocalNotifications") as LocalNotificationsSurface | undefined;
  if (!notifications?.getPending) return null;
  const list = (await notifications.getPending()).notifications;
  if (!Array.isArray(list) || list.some(item => !Number.isInteger(item?.id))) throw new Error("Invalid pending notification list");
  return new Set(list.map(item => item.id));
}
// Foreground and UI listeners may refresh together. Share only concurrent
// display reads, never a completed result or a mutation's confirmation.
let displayRead: { revision: number; session: typeof session; request: ReturnType<typeof pendingIds> } | undefined;
function displayPending() {
  if (displayRead?.revision === revision && displayRead.session === session) return displayRead.request;
  const request = pendingIds().finally(() => {
    if (displayRead?.request === request) displayRead = undefined;
  });
  displayRead = { revision, session, request };
  return request;
}
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(run: () => Promise<T>) { const operation = queue.catch(() => undefined).then(run); queue = operation; return operation; }
function notificationId(value: string) {
  let hash = 17;
  for (const char of value) hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
  return 520_000 + (hash % 1_500_000_000);
}
const sameOwner = (item: StoredReminder, owner: string) => (item.ownerId || "guest") === owner;
export type EventReminderSummary = { eventId: string; state: 'scheduled' | 'recorded' | 'pending-cancel' };
export async function readEventReminderState(ownerId?: string | null): Promise<{ items: EventReminderSummary[]; error: boolean }> {
  try {
    if (!isNativePlatform()) return { items: [], error: false };
    // A late native response must not overwrite a newer cancellation or
    // display a reminder that belonged to a previous session.
    const owner = ownerId || 'guest', current = active(owner);
    while (current()) {
      const before = revision;
      const records = readReminders().filter(item => sameOwner(item, owner) && item.timePrecision === 'exact');
      const pending = records.some(item => !item.pendingCancel) ? await displayPending() : null;
      if (before !== revision || !current()) continue;
      const items = records.filter(item => item.pendingCancel || !pending || pending.has(item.id))
        .map((item): EventReminderSummary => ({ eventId: item.eventId, state: item.pendingCancel ? 'pending-cancel' : pending ? 'scheduled' : 'recorded' }));
      return { items, error: false };
    }
    return { items: [], error: false };
  } catch { return { items: [], error: true }; }
}
/** Checks only; permission prompts and scheduling remain explicit user actions. */
export async function eventReminderPermission(): Promise<'granted' | 'denied' | 'prompt' | 'unavailable'> {
  const notifications = plugin('LocalNotifications') as LocalNotificationsSurface | undefined;
  if (!isNativePlatform() || !notifications?.checkPermissions) return 'unavailable';
  try {
    const permission = (await notifications.checkPermissions()).display;
    return permission === 'granted' || permission === 'denied' ? permission : permission === 'prompt' || permission === 'prompt-with-rationale' ? 'prompt' : 'unavailable';
  } catch { return 'unavailable'; }
}
export async function openEventNotificationSettings(): Promise<boolean> {
  const settings = plugin('AppSettings');
  if (!isNativePlatform() || !settings?.openNotificationSettings) return false;
  try { const result = await settings.openNotificationSettings() as { opened?: boolean }; return result?.opened === true; }
  catch { return false; }
}
async function cancel(reminder: StoredReminder) {
  // A restart may already have a durable cancellation. Rewriting it can
  // unnecessarily block the native cancellation when the device is full.
  const key = recordKey(reminder);
  const matches = (item: StoredReminder) => item.id === reminder.id && recordKey(item) === key;
  if (!reminder.pendingCancel || unsavedCancellations.has(key)) {
    const rows = readReminders();
    if (!rows.some(matches)) return false;
    try {
      writeReminders(rows.map(item => item.id === reminder.id ? { ...item, pendingCancel: true } : item));
    } catch {
      unsavedCancellations.add(key);
      announce();
    }
  }
  const notifications = plugin("LocalNotifications") as LocalNotificationsSurface | undefined;
  if (!notifications?.cancel) return false;
  try {
    await notifications.cancel({ notifications: [{ id: reminder.id }] });
    const rows = readReminders();
    const remaining = rows.filter(item => !matches(item));
    if (remaining.length !== rows.length) writeReminders(remaining);
    return true;
  } catch { return false; }
}

type Language = "tr" | "en" | "sq" | "ro";
async function schedule(event: TravelEvent, locale: Language, owner: string, current: () => boolean, manual: boolean) {
  const canContinue = () => current() && !turningOff.has(`${owner}:${event.id}`);
  if (!hasEventTime(event)) return { ok: false, reason: "time" as const };
  if (event.status !== "scheduled") return { ok: false, reason: "status" as const };
  const start = Date.parse(event.startsAt);
  const tooLate = () => !Number.isFinite(start) || start <= Date.now() + 60_000;
  if (tooLate()) return { ok: false, reason: "past" as const };
  if (!isNativePlatform()) return { ok: false, reason: "native" as const };
  const notifications = plugin("LocalNotifications") as LocalNotificationsSurface | undefined;
  const stopped = { ok: false, reason: "unavailable" } as const;
  if (!canContinue() || !notifications?.schedule || !notifications.cancel || !notifications.checkPermissions) return stopped;
  let permission = await notifications.checkPermissions();
  if (!canContinue()) return stopped;
  if (manual && (permission.display === "prompt" || permission.display === "prompt-with-rationale") && notifications.requestPermissions) {
    permission = await notifications.requestPermissions();
  }
  if (!canContinue()) return stopped;
  if (permission.display !== "granted") return { ok: false, reason: "permission" as const };
  if (tooLate()) return { ok: false, reason: "past" as const };
  const existing = readReminders().find(item => item.eventId === event.id && sameOwner(item, owner));
  if (existing && !await cancel(existing)) throw new Error("Previous reminder could not be cancelled");
  if (!canContinue()) return stopped;
  const now = Date.now();
  if (start <= now + 60_000) return { ok: false, reason: "past" as const };
  const lead = start - now > 26 * 3_600_000 ? 24 * 3_600_000 : 2 * 3_600_000;
  const at = new Date(Math.max(now + 60_000, start - lead));
  let id = notificationId(`${owner}:${event.id}`);
  const registered = readReminders();
  while (registered.some(item => item.id === id)) id = id === 2_000_000_000 ? 520_000 : id + 1;
  if (registered.length >= 60) throw new Error("Reminder capacity reached");
  const record: StoredReminder = { id, eventId: event.id, ownerId: owner, startsAt: event.startsAt, updatedAt: event.updatedAt, status: event.status, timePrecision: "exact", pendingCancel: true };
  // Write the recovery marker before crossing the bridge. Native code may
  // accept the request even when its response or the final write fails.
  writeReminders([...registered, record]);
  try {
    await notifications.schedule({ notifications: [{ id, title: locale === "ro" ? "Evenimentul tău se apropie" : translateCopy(locale, "Etkinliğin yaklaşıyor", "Your event is coming up", "Ngjarja jote po afron"), body: `${event.title} · ${event.city}`, schedule: { at }, extra: { screen: "events", eventId: event.id, ownerId: owner } }] });
    if (!canContinue()) {
      await cancel(record);
      return stopped;
    }
    const rows = readReminders();
    const key = recordKey(record);
    if (!rows.some(item => item.id === id && item.pendingCancel && recordKey(item) === key)) throw new Error("Reminder confirmation lost");
    writeReminders(rows.map(item => item.id === id ? { ...item, pendingCancel: false } : item));
    return { ok: true as const, at };
  } catch (error) {
    await cancel(record);
    throw error;
  }
}
export function scheduleEventReminder(event: TravelEvent, locale: Language, ownerId?: string | null) {
  const owner = ownerId || "guest", current = active(owner);
  return serial(() => schedule(event, locale, owner, current, true));
}
export function cancelEventReminder(eventId: string, ownerId?: string | null) {
  const owner = ownerId || "guest", key = `${owner}:${eventId}`, token = Symbol();
  // Announce the intent before waiting in the queue, so an in-flight search
  // cannot replace a reminder the traveller just turned off.
  turningOff.set(key, token);
  return serial(async () => {
    try {
      const reminder = readReminders().find(item => item.eventId === eventId && sameOwner(item, owner));
      return reminder ? await cancel(reminder) : true;
    } finally {
      if (turningOff.get(key) === token) turningOff.delete(key);
    }
  });
}

export function reconcileEventReminders(events: TravelEvent[], locale: Language, ownerId?: string | null) {
  const owner = ownerId || "guest", current = active(owner);
  // Select, cancel and replace under the same queue lock. Two responses for
  // the same event must not both act on a pre-cancellation snapshot.
  return serial(async () => {
    if (!current() || !isNativePlatform()) return 0;
    const registered = readReminders().filter(item => sameOwner(item, owner));
    let changes = 0;
    let pending: Set<number> | null | undefined;
    for (const reminder of registered) {
      if (!current()) break;
      const event = events.find(item => item.id === reminder.eventId);
      if (!event) continue;
      const changed = reminder.pendingCancel || !hasEventTime(event) || reminder.startsAt !== event.startsAt || reminder.updatedAt !== event.updatedAt || reminder.status !== event.status;
      if (!changed) continue;
      if (pending === undefined) pending = await pendingIds().catch(() => null);
      if (!current()) break;
      // Without native confirmation a metadata-only change is not enough
      // evidence to replace a notification that could already have fired.
      if (!pending && !reminder.pendingCancel && hasEventTime(event)
        && reminder.startsAt === event.startsAt && reminder.status === event.status) continue;
      if (!await cancel(reminder)) continue;
      changes++;
      if (reminder.pendingCancel || !current() || (pending && !pending.has(reminder.id))) continue;
      await schedule(event, locale, owner, current, false);
    }
    return changes;
  });
}
export function startEventReminderMaintenance(ownerId?: string | null) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  const owner = ownerId || "guest";
  const scope = { owner };
  session = scope;
  const run = async () => {
    if (stopped || running || !isNativePlatform()) return;
    running = true; clearTimeout(timer);
    let pending = false;
    try {
      await serial(async () => {
        if (stopped || session !== scope) return;
        if (!readReminders().length) return;
        const pendingNative = await pendingIds().catch(() => null);
        if (stopped || session !== scope) return;
        const delivered = new Set<string>();
        let savedIds: Set<string> | null = null;
        if (ownerId) {
          // Only an authoritative cloud read may remove a reminder for an
          // absent bookmark. An unreadable/offline cache cannot mean deleted.
          try { const saved = readCollection(ownerId, "saved_events"); if (saved.revision !== null) savedIds = new Set(Object.keys(saved.document.items)); }
          catch { /* Keep current reminders until the account list can be read. */ }
        }
        for (const item of readReminders()) {
          if (stopped || session !== scope || again) return;
          // Legacy reminders may have used an invented noon or a different account.
          if (item.pendingCancel || !sameOwner(item, owner) || item.timePrecision !== "exact" || (savedIds && !savedIds.has(item.eventId))) {
            if (!await cancel(item)) pending = true;
          } else if (pendingNative && !pendingNative.has(item.id)) delivered.add(recordKey(item));
        }
        // Compact only after cancellations, so even a quota failure cannot
        // block cleanup of another account. A failed bridge query proves
        // nothing about which notifications have already been delivered.
        if (!stopped && session === scope && delivered.size) {
          writeReminders(readReminders().filter(item => !delivered.has(recordKey(item))));
        }
      });
    } catch { pending = true; }
    finally { running = false; if (!stopped && (pending || again)) { const delay = again ? 0 : 30_000; again = false; timer = setTimeout(() => void run(), delay); } }
  };
  const foreground = () => { if (document.visibilityState === "visible") void run(); };
  const changed = () => { if (!stopped && !running) { clearTimeout(timer); timer = setTimeout(() => void run(), 30_000); } };
  const collectionChanged = (event: Event) => { const detail = (event as CustomEvent).detail; if (detail?.ownerId === ownerId && detail.kind === "saved_events" && detail.fromSync) { if (running) again = true; else void run(); } };
  window.addEventListener("l2t:event-reminders-change", changed);
  window.addEventListener(COLLECTION_CHANGE, collectionChanged);
  void run(); window.addEventListener("online", foreground); document.addEventListener("visibilitychange", foreground);
  return () => {
    stopped = true;
    if (session === scope) session = undefined;
    clearTimeout(timer);
    window.removeEventListener(COLLECTION_CHANGE, collectionChanged);
    window.removeEventListener("l2t:event-reminders-change", changed);
    window.removeEventListener("online", foreground);
    document.removeEventListener("visibilitychange", foreground);
  };
}
export function initEventReminderTapListener(onOpen: (eventId: string, ownerId: string) => void) {
  let active = true;
  let handle: { remove: () => Promise<void> } | null = null;
  if (isNativePlatform()) {
    void addPluginListener("LocalNotifications", "localNotificationActionPerformed", (payload) => {
      const extra = (payload.notification as { extra?: { screen?: string; eventId?: string; ownerId?: string } } | undefined)?.extra;
      if (active && extra?.screen === "events" && typeof extra.eventId === "string") onOpen(extra.eventId, extra.ownerId || "guest");
    }).then(next => { if (!active) void next?.remove(); else handle = next; });
  }
  return () => { active = false; void handle?.remove().catch(() => undefined); };
}
