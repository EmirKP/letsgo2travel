import type { EventCommunityCursor, EventCommunityMessage, JoinedEventChat } from './eventCommunity';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function timestamp(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  // Date.parse alone accepts years, numeric strings and overflowing dates.
  const day = value.slice(0, 10);
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day) ? Date.parse(value) : NaN;
}
function cursor(value: unknown): EventCommunityCursor | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as EventCommunityCursor;
  const time = timestamp(item.createdAt);
  return typeof item.id === 'string' && UUID.test(item.id) && Number.isFinite(time)
    ? { id: item.id, createdAt: new Date(time).toISOString() } : null;
}
function storedCursor(raw: string | null) {
  try { return raw ? cursor(JSON.parse(raw)) : null; } catch { return null; }
}
function key(ownerId: string, eventKey: string) {
  return UUID.test(ownerId) && /^(curated:[0-9a-f-]{36}|(?:ticketmaster|predicthq):[A-Za-z0-9_-]{1,160})$/.test(eventKey)
    ? `l2t-event-chat-read-v1:${ownerId}:${encodeURIComponent(eventKey)}` : null;
}
export function compareEventChatCursors(first: EventCommunityCursor, second: EventCommunityCursor) {
  return Date.parse(first.createdAt) - Date.parse(second.createdAt) || first.id.localeCompare(second.id);
}
export function readEventChatMarker(ownerId: string, eventKey: string): EventCommunityCursor | null {
  const storageKey = key(ownerId, eventKey);
  if (!storageKey) return null;
  try { return storedCursor(window.localStorage.getItem(storageKey)); } catch { return null; }
}
/** Store only the last actually displayed message cursor, never message text. */
export function markEventChatRead(ownerId: string, eventKey: string, value: EventCommunityCursor): boolean {
  const storageKey = key(ownerId, eventKey), next = cursor(value);
  if (!storageKey || !next) return false;
  try {
    const previous = storedCursor(window.localStorage.getItem(storageKey));
    if (previous && compareEventChatCursors(previous, next) >= 0) return true;
    window.localStorage.setItem(storageKey, JSON.stringify(next));
    window.dispatchEvent?.(new Event('l2t:event-chat-read'));
    return true;
  } catch { return false; }
}
export function eventChatHasUnread(item: JoinedEventChat, ownerId: string): boolean {
  const incoming = cursor(item.latestIncoming);
  if (!incoming || item.summaryStatus !== 'available') return false;
  const joined = timestamp(item.joinedAt);
  if (!Number.isFinite(joined) || Date.parse(incoming.createdAt) < joined) return false;
  const marker = readEventChatMarker(ownerId, item.eventKey);
  return !marker || compareEventChatCursors(incoming, marker) > 0;
}
export function latestVisibleChatMessage(messages: EventCommunityMessage[]) {
  return messages.reduce<EventCommunityMessage | null>((latest, message) => {
    const next = cursor(message);
    return next && (!latest || compareEventChatCursors(next, latest) > 0) ? message : latest;
  }, null);
}
