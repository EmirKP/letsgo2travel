import { createId } from "./id";
import { journeyDayStops, validateMapJourney, type MapJourney } from "./mapJourney";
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
