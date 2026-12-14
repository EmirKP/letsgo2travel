import { coordinates, distanceKm } from './places';
import type { JourneyMapSource } from './http';
import type { Coordinates } from './types';
import type { JourneyWalkingResult } from './journey-types';
import { getAppleJourneyWalkingRoute, hasAppleJourneyRouting } from './journey-apple-routing';
import { requestOsrmRoute, ROUTING_ROOT } from './osrm';

// ORS is preferred when configured. Open-map journeys without ORS use the
// existing map tool's routed-foot service once per selected day.
// https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/
export function journeyStops(value: unknown): Coordinates[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > 20) return null;
  const stops = value.map(coordinates);
  if (stops.some(stop => !stop)) return null;
  const valid = stops as Coordinates[];
  let total = 0;
  for (let index = 1; index < valid.length; index++) {
    const distance = distanceKm(valid[index - 1], valid[index]);
    if (distance < 0.001 || distance > 30) return null;
    total += distance;
  }
  return total <= 100 ? valid : null;
}
export function providerUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port || !url.hostname.includes('.')
    || /^(localhost|0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url.hostname)) throw new Error('Invalid journey provider');
  return url;
}
export async function providerJson(response: Response, limit = 2_000_000): Promise<unknown> {
  if (!response.ok || !response.body) { await response.body?.cancel().catch(() => {}); throw new Error('Journey provider unavailable'); }
  if (Number(response.headers.get('content-length')) > limit) { await response.body.cancel().catch(() => {}); throw new Error('Journey response too large'); }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let size = 0, text = '';
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => {}); throw new Error('Journey response too large'); }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  return JSON.parse(text);
}
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const positive = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max;
export function normalizeWalkingRoute(raw: unknown, stops: Coordinates[], fetchedAt: string): JourneyWalkingResult {
  const data = object(raw), metadata = object(data.metadata), query = object(metadata.query);
  if (data.type !== 'FeatureCollection' || data.error || query.profile !== 'foot-walking' || !Array.isArray(data.features) || data.features.length !== 1) throw new Error('Invalid walking route');
  const feature = object(data.features[0]), properties = object(feature.properties), geometry = object(feature.geometry), summary = object(properties.summary);
  if (feature.type !== 'Feature' || !Array.isArray(properties.segments)
    || properties.segments.length !== stops.length - 1 || !Array.isArray(properties.way_points) || properties.way_points.length !== stops.length
    || (Array.isArray(properties.warnings) && properties.warnings.length)) throw new Error('Incomplete walking route');
  return checkedWalkingRoute(readPoints(geometry), properties.way_points, properties.segments, summary, stops, fetchedAt, 'ors');
}

function readPoints(geometry: Record<string, unknown>): [number, number][] {
  if (geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2 || geometry.coordinates.length > 20_000) {
    throw new Error('Invalid route geometry');
  }
  return geometry.coordinates.map((value: unknown) => {
    if (!Array.isArray(value) || value.length !== 2 || !coordinates({ latitude: value[1], longitude: value[0] })) throw new Error('Invalid route point');
    return [value[0] as number, value[1] as number];
  });
}

/** OSRM returns snapped waypoint locations, not indices. Locate each one on
 * the full path in visit order before accepting the corresponding leg. */
export function normalizeOsrmWalkingRoute(raw: unknown, stops: Coordinates[], fetchedAt: string): JourneyWalkingResult {
  const data = object(raw);
  if (data.code !== 'Ok' || !Array.isArray(data.routes) || data.routes.length !== 1
    || !Array.isArray(data.waypoints) || data.waypoints.length !== stops.length) throw new Error('Invalid OSRM route');
  const route = object(data.routes[0]);
  if (!Array.isArray(route.legs) || route.legs.length !== stops.length - 1) throw new Error('Incomplete OSRM legs');
  const points = readPoints(object(route.geometry));
  let cursor = 0;
  const indices = data.waypoints.map((item, index) => {
    const { location, distance } = object(item);
    if (!Array.isArray(location) || location.length !== 2 || typeof distance !== 'number' || !Number.isFinite(distance)
      || distance < 0 || distance > 120) throw new Error('Invalid OSRM waypoint');
    const snapped = coordinates({ longitude: location[0], latitude: location[1] });
    if (!snapped || distanceKm(snapped, stops[index]) > 0.12) throw new Error('Wrong OSRM waypoint');
    if (index === stops.length - 1) cursor = points.length - 1;
    for (; cursor < points.length; cursor++) {
      const [longitude, latitude] = points[cursor];
      if (distanceKm(snapped, { longitude, latitude }) <= 0.002) return cursor++;
    }
    throw new Error('OSRM waypoint not on route');
  });
  return checkedWalkingRoute(points, indices, route.legs, route, stops, fetchedAt, 'osrm');
}

function checkedWalkingRoute(points: [number, number][], waypoints: unknown[], segments: unknown[],
  summary: Record<string, unknown>, stops: Coordinates[], fetchedAt: string, provider: 'ors' | 'osrm'): JourneyWalkingResult {
  for (let index = 0; index < stops.length; index++) {
    const pointIndex = waypoints[index];
    if (!Number.isSafeInteger(pointIndex) || Number(pointIndex) < 0 || Number(pointIndex) >= points.length
      || (index > 0 && Number(pointIndex) < Number(waypoints[index - 1]))) throw new Error('Invalid route waypoint');
    const point = points[Number(pointIndex)];
    // Requested 100 m snapping: a route for another city or an omitted stop cannot pass.
    if (distanceKm(stops[index], { latitude: point[1], longitude: point[0] }) > 0.12) throw new Error('Route does not visit requested stop');
  }
  if (waypoints[0] !== 0 || waypoints.at(-1) !== points.length - 1) throw new Error('Incomplete route geometry');
  const legs = segments.map((value: unknown, index: number) => {
    const leg = object(value);
    if (!positive(leg.distance, 100_000) || !positive(leg.duration, 86_400)) throw new Error('Invalid walking segment');
    const straightDistance = distanceKm(stops[index], stops[index + 1]) * 1000;
    if (leg.distance + 250 < straightDistance || leg.distance / leg.duration > 4) throw new Error('Invalid walking metrics');
    return { distanceMeters: leg.distance, durationSeconds: leg.duration };
  });
  const distanceMeters = legs.reduce((sum, leg) => sum + leg.distanceMeters, 0);
  const durationSeconds = legs.reduce((sum, leg) => sum + leg.durationSeconds, 0);
  if (!positive(summary.distance, 200_000) || !positive(summary.duration, 172_800)
    || Math.abs(summary.distance - distanceMeters) > Math.max(2, distanceMeters * 0.005)
    || Math.abs(summary.duration - durationSeconds) > Math.max(2, durationSeconds * 0.005)) throw new Error('Inconsistent route summary');
  let geometryDistance = 0;
  for (const [legIndex, leg] of legs.entries()) {
    let legDistance = 0;
    for (let i = Number(waypoints[legIndex]) + 1; i <= Number(waypoints[legIndex + 1]); i++) legDistance += distanceKm(
      { latitude: points[i - 1][1], longitude: points[i - 1][0] }, { latitude: points[i][1], longitude: points[i][0] }) * 1000;
    if (provider === 'osrm' && (legDistance <= 0 || Math.abs(legDistance - leg.distanceMeters) > Math.max(25, leg.distanceMeters * 0.15))) {
      throw new Error('Inconsistent OSRM leg');
    }
    geometryDistance += legDistance;
  }
  if (Math.abs(geometryDistance - distanceMeters) > Math.max(250, distanceMeters * 0.15)) throw new Error('Inconsistent route geometry');
  // Send the true OSRM leg boundaries for independent checks and sequential
  // drawing on the client. No straight-line connectors are added.
  if (provider === 'osrm' && points.length + legs.length - 1 > 20_000) throw new Error('Route too large');
  const geometry: JourneyWalkingResult['geometry'] = provider === 'osrm'
    ? { type: 'MultiLineString', coordinates: legs.map((_, i) => points.slice(Number(waypoints[i]), Number(waypoints[i + 1]) + 1)) }
    : { type: 'LineString', coordinates: points };
  return { profile: 'foot-walking', geometry, distanceMeters, durationSeconds, legs,
    fetchedAt, sourceUrl: provider === 'osrm' ? ROUTING_ROOT + '/' : 'https://openrouteservice.org/',
    attribution: provider === 'osrm' ? '© OpenStreetMap contributors · FOSSGIS e.V.' : 'openrouteservice.org | © OpenStreetMap contributors' };
}
const cache = new Map<string, { until: number; value: JourneyWalkingResult }>();
const pending = new Map<string, Promise<JourneyWalkingResult>>();
let windowStart = 0, requests = 0, cooldown = 0;
export async function getJourneyWalkingRoute(stops: Coordinates[], source: JourneyMapSource = 'default'): Promise<JourneyWalkingResult> {
  if (!journeyStops(stops)) throw new Error('Invalid walking stops');
  // Select once, before making a request. Never retry an Apple failure with ORS
  // or send an open-map itinerary to Apple when ORS isn't configured.
  if (source === 'default' && hasAppleJourneyRouting()) return getAppleJourneyWalkingRoute(stops);
  const configured = process.env.TRAVEL_ORS_URL?.trim(), apiKey = process.env.TRAVEL_ORS_API_KEY?.trim();
  const endpoint = configured || apiKey ? providerUrl(configured || 'https://api.openrouteservice.org/v2/directions/foot-walking/geojson') : null;
  if (!endpoint && source !== 'open') throw new Error('Walking provider not configured');
  if (endpoint && !endpoint.pathname.endsWith('/v2/directions/foot-walking/geojson')) throw new Error('Walking provider profile required');
  const key = JSON.stringify([endpoint?.href ?? ROUTING_ROOT, stops]), now = Date.now();
  const hit = cache.get(key); if (hit && hit.until > now) return hit.value;
  const waiting = pending.get(key); if (waiting) return waiting;
  if (now - windowStart >= 60_000) { windowStart = now; requests = 0; }
  if (pending.size >= 2 || requests >= 20 || cooldown > now) throw new Error('Walking service busy');
  requests++;
  const requestOrs = async (url: URL) => {
    const response = await fetch(url, { method: 'POST', headers: { Accept: 'application/geo+json', 'Content-Type': 'application/json',
      'User-Agent': 'LetsGo2Travel/1.4 (+https://www.letsgo2travel.com.tr)', ...(apiKey ? { Authorization: apiKey } : {}) },
      body: JSON.stringify({ coordinates: stops.map(stop => [stop.longitude, stop.latitude]), instructions: false, elevation: false, radiuses: stops.map(() => 100) }),
      redirect: 'error', signal: AbortSignal.timeout(12_000), cache: 'no-store' });
    if (response.status === 429 || response.status === 403) {
      const retry = response.headers.get('retry-after') || '60';
      const milliseconds = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      cooldown = Date.now() + Math.max(60_000, Number.isFinite(milliseconds) ? milliseconds : 60_000);
    }
    return normalizeWalkingRoute(await providerJson(response), stops, new Date().toISOString());
  };
  const operation = (async () => {
    const value = endpoint ? await requestOrs(endpoint)
      : normalizeOsrmWalkingRoute(await requestOsrmRoute(stops, 'walking', false), stops, new Date().toISOString());
    cache.set(key, { until: Date.now() + 15 * 60_000, value });
    if (cache.size > 32) cache.delete(cache.keys().next().value!);
    return value;
  })();
  pending.set(key, operation);
  try { return await operation; }
  catch (error) { cooldown = Math.max(cooldown, Date.now() + 5000); throw error; }
  finally { pending.delete(key); }
}
