import zones from "./airport-time-zone-data.json";
import { validTimeZone } from "./zoned-time";

export function airportTimeZone(iata: string, explicit?: string | null): string {
  if (validTimeZone(explicit)) return explicit;
  const value = (zones as Record<string, string>)[String(iata || "").toUpperCase()];
  return validTimeZone(value) ? value : "";
}

// Some WebViews format airport times but cannot enumerate IANA identifiers.
// Only expand the offline catalogue when a user actually needs a picker.
export function airportZoneOptions(): string[] {
  if (typeof Intl.supportedValuesOf === "function") {
    try { return [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])]; }
    catch { /* A partial Intl implementation can reject the timeZone key. */ }
  }
  const known = new Set<string>(Object.values(zones));
  known.delete("UTC");
  return ["UTC", ...[...known].filter(validTimeZone).sort()];
}
