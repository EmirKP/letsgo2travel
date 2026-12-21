import type { RouteSuggestion, SavedRoutePlan } from "../types";

export type RouteOperation = { revision: string; pending: boolean } & (
  { kind: "save"; route: SavedRoutePlan; newlyUploaded?: true }
  | { kind: "delete"; remoteId?: number | string; observedOnly?: true; lastSeen?: { time: number | null; hasMap: boolean } }
);
export type RouteOutbox = Record<string, RouteOperation>;
const key = (owner: string) => {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(owner)) throw new Error("Invalid route owner");
  return `l2t.mobile.route-outbox.v1.${owner}`;
};
function readableSuggestion(value: unknown): value is RouteSuggestion {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const route = value as Record<string, unknown>;
  // Older saved suggestions omit some display fields. Keep those compatible,
  // but never pass objects/null entries to the library's text and day renderers.
  for (const field of ["name", "country", "cityOrRegion", "why", "visaStatus", "visaNote", "visaSourceUrl", "estimatedBudget", "idealDuration", "bestFor", "difficulty", "transportEase", "safetyNote"]) {
    if (route[field] !== undefined && typeof route[field] !== "string") return false;
  }
  return ["dailyPlan", "warnings"].every(field => route[field] === undefined || Array.isArray(route[field]) && route[field].every(item => typeof item === "string"));
}
function validRouteId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(id);
}
export function readableSavedRoute(route: SavedRoutePlan) {
  return Boolean(route && validRouteId(route.id) && typeof route.createdAt === "string"
    && Array.isArray(route.plan?.routes) && route.plan.routes.every(readableSuggestion)
    && (route.plan.summary === undefined || typeof route.plan.summary === "string"));
}
export function readRouteOutbox(owner: string): RouteOutbox {
  // Corrupt storage must block writes, never silently reset pending deletions.
  const raw = window.localStorage.getItem(key(owner));
  if (!raw) return Object.create(null) as RouteOutbox;
  const value = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Route queue cannot be read");
  for (const [id, entry] of Object.entries(value)) {
    const operation = entry as RouteOperation | null;
    if (!validRouteId(id) || !operation || typeof operation.revision !== "string" || typeof operation.pending !== "boolean"
      || (operation.kind !== "save" && operation.kind !== "delete")
      || (operation.kind === "delete" && operation.observedOnly && operation.pending)
      || (operation.kind === "save" && (operation.route?.id !== id || !readableSavedRoute(operation.route)))) {
      throw new Error("Route queue cannot be read");
    }
    // Older builds reused an imported row's revision for inferred removals.
    // Explicit deletes always get a new local timestamp revision. Fence known
    // inferred deletes before the first offline retry can reach the server.
    if (operation.kind === "delete" && !operation.observedOnly && operation.revision.startsWith("remote:")) {
      value[id] = { kind: "delete", observedOnly: true, pending: false, revision: operation.revision };
    }
  }
  return Object.assign(Object.create(null), value) as RouteOutbox;
}
export function writeRouteOutbox(owner: string, value: RouteOutbox, fromSync = false) {
  const storageKey = key(owner), serialized = JSON.stringify(value);
  if (fromSync && window.localStorage.getItem(storageKey) === serialized) return;
  window.localStorage.setItem(storageKey, serialized);
  window.dispatchEvent(new CustomEvent("l2t:route-change", { detail: { ownerId: owner, fromSync } }));
  window.dispatchEvent(new CustomEvent("l2t:storage-change"));
}
const revision = () => `${Date.now()}:${Math.random().toString(36).slice(2)}`;
export function queueRouteSave(owner: string, route: SavedRoutePlan) {
  if (!readableSavedRoute(route)) throw new Error("Invalid saved route");
  const box = readRouteOutbox(owner);
  box[route.id] = { kind: "save", route, revision: revision(), pending: true };
  writeRouteOutbox(owner, box);
}
export function queueRouteDelete(owner: string, id: string, remoteId?: number | string) {
  if (!validRouteId(id)) throw new Error("Invalid route ID");
  const box = readRouteOutbox(owner);
  box[id] = { kind: "delete", remoteId, revision: revision(), pending: true };
  writeRouteOutbox(owner, box);
}
export function acknowledgeRoute(owner: string, id: string, expected: string) {
  const box = readRouteOutbox(owner);
  if (box[id]?.revision !== expected) return;
  const operation = box[id];
  box[id] = operation.kind === "save" ? { ...operation, pending: false, newlyUploaded: true } : { ...operation, pending: false };
  writeRouteOutbox(owner, box, true);
}
export function routesWithOutbox(routes: SavedRoutePlan[], owner?: string | null) {
  if (!owner) return routes;
  const byId = new Map(routes.map(route => [route.id, route]));
  for (const [id, operation] of Object.entries(readRouteOutbox(owner))) {
    if (operation.kind === "delete") byId.delete(id);
    else byId.set(id, operation.route);
  }
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
