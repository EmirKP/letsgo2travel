import { useEffect, useState } from "react";
import { isCalendarDate } from "./dates";
import { alpha2FromAlpha3 } from "../data/countryIso";

/** ISO calendar dates include both travel days. Nights are endDate - startDate. */
export type ActiveTripContext = {
  tripId: string;
  title: string;
  city?: string;
  countryCode: string;
  startDate: string;
  endDate: string;
  adults?: number;
  children?: number;
  rooms?: number;
  currency?: string;
};

type TripContextSource = {
  id: string;
  title?: string;
  destinationCity?: string | null;
  destinationCountry?: string;
  destinationCode: string;
  startDate: string;
  endDate: string;
  adults?: number;
  children?: number;
  rooms?: number;
  currency?: string;
};

const eventName = "l2t:active-trip-change";
const owner = (ownerId?: string | null) => ownerId || "guest";
const storageKey = (ownerId?: string | null) => `l2t:active-trip:v1:${encodeURIComponent(owner(ownerId))}`;
const cleanText = (value: unknown, length: number) => typeof value === "string" ? value.trim().slice(0, length) : "";
const count = (value: unknown, minimum: number, maximum: number) => typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum ? value : undefined;

export function normalizeActiveTripContext(value: unknown): ActiveTripContext | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const tripId = cleanText(source.tripId, 160);
  const title = cleanText(source.title, 180);
  const rawCountryCode = cleanText(source.countryCode, 3).toUpperCase();
  const countryCode = rawCountryCode.length === 3 ? alpha2FromAlpha3(rawCountryCode) : rawCountryCode;
  const startDate = typeof source.startDate === "string" ? source.startDate : "";
  const endDate = typeof source.endDate === "string" ? source.endDate : "";
  if (!tripId || !title || !/^[A-Z]{2}$/.test(countryCode) || !isCalendarDate(startDate) || !isCalendarDate(endDate) || endDate < startDate) return null;
  const city = cleanText(source.city, 100);
  const currency = cleanText(source.currency, 3).toUpperCase();
  const adults = count(source.adults, 1, 20), children = count(source.children, 0, 20), rooms = count(source.rooms, 1, 20);
  return { tripId, title, countryCode, startDate, endDate, ...(city ? { city } : {}),
    ...(adults !== undefined ? { adults } : {}), ...(children !== undefined ? { children } : {}),
    ...(rooms !== undefined ? { rooms } : {}), ...(/^[A-Z]{3}$/.test(currency) ? { currency } : {}) };
}

/** Whitelist only reusable planning fields; never store location, PNR or flight/provider data. */
export function activeTripContextFromTrip(trip: TripContextSource): ActiveTripContext | null {
  return normalizeActiveTripContext({ tripId: trip.id, title: trip.title || [trip.destinationCity, trip.destinationCountry].filter(Boolean).join(", "),
    city: trip.destinationCity, countryCode: trip.destinationCode, startDate: trip.startDate, endDate: trip.endDate,
    adults: trip.adults, children: trip.children, rooms: trip.rooms, currency: trip.currency });
}

function decodeSelection(raw: string | null, ownerId?: string | null): ActiveTripContext | null {
  if (raw === null) return null;
  const saved = JSON.parse(raw);
  const trip = saved?.version === 1 && saved.ownerId === owner(ownerId) ? normalizeActiveTripContext(saved.trip) : null;
  if (!trip) throw new Error("invalid-trip-selection");
  return trip;
}

export function readActiveTripContext(ownerId?: string | null): ActiveTripContext | null {
  try { return decodeSelection(localStorage.getItem(storageKey(ownerId)), ownerId); }
  catch { return null; }
}

export function writeActiveTripContext(ownerId: string | null | undefined, value: ActiveTripContext): boolean {
  const normalized = normalizeActiveTripContext(value);
  if (!normalized) return false;
  try {
    // A failed read must not be mistaken for an empty selection. Refreshes may
    // omit party counts, so merge and compare against the same stored snapshot.
    const raw = localStorage.getItem(storageKey(ownerId));
    const previous = decodeSelection(raw, ownerId);
    const trip = previous?.tripId === normalized.tripId
      ? { ...normalized, adults: normalized.adults ?? previous.adults, children: normalized.children ?? previous.children,
        rooms: normalized.rooms ?? previous.rooms, currency: normalized.currency ?? previous.currency }
      : normalized;
    const payload = JSON.stringify({ version: 1, ownerId: owner(ownerId), trip });
    if (raw === payload) return true;
    localStorage.setItem(storageKey(ownerId), payload);
    window.dispatchEvent(new CustomEvent(eventName, { detail: { ownerId: owner(ownerId) } }));
    return true;
  } catch { return false; }
}

export function clearActiveTripContext(ownerId?: string | null, tripId?: string): void {
  if (tripId && readActiveTripContext(ownerId)?.tripId !== tripId) return;
  try {
    localStorage.removeItem(storageKey(ownerId));
    window.dispatchEvent(new CustomEvent(eventName, { detail: { ownerId: owner(ownerId) } }));
  } catch { /* A failed write never changes another owner's context. */ }
}

export function useActiveTripContext(ownerId?: string | null): ActiveTripContext | null {
  const scope = owner(ownerId);
  const [snapshot, setSnapshot] = useState(() => ({ owner: scope, trip: readActiveTripContext(ownerId) }));
  useEffect(() => {
    const reload = () => {
      const trip = readActiveTripContext(ownerId);
      setSnapshot(previous => previous.owner === scope && JSON.stringify(previous.trip) === JSON.stringify(trip)
        ? previous : { owner: scope, trip });
    };
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ ownerId?: string }>).detail?.ownerId === scope) reload();
    };
    const stored = (event: StorageEvent) => { if (!event.key || event.key === storageKey(ownerId)) reload(); };
    reload();
    window.addEventListener(eventName, changed);
    window.addEventListener("storage", stored);
    window.addEventListener("online", reload);
    window.addEventListener("pageshow", reload);
    return () => {
      window.removeEventListener(eventName, changed);
      window.removeEventListener("storage", stored);
      window.removeEventListener("online", reload);
      window.removeEventListener("pageshow", reload);
    };
  }, [ownerId, scope]);
  return snapshot.owner === scope ? snapshot.trip : readActiveTripContext(ownerId);
}
