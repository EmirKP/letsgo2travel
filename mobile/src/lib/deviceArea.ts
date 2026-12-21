import { geoContains } from "d3-geo";
import { locateForTravel } from "./travelAssistant";
import type { Coordinates } from "../../../lib/travel-assistant/types";
import { distanceKm } from "../../../lib/travel-assistant/places";
import { TRAVEL_CENTRES } from "./travelAreas";

export type DeviceArea = { center: Coordinates; country: string; city: string };
// Generated alongside the polygons. Framing a country needs only this index.
const countryBounds = async () => (await import("../data/locationBounds.json")).default;

/** On-device map framing only: never infer a search point from a whole country. */
export async function countryMapBounds(country: string): Promise<[[number, number], [number, number]] | null> {
  const shape = (await countryBounds()).find(item => item.code === country);
  if (!shape) return null;
  const [[west, south], [east, north]] = shape.bounds;
  return [[Math.max(-85, south), west], [Math.min(85, north), east < west ? east + 360 : east]];
}
export async function countryAt(center: Coordinates): Promise<string> {
  if (!Number.isFinite(center.latitude) || !Number.isFinite(center.longitude) || Math.abs(center.latitude)>90 || Math.abs(center.longitude)>180) return "";
  const countries = await countryBounds();
  const latitudeMargin = 2.5 / 111.2;
  const longitudeMargin = latitudeMargin / Math.max(0.01, Math.cos(center.latitude * Math.PI / 180));
  const indices = countries.flatMap(({ bounds: [[west, south], [east, north]] }, index) => {
    const nearLatitude = center.latitude >= south - latitudeMargin && center.latitude <= north + latitudeMargin;
    const nearLongitude = west <= east ? center.longitude >= west - longitudeMargin && center.longitude <= east + longitudeMargin
      : center.longitude >= west - longitudeMargin || center.longitude <= east + longitudeMargin;
    return nearLatitude && nearLongitude ? [index] : [];
  });
  if (!indices.length) return "";
  const { default: features } = await import("../data/locationCountries.json");
  const candidates = indices.map(index => features[index]);
  const exact = candidates.filter(feature => geoContains(feature, [center.longitude, center.latitude]));
  if (exact.length === 1) return exact[0].properties.code;
  if (exact.length > 1) return "";
  // Coarse device coordinates and simplified shorelines can put a city such
  // as İstanbul just offshore. Infer only when nearby land belongs to ONE
  // country; international borders and open water stay a manual choice.
  const nearby = new Set<string>();
  for (let angle = 0; angle < 16; angle++) {
    const radians = angle * Math.PI / 8;
    const point: [number, number] = [center.longitude + longitudeMargin * Math.cos(radians), center.latitude + latitudeMargin * Math.sin(radians)];
    for (const feature of candidates) if (geoContains(feature, point)) nearby.add(feature.properties.code);
    if (nearby.size > 1) return "";
  }
  return nearby.size === 1 ? [...nearby][0] : "";
}
/** Coordinates and boundary lookup stay on this device; no location history. */
export async function locateDeviceArea(): Promise<DeviceArea> {
  const center = await locateForTravel();
  const country = await countryAt(center);
  const nearest = TRAVEL_CENTRES.filter(city => distanceKm(center, city) < 20)
    .sort((a,b)=>distanceKm(center,a)-distanceKm(center,b))[0];
  return { center, country, city: nearest?.name || "" };
}
