import type { RouteSuggestion, SavedRoutePlan } from "../types";

// Ignore keyboard differences without folding distinct accents in venue names.
const stopKey = (name: string) => name.normalize('NFKC').toLowerCase().replace(/i\u0307|ı/g, 'i').trim().replace(/\s+/g, ' ');

/** A stale picker must never append a stop to another route after account sync. */
export function findSocialRoute(saved: SavedRoutePlan, selected: RouteSuggestion): number {
  const matches = saved.plan.routes.map((route, index) => ({route, index})).filter(({route}) =>
    route.name === selected.name && route.country === selected.country && route.cityOrRegion === selected.cityOrRegion && route.destinationCode === selected.destinationCode);
  return matches.length === 1 ? matches[0].index : -1;
}
/** Append a chosen stop without regenerating or losing the user's itinerary. */
export function appendSocialPlace(saved: SavedRoutePlan, routeIndex: number, dayIndex: number, name: string): SavedRoutePlan {
  const route = saved.plan.routes[routeIndex];
  // The map's daily text is a generated preview. Editing it alone loses the
  // addition on the next save. Map routes require a confirmed provider place.
  if (!route || route.mapJourney !== undefined || !Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= route.dailyPlan.length ||
    !name.trim() || name.length > 120 || /[\r\n\u2028\u2029]/.test(name)) throw new Error('invalid');
  const stop = name.trim();
  const existing = route.dailyPlan[dayIndex];
  const key = stopKey(stop);
  if (existing.split('\n').some(line => stopKey(line.trim().replace(/^[•-]\s*/, '')) === key)) return saved;
  const text = `${existing}\n• ${stop}`;
  if (text.length > 600) throw new Error('full');
  return {...saved,plan:{...saved.plan,routes:saved.plan.routes.map((item,index)=>index===routeIndex?{...item,dailyPlan:item.dailyPlan.map((day,index)=>index===dayIndex?text:day)}:item)}};
}
