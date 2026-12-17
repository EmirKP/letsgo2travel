import type { CockpitJourneyDetails } from './cockpitJourney';
import type { CockpitTrip } from './supabaseData';
import { validateRouteCockpitIntent } from './routeCockpitIntent';

// Read-only fallback for the current account. This is never merged into the
// upload queue or used to construct a trip edit. Only the server authorizes it.
const key = (owner: string) => 'l2t.mobile.offline-trips.v1:' + owner;
const day = 86400000;
const maxRows = 8;
const maxPlans = 3;
type Snapshot = { owner: string; savedAt: number; rows: CockpitTrip[]; details: CockpitJourneyDetails[] };

function validDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function summary(owner: string, trip: CockpitTrip, now: number): CockpitTrip | null {
  if (!trip || trip.userId !== owner || !trip.id || typeof trip.id !== 'string' || trip.id.length > 80
    || trip.flightLookupManaged || !['upcoming', 'active'].includes(trip.status)
    || typeof trip.destinationCode !== 'string' || !/^[A-Z]{2}$/.test(trip.destinationCode)
    || typeof trip.destinationCountry !== 'string' || !trip.destinationCountry || trip.destinationCountry.length > 100
    || !validDay(trip.startDate) || !validDay(trip.endDate) || trip.endDate < trip.startDate
    || Date.parse(trip.endDate) + 2 * day <= now) return null;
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
    || !Number.isFinite(Date.parse(detail.updatedAt)) || !validateRouteCockpitIntent(detail.route)
    || detail.route.ownerId !== owner) return null;
  const {sourceRouteId, sourceSavedAt, routeIndex, route} = detail.route;
  return {
    ownerId: owner, tripId: detail.tripId, updatedAt: detail.updatedAt, budget: null,
    route: {kind:'saved-route', ownerId:owner, sourceRouteId, sourceSavedAt, routeIndex, input:null, route},
  };
}

function read(owner: string) {
  if (!owner) return null;
  try {
    const raw = localStorage.getItem(key(owner));
    if (!raw || raw.length > 240000) return null;
    const data = JSON.parse(raw) as Snapshot;
    const now = Date.now();
    if (!data || data.owner !== owner || !Number.isFinite(data.savedAt)
      || data.savedAt > now + 60000 || data.savedAt < now - 30 * day
      || !Array.isArray(data.rows) || data.rows.length > maxRows
      || !Array.isArray(data.details) || data.details.length > maxPlans) return null;
    const rows = data.rows.flatMap(row => summary(owner, row, now) ?? []);
    // Home first requests summaries, then just today's plan. Validate the
    // potentially large map payload only for routes we return or re-save.
    const details = (include?: (tripId: string) => boolean) => data.details.flatMap(row => {
      if (!row || (include && !include(row.tripId))) return [];
      try { return itinerary(owner, rows, row) ?? []; }
      catch { return []; }
    });
    // A malformed route still counts when processing an explicit removal.
    const hasDetail = (id: string) => data.details.some(row => row?.tripId === id);
    const hasTrip = (id: string) => data.rows.some(row => row?.id === id) || hasDetail(id);
    return {savedAt:data.savedAt, rows, details, hasDetail, hasTrip};
  } catch { return null; }
}

function write(data: Snapshot) {
  try {
    if (!data.rows.length) localStorage.removeItem(key(data.owner));
    else localStorage.setItem(key(data.owner), JSON.stringify(data));
    return true;
  } catch { return false; }
}

export function clearOfflineTrips(owner: string) {
  if (owner) try { localStorage.removeItem(key(owner)); } catch { /* Fallback reads always require this account. */ }
}

export function readOfflineTrips(owner?: string | null) {
  return owner ? read(owner)?.rows ?? [] : [];
}

export function readOfflineTripDetails(owner: string, tripId: string) {
  return read(owner)?.details(id => id === tripId)[0] ?? null;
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
  if (!owner || trips.some(row => row.userId !== owner)) return false;
  const savedAt = Date.now();
  const rows = trips.flatMap(trip => summary(owner, trip, savedAt) ?? [])
    .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || a.startDate.localeCompare(b.startDate))
    .slice(0, maxRows);
  const details = read(owner)?.details(id => rows.some(row => row.id === id)) ?? [];
  return write({owner, savedAt, rows, details});
}

export function cacheTripDetails(owner: string, tripId: string, details: CockpitJourneyDetails | null) {
  if (details && (details.tripId !== tripId || details.ownerId !== owner
    || !Number.isFinite(Date.parse(details.updatedAt)))) return false;
  const previous = read(owner);
  if (!previous || !previous.rows.some(row => row.id === tripId)) return false;
  // A no-op must not trigger the failed-removal fallback on a full device.
  if ((!details || details.route === null) && !previous.hasDetail(tripId)) return true;
  if (details) {
    const current = previous.details(id => id === tripId)[0];
    if (current && Date.parse(current.updatedAt) > Date.parse(details.updatedAt)) return false;
  }
  const next = details?.route ? itinerary(owner, previous.rows, details) : null;
  if (details && details.route !== null && !next) return false;
  const remaining = previous.details(id => id !== tripId);
  const ok = write({
    owner, savedAt:previous.savedAt, rows:previous.rows,
    details:next ? [next, ...remaining].slice(0, maxPlans) : remaining,
  });
  if (!ok && !next) clearOfflineTrips(owner);
  return ok;
}

export function forgetOfflineTrip(owner: string, tripId: string) {
  const previous = read(owner);
  if (!previous || !previous.hasTrip(tripId)) return;
  const rows = previous.rows.filter(row => row.id !== tripId);
  const details = previous.details(id => id !== tripId);
  if (!write({owner, savedAt:previous.savedAt, rows, details})) clearOfflineTrips(owner);
}
