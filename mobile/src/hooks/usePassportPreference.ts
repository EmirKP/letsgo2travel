import { useSyncExternalStore } from "react";
import { PASSPORT_CHANGE, readPassportPreference, savePassportPreference } from "../lib/passportPreference";
function subscribe(listener: () => void) {
  window.addEventListener(PASSPORT_CHANGE, listener);
  window.addEventListener("storage", listener);
  return () => { window.removeEventListener(PASSPORT_CHANGE, listener); window.removeEventListener("storage", listener); };
}
export function usePassportPreference(ownerId?: string | null) {
  const value = useSyncExternalStore(subscribe, () => {
    const current = readPassportPreference(ownerId);
    return `${current.country}:${current.type}`;
  }, () => ":");
  const [country, type] = value.split(":");
  return { country, type, setPreference: (nextCountry: string, nextType: string) => savePassportPreference(nextCountry, nextType, ownerId) };
}
