import { isAppVersion, isPushId, UPDATE_CONSENT_VERSION, type UpdateLanguage } from "../../../lib/push/update-contract";
import { disablePushDevice, registerPushDevice, requestJson } from "./api";
import { config } from "./config";
import { addPluginListener, isNativePlatform, nativePlatform, plugin } from "./capacitor";
import {
  createPushOperationQueue,
  parsePendingPushDetach,
  resolvedPushPreference,
  shouldReplayPushRegistration,
  type PendingPushDetach,
  type StoredPushPreference,
} from "./pushSession";

// @capacitor/push-notifications köprü yüzeyi (yalnızca kullanılan kısım).
type PushPermissionState = "prompt" | "prompt-with-rationale" | "granted" | "denied";

type PushListenerHandle = { remove: () => Promise<void> };

type PushPluginSurface = {
  checkPermissions?: () => Promise<{ receive?: PushPermissionState }>;
  requestPermissions?: () => Promise<{ receive?: PushPermissionState }>;
  register?: () => Promise<void>;
  unregister?: () => Promise<void>;
  addListener?: (eventName: string, callback: (payload: Record<string, unknown>) => void) => Promise<PushListenerHandle>;
};

export type EnablePushResult = {
  ok: boolean;
  reason?: "unsupported" | "denied" | "no_session" | "error";
};

const REGISTRATION_TIMEOUT_MS = 20_000;

// Cihaz belirteci yalnızca bellekte tutulur; asla kaydedilmez veya loglanmaz.
let lastToken: string | null = null;

// Yerelde YALNIZ opak cihaz kayıt ID'si saklanır (sunucunun döndürdüğü
// rastgele uuid) — push token'ı asla yerel depoya yazılmaz. Logout bu ID
// ile yalnız MEVCUT cihazı kapatır; diğer cihazlar (ör. iPad) etkilenmez.
const DEVICE_ID_STORAGE_KEY = "l2t_push_device_id";
const PUSH_PREFERENCE_STORAGE_KEY = "l2t_push_preference_v1";
const PENDING_DETACH_STORAGE_KEY = "l2t_push_pending_detach_v1";
const enqueuePushOperation = createPushOperationQueue();
const MAX_IN_MEMORY_DETACH_RETRIES = 5;
const detachRetries = new Map<string, number>();

// A full local store must not strand this session's new device, or expose
// a removed ID. Only non-secret metadata uses this fallback, never tokens.
type MetadataKey = typeof DEVICE_ID_STORAGE_KEY | typeof PUSH_PREFERENCE_STORAGE_KEY | typeof PENDING_DETACH_STORAGE_KEY;
const unwritten = new Map<MetadataKey, string | null>();
function readMetadata(key: MetadataKey): string | null {
  if (unwritten.has(key)) return unwritten.get(key) ?? null;
  try { return window.localStorage.getItem(key); }
  catch { return null; }
}

function writeMetadata(key: MetadataKey, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
    unwritten.delete(key);
    // Removing a registration can free enough room for a previously
    // rejected preference or pending retirement. Retry just those writes.
    if (value === null) {
      for (const [name, pending] of unwritten) {
        if (pending !== null) writeMetadata(name, pending);
      }
    }
  } catch {
    unwritten.set(key, value);
  }
}

const deviceListeners = new Set<() => void>();

export function subscribePushDevice(listener: () => void) {
  deviceListeners.add(listener);
  return () => { deviceListeners.delete(listener); };
}

export function currentPushDeviceId() {
  const id = readMetadata(DEVICE_ID_STORAGE_KEY);
  return isPushId(id) ? id : null;
}

function storeDeviceId(id: string | null) {
  writeMetadata(DEVICE_ID_STORAGE_KEY, id);
  deviceListeners.forEach(listener => listener());
}

function readStoredPushPreference(): StoredPushPreference {
  const value = readMetadata(PUSH_PREFERENCE_STORAGE_KEY);
  return value === "enabled" || value === "disabled" ? value : null;
}

function storePushPreference(value: Exclude<StoredPushPreference, null>) {
  writeMetadata(PUSH_PREFERENCE_STORAGE_KEY, value);
}

// An in-flight registration can rotate the ID during logout. Keep both
// retirements until independently confirmed. Also read the legacy single row.
function pendingDetaches(): PendingPushDetach[] {
  try {
    const stored = JSON.parse(readMetadata(PENDING_DETACH_STORAGE_KEY) || "null");
    const rows = Array.isArray(stored) ? stored : [stored];
    return rows.map(parsePendingPushDetach).filter((row): row is PendingPushDetach => row !== null);
  } catch {
    return [];
  }
}

function storePendingDetaches(rows: PendingPushDetach[]) {
  writeMetadata(PENDING_DETACH_STORAGE_KEY, rows.length ? JSON.stringify(rows.length === 1 ? rows[0] : rows) : null);
}

function clearPendingDetach(deviceId: string) {
  const rows = pendingDetaches();
  const remaining = rows.filter(row => row.deviceId !== deviceId);
  if (remaining.length !== rows.length) storePendingDetaches(remaining);
  for (const [owner, timer] of detachRetries) {
    if (remaining.some(row => row.ownerId === owner)) continue;
    window.clearTimeout(timer);
    detachRetries.delete(owner);
  }
}

function rememberPendingDetach(deviceId: string, ownerId: string) {
  const pending = parsePendingPushDetach({ deviceId, ownerId, createdAt: Date.now() });
  if (pending) storePendingDetaches([...pendingDetaches().filter(row => row.deviceId !== deviceId), pending]);
}

function schedulePendingDetachRetry(accessToken: string, ownerId: string, attempt = 0) {
  if (!accessToken || !ownerId || detachRetries.has(ownerId) || attempt >= MAX_IN_MEMORY_DETACH_RETRIES) return;
  if (!pendingDetaches().some(row => row.ownerId === ownerId)) return;
  const delay = Math.min(5_000 * 2 ** attempt, 60_000);
  const timer = window.setTimeout(() => {
    if (detachRetries.get(ownerId) !== timer) return;
    detachRetries.delete(ownerId);
    void retryPendingPushDetach(() => accessToken, ownerId).then((ok) => {
      if (!ok) schedulePendingDetachRetry(accessToken, ownerId, attempt + 1);
    });
  }, delay);
  detachRetries.set(ownerId, timer);
}

export function isPushEnabledForDevice() {
  return resolvedPushPreference(readStoredPushPreference(), Boolean(currentPushDeviceId())) === "enabled";
}

function pushPlugin(): PushPluginSurface | undefined {
  return plugin("PushNotifications") as PushPluginSurface | undefined;
}

export function isPushAvailable() {
  return isNativePlatform() && Boolean(pushPlugin());
}

export type PushPermissionSummary = "unsupported" | "prompt" | "granted" | "denied";

export async function getPushPermissionState(): Promise<PushPermissionSummary> {
  const push = pushPlugin();
  if (!isNativePlatform() || !push?.checkPermissions) return "unsupported";
  try {
    const status = await push.checkPermissions();
    if (status.receive === "granted") return "granted";
    if (status.receive === "denied") return "denied";
    return "prompt";
  } catch {
    return "unsupported";
  }
}

// Serialize changes with token rotation and logout. Reads and revocation
// remain available after system notifications have been turned off.
export function requestUpdateConsent(
  deviceId: string, accessToken: string, signal: AbortSignal,
  change?: { enabled: boolean; language: UpdateLanguage },
) {
  return enqueuePushOperation(async () => {
    if (!isNativePlatform() || !accessToken || signal.aborted || currentPushDeviceId() !== deviceId) {
      throw new Error("No active push registration");
    }
    if (change?.enabled && (!isPushEnabledForDevice() || await getPushPermissionState() !== "granted")) {
      throw new Error("Phone notifications are off");
    }
    if (signal.aborted || currentPushDeviceId() !== deviceId) throw new Error("Registration changed");
    const path = "/api/push-devices/updates";
    const response = await requestJson<{ enabled: boolean }>(change ? path : `${path}?deviceId=${deviceId}`, {
      method: change ? "PATCH" : "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: change && { ...change, deviceId, consentVersion: UPDATE_CONSENT_VERSION, appVersion: config.appVersion },
      signal,
      timeoutMs: 10_000,
    });
    if (signal.aborted || currentPushDeviceId() !== deviceId) throw new Error("Registration changed");
    if (typeof response?.enabled !== "boolean" || (change && response.enabled !== change.enabled)) {
      throw new Error("Unconfirmed update notification preference");
    }
    return response.enabled;
  });
}

async function waitForRegistrationToken(push: PushPluginSurface, current: () => boolean): Promise<string | null> {
  if (!push.register) return null;
  const handles: PushListenerHandle[] = [];
  let settled = false;
  let finish: (value: string | null) => void = () => undefined;
  const result = new Promise<string | null>(resolve => {
    finish = value => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
  });
  const listen = async (name: string, handler: (payload: Record<string, unknown>) => void) => {
    const handle = await addPluginListener("PushNotifications", name, handler);
    if (settled) {
      void handle?.remove().catch(() => undefined);
      return false;
    }
    if (handle) handles.push(handle);
    return Boolean(handle);
  };
  // The event can arrive before register() resolves. Bound the listeners
  // and the native call together so logout can never be stuck behind them.
  const timer = window.setTimeout(() => finish(null), REGISTRATION_TIMEOUT_MS);
  const register = async () => {
    if (!await listen("registration", payload => {
      const value = typeof payload.value === "string" ? payload.value : "";
      finish(value || null);
    })) return finish(null);
    await listen("registrationError", () => finish(null));
    if (settled || !current()) return finish(null);
    await push.register?.();
  };
  void register().catch(() => finish(null));
  try {
    return await result;
  } finally {
    window.clearTimeout(timer);
    for (const handle of handles) void handle.remove().catch(() => undefined);
  }
}

let registrationGeneration = 0;
let retiringId: string | null = null;
let replay: { session: string; result: Promise<boolean> } | null = null;

async function stopNativeRegistration() {
  await pushPlugin()?.unregister?.().catch(() => undefined);
  lastToken = null;
}

async function registerDevice(push: PushPluginSurface, getAccessToken: () => string, accessToken: string,
  generation: number, explicit: boolean): Promise<EnablePushResult> {
  const current = () => generation === registrationGeneration && getAccessToken() === accessToken;
  const expired = { ok: false, reason: "no_session" } as const;
  try {
    if (!current()) return expired;
    let permission = push.checkPermissions ? (await push.checkPermissions()).receive || "prompt" : "prompt";
    if (!current()) return expired;
    if (explicit && (permission === "prompt" || permission === "prompt-with-rationale")) {
      permission = push.requestPermissions ? (await push.requestPermissions()).receive || "denied" : "denied";
    }
    if (!current()) return expired;
    if (permission !== "granted" || (!explicit && !shouldReplayPushRegistration(
      readStoredPushPreference(), Boolean(currentPushDeviceId()), permission,
    ))) return { ok: false, reason: "denied" };

    const token = (!explicit && lastToken) || await waitForRegistrationToken(push, current);
    if (!current()) return expired;
    if (!token) throw new Error("Missing registration");
    const registered = await registerPushDevice({ platform: nativePlatform(), token }, accessToken);
    if (registered?.success !== true || !isPushId(registered.deviceId)) throw new Error("Unconfirmed registration");
    if (generation !== registrationGeneration) {
      // The next queued detach must close the rotated record too. Never
      // publish this ID as active between the two operations.
      retiringId = registered.deviceId;
      return expired;
    }
    lastToken = token;
    storePushPreference("enabled");
    clearPendingDetach(registered.deviceId);
    storeDeviceId(registered.deviceId);
    return { ok: true };
  } catch {
    if (hasPendingPushDetach()) await stopNativeRegistration();
    return { ok: false, reason: "error" };
  }
}

// Only the explicit user action can request OS permission.
export async function enablePushForUser(getAccessToken: () => string): Promise<EnablePushResult> {
  const push = pushPlugin();
  if (!isNativePlatform() || !push) return { ok: false, reason: "unsupported" };
  const accessToken = getAccessToken();
  if (!accessToken) return { ok: false, reason: "no_session" };
  const generation = registrationGeneration;
  replay = null;
  return enqueuePushOperation(() => registerDevice(push, getAccessToken, accessToken, generation, true));
}

// Native resume and visibility callbacks can describe the same login.
// Share only an in-flight, silent registration for the very same session.
export async function syncPushAfterLogin(getAccessToken: () => string): Promise<boolean> {
  const push = pushPlugin();
  const accessToken = getAccessToken();
  if (!isNativePlatform() || !push || !accessToken) return false;
  if (replay?.session === accessToken) return replay.result;
  const generation = registrationGeneration;
  const result = enqueuePushOperation(async () =>
    (await registerDevice(push, getAccessToken, accessToken, generation, false)).ok);
  replay = { session: accessToken, result };
  try {
    return await result;
  } finally {
    if (replay?.result === result) replay = null;
  }
}

async function retireDevices(deviceIds: string[], accessToken: string) {
  let complete = true;
  for (const id of deviceIds) {
    try {
      const result = await disablePushDevice({ id }, accessToken);
      if (result?.success !== true) { complete = false; continue; }
      clearPendingDetach(id);
    } catch {
      complete = false;
    }
  }
  return complete;
}

// Re-read inside the queue: registration may have transferred ownership.
export async function retryPendingPushDetach(getAccessToken: () => string, ownerId: string): Promise<boolean> {
  if (!hasPendingPushDetach()) return true;
  const accessToken = getAccessToken();
  if (!accessToken || !ownerId) return false;
  return enqueuePushOperation(async () => {
    const pending = pendingDetaches();
    if (!pending.length) return true;
    const owned = pending.filter(row => row.ownerId === ownerId);
    if (!owned.length || getAccessToken() !== accessToken) return false;
    return retireDevices(owned.map(row => row.deviceId), accessToken);
  });
}

export function hasPendingPushDetach() {
  return pendingDetaches().length > 0;
}

function detachThisDevice(getAccessToken: () => string, ownerId: string, logout: boolean) {
  const accessToken = getAccessToken();
  const initialDeviceId = currentPushDeviceId();
  registrationGeneration++;
  replay = null;
  if (!logout) storePushPreference("disabled");
  else if (isPushEnabledForDevice()) storePushPreference("enabled");
  if (initialDeviceId && ownerId) rememberPendingDetach(initialDeviceId, ownerId);
  storeDeviceId(null);

  return enqueuePushOperation(async () => {
    const ids = new Set<string>();
    if (initialDeviceId) ids.add(initialDeviceId);
    if (retiringId) {
      if (ownerId) rememberPendingDetach(retiringId, ownerId);
      ids.add(retiringId);
      retiringId = null;
    }
    const disabled = Boolean(accessToken && ids.size) && await retireDevices([...ids], accessToken);
    if (!logout || !disabled) await stopNativeRegistration();
    if (!disabled) schedulePendingDetachRetry(accessToken, ownerId);
    return disabled;
  });
}

export async function disablePush(getAccessToken: () => string, ownerId = ""): Promise<boolean> {
  return detachThisDevice(getAccessToken, ownerId, false);
}

// Logout preserves the user's general push preference. It never grants
// update consent or changes any other device's settings.
export async function detachPushForLogout(getAccessToken: () => string, ownerId = ""): Promise<boolean> {
  return detachThisDevice(getAccessToken, ownerId, true);
}

export function hasInMemoryPushToken() {
  return Boolean(lastToken);
}

// Never open an arbitrary URL supplied by the push payload.
export function initPushTapListener(onOpenAlerts: () => void, onOpenStore: (url: string) => void): () => void {
  let listener: PushListenerHandle | null = null;
  let active = true;
  if (isNativePlatform()) {
    void addPluginListener("PushNotifications", "pushNotificationActionPerformed", (payload) => {
      if (!active) return;
      const notification = payload.notification && typeof payload.notification === "object"
        ? payload.notification as { data?: Record<string, unknown> }
        : null;
      const screen = typeof notification?.data?.screen === "string" ? notification.data.screen : "";
      if (screen === "app-update") {
        const version = notification?.data?.version;
        if (!isAppVersion(version)) return;
        const platform = nativePlatform();
        if (platform === "ios") onOpenStore("https://apps.apple.com/app/id6798807237");
        if (platform === "android") onOpenStore("https://play.google.com/store/apps/details?id=tr.com.letsgo2travel.app");
        return;
      }
      if (!screen || screen === "price-alerts") onOpenAlerts();
    }).then((handle) => {
      if (!active) {
        void handle?.remove().catch(() => undefined);
        return;
      }
      listener = handle;
    });
  }
  return () => {
    active = false;
    void listener?.remove().catch(() => undefined);
  };
}
