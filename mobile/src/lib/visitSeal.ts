import { geoContains } from 'd3-geo';
import { visitCoast } from './visitCoasts';
import { alpha3FromAlpha2 } from '../data/countryIso';
import { visitKey as sealKey } from './guestPassportKeys';

export type VisitSeal = { code: string; date: string };

// Only country and local calendar date survive this check. Never use the map
// search fallback (which deliberately snaps points offshore to nearby land).
export async function resolveVisit(position: GeolocationPosition, now = Date.now()): Promise<VisitSeal | null> {
  const { latitude, longitude, accuracy } = position.coords;
  if (![latitude, longitude, accuracy, position.timestamp].every(Number.isFinite) ||
      Math.abs(latitude) >= 89 || Math.abs(longitude) > 180 || accuracy <= 0 || accuracy > 600 ||
      position.timestamp < now - 30000 || position.timestamp > now + 3000) return null;
  const coast = await visitCoast(latitude, longitude, accuracy);
  if (coast === null) return null;
  const d = new Date(now);
  const date = new Date(now - d.getTimezoneOffset() * 60000).toISOString().slice(0,10);
  if (coast) {
    const code = alpha3FromAlpha2(coast);
    return code ? { code, date } : null;
  }
  // This index is generated in the same order from the bundled polygons.
  // Use it only to exclude distant features. Never grant a stamp from a box.
  const bounds = (await import('../data/locationBounds.json')).default;
  const candidates = bounds.flatMap(({bounds:[[west,south],[east,north]]}, index) => {
    if (latitude < south || latitude > north) return [];
    const within = west <= east ? longitude >= west && longitude <= east : longitude >= west || longitude <= east;
    return within ? [index] : [];
  });
  if (!candidates.length) return null;
  const features = (await import('../data/locationCountries.json')).default;
  const center: [number, number] = [longitude, latitude];
  const matches = candidates.map(index => features[index]).filter(f => geoContains(f, center));
  if (matches.length !== 1) return null;
  const country = matches[0];
  const code = alpha3FromAlpha2(country.properties.code);
  if (!code) return null;
  const buffer = (accuracy + 1500) / 111200;
  for (let i = 0; i < 16; i++) {
    const angle = Math.PI * i / 8;
    const point: [number, number] = [
      longitude + buffer * Math.cos(angle) / Math.cos(latitude * Math.PI / 180),
      latitude + buffer * Math.sin(angle),
    ];
    if (!geoContains(country, point)) return null;
  }
  return { code, date };
}

export function locateVisit() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  }).then(position => resolveVisit(position));
}

export function readVisitSeals(owner?: string | null): VisitSeal[] {
  const raw = localStorage.getItem(sealKey(owner));
  if (raw === null) return [];
  const rows: unknown = JSON.parse(raw);
  if (!Array.isArray(rows) || rows.some(row => !row || !/^[A-Z]{3}$/.test(row.code) ||
    !/^\d{4}-\d\d-\d\d$/.test(row.date) || !Number.isFinite(Date.parse(row.date)))) throw Error('Invalid visit seals');
  return rows.map(({code,date})=>({code,date}));
}

export function updateVisitSeal(owner: string | null | undefined, seal: VisitSeal, remove = false) {
  const list = readVisitSeals(owner);
  if (!remove && list.some(row => row.code === seal.code)) return list;
  const next = remove ? list.filter(row => row.code !== seal.code) : [{code:seal.code,date:seal.date}, ...list];
  if (next.length) localStorage.setItem(sealKey(owner), JSON.stringify(next));
  else localStorage.removeItem(sealKey(owner));
  return next;
}
