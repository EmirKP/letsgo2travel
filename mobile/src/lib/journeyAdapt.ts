import type { Coordinates } from '../../../lib/travel-assistant/types';
import { distanceKm } from '../../../lib/travel-assistant/places';
import {
  addJourneyStop, formatJourneyTime, journeyDayStops, journeyStopNoteLocale, moveJourneyStop, removeJourneyStop,
  MAX_JOURNEY_STOPS, scheduleJourneyDay, updateJourneyStop, type JourneyLeg, type JourneyPlace, type JourneyStop, type MapJourney,
} from './mapJourney';
import type { DiscoveryGroup } from './mapJourneyClient';
import type { EditIntent } from './journeyRequests';
import { normalizeSearchText } from './searchText';

export type ChangeKind = 'rain' | 'break' | 'swap' | 'sunset' | 'shopping' | 'dinner' | 'free';
export type DayContext = { journey: MapJourney; day: number; completedIds: string[]; nextId?: string; scheduleLegs?:JourneyLeg[] };

export function remainingDay({ journey, day, completedIds, nextId }: DayContext) {
  const stops = journeyDayStops(journey, day);
  const remaining = stops.filter(stop => !completedIds.includes(stop.place.id));
  const next = remaining.find(stop => stop.place.id === nextId) ?? remaining[0];
  const flexible = remaining.filter(stop => !stop.fixedTime && stop.priority !== 'high');
  return { stops, remaining, next, flexible };
}

const outdoor = new Set(['park', 'garden', 'viewpoint', 'beach', 'hiking', 'statue', 'monument', 'square', 'stadium']);
export const rainTarget = (stop: JourneyStop) => outdoor.has(stop.place.category);
export function discoveryGroup(kind: ChangeKind, target?: JourneyStop, request?: EditIntent): DiscoveryGroup {
  if (kind === 'break' || kind === 'dinner' || request?.preferred==='cafe' || request?.preferred==='restaurant') return 'food';
  if (kind === 'shopping' || request?.preferred==='shopping') return 'shopping';
  if (kind === 'sunset' || request?.preferred==='park') return 'nature';
  if (request?.preferred==='museum') return 'culture';
  const group = target?.place.group;
  if (kind === 'free' || request?.freeOnly) return group==='nature'?'nature':'culture';
  if (kind === 'swap' && (group === 'food' || group === 'shopping' || group === 'nature')) return group;
  return 'culture';
}

const allowed: Record<Exclude<ChangeKind,'swap'>, string[]> = {
  rain: ['museum', 'cafe', 'restaurant'],
  break: ['cafe', 'restaurant'],
  sunset: ['viewpoint', 'beach', 'park', 'garden'],
  shopping: ['boutique','store','craft','gift','market'],
  dinner: ['restaurant'],
  free: ['museum','historic','palace','attraction','park','garden','viewpoint','monument','square','statue','beach'],
};

function suitsRequest(place: JourneyPlace, request?: EditIntent) {
  if (request?.freeOnly && (place.free!==true || !allowed.free.includes(place.category))) return false;
  if (request?.avoid===place.category) return false;
  switch (request?.preferred) {
    case 'shopping': return allowed.shopping.includes(place.category);
    case 'park': return ['garden','park'].includes(place.category);
    case undefined: return true;
    default: return request?.preferred===place.category;
  }
}

// Prefer explicit venue descriptions. A name or a terrace alone does not verify ambience.
function dinnerPreference(place: JourneyPlace) {
  const words = normalizeSearchText([place.name,place.description].filter(Boolean).join(' '));
  if (/romanti|candlelit|mum isig|fine dining/.test(words)) return .95;
  return /terrac|teras|rooftop|panoram|manzara|riverside|waterfront|garden|bahce/.test(words) ? .45 : 0;
}

// Rank by straight-line distance. Never represent that distance as a walking route.
export function rankedAlternatives(kind: ChangeKind, places: JourneyPlace[], center: Coordinates, journey: MapJourney, request?: EditIntent) {
  const ids = new Set(journey.stops.map(stop => stop.place.id));
  const names = new Set(journey.stops.map(stop => stop.place.name.trim().toLowerCase()));
  return places.flatMap(place => {
    if (!place.name.trim() || ids.has(place.id) || names.has(place.name.trim().toLowerCase()) || !suitsRequest(place,request)) return [];
    if (kind==='free' && place.free!==true) return [];
    const rank = kind === 'swap' ? 0 : allowed[kind].indexOf(place.category);
    const km = distanceKm(center, place);
    if (rank < 0 || !Number.isFinite(km) || km > (kind === 'break' ? 1.5 : 3)) return [];
    const score = km + rank * (kind === 'sunset' ? 0.85 : kind==='free'?0:0.2) - (request?.romantic ? dinnerPreference(place) : 0);
    return [{ place, km, score }];
  }).sort((a, b) => a.score - b.score);
}

/** Use the route's destination clock, including transitions and the international date line. */
export function localMinute(timeZone: string, instant: number) {
  if (!timeZone || !Number.isFinite(instant)) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(instant);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return { date: [values.year, values.month, values.day].join('-'), minute: Number(values.hour) * 60 + Number(values.minute) };
  } catch { return null; }
}

// NOAA fractional-year approximation at sea level. https://gml.noaa.gov/grad/solcalc/solareqns.PDF
export function sunsetMinute(date: string, { latitude, longitude }: Coordinates, timeZone: string) {
  const midnight = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) return null;
  const year = new Date(midnight).getUTCFullYear();
  const first = Date.UTC(year, 0, 1);
  const g = 2 * Math.PI * (midnight - first) / (Date.UTC(year + 1, 0, 1) - first);
  const { cos, sin, tan, acos } = Math;
  const eq = 229.18 * (0.000075 + 0.001868 * cos(g) - 0.032077 * sin(g) - 0.014615 * cos(2*g) - 0.040849 * sin(2*g));
  const declination = 0.006918 - 0.399912 * cos(g) + 0.070257 * sin(g) - 0.006758 * cos(2*g)
    + 0.000907 * sin(2*g) - 0.002697 * cos(3*g) + 0.00148 * sin(3*g);
  const radians = Math.PI / 180;
  const lat = latitude * radians;
  const cosine = cos(90.833 * radians) / (cos(lat) * cos(declination)) - tan(lat) * tan(declination);
  if (!Number.isFinite(cosine) || Math.abs(cosine) > 1) return null;
  const utc = 720 - 4 * (longitude - acos(cosine) / radians) - eq;
  for (const shift of [0, -1, 1]) {
    const local = localMinute(timeZone, midnight + Math.round(utc + shift * 1440) * 60_000);
    if (local?.date === date) return local.minute;
  }
  return null;
}

export function sunsetSlot(context: DayContext, timeZone: string, now = Date.now()) {
  const local = localMinute(timeZone, now);
  if (!local) return;
  const { journey, day } = context;
  const date = journey.startDate
    ? new Date(Date.parse(journey.startDate) + (day - 1) * 86400_000).toISOString().slice(0,10)
    : local.date;
  const sunset = sunsetMinute(date, journey.center, timeZone);
  if (sunset === null || sunset < 20 || sunset > 1430) return;
  const start = sunset - 20;
  if (date < local.date || (date === local.date && local.minute >= start)) return;
  return { date, start, sunset };
}

/** Keep every stop and any protected time. Only shorten the unvisited, flexible visits. */
export function shorterVisits(context: DayContext, requested: number) {
  const flexible = remainingDay(context).flexible;
  const capacity = (stop: JourneyStop) => Math.max(0, stop.durationMinutes - 10);
  const total = flexible.reduce((n, stop) => n + capacity(stop), 0);
  if (!total || !Number.isSafeInteger(requested) || requested <= 0) return;
  const saving = Math.min(total, requested);
  let remaining = saving;
  let available = total;
  let preview = context.journey;
  const changes: {name: string; before: number; after: number}[] = [];
  for (const stop of flexible) {
    if (!remaining) break;
    const freed = Math.round(remaining * capacity(stop) / available);
    available -= capacity(stop);
    if (!freed) continue;
    const after = stop.durationMinutes - freed;
    preview = updateJourneyStop(preview, stop.id, { durationMinutes: after });
    changes.push({ name: stop.place.name, before: stop.durationMinutes, after });
    remaining -= freed;
  }
  return { preview, saving, total, changes };
}

export function dinnerSlot(context: DayContext, timeZone?: string, requested?: number, now=Date.now()) {
  const {journey,day} = context;
  const schedule = scheduleJourneyDay(journey,day,context.scheduleLegs).stops;
  const last = schedule.at(-1)?.endMinutes ?? 0;
  const local = timeZone ? localMinute(timeZone,now) : null;
  const date = journey.startDate && new Date(Date.parse(journey.startDate)+(day-1)*86400000).toISOString().slice(0,10);
  if (local && date && date<local.date) return;
  const earlier = local && (!date || date===local.date) ? Math.max(last,local.minute) : last;
  const earliest = Math.max(17*60,Math.ceil((earlier+15)/15)*15);
  const start = requested ?? Math.max(19*60,earliest);
  return Number.isInteger(start) && start>=earliest && start<=23*60 ? start : undefined;
}

export function adaptPlace(context: DayContext, kind: ChangeKind, place: JourneyPlace, targetId?: string, fixedStart?: number, request?: EditIntent) {
  const { journey, day, completedIds } = context;
  const { flexible, next, stops } = remainingDay(context);
  if (journey.stops.some(s => s.place.id === place.id) || !suitsRequest(place,request)) return;
  const before = scheduleJourneyDay(journey, day, context.scheduleLegs);
  const replace = kind === 'swap' || kind === 'rain' || kind === 'free';
  const target = replace ? flexible.find(s => s.place.id === targetId) : undefined;
  if (replace && (!target || (kind === 'rain' && !rainTarget(target)))) return;
  if (kind==='free' && place.free!==true) return;
  if (kind !== 'swap' && !allowed[kind].includes(place.category)) return;
  let order = target?.order ?? next?.order ?? stops.length;
  let fixedTime: string | null = null;
  const duration = request?.minutes ?? target?.durationMinutes ?? (kind==='break' ? 20 : kind==='dinner' ? 60 : kind==='shopping' ? 45 : 30);
  if (!Number.isSafeInteger(duration) || duration<5 || duration>720) return;
  if (kind === 'dinner') {
    if (fixedStart===undefined || fixedStart!==dinnerSlot(context,undefined,fixedStart) || fixedStart+duration>1440) return;
    fixedTime = formatJourneyTime(fixedStart);
    order = stops.length;
  }
  if (kind === 'sunset') {
    if (fixedStart === undefined || !Number.isInteger(fixedStart) || fixedStart < 0 || fixedStart > 1410) return;
    fixedTime = formatJourneyTime(fixedStart);
    const later = before.stops.findIndex(timing => timing.startMinutes >= fixedStart);
    order = later < 0 ? stops.length : later;
    if (stops.slice(order).some(stop => completedIds.includes(stop.place.id))) return;
  }
  // Give the new place its own progress identity. Carry manual notes, not AI prose about the old venue.
  const base = target ? removeJourneyStop(journey, target.id) : journey;
  if (base.stops.length >= MAX_JOURNEY_STOPS) return;
  const added = addJourneyStop(base, place, day, {
    fixedTime, durationMinutes: duration,
    sourceUrl: place.sourceUrl, note: target && !journeyStopNoteLocale(journey, target) ? target.note : '',
  });
  const created = added.stops.find(s => s.place.id === place.id)!;
  const preview = order === created.order ? added : moveJourneyStop(added, created.id, day, order);
  const after = scheduleJourneyDay(preview, day, context.scheduleLegs);
  if (after.stops.some(item=>item.endMinutes>1440)) return;
  if (after.stops.some(item => item.issues.some(issue =>
    (issue === 'closed' || issue === 'reservation-conflict' || (issue==='outside-day' && kind!=='dinner' && kind!=='sunset')) &&
    !before.stops.find(s => s.stopId === item.stopId)?.issues.includes(issue)))) return;
  const inserted=preview.stops.find(s=>s.id===created.id)!;
  return { preview, target, order, fixedTime, duration: created.durationMinutes, inserted };
}
