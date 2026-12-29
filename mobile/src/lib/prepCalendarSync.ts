import { plugin } from './capacitor';
import { isCalendarDate } from './dates';
import { prepLinksKey } from './guestPassportKeys';
import { taskName, type PrepTask } from './travelPrep';
import type { AppLocale } from './locale';

export type PrepKind = PrepTask['kind'];
export type CalendarScope = { owner: string; trip: string };
export type CalendarChoice = { id: string; title: string };
export type Link = {
  key: string;
  calendar: string;
  item: string;
  kind: PrepKind;
  date: string;
};
type Stored = Link & { trip: string };
export type LinkedTask = { item: string; date: string; alarm?: boolean };

function links(owner: string): Stored[] {
  if (!owner) throw Error('account-required');
  const value = JSON.parse(localStorage.getItem(prepLinksKey(owner)) ?? '[]');
  if (!Array.isArray(value) || value.some(row => !row || typeof row.trip !== 'string' ||
    !['check', 'prepare', 'review', 'renew'].includes(row.kind) ||
    typeof row.calendar !== 'string' || typeof row.item !== 'string' ||
    typeof row.key !== 'string' || !isCalendarDate(row.date))) throw Error('invalid-links');
  return value;
}

export function loadLinks(scope: CalendarScope) {
  return links(scope.owner).filter(row => row.trip === scope.trip);
}

// Compare with the persisted baseline before any side effect, including when
// another screen has unlinked a task or the account was erased in the meantime.
function validate(scope: CalendarScope, previous: Link | null, kind: PrepKind) {
  if (!scope.trip) throw Error('trip-required');
  const rows = links(scope.owner);
  const index = rows.findIndex(r => r.trip === scope.trip && r.kind === kind);
  const row = rows[index];
  if (previous ? !row || row.key !== previous.key || row.item !== previous.item ||
    row.calendar !== previous.calendar || row.date !== previous.date : !!row) throw Error('stale-link');
  return { rows, index };
}

export function storeLink(scope: CalendarScope, previous: Link | null, next: Link | null) {
  const kind = (previous ?? next)?.kind;
  if (!kind) throw Error('invalid-task');
  const { rows, index } = validate(scope, previous, kind);
  // Keep the focused task in its place after calendar reads, moves and repairs.
  if (next) {
    const row = { trip: scope.trip, kind, calendar: next.calendar, key: next.key, item: next.item, date: next.date };
    if (index === -1) rows.push(row);
    else rows[index] = row;
  } else if (index !== -1) rows.splice(index, 1);
  localStorage.setItem(prepLinksKey(scope.owner), JSON.stringify(rows));
}

export function calendarChange(base: string, app: string, remote: string | undefined) {
  if (!remote || !isCalendarDate(remote)) return 'unavailable';
  if (!app) return remote === base ? 'cancel' : 'conflict';
  if (remote === app) return 'same';
  if (remote === base) return 'push';
  return app === base ? 'pull' : 'conflict';
}

export async function calendarChoices(): Promise<CalendarChoice[]> {
  const result = await plugin('PrepCalendar')?.choose() as {calendars?: CalendarChoice[]} | undefined;
  if (!result?.calendars?.length) throw Error('no-calendar');
  return result.calendars;
}

export async function syncTask(scope: CalendarScope, link: Link,
  action: 'read' | 'move' | 'remove' | 'accept' | 'alarm', expected = '', date = '') {
  validate(scope, link, link.kind);
  if (action === 'alarm' && (!link.item || !isCalendarDate(expected) || expected !== date)) throw Error('calendar-changed');
  const reply = await plugin('PrepCalendar')?.task({
    action: action === 'accept' ? 'read' : action, calendar: link.calendar, key: link.key,
    item: link.item, original: link.date, date, expected,
  }) as (LinkedTask & {unavailable?: boolean; removed?: boolean}) | undefined;
  if (action === 'read' && reply?.unavailable) return null;
  if (action === 'remove' && reply?.removed) {
    storeLink(scope, link, null);
    return null;
  }
  if (!reply?.item || !isCalendarDate(reply.date) || action === 'remove' ||
    (action === 'accept' && reply.date !== expected) || (action === 'move' && reply.date !== date) ||
    (action === 'alarm' && (reply.date !== expected || reply.item !== link.item || !reply.alarm))) throw Error('calendar-changed');
  const next = { ...link, item: reply.item, date: action === 'read' ? link.date : reply.date };
  if (next.item !== link.item || next.date !== link.date) storeLink(scope, link, next);
  // Even an unchanged read can replace a draft after the user removed the link.
  else validate(scope, link, link.kind);
  return reply;
}

// Explicit user action only. Keep the same marker even after a lost response.
export async function restoreLinkedTask(scope: CalendarScope, link: Link, locale: AppLocale) {
  validate(scope, link, link.kind);
  const reply = await plugin('PrepCalendar')?.task({
    action:'restore', calendar:link.calendar, key:link.key, item:link.item,
    date:link.date, title:taskName(link.kind,locale),
  }) as LinkedTask | undefined;
  if (!reply?.item || reply.date !== link.date) throw Error('calendar-changed');
  storeLink(scope, link, { ...link, item:reply.item });
  return reply;
}

export async function createLinkedTask(scope: CalendarScope, calendar: string, task: PrepTask, locale: AppLocale) {
  if (!calendar || !isCalendarDate(task.date)) throw Error('invalid-task');
  const bridge = plugin('PrepCalendar');
  if (!bridge?.task) throw Error('calendar_unavailable');
  const key = crypto.randomUUID();
  const pending = {kind:task.kind, date:task.date, item:'', key, calendar};
  // Reserve before calling EventKit. After a lost response only read the exact
  // marker, never issue a second create for this trip/task.
  storeLink(scope, null, pending);
  let reply: LinkedTask;
  try {
    reply = await bridge.task({action:'create', calendar, key, date:task.date, title:taskName(task.kind, locale)}) as LinkedTask;
  } catch (error) {
    // The native plugin emits this specific error before creating an event.
    // Keep the reservation on unknown failures, including a lost reply.
    if ((error as {message?: string})?.message === 'calendar_unavailable') storeLink(scope, pending, null);
    throw error;
  }
  if (!reply?.item || reply.date !== task.date) throw Error('calendar-failed');
  storeLink(scope, pending, {...pending, item:reply.item});
  return reply;
}
