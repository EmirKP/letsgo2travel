import { isCalendarDate, localIsoDate } from "./dates";
import type { FlightAlert } from "../types";

type PricePoint = { at: number; price: number };
type Series = { currency: string; clearedThrough: number; points: PricePoint[] };
export type PriceHistory = Record<string, Series>;

export function alertWindow(alerts: FlightAlert[], origin: string, destination: string, start: string, days: number, fixedDeparture = "") {
  // Keep the same duplicate and quota rules as POST /api/flight-alerts.
  const today = localIsoDate();
  const counted = alerts.filter(item => item.departure_date >= today
    && (item.status === "active" || item.status === "paused" || item.status === "triggered" || item.status === "error"));
  const taken = new Set(counted.filter(item => item.origin_code === origin && item.destination_code === destination
    && (fixedDeparture ? item.departure_date === fixedDeparture && !!item.return_date : !item.return_date))
    .map(item => fixedDeparture ? item.return_date! : item.departure_date));
  const dates: string[] = [];
  if (isCalendarDate(start) && [1, 2, 3, 5, 7].includes(days)) {
    const date = new Date(start + "T12:00:00Z");
    for (let i = 0; i < days; i++) {
      dates.push(date.toISOString().slice(0, 10));
      date.setUTCDate(date.getUTCDate() + 1);
    }
  }
  return { dates, pending: dates.filter(date => !taken.has(date)), available: Math.max(0, 10 - counted.length) };
}

const key = (ownerId: string) => "l2t:observed-fares:v1:" + ownerId;

export function readPriceHistory(ownerId: string): PriceHistory {
  try {
    const parsed = JSON.parse(localStorage.getItem(key(ownerId)) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

export function savePriceHistory(ownerId: string, history: PriceHistory) {
  try {
    if (Object.keys(history).length) localStorage.setItem(key(ownerId), JSON.stringify(history));
    else localStorage.removeItem(key(ownerId));
    return true;
  } catch { return false; }
}

export function alertCurrency(item: FlightAlert & { currency?: string }) {
  return item.currency && /^[A-Z]{3}$/.test(item.currency) ? item.currency : "TRY";
}

// A failed scan also advances last_checked_at, without clearing the old fare.
// Only use verified checks, and never label base/lowest prices as dated checks.
export function checkedPrice(item: FlightAlert, now = Date.now()): PricePoint | null {
  const at = Date.parse(item.last_checked_at || "");
  const price = item.last_checked_price;
  if (!Number.isFinite(at) || at <= 0 || at > now || typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  if (item.status === "error" || item.last_error_message || (item.error_count || 0) > 0 || Date.parse(item.last_error_at || "") >= at) return null;
  return { at, price };
}

export function observePrices(previous: PriceHistory, alerts: FlightAlert[], now = Date.now()): PriceHistory {
  const next: PriceHistory = Object.create(null);
  for (const item of alerts) {
    if (!item.id || item.status === "cancelled") continue;
    const currency = alertCurrency(item);
    const series = previous[item.id]?.currency === currency ? previous[item.id] : undefined;
    const cutoff = series?.clearedThrough;
    const clearedThrough = cutoff && Number.isFinite(cutoff) && cutoff > 0 && cutoff <= now ? cutoff : 0;
    const samples = new Map<number, number>();
    if (Array.isArray(series?.points)) {
      for (const point of series.points.slice(-30)) {
        if (point && Number.isFinite(point.at) && point.at > clearedThrough && point.at <= now && Number.isFinite(point.price) && point.price > 0) samples.set(point.at, point.price);
      }
    }
    const check = checkedPrice(item, now);
    if (check && check.at > clearedThrough) samples.set(check.at, check.price);
    const points = Array.from(samples, ([at, price]) => ({ at, price })).sort((a, b) => a.at - b.at).slice(-30);
    if (points.length || clearedThrough) next[item.id] = { currency, clearedThrough, points };
  }
  return next;
}

export type FareCheck = {
  id: string; from: string; to: string; date: string; returnDate?: string;
  price: number; currency: string; at: number;
};

// Only pair currently authenticated route metadata with a recorded, successful
// scan. Do not write airports or personal travel dates to the on-device history.
export function fareChecks(alerts: FlightAlert[], history: PriceHistory, today: string, now = Date.now()): FareCheck[] {
  const rows: FareCheck[] = [];
  for (const alert of alerts) {
    const { id, origin_code: from, destination_code: to, departure_date: date } = alert;
    if (!id || !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) continue;
    const rawCurrency = (alert as FlightAlert & { currency?: string }).currency;
    if (rawCurrency != null && !/^[A-Z]{3}$/.test(rawCurrency)) continue;
    if (!isCalendarDate(date) || date < today || alert.status === 'cancelled' || alert.status === 'expired') continue;
    const check = checkedPrice(alert, now);
    const series = history[id];
    const currency = alertCurrency(alert);
    if (!check || !series || series.currency !== currency || series.clearedThrough >= check.at) continue;
    const last = series.points?.at(-1);
    if (last?.at !== check.at || last.price !== check.price) continue;
    const returnDate = alert.return_date;
    if ((alert.trip_type === "round_trip" && !returnDate) || (returnDate && (!isCalendarDate(returnDate) || returnDate < date))) continue;
    rows.push({ id, from, to, date, ...(returnDate ? { returnDate } : {}), price: check.price, currency, at: check.at });
  }
  return rows.sort((a,b) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

export function priceChart(points: PricePoint[]) {
  if (points.length < 2) return [];
  const min = Math.min(...points.map(p => p.price));
  const max = Math.max(...points.map(p => p.price));
  const span = points[points.length - 1].at - points[0].at;
  return points.map(p => ({
    x: 6 + 288 * (p.at - points[0].at) / span,
    y: max === min ? 44 : 78 - 68 * (p.price - min) / (max - min),
  }));
}
