import { regionBounds } from '../../../lib/maps/open-map-resources';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import type { MapJourney } from './mapJourney';
import type { OpenMapDownload, OpenMapPackSummary } from './openMapOffline';
import { normalizeSearchText } from './searchText';

export type TravelPackRequest = { journeyId?: string; tripId?: string; day?: number };

type Region = ReturnType<typeof regionBounds>;
export function containsPoint(bounds: Region, p: Coordinates) {
  return p.latitude >= bounds.south && p.latitude <= bounds.north
    && p.longitude >= bounds.west && p.longitude <= bounds.east;
}

// Public map packs are shared on this device. Choose the square only after
// snapping to a 0.01° grid, so its bounds, tile requests and ID all describe
// the same general area, even when a trip has just one stop.
const grid = (coordinate: number) => Math.round(coordinate * 100) / 100;

// A downloaded square is a bounded area, never a promise of turn-by-turn
// coverage between stops. Prefer a small region when all stops are close.
export function areaForStops(points: Coordinates[]) {
  if (!points.length) return;
  const latitudes = points.map(p => p.latitude), longitudes = points.map(p => p.longitude);
  if (Math.max(...longitudes) - Math.min(...longitudes) < 1) {
    const latitude = grid((Math.min(...latitudes) + Math.max(...latitudes)) / 2);
    const longitude = grid((Math.min(...longitudes) + Math.max(...longitudes)) / 2);
    for (const radiusKm of [1, 2, 3] as const) {
      try {
        const bounds = regionBounds(latitude, longitude, radiusKm);
        if (points.every(p => containsPoint(bounds, p))) {
          return { center:{latitude, longitude}, radiusKm, bounds, count:points.length };
        }
      } catch { break; }
    }
  }
  // With distant stops, keep the start usable and name the partial coverage.
  const latitude = grid(points[0].latitude), longitude = grid(points[0].longitude);
  try {
    const radiusKm = 3;
    const bounds = regionBounds(latitude, longitude, radiusKm);
    return { center:{latitude, longitude}, radiusKm:3 as const, bounds, count:points.filter(p => containsPoint(bounds, p)).length };
  } catch { return; }
}

export function matchingPack(points: Coordinates[], packs: OpenMapPackSummary[]) {
  if (!points.length) return;
  return packs.find(pack => points.every(p => containsPoint(pack.bounds, p)));
}

export function travelArea(today: Coordinates[], whole: Coordinates[]) {
  if (whole.length > today.length) {
    const all = areaForStops(whole);
    if (all && all.count === whole.length) return { points:whole, area:all, wholeTrip:true };
  }
  return { points:today, area:areaForStops(today), wholeTrip:false };
}

/** Count stops covered by any readable square. One downloaded region can
 * serve several stops, and a day can span several independently saved maps. */
export function travelPackCoverage(today: Coordinates[], whole: Coordinates[], regions?: OpenMapDownload[] | null) {
  const { points, area, wholeTrip } = travelArea(today, whole);
  const maps = (regions ?? []).filter((item): item is OpenMapPackSummary => !('unavailable' in item));
  const single = matchingPack(points, maps);
  const used = new Set<OpenMapPackSummary>();
  const missing = points.filter(point => {
    const map = single ?? maps.find(item => containsPoint(item.bounds, point));
    if (map) used.add(map);
    return !map;
  });
  const covered = points.length - missing.length;
  return {
    wholeTrip, total: points.length, covered,
    bytes: Array.from(used).reduce((sum, map) => sum + map.bytes, 0),
    saved: covered > 0 && !missing.length,
    // Never repeat the first square for a partially downloaded day.
    area: covered ? areaForStops(missing) : area,
  };
}

type City = { names: string[]; countryCode: string; center: Coordinates };
// Proximity alone can pick the wrong side of a border. With no unambiguous
// city name and coordinates leave the country picker empty.
export function routeCountry(plan: MapJourney, cities: City[]) {
  const name = normalizeSearchText(plan.city);
  const matches = cities.filter(city => Math.abs(city.center.latitude - plan.center.latitude) <= .2
    && Math.abs(city.center.longitude - plan.center.longitude) <= .25
    && city.names.some(label => normalizeSearchText(label) === name));
  const countries = new Set(matches.map(match => match.countryCode));
  return countries.size === 1 ? matches[0].countryCode : '';
}
