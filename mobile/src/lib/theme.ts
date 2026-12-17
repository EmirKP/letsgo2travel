export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";
export type ThemeSnapshot = { preference: ThemePreference; resolved: ResolvedTheme };

export const THEME_STORAGE_KEY = "l2t-theme";
export const THEME_COLORS: Record<ResolvedTheme, string> = { light: "#0877b8", dark: "#101b2d" };
const SYSTEM_QUERY = "(prefers-color-scheme: dark)";
const serverSnapshot: ThemeSnapshot = { preference: "system", resolved: "light" };
let snapshot = serverSnapshot;
let sessionOnly = false;
let media: MediaQueryList | undefined;
let initializers = 0;
let detach: (() => void) | undefined;
const listeners = new Set<() => void>();

function preference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

function storedPreference(fallback: ThemePreference): ThemePreference {
  try { return preference(window.localStorage.getItem(THEME_STORAGE_KEY)); }
  catch { return fallback; }
}

function systemTheme(): ResolvedTheme {
  try { return (media ?? window.matchMedia(SYSTEM_QUERY)).matches ? "dark" : "light"; }
  catch { return "light"; }
}

function apply(nextPreference: ThemePreference) {
  const resolved = nextPreference === "system" ? systemTheme() : nextPreference;
  // Commit colors and the switch state together. Capturing a full-page View
  // Transition delayed the tap on iPhone; only the small header icon animates.
  if (typeof document !== "undefined") {
    // The inline launch script may already have applied exactly this palette.
    const root = document.documentElement;
    if (root.dataset.theme !== resolved) root.dataset.theme = resolved;
    if (root.style.colorScheme !== resolved) root.style.colorScheme = resolved;
    const color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const scheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (color && color.content !== THEME_COLORS[resolved]) color.content = THEME_COLORS[resolved];
    if (scheme && scheme.content !== resolved) scheme.content = resolved;
  }
  if (snapshot.preference === nextPreference && snapshot.resolved === resolved) return;
  snapshot = { preference: nextPreference, resolved };
  listeners.forEach(listener => listener());
}

export const getThemeSnapshot = () => snapshot;
export const getServerThemeSnapshot = () => serverSnapshot;

export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setThemePreference(nextPreference: ThemePreference) {
  if (!["system", "light", "dark"].includes(nextPreference)) return;
  // The selection still works for this session when device storage is blocked.
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, nextPreference);
    sessionOnly = false;
  } catch { sessionOnly = true; }
  apply(nextPreference);
}

export function toggleThemePreference() {
  const requested = snapshot.preference === "system" ? systemTheme() : snapshot.preference;
  setThemePreference(requested === "dark" ? "light" : "dark");
}

/** Initialize once above the account/session boundary. Safe for overlapping mounts and HMR. */
export function initializeTheme() {
  initializers++;
  if (initializers === 1) {
    try { media = window.matchMedia(SYSTEM_QUERY); } catch { media = undefined; }
    const page = typeof document === "undefined" ? undefined : document;
    const sync = () => apply(sessionOnly ? snapshot.preference : storedPreference(snapshot.preference));
    sync();
    // A suspended webview may miss both the device change and storage events.
    const onResume = () => { if (!page?.hidden) sync(); };
    const onSystemChange = () => { if (snapshot.preference === "system") apply("system"); };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
      try { if (event.storageArea && event.storageArea !== window.localStorage) return; } catch { /* A blocked store still accepts the event value. */ }
      // Another tab can queue several events before this one gets a paint.
      // Use the latest stored selection, falling back to the event if blocked.
      sessionOnly = false;
      apply(storedPreference(event.key === null ? "system" : preference(event.newValue)));
    };
    if (media?.addEventListener) media.addEventListener("change", onSystemChange);
    else media?.addListener(onSystemChange);
    if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
    page?.addEventListener?.("visibilitychange", onResume);
    page?.defaultView?.addEventListener("pageshow", onResume);
    const observedMedia = media;
    detach = () => {
      if (observedMedia?.removeEventListener) observedMedia.removeEventListener("change", onSystemChange);
      else observedMedia?.removeListener(onSystemChange);
      if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
      page?.removeEventListener?.("visibilitychange", onResume);
      page?.defaultView?.removeEventListener("pageshow", onResume);
      media = undefined;
    };
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--initializers === 0) { detach?.(); detach = undefined; }
  };
}
