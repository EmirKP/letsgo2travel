import type { CockpitJourneyDetails } from './cockpitJourney';
import type { CockpitTrip } from './supabaseData';
import { validateRouteCockpitIntent } from './routeCockpitIntent';

// Read-only fallback for the current account. This is never merged into the
// upload queue or used to construct a trip edit. Only the server authorizes it.
const key = (owner: string) => 'l2t.mobile.offline-trips.v1:' + owner;
const day = 86400000;
const maxRows = 8;
const maxPlans = 3;
const maxLength = 240000;
// Existing v1 copies inherit the list timestamp once. A list refresh must
// never count as having downloaded each route again.
type StoredDetail = CockpitJourneyDetails & { cachedAt?: number };
type Removal = { tripId: string; updatedAt: string; moved?: boolean };
type Snapshot = { owner: string; savedAt: number; rows: CockpitTrip[]; details: StoredDetail[]; removed?: Removal[] };
const pendingClears = new Map<string, number>();
const validId = (value: string) => typeof value === 'string' && value.length > 0 && value.length <= 80 && value.trim() === value;
const validTime = (value: string) => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const isFresh = (at: number, now: number) => Number.isFinite(at) && at <= now + 60000 && at >= now - 30 * day;

// Postgres sends microsecond revisions. Date.parse alone makes two edits
// within one millisecond appear equal, even when the response was reordered.
function compareRevision(a: string, b: string) {
  const micros = (value: string) => Number((/\.\d{3}(\d{1,3})/.exec(value)?.[1] ?? '').padEnd(3, '0'));
  return Date.parse(a) - Date.parse(b) || micros(a) - micros(b);
}

function validDay(value: string) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

// A newly saved trip stays "upcoming" until its status is changed manually.
// We omit airport data, so keep any possible current local day (UTC-12..+14)
// ahead of distant plans, with explicit active status first.
function tripPriority(now: number) {
  const earliest = new Date(now - 12 * 3600000).toISOString().slice(0, 10);
  const latest = new Date(now + 14 * 3600000).toISOString().slice(0, 10);
  return (trip: CockpitTrip) => 2 * Number(trip.status === 'active') +
    Number(trip.startDate <= latest && trip.endDate >= earliest);
}

function excluded(trip: CockpitTrip, now: number) {
  return trip.flightLookupManaged || trip.status === 'completed' || trip.status === 'cancelled'
    || validDay(trip.endDate) && Date.parse(trip.endDate) + 2 * day <= now;
}

function summary(owner: string, trip: CockpitTrip, now: number): CockpitTrip | null {
  if (!trip || trip.userId !== owner || !validId(trip.id) || !validTime(trip.createdAt) || !validTime(trip.updatedAt)
    || !['tr','en','sq','ro'].includes(trip.appLanguage)
    || excluded(trip, now) || !['upcoming', 'active'].includes(trip.status)
    || typeof trip.destinationCode !== 'string' || !/^[A-Z]{2}$/.test(trip.destinationCode)
    || typeof trip.destinationCountry !== 'string' || !trip.destinationCountry || trip.destinationCountry.length > 100
    || !validDay(trip.startDate) || !validDay(trip.endDate) || trip.endDate < trip.startDate) return null;
  // Allowlist fields. No booking numbers, provider records, account tokens,
  // flight details, shared expenses, checklists or budget snapshots.
  return {
    id: trip.id, userId: owner, status: trip.status, destinationCode: trip.destinationCode,
    destinationCountry: trip.destinationCountry,
    destinationCity: typeof trip.destinationCity === 'string' ? trip.destinationCity.slice(0, 100) : null,
    startDate: trip.startDate, endDate: trip.endDate, departureAt: null, arrivalAt: null,
    appLanguage: trip.appLanguage, flightPnr: null, originIata: null, destinationIata: null,
    airline: null, flightNumber: null, checklistItems: [], createdAt: trip.createdAt, updatedAt: trip.updatedAt,
  };
}

function itinerary(owner: string, rows: CockpitTrip[], detail: CockpitJourneyDetails): CockpitJourneyDetails | null {
  if (!detail || detail.ownerId !== owner || !rows.some(row => row.id === detail.tripId)
    || !validTime(detail.updatedAt) || !validateRouteCockpitIntent(detail.route)
    || detail.route.ownerId !== owner) return null;
  const {sourceRouteId, sourceSavedAt, routeIndex, route} = detail.route;
  return {
    ownerId: owner, tripId: detail.tripId, updatedAt: detail.updatedAt, budget: null,
    route: {kind:'saved-route', ownerId:owner, sourceRouteId, sourceSavedAt, routeIndex, input:null, route},
  };
}

function remove(owner: string) {
  try {
    localStorage.removeItem(key(owner));
    pendingClears.delete(owner);
    return true;
  } catch {
    // If just removeItem failed, replace personal content with an empty
    // value so a reload or another tab cannot still read the itinerary.
    try {
      localStorage.setItem(key(owner), '');
      pendingClears.delete(owner);
      return true;
    } catch {
      if (!pendingClears.has(owner)) pendingClears.set(owner, Date.now());
      return false;
    }
  }
}

function read(owner: string) {
  if (!validId(owner)) return null;
  let raw: string | null;
  // A transient read error is different from a missing or expired copy.
  // In that case a list refresh cannot safely replace unknown route data.
  try { raw = localStorage.getItem(key(owner)); }
  catch { return undefined; }
  try {
    if (raw === null) { pendingClears.delete(owner); return null; }
    if (!raw) { remove(owner); return null; }
    if (raw.length > maxLength) return null;
    const data = JSON.parse(raw) as Snapshot;
    const now = Date.now();
    if (!data || data.owner !== owner || !isFresh(data.savedAt, now)
      || !Array.isArray(data.rows) || data.rows.length > maxRows
      || !Array.isArray(data.details) || data.details.length > maxPlans) return null;
    // If all writes were blocked, suppress this stale copy until cleanup
    // works. A subsequent signed-in tab can already have replaced it.
    const clearedAt = pendingClears.get(owner);
    if (clearedAt !== undefined) {
      if (data.savedAt <= clearedAt) { remove(owner); return null; }
      pendingClears.delete(owner);
    }
    const rows = data.rows.flatMap(row => summary(owner, row, now) ?? []);
    const removed: Removal[] = Array.isArray(data.removed) ? data.removed.slice(0, maxRows).flatMap(row =>
      row && validTime(row.updatedAt) && rows.some(trip => trip.id === row.tripId)
        ? [{tripId:row.tripId, updatedAt:row.updatedAt, moved:row.moved === true}] : []) : [];
    // Home first requests summaries, then just today's plan. Validate the
    // potentially large map payload only for routes we return or re-save.
    const details = (include?: (tripId: string) => boolean) => data.details.flatMap(row => {
      if (!row || (include && !include(row.tripId))) return [];
      const cachedAt = row.cachedAt === undefined ? data.savedAt : row.cachedAt;
      if (!isFresh(cachedAt, now)) return [];
      try {
        const copy = itinerary(owner, rows, row);
        return copy ? [{...copy, cachedAt}] : [];
      } catch { return []; }
    });
    // A malformed route still counts when processing an explicit removal.
    const hasDetail = (id: string) => data.details.some(row => row?.tripId === id);
    const hasTrip = (id: string) => data.rows.some(row => row?.id === id) || hasDetail(id);
    const revision = (id: string) => data.details.find(row => row?.tripId === id && validTime(row.updatedAt))?.updatedAt;
    return {savedAt:data.savedAt, rows, details, hasDetail, hasTrip, removed, revision};
  } catch { return null; }
}

function write(data: Snapshot) {
  if (!data.rows.length) return remove(data.owner);
  try {
    const raw = JSON.stringify(data);
    if (raw.length > maxLength) return false;
    localStorage.setItem(key(data.owner), raw);
    pendingClears.delete(data.owner);
    return true;
  } catch { return false; }
}

export function clearOfflineTrips(owner: string) {
  if (validId(owner)) remove(owner);
}

export function readOfflineTrips(owner?: string | null) {
  return owner ? read(owner)?.rows ?? [] : [];
}

export function readOfflineTripDetails(owner: string, tripId: string) {
  const detail = read(owner)?.details(id => id === tripId)[0];
  if (!detail) return null;
  const {ownerId, updatedAt, route, budget} = detail;
  return {tripId, ownerId, updatedAt, route, budget};
}

export function readOfflineItineraries(owner: string | null) {
  const data = owner && read(owner);
  if (!data) return [];
  const details = data.details();
  return data.rows.map(trip => ({
    trip, route:details.find(detail => detail.tripId === trip.id)?.route?.route,
  }));
}

export function cacheTripList(owner: string, trips: CockpitTrip[]) {
  if (!validId(owner) || !Array.isArray(trips) || trips.some(row => row?.userId !== owner)) return false;
  if (!trips.length) return remove(owner);
  const previous = read(owner);
  if (previous === undefined) return false;
  const savedAt = Date.now();
  const latest = new Map<string, CockpitTrip>();
  for (const trip of trips) {
    if (!trip || !validId(trip.id) || !validTime(trip.updatedAt)) continue;
    const known = latest.get(trip.id) ?? previous?.rows.find(row => row.id === trip.id);
    latest.set(trip.id, known && compareRevision(known.updatedAt, trip.updatedAt) > 0 ? known : trip);
  }
  if (!latest.size) return false;
  const priority = tripPriority(savedAt);
  const candidates = [...latest.values()];
  const rows = candidates.flatMap(trip => summary(owner, trip, savedAt) ?? [])
    .sort((a, b) => priority(b) - priority(a) || a.startDate.localeCompare(b.startDate))
    .slice(0, maxRows);
  if (!rows.length && candidates.some(trip => !excluded(trip, savedAt))) return false;
  // A reschedule keeps the linked route. A new destination must wait for its
  // own detail response instead of showing the previous city's stops.
  const kept = new Set(previous?.rows.filter(old => rows.some(row => row.id === old.id &&
    row.destinationCity === old.destinationCity && row.destinationCode === old.destinationCode)).map(row => row.id));
  const details = previous?.details(id => kept.has(id)) ?? [];
  const removed = previous?.removed.filter(item => kept.has(item.tripId)) ?? [];
  // Another tab may still be fetching the old city's stops, including when
  // this is the first download. Accept a new link in the same transaction
  // as the move, but never replay a detail version we explicitly dropped.
  if (previous) for (const row of rows) {
    if (kept.has(row.id) || !previous.hasTrip(row.id)) continue;
    const old = previous.revision(row.id) ?? previous.removed.find(item => item.tripId === row.id)?.updatedAt;
    removed.push(old && compareRevision(old, row.updatedAt) >= 0
      ? {tripId:row.id, updatedAt:old}
      : {tripId:row.id, updatedAt:row.updatedAt, moved:true});
  }
  const ok = write({owner, savedAt, rows, details, removed});
  if (!ok && previous?.rows.some(row => !kept.has(row.id))) clearOfflineTrips(owner);
  return ok;
}

export function cacheTripDetails(owner: string, tripId: string, details: CockpitJourneyDetails | null) {
  if (details !== null && (!details || details.tripId !== tripId || details.ownerId !== owner
    || !validTime(details.updatedAt))) return false;
  const previous = read(owner);
  if (!previous || !previous.rows.some(row => row.id === tripId)) return false;
  const withdrawn = previous.removed.find(item => item.tripId === tripId);
  const order = withdrawn && details ? compareRevision(withdrawn.updatedAt, details.updatedAt) : -1;
  const blocked = order > 0 || order === 0 && !withdrawn?.moved;
  const hadDetail = previous.hasDetail(tripId);
  // A subsequent withdrawal can advance a known revision without a cached
  // route. A no-op must not trigger the failed-removal fallback if full.
  if (!hadDetail && !details?.route && (!withdrawn || !details || blocked)) return true;
  const existing = previous.details(id => id === tripId)[0];
  if (blocked || details && existing && compareRevision(existing.updatedAt, details.updatedAt) > 0) return false;
  const next = details?.route ? itinerary(owner, previous.rows, details) : null;
  if (details && details.route !== null && !next) return false;
  const remaining = previous.details(id => id !== tripId);
  const removed = previous.removed.filter(item => item.tripId !== tripId);
  // Remember only the revision (never the withdrawn itinerary) to reject
  // late responses from another tab. A later attachment may replace it.
  const revision = details?.updatedAt ?? existing?.updatedAt;
  if (!next && revision) removed.push({tripId, updatedAt:revision});
  const cachedAt = Date.now();
  const priority = tripPriority(cachedAt);
  const ranks = new Map(previous.rows.map(row => [row.id, priority(row)]));
  const plans = next ? [{...next, cachedAt}, ...remaining]
    .sort((a,b) => (ranks.get(b.tripId) ?? 0) - (ranks.get(a.tripId) ?? 0)).slice(0,maxPlans) : remaining;
  if (next && !plans.some(plan => plan.tripId === tripId)) return false;
  const ok = write({
    owner, savedAt:previous.savedAt, rows:previous.rows, details:plans, removed,
  });
  if (!ok && !next && hadDetail) clearOfflineTrips(owner);
  return ok;
}

export function forgetOfflineTrip(owner: string, tripId: string) {
  if (!validId(tripId)) return;
  // A confirmed deletion must not be undone by the first failed read.
  // Retry once to preserve unrelated journeys before failing closed.
  let previous = read(owner);
  if (previous === undefined) previous = read(owner);
  if (previous === undefined) { clearOfflineTrips(owner); return; }
  if (!previous || !previous.hasTrip(tripId)) return;
  const rows = previous.rows.filter(row => row.id !== tripId);
  const details = previous.details(id => id !== tripId);
  const removed = previous.removed.filter(item => item.tripId !== tripId);
  if (!write({owner, savedAt:previous.savedAt, rows, details, removed})) clearOfflineTrips(owner);
}
