import { createId } from "./id";
import { addJourneyStop, createMapJourney, journeyDayStops, MAX_JOURNEY_STOPS, validateJourneyPlace, validateMapJourney, type JourneyPlace, type MapJourney } from "./mapJourney";
import type { SavedRoutePlan } from "../types";

const marker = "✈ LetsGo2Travel · ";
const end = "#LetsGo2Travel";
type Itinerary = { city: string; days: string[] };

// Only an explicit, complete day-by-day share can produce an itinerary. The
// rest of the caption is never imported. No links, notes or coordinates.
function safeName(value: string) {
  return value.length > 0 && value.length <= 180 && value === value.trim()
    && !/[\p{C}<>#@→]|(?:https?:|www\.|:\/\/)/iu.test(value) && /\p{L}/u.test(value);
}
export function readSharedItinerary(caption: string): Itinerary | null {
  if (!caption || caption.length > 2200 || !caption.endsWith("\n" + end)) return null;
  const lines = caption.split("\n");
  const header = lines.findIndex(line => line.startsWith(marker));
  if (header < 0) return null;
  const city = lines[header].slice(marker.length);
  const body = lines.slice(header + 1, -1);
  if (!safeName(city) || body.length < 1 || body.length > 14) return null;
  const days: string[] = [];
  let count = 0;
  for (const [i, line] of body.entries()) {
    const prefix = (i + 1) + "  •  ";
    if (!line.startsWith(prefix) || line.length > 560) return null;
    const text = line.slice(prefix.length);
    const names = text.split(" → ");
    count += names.length;
    if (count > 120 || !names.every(safeName)) return null;
    days.push(text);
  }
  return {city, days};
}

export function prepareSharedItinerary(plan: MapJourney) {
  if (!validateMapJourney(plan) || !plan.stops.length) return null;
  const lines = [marker + plan.city];
  for (let day = 1; day <= plan.dayCount; day++) {
    const names = journeyDayStops(plan, day).map(stop => stop.place.name.trim());
    if (!names.length || !names.every(safeName)) return null;
    lines.push(day + "  •  " + names.join(" → "));
  }
  const value = [...lines, end].join("\n");
  return readSharedItinerary(value) ? value : null;
}

export function copySharedItinerary(caption: string, label: string): SavedRoutePlan {
  const share = readSharedItinerary(caption);
  if (!share) throw new Error("Invalid itinerary");
  const {city, days} = share;
  return {
    id: "route-" + createId(), createdAt: new Date().toISOString(),
    input: { origin: "", days: String(days.length), dayCount: days.length, month: "", budget: "", accommodation: "",
      who: "", tempo: "", vibe: [], visa: "", mode: "fixed" },
    plan: { summary: city, routes: [{ name: city, country: "", cityOrRegion: city, why: label, dailyPlan: days,
      visaStatus: "unknown", estimatedBudget: "", idealDuration: "", bestFor: "", difficulty: "",
      firstTimeFriendly: false, transportEase: "", safetyNote: "", warnings: [],
      scores: { budget: 0, visaEase: 0, firstTime: 0, transport: 0, overall: 0 } }] },
  };
}

// Separate, explicitly enabled format. A plain itinerary can never become a
// map by inference. Every published line can also be read by older clients.
const mapEnd = "#LetsGo2TravelMap";
type SharedStop = { place: JourneyPlace; minutes: number };
export type SharedMap = { prefix: string; attachment: string; city: string; days: SharedStop[][] };

function plainMapName(name: string) {
  return safeName(name) && !/(?:[a-z]+:\/\/|\b(?:javascript|data|file|mailto):|(?:^|\s)(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#\s]|$))/iu.test(name);
}

export function readSharedMap(caption: string): SharedMap | null {
  if (!caption || caption.length > 2200 || !caption.endsWith("\n" + mapEnd)) return null;
  const start = caption.lastIndexOf(marker);
  if (start < 0 || (start > 0 && caption.slice(start - 2, start) !== "\n\n")) return null;
  const attachment = caption.slice(start);
  const lines = attachment.split("\n");
  const city = lines[0].slice(marker.length);
  if (city.length > 160 || !plainMapName(city) || lines.length < 3 || lines.length > MAX_JOURNEY_STOPS + 2) return null;
  const days: SharedStop[][] = [];
  const seen = new Set<string>();
  const fetchedAt = new Date().toISOString();
  for (const line of lines.slice(1,-1)) {
    const match = /^(\d{1,2})\.(\d{1,3}) {2}• {2}(\d{1,3}) min · (\S+),(\S+) · ([a-z]+) · (\S+) · (.+)$/u.exec(line);
    if (!match) return null;
    const [,d,n,duration,lat,lon,category,id,name] = match;
    const day = Number(d), minutes = Number(duration), latitude = Number(lat), longitude = Number(lon);
    if (day === days.length + 1 && day <= 14) days.push([]);
    if (day !== days.length || day < 1 || Number(n) !== days[day - 1].length + 1
      || minutes < 5 || minutes > 720 || !plainMapName(name) || seen.has(id)
      || String(latitude) !== lat || String(longitude) !== lon || Math.abs(latitude) > 85) return null;
    const sourceUrl = id.startsWith("apple/") ? "https://maps.apple.com/place?place-id=" + id.slice(6)
      : "https://www.openstreetmap.org/" + id;
    const place = { id, name, latitude, longitude, category, sourceUrl, fetchedAt, hours: null, website: null,
      free: null, accessible: null, description: null, representedCountry: null };
    if (!validateJourneyPlace(place)) return null;
    days[day - 1].push({place, minutes});
    seen.add(id);
  }
  return {prefix: start ? caption.slice(0,start - 2) : "", attachment, city, days};
}

export function prepareSharedMap(plan: MapJourney) {
  if (!validateMapJourney(plan) || !plainMapName(plan.city)) return null;
  const lines = [marker + plan.city];
  for (let day = 1; day <= plan.dayCount; day++) {
    const ordered = journeyDayStops(plan, day);
    if (!ordered.length) return null;
    for (const {order, place, durationMinutes} of ordered) {
      const {id, name, latitude, longitude, category} = place;
      if (!plainMapName(name.trim())) return null;
      lines.push(`${day}.${order + 1}  •  ${durationMinutes} min · ${latitude},${longitude} · ${category} · ${id} · ${name.trim()}`);
    }
  }
  const value = [...lines, mapEnd].join("\n");
  return readSharedMap(value) ? value : null;
}

// Never include machine fields in photo alternative text or translation requests.
export function visibleSocialCaption(caption: string) {
  const map = readSharedMap(caption);
  if (!map) return caption;
  const days = map.days.map((day, index) => (index+1) + "  •  " + day.map(stop => stop.place.name).join(" → "));
  return [map.prefix, [marker + map.city, ...days].join("\n")].filter(Boolean).join("\n\n");
}

export function copySharedMap(caption: string): MapJourney {
  const map = readSharedMap(caption);
  if (!map) throw Error("Invalid map itinerary");
  // Do not reuse the creator's viewport, home, accommodation or device position.
  const {latitude, longitude} = map.days[0][0].place;
  let journey = createMapJourney({city: map.city, center: {latitude, longitude}, dayCount: map.days.length});
  map.days.forEach((day, index) => {
    for (const {place, minutes} of day) {
      journey = addJourneyStop(journey, place, index + 1, {durationMinutes: minutes, sourceUrl: place.sourceUrl});
    }
  });
  return journey;
}
