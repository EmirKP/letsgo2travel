import { isNativePlatform, nativePlatform, plugin } from "./capacitor";

const legacyKeys = {
  locale: "l2t-language-v1",
  onboarding: "l2t.mobile.onboarding.v2",
  translations: "l2t:saved-translations:v1",
  releaseSeen: "l2t.mobile.release-seen",
} as const;

type DeviceKey = keyof typeof legacyKeys;
type DeviceSnapshot = Record<DeviceKey, string | null>;
const keys = Object.keys(legacyKeys) as DeviceKey[];
const maxTranslationBytes = 500_000;
let snapshot: DeviceSnapshot | null = null;
let loading: Promise<void> | null = null;
let writes = Promise.resolve();

export function usesAndroidDeviceStorage() {
  return isNativePlatform() && nativePlatform() === "android";
}

export function initializeAndroidDeviceStorage(): Promise<void> {
  if (!usesAndroidDeviceStorage() || snapshot) return Promise.resolve();
  if (loading) return loading;

  loading = loadSnapshot().finally(() => { loading = null; });
  return loading;
}

async function loadSnapshot() {
  const native = plugin("AndroidDeviceStorage");
  if (!native?.load) throw new Error("unavailable");

  const legacy: Partial<DeviceSnapshot> = {};
  let oversizedTranslations: string | null = null;
  for (const key of keys) {
    try {
      const value = localStorage.getItem(legacyKeys[key]);
      if (value === null) continue;
      if (key === "translations" && new Blob([value]).size > maxTranslationBytes) {
        // Keep the existing corrupt-data/reset path without passing a large value over the bridge.
        oversizedTranslations = value;
      } else {
        legacy[key] = value;
      }
    } catch { /* An unavailable WebView store does not prevent using the native store. */ }
  }

  const result = await native.load({ legacy }) as Partial<DeviceSnapshot> | null;
  if (!result || keys.some(key => result[key] !== null && typeof result[key] !== "string")) {
    throw new Error("unavailable");
  }
  snapshot = result as DeviceSnapshot;
  if (snapshot.translations === null) snapshot.translations = oversizedTranslations;
}

export function readAndroidDeviceValue(key: DeviceKey): string | null {
  if (snapshot) return snapshot[key];
  if (key === "translations") throw new Error("unavailable");
  return localStorage.getItem(legacyKeys[key]);
}

export function writeAndroidDeviceValue(key: DeviceKey, value: string): Promise<void> {
  const operation = writes.then(async () => {
    await initializeAndroidDeviceStorage();
    const native = plugin("AndroidDeviceStorage");
    if (!native?.write || !snapshot) throw new Error("unavailable");
    await native.write({ key, value });
    snapshot[key] = value;
    try { localStorage.setItem(legacyKeys[key], value); }
    catch { /* The committed Android value remains authoritative. */ }
  });
  writes = operation.catch(() => {});
  return operation;
}
