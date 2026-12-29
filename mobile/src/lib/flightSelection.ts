import type { FlightMatch } from "../../../lib/flight-lookup";
import { validTimeZone, zonedParts } from "../../../lib/zoned-time";
import { FLIGHT_STATUSES, flightProgress, flightSelectionDeadline } from "../../../lib/flight-progress";

export type FlightSelection = FlightMatch & { receipt?: string | null; expiresAt: string; maySave: boolean };

// The lookup API serializes UTC instants. Date.parse on its own accepts
// device-local times, arrays and impossible days such as September 31.
function utcInstant(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|\+00:00)$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19) ? time : NaN;
}

/** Only the documented display fields cross into the cockpit's in-memory view. */
export function parseFlightMatch(value: unknown, number?: string, date?: string): FlightMatch | null {
  if (!value || typeof value !== "object") return null;
  const f = value as FlightMatch;
  const short = (v: unknown, max: number) => typeof v === "string" && v.length <= max && v.trim().length > 0;
  if (!short(f.id, 180) || typeof f.flightNumber !== "string" || !/^[A-Z0-9]{2,8}$/.test(f.flightNumber) || number && f.flightNumber !== number
    || date && f.departureDate !== date || f.source !== "AeroDataBox" || typeof f.airline !== "string" || f.airline.length > 80) return null;
  for (const a of [f.origin, f.destination]) {
    if (!a || typeof a !== "object" || typeof a.iata !== "string" || !/^[A-Z]{3}$/.test(a.iata)
      || typeof a.countryCode !== "string" || !/^[A-Z]{2}$/.test(a.countryCode)
      || !short(a.name, 180) || !short(a.city, 100) || !short(a.country, 100) || !validTimeZone(a.timeZone)) return null;
  }
  const departure = utcInstant(f.departureAt), arrival = utcInstant(f.arrivalAt), fetched = utcInstant(f.fetchedAt);
  if (!Number.isFinite(departure) || !Number.isFinite(arrival) || !Number.isFinite(fetched) || arrival <= departure || f.origin.iata === f.destination.iata) return null;
  const dep = zonedParts(departure, f.origin.timeZone), arr = zonedParts(arrival, f.destination.timeZone);
  if (dep.date !== f.departureDate || dep.time.slice(0, 5) !== f.departureTime || arr.date !== f.arrivalDate || arr.time.slice(0, 5) !== f.arrivalTime) return null;
  const airport = (a: FlightMatch["origin"]) => ({ iata: a.iata, name: a.name, city: a.city, country: a.country, countryCode: a.countryCode, timeZone: a.timeZone });
  let progress: FlightMatch["progress"];
  if (f.progress !== undefined) {
    const p = f.progress;
    if (!p || !FLIGHT_STATUSES.includes(p.status) || !p.departure || !p.arrival) return null;
    for (const [timing, scheduled] of [[p.departure, departure], [p.arrival, arrival]] as const) {
      if (timing.revisedAt === null) continue;
      const revised = utcInstant(timing.revisedAt);
      if (!Number.isFinite(revised) || Math.abs(revised - scheduled) > 48 * 3600000) return null;
    }
    const expected = flightProgress(p.status, p.sourceUpdatedAt, p.departure.revisedAt, p.arrival.revisedAt, new Date(f.fetchedAt), p.departureGate);
    if (p.phase !== expected.phase || (p.sourceUpdatedAt !== null && !expected.sourceUpdatedAt)
      || (p.freshUntil === null) !== (expected.freshUntil === null)
      || p.freshUntil !== null && utcInstant(p.freshUntil) !== Date.parse(expected.freshUntil!)
      || p.departure.revisedKind !== expected.departure.revisedKind || p.arrival.revisedKind !== expected.arrival.revisedKind) return null;
    progress = { ...expected, freshness: expected.freshUntil ? Date.parse(expected.freshUntil) > Date.now() ? "fresh" : "stale" : "unknown" };
  }
  return { id: f.id, flightNumber: f.flightNumber, airline: f.airline, origin: airport(f.origin), destination: airport(f.destination),
    departureAt: f.departureAt, arrivalAt: f.arrivalAt, departureDate: f.departureDate, departureTime: f.departureTime,
    arrivalDate: f.arrivalDate, arrivalTime: f.arrivalTime, source: "AeroDataBox", fetchedAt: f.fetchedAt,
    ...(progress ? { progress } : {}), nativeDisplayAllowed: f.nativeDisplayAllowed === true };
}

export function activeFlightExpiry(value: unknown, fetchedAt: string, now = Date.now()): value is string {
  if (typeof value !== "string") return false;
  const expiry = Date.parse(value), fetched = Date.parse(fetchedAt);
  return Number.isFinite(expiry) && expiry > now && expiry > fetched && expiry <= fetched + 5 * 86400000 + 1000;
}

// Reuse the selected trip's licensed in-memory result only at its arrival
// airport. No lookup, storage or fallback to the departure delay.
export function transferArrival(trip: {
  flightLookupManaged?: boolean; flightLookupExpiresAt?: string | null; providerFlight?: unknown;
  status: string; flightNumber?: string | null; startDate: string;
}, airport: string, now: number) {
  if (!trip.flightLookupManaged || !trip.flightNumber || !["upcoming","active"].includes(trip.status)) return null;
  const flight = parseFlightMatch(trip.providerFlight, trip.flightNumber, trip.startDate);
  if (!flight?.nativeDisplayAllowed || flight.destination.iata !== airport
    || !activeFlightExpiry(trip.flightLookupExpiresAt, flight.fetchedAt, now)) return null;
  const progress = flight.progress;
  if (!progress?.freshUntil || !progress.sourceUpdatedAt || Date.parse(progress.freshUntil) <= now
    || Date.parse(progress.sourceUpdatedAt) > now || Date.parse(flight.fetchedAt) > now
    || !progress.arrival.revisedAt || !["estimated","actual"].includes(progress.arrival.revisedKind || "")) return null;
  const arrival = Date.parse(progress.arrival.revisedAt);
  const minutes = Math.ceil((arrival - Date.parse(flight.arrivalAt)) / 60_000);
  if (Math.abs(minutes) > 1440 || (progress.arrival.revisedKind === "estimated" && arrival <= now)) return null;
  return { airport, minutes: Math.max(0, minutes), updatedAt: progress.sourceUpdatedAt, actual: progress.arrival.revisedKind === "actual" };
}

export function parseFlightSelection(value: unknown, number: string, date: string): FlightSelection | null {
  const flight = parseFlightMatch(value, number, date);
  if (!flight) return null;
  const selection = value as FlightSelection;
  if (!Number.isFinite(utcInstant(selection.expiresAt)) || !activeFlightExpiry(selection.expiresAt, flight.fetchedAt) || typeof selection.maySave !== "boolean"
    || selection.maySave && (typeof selection.receipt !== "string" || !selection.receipt.trim() || selection.receipt.length > 16000)
    || !selection.maySave && selection.receipt != null) return null;
  return { ...flight, expiresAt: selection.expiresAt, maySave: selection.maySave, receipt: selection.maySave ? selection.receipt : null };
}

export function lookupResultDeadline(selection: FlightSelection, now: number) {
  const expiry = Date.parse(selection.expiresAt);
  if (!selection.maySave) return expiry;
  // The server fixes the save window at lookup time. A revised estimate can
  // shorten it, but crossing the scheduled departure cannot extend it.
  const issued = flightSelectionDeadline(selection, new Date(selection.fetchedAt));
  return Math.min(expiry, issued, flightSelectionDeadline(selection, new Date(now)));
}

export function canSaveFlightSelection(selection: FlightSelection, now = Date.now()) {
  return selection.maySave && Boolean(selection.receipt) && activeFlightExpiry(selection.expiresAt, selection.fetchedAt, now)
    && now < lookupResultDeadline(selection, now);
}
