import { translateCopy } from "../lib/locale";
import { formatAppDate } from "../lib/localeFormatting";
import { eventDateLabel, eventTimeLabel } from "../../../lib/event-time";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { TravelToolArtwork, type TravelToolArtworkKind } from "../components/TravelToolArtwork";
import { TravelReadinessCard } from "../components/TravelReadinessCard";
import { CountryFlag } from "../components/CountryFlag";
import { alpha2FromAlpha3 } from "../data/countryIso";
import { destinationArtwork } from "../data/artwork";
import { DISCOVERY_DESTINATIONS } from "../data/discovery";
import { Sheet } from "../components/Sheet";
import { LazyOverlay } from "../components/LazyOverlay";
import { TripCollaborationHub } from "../components/TripCollaborationHub";
import { readPersonalMapPins, subscribePersonalMapPins } from "../lib/personalMapPins";
import { listOpenMapPacks, subscribeOpenMapPacks } from "../lib/openMapOffline";
import { readSafetyTrips, saveSafetyTrips, type SafetyTrip } from "../lib/journeyTools";
import { PersonalTravelCards } from "../components/PersonalTravelCards";
import { RouteBudgetAnalysis } from "../components/RouteBudgetAnalysis";
import { RouteTranslation } from "../components/RouteTranslation";
import { savedRouteDisplay } from "../lib/savedRouteDisplay";
import { normalizePlannerPassport, plannerEntry } from "../../../lib/planner-passport";
import { readSavedPlaces, subscribeSavedPlaces } from "../lib/savedPlaces";
import { deleteUserTrip, getSupabaseDataErrorMessage, listUserTrips, listCockpitTrips, type UserTripData } from "../lib/supabaseData";
import { onAccountResume } from "../lib/accountResume";
import {
  deleteRoutePlan,
  readSavedLibrarySnapshot,
  getSavedTravelEvents,
  removeSavedTravelEvent,
  saveRoutePlan,
  toggleFavoriteDestination,
  toggleSavedTravelEvent,
} from "../lib/storage";
import type { AuthUser, PlannerInput, RoutePlan, RouteSuggestion, SavedRoutePlan, TravelEvent, ViewId } from "../types";
import { useI18n } from "../lib/i18n";
import { openExternal } from "../lib/native";
import { queueRouteDelete, readRouteOutbox, type RouteOutbox } from "../lib/routeOutbox";
import { syncSavedRoutes } from "../lib/routeSync";
import { cancelEventReminder } from "../lib/eventReminders";
import { createRouteCockpitIntent, type RouteCockpitIntent } from "../lib/routeCockpitIntent";
import { normalizeSearchText } from "../lib/searchText";
import "./daily-journey.css";
import "./plans-library.css";
import "./travel-flow-polish.css";
import "./planner-family-budget.css";
import "../components/map-journey-planner.css";
import type { MapJourney } from "../lib/mapJourney";
import type { JourneyToolId } from "../lib/appTools";
import type { AirportOption } from "../lib/airports";
import { readOfflineMapStatus } from "../lib/offlineMaps";

const JourneyToolsHub = lazy(() => import("../components/JourneyToolsHub").then((module) => ({ default: module.JourneyToolsHub })));
const TravelMap = lazy(() => import("../components/TravelMap").then(module => ({ default: module.TravelMap })));
const MapJourneyPlanner = lazy(() => import("../components/MapJourneyPlanner").then(module => ({ default: module.MapJourneyPlanner })));

type PendingDelete =
  | { kind: "cloud"; item: UserTripData }
  | { kind: "route"; item: SavedRoutePlan }
  | { kind: "event"; item: TravelEvent };
type LibrarySection = "all" | "routes" | "places" | "countries" | "events" | "travel" | "shared";

type SelectedPlan = {
  id: string;
  title: string;
  createdAt: string;
  input?: PlannerInput;
  plan: RoutePlan;
};

function cloudRoutePlan(item: UserTripData, locale: "tr" | "en" | "sq" | "ro"): SelectedPlan | null {
  const candidate = item.tripData?.plan;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const record = candidate as Record<string, unknown>;
  if (!Array.isArray(record.routes) || record.routes.length === 0) return null;
  const routes = record.routes.filter((route) => route && typeof route === "object" && !Array.isArray(route));
  if (routes.length === 0) return null;
  const input = item.tripData?.input;
  return {
    id: item.clientKey || `remote-${item.id}`,
    title: item.title || item.destination || (translateCopy(locale, "Kayıtlı rota", "Saved route", "Rrugë e ruajtur")),
    createdAt: typeof item.tripData.saved_at === "string" ? item.tripData.saved_at : item.createdAt,
    input: input && typeof input === "object" && !Array.isArray(input) ? input as PlannerInput : undefined,
    plan: {
      summary: typeof record.summary === "string" ? record.summary : (translateCopy(locale, "Kayıtlı rota önerin.", "Your saved route suggestion.", "Sugjerimi yt i ruajtur i rrugës.")),
      routes: routes as RoutePlan["routes"],
    },
  };
}

// Saving a suggestion (even for a particular month) does not book a trip.
// Read only the chosen map dates. Leave damaged or mixed copies unclassified.
function routeTiming(plan?: RoutePlan) {
  if (!plan?.routes.length) return "other";
  const dates = plan.routes.map(route => route.mapJourney?.startDate);
  if (dates.every(day => day == null || day === "")) return "dream";
  return dates.every(day => {
    if (!day || typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day)) return false;
    const parsed = Date.parse(day);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === day;
  }) ? "dated" : "other";
}

function routeDate(plan: RoutePlan | undefined, locale: string) {
  const start = plan?.routes[0]?.mapJourney?.startDate;
  return start && routeTiming(plan) === "dated" ? date(start + "T12:00:00", locale) + " · " : "";
}

function SavedRouteArtwork({ code }: { code?: string }) {
  const src = destinationArtwork(code);
  const [failed, setFailed] = useState("");
  if (!src || src.startsWith("data:image/svg+xml,") || failed === src) {
    return <span className="saved-icon plans-saved-artwork" aria-hidden="true"><TravelToolArtwork kind="explore" size={56} /></span>;
  }
  return <img className="saved-route-thumbnail" src={src} alt="" loading="lazy" decoding="async" width="67" height="78" onError={() => setFailed(src)} />;
}

function date(value: string, locale = "tr-TR") {
  try {
    return formatAppDate(new Date(value), locale, { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return value;
  }
}

export function TripsScreen({ initialTool, initialAirport, toolRequestId = 0, initialSection, sectionRequestId = 0, guideRequest = 0, initialRouteId, onInitialRouteHandled, onOpenDestination, onOpenEvent, onOpenOfflineMap, onOpenTravelPack, onOpenCountryMap, onEditVisitedCountries, user, ownerId, accessToken, inviteCode, onInviteHandled, onOpenAccount, onNavigate, onNotice, onPrepareCockpit }: {
  onPrepareCockpit?: (intent: RouteCockpitIntent) => void;
  initialTool?: JourneyToolId;
  initialAirport?: AirportOption;
  toolRequestId?: number;
  initialSection?: LibrarySection;
  sectionRequestId?: number;
  guideRequest?: number;
  initialRouteId?: string;
  onInitialRouteHandled?: () => void;
  onOpenDestination: (code: string) => void;
  onOpenCountryMap?: (alpha2: string) => void;
  onOpenEvent?: (id: string) => void;
  onOpenOfflineMap?: () => void;
  onOpenTravelPack?: () => void;
  onEditVisitedCountries?: () => void;
  user: AuthUser | null;
  ownerId?: string | null;
  accessToken: string;
  inviteCode?: string;
  onInviteHandled?: () => void;
  onOpenAccount: () => void;
  onNavigate: (view: ViewId) => void;
  onNotice: (message: string) => void;
}) {
  const { copy, countryName, dateLocale, locale } = useI18n();
  const routeText = (tr: string, en: string, sq: string, ro: string) => ({ tr, en, sq, ro })[locale];
  const [initialLibrary] = useState(() => readSavedLibrarySnapshot(ownerId));
  const [routes, setRoutes] = useState<SavedRoutePlan[]>(initialLibrary.routes.items);
  const [favorites, setFavorites] = useState(initialLibrary.favorites.items);
  const [favoritesPending, setFavoritesPending] = useState(Boolean(initialLibrary.favorites.pending));
  const [removedFavorite, setRemovedFavorite] = useState<{ owner: typeof ownerId; alpha3: string; name: string } | null>(null);
  const changeFavorite = (country: { alpha3: string; name: string }, save: boolean) => {
    try {
      // Explicit removal must never toggle an already-removed country back on.
      setFavorites(toggleFavoriteDestination(country, ownerId, save));
      setRemovedFavorite(save ? null : { owner: ownerId, alpha3: country.alpha3, name: country.name });
      if (save) onNotice(copy(`${country.name} favorilerine eklendi.`, `${country.name} added to favourites.`, `${country.name} u shtua te të preferuarat.`));
    } catch {
      onNotice(locale === "ro" ? "Nu am putut salva modificarea. Verifică spațiul disponibil și încearcă din nou." : copy("Favori kaydedilemedi. Cihaz alanını kontrol edip tekrar dene.", "Could not save your favourite. Check device storage and retry.", "Nuk u ruajt. Kontrollo hapësirën e pajisjes dhe provo përsëri."));
    }
  };
  const [libraryTab, setLibraryTab] = useState<LibrarySection>(inviteCode ? "shared" : initialTool ? "travel" : initialSection || "all");
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const clearQuery = () => {
    setQuery("");
    const input = searchInput.current;
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "nearest", behavior: "instant" });
  };
  const origin = useRef<{ entry: LibrarySection | "journal"; top: number; width: number; height: number } | null>(null);
  const pendingSection = useRef<LibrarySection | null>(null);
  // Library sections share the same navigation pane. Position the new content
  // before paint, only for a local choice, never for tab resumes or deep links.
  const positionSection = useCallback((screen: HTMLDivElement | null) => {
    if (!screen || pendingSection.current !== libraryTab) return;
    pendingSection.current = null;
    const previous = libraryTab === "all" ? origin.current : null;
    if (libraryTab === "all") origin.current = null;
    const target = previous && screen.querySelector<HTMLButtonElement>(`button[data-section="${previous.entry}"]`);
    const heading = screen.querySelector<HTMLElement>(".plans-category-heading > button, .plans-page-heading h1");
    if (target && previous && (previous.width !== window.innerWidth || previous.height !== window.innerHeight)) {
      target.scrollIntoView({ block: "center", behavior: "instant" });
    } else {
      window.scrollTo({ top: target && previous ? previous.top : 0, behavior: "instant" });
    }
    (target || heading)?.focus({ preventScroll: true });
    if (window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) {
      // Keep map surfaces and interactive hit areas fixed.
      const artwork = target?.querySelector(".plans-category-icon, .plans-tool-icon, svg");
      const title = screen.querySelector(".plans-category-heading > div");
      (artwork || title)?.animate?.([
        { opacity: 0.55, transform: artwork ? "scale(.9)" : "translateX(10px)" },
        { opacity: 1, transform: "none" },
      ], { duration: 210, easing: "cubic-bezier(.2,.76,.24,1)" });
    }
  }, [libraryTab]);
  const [sharedEntry, setSharedEntry] = useState<"create" | "join" | undefined>();
  const localToolRequestCounter = useRef(0);
  const [consumedToolRequest, setConsumedToolRequest] = useState<{ tool: JourneyToolId; id: number } | null>(null);
  const [localToolRequest, setLocalToolRequest] = useState<{
    tool: JourneyToolId;
    requestId: number;
    sourceTool: JourneyToolId | undefined;
    sourceRequestId: number;
    sourceSection: LibrarySection | undefined;
    sourceSectionRequestId: number;
    sourceGuideRequest: number;
  } | null>(null);
  const lastGuideRequest = useRef(0);
  useEffect(() => {
    if (guideRequest && guideRequest !== lastGuideRequest.current) { setLocalToolRequest(null); setLibraryTab("all"); setQuery(""); }
    lastGuideRequest.current = guideRequest;
  }, [guideRequest]);
  const lastInitialSection = useRef({ section: initialSection, request: sectionRequestId });
  useEffect(() => {
    const previous = lastInitialSection.current;
    const changed = initialSection !== previous.section || sectionRequestId !== previous.request;
    if (changed) setLocalToolRequest(null);
    if (initialSection && changed) {
      setLibraryTab(initialSection); setQuery("");
    }
    lastInitialSection.current = { section: initialSection, request: sectionRequestId };
  }, [initialSection, sectionRequestId]);
  const [savedPlaces, setSavedPlaces] = useState(() => readSavedPlaces(ownerId));
  const [personalPins, setPersonalPins] = useState(() => readPersonalMapPins(ownerId));
  const [routeQueue, setRouteQueue] = useState<RouteOutbox | null>(ownerId ? null : {});
  const [otherToolsOpen, setOtherToolsOpen] = useState(true);
  // A newer external request wins immediately, before its effect runs. Local
  // requests use negative IDs so reopening a tool cannot reuse an external ID.
  const activeLocalToolRequest = localToolRequest
    && localToolRequest.sourceTool === initialTool
    && localToolRequest.sourceRequestId === toolRequestId
    && localToolRequest.sourceSection === initialSection
    && localToolRequest.sourceSectionRequestId === sectionRequestId
    && localToolRequest.sourceGuideRequest === guideRequest ? localToolRequest : null;
  const externalTool = consumedToolRequest && consumedToolRequest.tool === initialTool && consumedToolRequest.id === toolRequestId ? undefined : initialTool;
  const requestedTool = activeLocalToolRequest?.tool || externalTool;
  const requestedToolId = activeLocalToolRequest?.requestId ?? toolRequestId;
  useEffect(() => { setSavedPlaces(readSavedPlaces(ownerId)); return subscribeSavedPlaces(() => setSavedPlaces(readSavedPlaces(ownerId)), ownerId); }, [ownerId]);
  useEffect(() => { setPersonalPins(readPersonalMapPins(ownerId)); return subscribePersonalMapPins(() => setPersonalPins(readPersonalMapPins(ownerId)), ownerId); }, [ownerId]);
  useEffect(() => {
    setLocalToolRequest(null);
    if (inviteCode) { setLibraryTab("shared"); setSharedEntry("join"); }
    else if (initialTool) { setLibraryTab("travel"); setOtherToolsOpen(true); setQuery(""); }
  }, [inviteCode, initialTool, toolRequestId]);
  const [savedEvents, setSavedEvents] = useState<TravelEvent[]>([]);
  const [offlineStatus, setOfflineStatus] = useState<ReturnType<typeof readOfflineMapStatus> | null>(null);
  const [localReadError, setLocalReadError] = useState({ routes: initialLibrary.routes.unavailable, favorites: initialLibrary.favorites.unavailable, events: false });
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  useEffect(() => {
    const updateConnection = () => setOffline(typeof navigator !== "undefined" && navigator.onLine === false);
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    updateConnection();
    return () => {
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
    };
  }, []);
  const [cloudItems, setCloudItems] = useState<UserTripData[]>([]);
  const [cloudLoading, setCloudLoading] = useState(Boolean(user && accessToken));
  const [busyCloud, setBusyCloud] = useState("");
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [undo, setUndo] = useState<{ pending: PendingDelete; owner: string | null } | null>(null);
  const [cloudError, setCloudError] = useState("");
  const [cloudRetry, setCloudRetry] = useState(0);
  const [tripOptions, setTripOptions] = useState<{ owner: string | null; items: SafetyTrip[] }>(() => ({ owner: ownerId || null, items: readSafetyTrips(ownerId) }));
  const cardTrips = tripOptions.owner === (ownerId || null) ? tripOptions.items : [];
  useEffect(() => {
    if (libraryTab !== "travel") return;
    let live = true;
    const owner = ownerId || null;
    setTripOptions({ owner, items: readSafetyTrips(owner) });
    if (offline || !user || user.id !== owner || !accessToken) return () => { live = false; };
    void listCockpitTrips(user.id, accessToken, true).then(items => {
      if (!live) return;
      setTripOptions({ owner, items });
      try { saveSafetyTrips(owner, items); } catch { /* Keep the loaded options when device storage is unavailable. */ }
    }).catch(() => { /* Retain cached trip links and existing cards when offline. */ });
    return () => { live = false; };
  }, [libraryTab, ownerId, user, accessToken, cloudRetry, offline]);
  const [selectedPlan, setSelectedPlan] = useState<SelectedPlan | null>(null);
  const [mapJourney, setMapJourney] = useState<MapJourney | null>(null);
  useEffect(() => {
    if (!initialRouteId) return;
    try {
      const snapshot = readSavedLibrarySnapshot(ownerId);
      const saved = snapshot.routes.items.find(route => route.id === initialRouteId);
      if (!saved && snapshot.routes.unavailable) throw new Error("Saved routes cannot be read");
      if (saved) {
        setSelectedPlan({ id: saved.id, title: saved.plan.routes[0]?.name || copy('Kayıtlı rota', 'Saved route', 'Itinerar i ruajtur'), createdAt: saved.createdAt, input: saved.input, plan: saved.plan });
        setLibraryTab('routes');
        setQuery('');
      } else onNotice(copy('Bu rota artık cihazındaki kayıtlarda bulunmuyor.', 'This route is no longer saved on this device.', 'Ky itinerar nuk është më i ruajtur në këtë pajisje.'));
    } catch {
      setLibraryTab('routes');
      setLocalReadError(current => ({ ...current, routes: true }));
    }
    onInitialRouteHandled?.();
  }, [initialRouteId, ownerId, onInitialRouteHandled, onNotice, copy]);
  const [unavailableCountry, setUnavailableCountry] = useState<{ name: string; alpha3: string } | null>(null);

  const refreshLocal = useCallback(() => {
    const snapshot = readSavedLibrarySnapshot(ownerId);
    let routeError = snapshot.routes.unavailable, eventError = false;
    try { setRouteQueue(ownerId ? readRouteOutbox(ownerId) : {}); if (!routeError) setRoutes(snapshot.routes.items); }
    catch { routeError = true; setRouteQueue(null); }
    if (!snapshot.favorites.unavailable) {
      setFavorites(snapshot.favorites.items);
      setFavoritesPending(Boolean(snapshot.favorites.pending));
    }
    try { setSavedEvents(getSavedTravelEvents(ownerId)); } catch { eventError = true; }
    setLocalReadError({ routes: routeError, favorites: snapshot.favorites.unavailable, events: eventError });
  }, [ownerId]);

  useEffect(() => {
    let active = true, revision = 0;
    const refresh = async () => {
      const request = ++revision;
      const legacy = readOfflineMapStatus();
      try {
        const packs = await listOpenMapPacks();
        if (active && request === revision) setOfflineStatus(legacy.status === 'ready' ? { status: 'ready', count: legacy.count + packs.length } : { status: 'unavailable', count: null });
      } catch { if (active && request === revision) setOfflineStatus({ status: 'unavailable', count: null }); }
    };
    const update = () => { void refresh(); };
    void refresh();
    const unsubscribe = subscribeOpenMapPacks(update);
    window.addEventListener('storage', update);
    window.addEventListener('focus', update);
    window.addEventListener('l2t:storage-change', update);
    return () => { active = false; revision++; unsubscribe(); window.removeEventListener('storage', update); window.removeEventListener('focus', update); window.removeEventListener('l2t:storage-change', update); };
  }, []);

  useEffect(() => {
    refreshLocal();
    const update = () => refreshLocal();
    const unreadable = () => setLocalReadError({ routes: true, favorites: true, events: true });
    window.addEventListener("l2t:storage-change", update);
    window.addEventListener("storage", update);
    window.addEventListener("focus", update);
    window.addEventListener("l2t:storage-error", unreadable);
    return () => {
      window.removeEventListener("l2t:storage-change", update);
      window.removeEventListener("storage", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("l2t:storage-error", unreadable);
    };
  }, [refreshLocal]);
  useEffect(() => {
    let active = true;
    if (offline || !user || !accessToken) {
      setCloudItems([]);
      setCloudLoading(false);
      setCloudError("");
      return () => { active = false; };
    }
    setCloudLoading(true);
    setCloudError("");
    void listUserTrips(user.id, accessToken, "route_plan")
      .then((items) => { if (active) setCloudItems(items); })
      .catch((error) => { if (active) setCloudError(getSupabaseDataErrorMessage(error, copy("Hesaptaki kayıtlar alınamadı. Cihazdaki kayıtlarını açabilirsin.", "Account items could not load. You can still open items on this device."))); })
      .finally(() => { if (active) setCloudLoading(false); });
    return () => { active = false; };
  }, [accessToken, copy, user, cloudRetry, offline]);

  useEffect(() => onAccountResume(() => {
    if (user && accessToken && !busyCloud) setCloudRetry(value => value + 1);
  }), [user, accessToken, busyCloud]);

  const requireReadableRoutes = () => {
    if (!readSavedLibrarySnapshot(ownerId).routes.unavailable) return true;
    setLocalReadError(current => ({ ...current, routes: true }));
    try { setRouteQueue(ownerId ? readRouteOutbox(ownerId) : {}); }
    catch { setRouteQueue(null); }
    onNotice(copy("Cihazdaki kayıtların kontrol edilemedi. Kayıtların değiştirilmedi; yeniden okuyabilirsin.", "On-device records could not be checked. Nothing was changed; you can retry reading them.", "Regjistrimet në pajisje nuk u kontrolluan. Asgjë nuk u ndryshua; provo t’i lexosh përsëri."));
    return false;
  };

  const removeSavedRoute = async (saved: { id: string }, remoteId?: number | string) => {
    try {
      if (remoteId === undefined) setRoutes(deleteRoutePlan(saved.id, ownerId));
      else if (ownerId) { queueRouteDelete(ownerId, saved.id, remoteId); refreshLocal(); }
      setCloudItems(current => current.filter(item => item.clientKey !== saved.id && item.id !== remoteId));
      onNotice(ownerId ? copy("Rota cihazdan kaldırıldı; hesabından da kaldırılıyor.", "Route removed from this device; removing it from your account.") : copy("Rota silindi.", "Route deleted."));
      if (ownerId && accessToken) await syncSavedRoutes(ownerId, accessToken);
      if (ownerId && accessToken) onNotice(copy("Rota hesabından da kaldırıldı.", "Route also removed from your account."));
    } catch {
      let queued = false;
      try { queued = Boolean(ownerId && readRouteOutbox(ownerId)[saved.id]?.kind === "delete"); } catch { /* Preserve unreadable storage. */ }
      onNotice(queued ? copy("Silme isteği cihazda kayıtlı; bağlantı gelince yeniden denenecek.", "The deletion is saved on this device and will retry when connected.") : copy("Rota silinemedi. Cihaz depolamasını kontrol edip tekrar dene.", "Route could not be deleted. Check device storage and retry."));
    }
  };
  const removeCloudItem = async (item: UserTripData) => {
    if (!user || !accessToken || busyCloud) return;
    if (item.clientKey) return removeSavedRoute({ id: item.clientKey }, item.id);
    setBusyCloud(String(item.id));
    try {
      await deleteUserTrip(user.id, item.id, accessToken);
      setCloudItems(current => current.filter(candidate => candidate.id !== item.id));
      onNotice(copy("Kayıt hesabından silindi.", "The item was removed from your account."));
    } catch (error) { onNotice(getSupabaseDataErrorMessage(error, copy("Kayıt silinemedi.", "The item could not be deleted."))); }
    finally { setBusyCloud(""); }
  };

  const confirmDelete = () => {
    const pending = pendingDelete;
    if (!pending) return;
    if ((pending.kind === "route" || pending.kind === "cloud" && pending.item.clientKey) && !requireReadableRoutes()) return;
    setPendingDelete(null);
    if (pending.kind === "cloud") void removeCloudItem(pending.item);
    if (pending.kind === "route") {
      if (!ownerId) {
        try {
          setRoutes(deleteRoutePlan(pending.item.id, ownerId));
          setUndo({ pending, owner: null });
        } catch { onNotice(copy("Rota silinemedi. Cihaz depolamasını kontrol et.", "Route could not be removed. Check device storage.")); }
      } else void removeSavedRoute(pending.item);
    }
    if (pending.kind === "event") {
      try {
        setSavedEvents(removeSavedTravelEvent(pending.item.id, ownerId));
        setUndo({ pending, owner: ownerId || null });
        void cancelEventReminder(pending.item.id, ownerId).then(ok => { if (!ok) onNotice(copy("Hatırlatıcı iptali bekliyor; yeniden denenecek.", "Reminder cancellation is pending and will retry.")); }).catch(() => onNotice(copy("Hatırlatıcı iptal edilemedi.", "Reminder could not be cancelled.")));
        onNotice(ownerId ? copy("Etkinlik bu cihazdaki kayıtlarından çıkarıldı. Silme işlemi hesabınla eşitlenecek.", "The event was removed on this device. The removal is queued for account sync.", "Aktiviteti u hoq nga kjo pajisje. Heqja pret sinkronizimin me llogarinë.") : copy("Etkinlik planından çıkarıldı.", "Event removed from your plan.", "Aktiviteti u hoq nga plani yt."));
      } catch { onNotice(copy("Etkinlik silinemedi. Cihaz depolamasını kontrol et.", "Event could not be removed. Check device storage.")); }
    }
  };

  const undoDelete = () => {
    if (!undo || undo.owner !== (ownerId || null)) return;
    if (undo.pending.kind === "route" && !requireReadableRoutes()) return;
    try {
      if (undo.pending.kind === "route") setRoutes(saveRoutePlan(undo.pending.item, ownerId));
      if (undo.pending.kind === "event" && !getSavedTravelEvents(ownerId).some(item => item.id === undo.pending.item.id)) {
        setSavedEvents(toggleSavedTravelEvent(undo.pending.item, ownerId).events);
      }
      onNotice(undo.pending.kind === "event" ? copy("Etkinlik geri geldi. Gerekirse hatırlatıcısını yeniden kur.", "Event restored. Set its reminder again if needed.") : copy("Rota geri geldi.", "Route restored."));
      setUndo(null);
    } catch { onNotice(copy("Kayıt geri alınamadı. Depolama alanını kontrol edip tekrar dene.", "Could not restore this item. Check device storage and retry.")); }
  };

  const pendingRoutes = Object.values(routeQueue || {}).filter(item => item.pending).length;
  // Project only the already-verified queue over retained base rows. A base
  // read failure must not hide independent pending saves or cloud records.
  let knownRoutes = routes;
  if (ownerId && routeQueue) {
    const knownRouteItems = new Map(routes.map(item => [item.id, item]));
    for (const [id, operation] of Object.entries(routeQueue)) {
      if (operation.kind === "delete") knownRouteItems.delete(id);
      else knownRouteItems.set(id, operation.route);
    }
    knownRoutes = [...knownRouteItems.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }
  const localIds = routeQueue && cloudItems.length ? new Set(knownRoutes.map(route => route.id)) : null;
  const cloudRoutes = !offline && routeQueue && localIds ? cloudItems.filter(item => {
    const key = item.clientKey;
    return item.mobileKind === "route_plan" && (!key || (routeQueue[key]?.kind !== "delete" && !localIds.has(key)));
  }) : [];
  const searchText = normalizeSearchText(query);
  const matches = (...parts: (string | undefined)[]) => !searchText || normalizeSearchText(parts.filter(Boolean).join(" ")).includes(searchText);
  // The overview only needs counts. Avoid traversing every saved stop on
  // each render or while typing in a different collection.
  const searchRoutes = libraryTab === "routes" && searchText;
  const visibleRoutes = searchRoutes ? knownRoutes.filter(item => matches(item.plan.summary, ...item.plan.routes.map(route => `${route.name} ${route.country}`))) : knownRoutes;
  const visibleCloudRoutes = searchRoutes ? cloudRoutes.filter(item => matches(item.title, item.destination)) : cloudRoutes;
  const routeGroups = libraryTab === "routes" ? [
    { key: "dated", label: routeText("Tarihli rotalar", "Dated routes", "Itinerare me datë", "Trasee cu dată") },
    { key: "dream", label: routeText("Hayalimdeki rotalar", "Dream routes", "Itineraret e ëndrrave", "Trasee de vis") },
    { key: "other", label: routeText("Diğer kayıtlar", "Other saved plans", "Plane të tjera", "Alte planuri") },
  ].map(group => ({ ...group, local: [] as SavedRoutePlan[], remote: [] as {saved: UserTripData; cloudPlan: SelectedPlan | null}[] })) : [];
  if (routeGroups.length) {
    for (const saved of visibleRoutes) {
      const timing = routeTiming(saved.plan);
      routeGroups.find(group => group.key === timing)!.local.push(saved);
    }
    for (const saved of visibleCloudRoutes) {
      const cloudPlan = cloudRoutePlan(saved, locale);
      const timing = routeTiming(cloudPlan?.plan);
      routeGroups.find(group => group.key === timing)!.remote.push({saved, cloudPlan});
    }
  }
  const visibleEvents = libraryTab === "events" && searchText ? savedEvents.filter(event => matches(event.title, event.city, event.venue)) : savedEvents;
  const visibleFavorites = libraryTab === "countries" && searchText ? favorites.filter(country => matches(country.name, countryName(country.alpha3, country.name), country.alpha3)) : favorites;
  const categories: { id: LibrarySection; icon: TravelToolArtworkKind; title: string; note: string; count: number }[] = [
    { id: "routes", icon: "explore", title: copy("Rotalarım", "My routes"), note: copy("Kaydettiğin gezi planları", "Your saved travel plans"), count: knownRoutes.length + cloudRoutes.length },
    { id: "places", icon: "saved", title: copy("Yerlerim", "My places"), note: copy("Kaydettiğin yerler ve kişisel işaretlerin", "Saved places and your personal pins", "Vendet dhe shenjat e tua të ruajtura"), count: savedPlaces.items.length + personalPins.items.length },
    { id: "events", icon: "events", title: copy("Etkinliklerim", "My events"), note: copy("Kaçırmak istemediklerin", "The things you don't want to miss"), count: savedEvents.length },
    { id: "countries", icon: "globe", title: copy("Ülkelerim", "My countries"), note: copy("Gitmek istediğin ülkeler", "Countries on your wishlist"), count: favorites.length },
  ];
  const selectedCategory = categories.find(item => item.id === libraryTab);
  const selectedCategoryUnavailable = libraryTab === "routes" ? localReadError.routes || Boolean(cloudError) || cloudLoading : libraryTab === "events" ? localReadError.events : libraryTab === "countries" && localReadError.favorites;
  const visibleCount = libraryTab === "routes" ? visibleRoutes.length + visibleCloudRoutes.length : libraryTab === "events" ? visibleEvents.length : visibleFavorites.length;
  const chooseSection = (section: LibrarySection, entry: LibrarySection | "journal" = section) => {
    if (section !== "all") {
      origin.current = { entry, top: window.scrollY, width: window.innerWidth, height: window.innerHeight };
    }
    pendingSection.current = section;
    // A manual section choice finishes the old deep-link request. Opening the
    // general tool collection later must not reopen that previous sheet.
    if (initialTool) setConsumedToolRequest({ tool: initialTool, id: toolRequestId });
    setLocalToolRequest(null); setQuery(""); setLibraryTab(section);
  };
  const openJournal = () => {
    chooseSection("travel", "journal");
    setLocalToolRequest({
      tool: "journal", requestId: --localToolRequestCounter.current,
      sourceTool: initialTool, sourceRequestId: toolRequestId,
      sourceSection: initialSection, sourceSectionRequestId: sectionRequestId, sourceGuideRequest: guideRequest,
    });
    setOtherToolsOpen(true);
  };

  return (
    <div ref={positionSection} className="screen saved-screen daily-saved plans-library">
      {libraryTab === "all" ? <>
        <header className="plans-page-heading"><div><span>{copy("HAYALDEN YOLCULUĞA", "FROM IDEAS TO ADVENTURES")}</span><h1 tabIndex={-1}>{copy("Planların", "Your Plans")}</h1></div><button type="button" className="plans-new-route" onClick={() => onNavigate("route")}><Icon name="plus" size={17}/>{copy("Yeni rota", "New route", "Itinerar i ri")}</button></header>
        {offline ? <section className="plans-disconnected">
          <p role="status"><Icon name="offline" size={16}/>{copy('İnternet yok · Bu cihazdakiler', 'Offline · On this device', 'Pa internet · Në këtë pajisje')}</p>
          <div>
            <button type="button" onClick={()=>onNavigate("cockpit")}><Icon name="calendar" size={18}/>{copy("Seyahatler","My trips","Udhëtimet")}</button>
            <button type="button" onClick={onOpenOfflineMap || (()=>onNavigate("companion"))}><Icon name="map" size={18}/>{copy("İndirilen haritalar","Downloaded maps","Hartat e shkarkuara")}</button>
            {onOpenTravelPack && <button type="button" onClick={onOpenTravelPack}><Icon name="offline" size={18}/>{copy("Seyahatimi hazırla", "Prepare my trip", "Përgatit udhëtimin tim")}</button>}
            <button type="button" data-section="shared" onClick={()=>{setSharedEntry(undefined);chooseSection("shared")}}><Icon name="users" size={18}/>{copy("Ortak planlar", "Shared plans", "Planet e përbashkëta")}</button>
          </div>
        </section> :
        <nav className="plans-primary-actions" aria-label={copy("Planlarına eriş", "Open your plans", "Hap planet e tua")}>
          <button type="button" onClick={() => onNavigate("cockpit")}><TravelToolArtwork kind="trips" size={37}/><strong>{copy("Seyahatler", "My trips", "Udhëtimet")}</strong></button>
          <button type="button" onClick={() => { const heading = document.getElementById("plans-collections-title"); heading?.focus({ preventScroll: true }); heading?.scrollIntoView({ block: "start", behavior: "instant" }); }}><TravelToolArtwork kind="saved" size={37}/><strong>{copy("Kayıtlar", "Saved items", "Të ruajturat")}</strong></button>
          <button type="button" data-section="shared" onClick={() => { setSharedEntry(undefined); chooseSection("shared"); }}><TravelToolArtwork kind="community" size={37}/><strong>{copy("Ortak planlar", "Shared plans", "Planet e përbashkëta")}</strong></button>
        </nav>}
        <section className="plans-collections" aria-labelledby="plans-collections-title"><div className="plans-section-heading"><div><h2 id="plans-collections-title" tabIndex={-1}>{copy("Kaydettiklerin", "Your saved discoveries")}</h2><p>{copy("Aklında kalan her şey, elinin altında.", "All the ideas you want to come back to.")}</p></div><Icon name="bookmark" size={20}/></div>
          <div className="plans-category-grid">{categories.map(item => {
            const pendingCount = item.id === "routes" && cloudLoading && !localReadError.routes;
            const unavailableCount = item.id === "places" ? Boolean(savedPlaces.error || personalPins.error) : item.id === "routes" ? Boolean(cloudError) || localReadError.routes : item.id === "countries" ? localReadError.favorites : item.id === "events" && localReadError.events;
            return <button type="button" className="plans-category" data-guide={item.id === "routes" ? "saved-library" : item.id === "countries" ? "saved-countries" : undefined} data-section={item.id} key={item.id} onClick={() => chooseSection(item.id)}>
              <span className="plans-category-picture" aria-hidden="true"><span className="plans-category-icon"><TravelToolArtwork kind={item.icon} size={72}/></span></span>
              <span className="plans-category-copy"><span className="plans-category-title"><strong>{item.title}</strong><span className="plans-category-count" aria-label={pendingCount ? copy("Kayıtlar yükleniyor", "Loading saved items") : unavailableCount ? copy("Liste okunamadı", "The list couldn't be read") : copy(`${item.count} kayıt`, `${item.count} saved`, `${item.count} të ruajtura`)}>{pendingCount ? "…" : unavailableCount ? "!" : item.count}</span></span><small>{item.note}</small>
                {item.id === "places" && <em>{savedPlaces.error || personalPins.error ? copy("Listeyi kontrol et", "Check your list") : ownerId ? (savedPlaces.pending ? copy("Eşitleme bekliyor", "Waiting to sync") : personalPins.items.length > 0 ? copy("Bu cihazdaki işaretler dahil", "Including pins on this device", "Përfshin shenjat në këtë pajisje") : copy("Hesabındaki yerler", "Places in your account", "Vendet në llogarinë tënde")) : copy(`${item.count} yer · Bu cihazda`, `${item.count} ${item.count === 1 ? "place" : "places"} · On this device`, `${item.count} vende · Në këtë pajisje`)}</em>}
                {item.id !== "places" && !pendingCount && !unavailableCount && !item.count && <em>{copy("Henüz kayıt yok", "Nothing saved yet")}</em>}
              </span>
            </button>;
          })}</div>
        </section>
        {!offline && <TravelReadinessCard onPack={onOpenTravelPack} maps={{ count: offlineStatus?.count ?? null, loading: !offlineStatus, unavailable: offlineStatus?.status === "unavailable" }} onMaps={onOpenOfflineMap || (() => onNavigate("companion"))}/>}
        <section className="plans-essentials" aria-labelledby="plans-essentials-title">
          <div className="plans-section-heading"><div><h2 id="plans-essentials-title">{copy("Yolculukta yanında", "Ready for the journey")}</h2><p>{copy("Küçük hazırlıklar, daha rahat bir seyahat.", "A little preparation goes a long way.")}</p></div></div>
          <div className="plans-tool-list">
            <button type="button" data-section="travel" onClick={() => chooseSection("travel")}><span className="plans-tool-icon"><TravelToolArtwork kind="offline" size={56}/></span><span><strong>{copy("Kişisel kartlar ve seyahat araçları", "Personal cards & travel tools", "Kartat personale dhe mjetet e udhëtimit")}</strong><small>{copy("Otel kartın, dünya haritan ve güvenlik araçların", "Your hotel card, world map and safety tools", "Karta e hotelit, harta e botës dhe mjetet e sigurisë")}</small></span><Icon name="chevron" size={18}/></button>
            <button type="button" data-section="journal" onClick={openJournal}><span className="plans-tool-icon"><TravelToolArtwork kind="guide" size={56}/></span><span><strong>{copy("Seyahat günlüğüm", "Travel journal", "Ditari im i udhëtimit")}</strong><small>{copy("Anılarını ve gezi notlarını yaz", "Write your memories and travel notes", "Shkruaj kujtimet dhe shënimet e udhëtimit")}</small></span><Icon name="chevron" size={18}/></button>
          </div>
        </section>

      </> : <header className="plans-category-heading"><button type="button" onClick={() => chooseSection("all")}><Icon name="back" size={18}/>{copy("Tüm kayıtlar", "All saved")}</button><div><span className="plans-selected-icon"><TravelToolArtwork kind={selectedCategory?.icon || (libraryTab === "shared" ? "community" : "trips")} size={56}/></span><div><h1>{selectedCategory?.title || (libraryTab === "shared" ? copy("Ortak planlar", "Shared plans", "Planet e përbashkëta") : copy("Seyahat araçlarım", "My travel tools"))}</h1><p>{selectedCategory?.note || (libraryTab === "shared" ? copy("Arkadaşlarınla planlarını ve ortak masraflarını yönet.", "Manage plans and shared expenses with friends.", "Menaxho planet dhe shpenzimet e përbashkëta me miqtë.") : copy("Kişisel kartın, dünya haritan, günlüğün ve güvenlik araçların.", "Your personal card, world map, journal and safety tools.", "Karta personale, harta e botës, ditari dhe mjetet e sigurisë."))}</p></div></div></header>}
      {undo && undo.owner === (ownerId || null) && <div className="daily-undo" role="status"><span>{copy("Kayıt kaldırıldı.", "Item removed.")}</span><button type="button" disabled={undo.pending.kind === "route" && localReadError.routes} onClick={undoDelete}>{copy("Geri al", "Undo")}</button><button type="button" aria-label={copy("Geri almayı kapat", "Dismiss undo")} onClick={() => setUndo(null)}><Icon name="close" size={17}/></button></div>}
      {cloudError && (libraryTab === "all" || libraryTab === "routes") && <div className="daily-load-error" role="status"><p>{cloudError}</p><button type="button" onClick={() => setCloudRetry(value => value + 1)}>{copy("Yeniden dene", "Retry")}</button></div>}
      {((localReadError.routes && (libraryTab === "all" || libraryTab === "routes")) || (localReadError.favorites && (libraryTab === "all" || libraryTab === "countries")) || (localReadError.events && (libraryTab === "all" || libraryTab === "events"))) && <div className="daily-load-error" role="status"><p>{copy("Cihazdaki kayıtların kontrol edilemedi. Kayıtların değiştirilmedi; yeniden okuyabilirsin.", "On-device records could not be checked. Nothing was changed; you can retry reading them.", "Regjistrimet në pajisje nuk u kontrolluan. Asgjë nuk u ndryshua; provo t’i lexosh përsëri.")}</p><button type="button" onClick={refreshLocal}>{copy("Yeniden oku", "Read again", "Lexo përsëri")}</button></div>}
      {selectedCategory && libraryTab !== "places" && selectedCategory.count > 0 && <div className="daily-library-search">
        <Icon name="search" size={20}/>
        <input ref={searchInput} type="search" aria-label={copy("Kayıtlarında ara", "Search saved items")} value={query} placeholder={copy("Ara", "Search", "Kërko") + "…"} onChange={event => setQuery(event.target.value)}/>
        {query && <button type="button" onClick={clearQuery} aria-label={copy("Aramayı temizle", "Clear search")}><Icon name="close" size={17}/></button>}
      </div>}
      {selectedCategory && libraryTab !== "places" && !selectedCategoryUnavailable && searchText && visibleCount === 0 && <div className="daily-search-empty" role="status">
        <p>{copy("Bu aramayla eşleşen kaydın yok.", "No saved items match this search.")}</p>
        <button type="button" onClick={clearQuery}>{copy("Aramayı temizle", "Clear search")}</button>
      </div>}
      {libraryTab === "places" && <div className="travel-assistant"><Suspense fallback={<p role="status">{copy("Yerlerin açılıyor…", "Opening your places…", "Po hapen vendet e tua…")}</p>}><TravelMap key={ownerId || "guest"} ownerId={ownerId} initialSection="saved"/></Suspense></div>}
      {(libraryTab === "travel" || libraryTab === "shared") && <section className="saved-travel-tools">
      {libraryTab === "travel" && <PersonalTravelCards ownerId={ownerId} trips={cardTrips.map(trip => ({ id: trip.id, title: trip.destinationCity || trip.destinationCountry, startDate: trip.startDate }))}/>}
      {libraryTab === "shared" && (user && accessToken ? <TripCollaborationHub
        key={user.id}
        accessToken={accessToken}
        userId={user.id}
        refreshKey={cloudItems.map((item) => `${item.id}:${item.createdAt}`).join("|")}
        initialInviteCode={inviteCode}
        initialEntry={sharedEntry}
        onInviteHandled={onInviteHandled}
        onNotice={onNotice}
      /> : <button className={`trips-collaboration-entry${inviteCode ? " has-invite" : ""}`} type="button" onClick={onOpenAccount}><span className="plans-collaboration-artwork"><TravelToolArtwork kind="community" size={56}/></span><div><small>{inviteCode ? copy("DAVETİN HAZIR", "YOUR INVITE IS READY") : copy("BİRLİKTE PLANLA", "PLAN TOGETHER")}</small><strong>{inviteCode ? copy("Katılmak için hesabına giriş yap", "Sign in to join the trip") : copy("Arkadaşlarınla aynı seyahate katıl", "Join the same trip with friends")}</strong><p>{inviteCode ? copy("Giriş yaptıktan sonra davet otomatik açılacak; kodu yeniden girmeyeceksin.", "Your invitation will open automatically after sign-in—no need to enter the code again.") : copy("Davet bağlantısı, oylama ve ortak masraflar için giriş yap.", "Sign in for invitations, voting and shared expenses.")}</p></div><Icon name="chevron" size={17} /></button>)}
      {libraryTab === "travel" && <details className="daily-featured-disclosure" open={otherToolsOpen} onToggle={event => setOtherToolsOpen(event.currentTarget.open)}><summary><Icon name="compass" size={18}/>{copy("Diğer seyahat araçları", "Other travel tools")}<Icon name="chevron" size={16}/></summary>
      {otherToolsOpen && <Suspense fallback={<section className="journey-tools-loading" role="status" aria-live="polite"><span className="button-loader dark" /><div><strong>{copy("Seyahat araçların hazırlanıyor", "Preparing your travel tools")}</strong><small>{copy("Yalnız gerekli bölüm yükleniyor.", "Only the required section is loading.")}</small></div></section>}>
        <JourneyToolsHub tripOptions={cardTrips} onEditVisitedCountries={onEditVisitedCountries} onOpenAccount={onOpenAccount} initialTool={requestedTool} toolRequestId={requestedToolId} initialAirport={requestedTool === "airport" && !activeLocalToolRequest ? initialAirport : undefined} user={user} ownerId={ownerId} accessToken={accessToken} onNavigate={onNavigate} onNotice={onNotice} />
      </Suspense>}
      </details>}

      </section>}
      {libraryTab === "countries" && <section className="saved-country-section">
        {removedFavorite && removedFavorite.owner === ownerId && !favorites.some(item => item.alpha3 === removedFavorite.alpha3) &&
          <div className="saved-country-undo" role="status">
            <span>{copy(`${removedFavorite.name} favorilerden çıkarıldı.`, `${removedFavorite.name} removed from favourites.`, `${removedFavorite.name} u hoq nga të preferuarat.`)}</span>
            <button type="button" onClick={() => changeFavorite(removedFavorite, true)}>{locale === "ro" ? "Anulează" : copy("Geri al", "Undo", "Zhbëj")}</button>
          </div>}
        {favoritesPending && <p className="plans-storage-note" role="status">{locale === "ro" ? "Salvat pe dispozitiv. Se așteaptă sincronizarea." : copy("Cihazda kayıtlı. Eşitleme bekleniyor.", "Saved on this device. Waiting to sync.", "U ruajt në pajisje. Në pritje të sinkronizimit.")}</p>}
        {visibleFavorites.map(country => {
          const destination = DISCOVERY_DESTINATIONS.find(item => item.alpha3 === country.alpha3);
          const displayName = countryName(country.alpha3, country.name);
          return <div className="saved-country-item" key={country.alpha3}>
            <button type="button" className="saved-country-row" data-guide="saved-country-open" onClick={() => destination ? onOpenDestination(destination.code) : setUnavailableCountry(country)}>
              {destination ? <img src={destinationArtwork(destination.code)} alt="" loading="lazy" width="64" height="52" /> : <CountryFlag code={alpha2FromAlpha3(country.alpha3)} label={displayName} />}
              <span><strong>{displayName}</strong><small>{copy("Favori ülken", "Your favourite country")}</small></span>
            </button>
            <button type="button" className="saved-country-remove" disabled={localReadError.favorites}
              aria-label={copy(`${displayName} ülkesini favorilerden çıkar`, `Remove ${displayName} from favourite countries`, `Hiq ${displayName} nga shtetet e preferuara`)}
              onClick={() => changeFavorite({ alpha3: country.alpha3, name: displayName }, false)}>
              <Icon name="heart" size={21} />
            </button>
          </div>;
        })}
        {libraryTab === "countries" && !favorites.length && !localReadError.favorites && <Empty icon="globe" title={copy("Yeni bir yerle başla","Start with a new place")} text={copy("Keşfet'teki kalbe dokun; favori ülkelerin burada olsun.","Tap a heart in Explore to keep your favourite countries here.")} action={copy("Ülkeleri keşfet","Explore countries")} onAction={() => onNavigate("explore")} />}
      </section>}
      {libraryTab === "events" && <section className="saved-events-section">
        {ownerId && <p className="plans-storage-note">{copy("Etkinliklerin bu hesabınla diğer cihazlarına eşitlenir. Çevrimdışı değişikliklerin bağlantı gelince gönderilir; hatırlatıcı izinleri bu cihaza aittir.", "Events sync with this account on your other devices. Offline changes are sent when connected; reminder permissions belong to this device.", "Aktivitetet sinkronizohen me këtë llogari në pajisjet e tjera. Ndryshimet pa internet dërgohen kur lidhet; lejet e kujtesave i përkasin kësaj pajisjeje.")}</p>}
        <div className="section-heading"><div><span>{copy("PLANINDAKİ ETKİNLİKLER", "EVENTS IN YOUR PLAN")}</span><h2>{copy("Kaçırmak istemediklerin", "Events you don't want to miss")}</h2></div><button type="button" onClick={() => onNavigate("events")}>{copy("Etkinlik bul", "Find events")}</button></div>
        {savedEvents.length > 0 ? <div className="saved-event-list">{visibleEvents.map((event) => <article key={event.id} className={event.status === "cancelled" ? "cancelled" : ""}>
          <button type="button" className="saved-event-open" onClick={() => onOpenEvent ? onOpenEvent(event.id) : onNavigate("events")}>
            <span><strong>{eventDateLabel(event, dateLocale, { day: "2-digit" }, formatAppDate)}</strong><small>{eventDateLabel(event, dateLocale, { month: "short" }, formatAppDate)}</small></span>
            <div><small>{event.city}{event.venue ? ` · ${event.venue}` : ""}</small><strong>{event.title}</strong><em>{event.status === "cancelled" ? copy("İptal edildi", "Cancelled") : event.status === "postponed" ? copy("Ertelendi", "Postponed") : eventTimeLabel(event, dateLocale, formatAppDate)}</em></div>
          </button>
          <button type="button" className="saved-event-remove" aria-label={copy("Etkinliği planımdan çıkar", "Remove event from my plan")} onClick={() => setPendingDelete({ kind: "event", item: event })}><Icon name="trash" size={17} /></button>
        </article>)}</div> : !localReadError.events && <button className="saved-events-empty" type="button" onClick={() => onNavigate("events")}><span className="plans-empty-event-artwork"><TravelToolArtwork kind="events" size={56}/></span><div><strong>{copy("Henüz etkinlik kaydetmedin", "No saved events yet")}</strong><small>{copy("Tarihine uygun konser, festival ve maçları bul.", "Find concerts, festivals and sport for your dates.")}</small></div><Icon name="chevron" size={16} /></button>}
      </section>}

      {libraryTab === "routes" && <div className="saved-list" data-guide="saved-route-list">
        {(knownRoutes.length > 0 || cloudRoutes.length > 0) && <div className="plans-list-action"><span>{copy("Bir sonraki yolculuk için", "For your next journey")}</span><button type="button" onClick={() => onNavigate("route")}><Icon name="plus" size={18}/>{copy("Yeni rota", "New route")}</button></div>}
        {pendingRoutes > 0 && <div className="info-box" role="status"><p>{copy(`${pendingRoutes} kayıt işlemi eşitleme bekliyor.`, `${pendingRoutes} changes waiting to sync.`)}</p><button type="button" className="secondary-wide" onClick={() => { if (ownerId && accessToken) void syncSavedRoutes(ownerId, accessToken).catch(() => onNotice(copy("Bağlantı kurulamadı; kayıtlar cihazda korundu.", "Could not connect; on-device records were kept."))); }}>{copy("Tekrar dene", "Retry")}</button></div>}
        {visibleCount > 0 && <div className="plans-trip-link">
          <span>{routeText("Kaydettiğin rotalar taslaktır. Kesinleşen planlarını seyahatlerinde takip et.",
            "Saved routes are drafts. Follow confirmed plans in My trips.",
            "Itineraret e ruajtura janë skica. Ndiq planet e konfirmuara te udhëtimet e tua.",
            "Traseele salvate sunt schițe. Urmărește planurile confirmate în călătoriile tale.")}</span>
          <button type="button" onClick={() => onNavigate("cockpit")}>{routeText("Seyahatlerim", "My trips", "Udhëtimet e mia", "Călătoriile mele")}</button>
        </div>}
        {routeGroups.filter(group => group.local.length || group.remote.length).map(group =>
        <section key={group.key} className="plans-route-group" aria-label={group.label} data-timing={group.key}>
          <h2>{group.label} · {group.local.length + group.remote.length}</h2>
          {group.key === "dream" && <span>{routeText("Henüz seyahat tarihi seçmedin.", "No travel date chosen yet.", "Ende pa datë udhëtimi.", "Nu ai ales încă data călătoriei.")}</span>}
        {group.local.map((saved) => <article className="saved-card" key={saved.id}>
          <div className="saved-card-head">
            <SavedRouteArtwork code={saved.plan.routes[0]?.destinationCode} />
            <button className="saved-card-open" onClick={() => setSelectedPlan({ id: saved.id, title: saved.plan.routes.map((route) => route.name).join(" · "), createdAt: saved.createdAt, input: saved.input, plan: saved.plan })}>
              <small>{routeDate(saved.plan, dateLocale)}{saved.input?.days}</small>
              <strong>{saved.plan.routes.map((route) => route.name).join(" · ")}</strong>
            </button>
            <button disabled={Boolean(busyCloud) || localReadError.routes} onClick={() => setPendingDelete({ kind: "route", item: saved })} aria-label={copy("Rotayı sil", "Delete route")}><Icon name="trash" size={18} /></button>
          </div>
          <small role="status">{!ownerId ? copy("Bu cihazda", "On this device") : routeQueue?.[saved.id]?.pending || !routeQueue?.[saved.id] ? copy("Eşitleme bekliyor", "Waiting to sync") : copy("Hesaba kaydedildi", "Saved to account")}</small>
          <small className="saved-route-updated">{copy("Çevrimdışı kopya · Son kayıt:", "Offline copy · Last saved:", "Kopje pa internet · Ruajtur së fundmi:")} <time dateTime={saved.createdAt}>{formatAppDate(new Date(saved.createdAt), dateLocale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></small>
          <p><RouteTranslation text={saved.plan.summary} sourceLocale={saved.plan.routes[0]?.mapJourney?.planning?.locale} accessToken={accessToken}/></p>
          <button className="saved-card-detail-action" data-guide="saved-route-open" onClick={() => setSelectedPlan({ id: saved.id, title: saved.plan.routes.map((route) => route.name).join(" · "), createdAt: saved.createdAt, input: saved.input, plan: saved.plan })}>{copy("Planı aç", "Open plan")} <Icon name="chevron" size={16} /></button>
        </article>)}
        {group.remote.map(({saved, cloudPlan}) => {
          return <article className="saved-card cloud-saved-card" key={`cloud-${saved.id}`}>
          <div className="saved-card-head"><span className="saved-icon plans-saved-artwork"><TravelToolArtwork kind="explore" size={56}/></span><button className="saved-card-open" disabled={!cloudPlan} onClick={() => cloudPlan && setSelectedPlan(cloudPlan)}><small>{routeDate(cloudPlan?.plan, dateLocale)}{copy("HESAPLA EŞİTLENDİ", "SYNCED TO ACCOUNT")}</small><strong>{saved.title || saved.destination}</strong></button><button disabled={busyCloud === String(saved.id)} onClick={() => setPendingDelete({ kind: "cloud", item: saved })} aria-label={copy("Hesap kaydını sil", "Delete account item")}><Icon name="trash" size={18} /></button></div>
          <p><RouteTranslation text={cloudPlan?.plan.summary || saved.destination} sourceLocale={cloudPlan?.plan.routes[0]?.mapJourney?.planning?.locale} accessToken={accessToken}/></p>
          {cloudPlan && <button className="saved-card-detail-action" data-guide="saved-route-open" onClick={() => setSelectedPlan(cloudPlan)}>{copy("Planı aç", "Open plan")} <Icon name="chevron" size={16} /></button>}
        </article>})}
        </section>)}
        {offline && !knownRoutes.length && !localReadError.routes && <p role="status" className="plans-storage-note">{copy("Bu cihazda rota yok. İnternete bağlanınca hesabındaki rotaları tekrar kontrol edeceğiz.", "No routes on this device. We’ll check your account when you reconnect.", "Nuk ka itinerare në këtë pajisje. Do ta kontrollojmë llogarinë kur të rilidhesh.")}</p>}
        {cloudLoading && <div className="skeleton-list"><div /></div>}
        {!offline && !knownRoutes.length && !cloudRoutes.length && !cloudLoading && !cloudError && !localReadError.routes && <Empty guide="saved-routes-empty" icon="explore" title={copy("Henüz kayıtlı rotan yok", "No saved routes yet")} text={copy("Tercihlerini seç, sana uygun rotayı birlikte oluşturalım.", "Choose your preferences and we'll create a route that fits you.")} action={copy("İlk rotamı oluştur", "Create my first route")} onAction={() => onNavigate("route")} />}
      </div>}

      <DeleteConfirmation pending={pendingDelete} account={Boolean(ownerId)} unavailable={Boolean(localReadError.routes && (pendingDelete?.kind === "route" || pendingDelete?.kind === "cloud" && pendingDelete.item.clientKey))} onReadAgain={refreshLocal} onCancel={() => setPendingDelete(null)} onConfirm={confirmDelete} />
      {mapJourney && <LazyOverlay title={copy('Haritada planla','Plan on the map','Planifiko në hartë')} loadingMessage={copy('Harita hazırlanıyor…','Preparing map…','Duke përgatitur hartën…')} onClose={() => { setMapJourney(null); setSelectedPlan(null); }}><Sheet open title={copy('Haritada planla','Plan on the map','Planifiko në hartë')} onClose={() => { setMapJourney(null); setSelectedPlan(null); }} size="large" className="mj-sheet"><MapJourneyPlanner onOpenAccount={onOpenAccount} onClose={() => { setMapJourney(null); setSelectedPlan(null); }} initialJourney={mapJourney} ownerId={ownerId} accessToken={accessToken} onNotice={onNotice}/></Sheet></LazyOverlay>}
      <PlanDetail selected={mapJourney ? null : selectedPlan} accessToken={accessToken} onOpenMap={setMapJourney} onClose={() => setSelectedPlan(null)} onPrepareCockpit={onPrepareCockpit ? (index) => {
        if (!ownerId || !user || user.id !== ownerId || !accessToken) { onOpenAccount(); return; }
        if (!selectedPlan) return;
        const intent = createRouteCockpitIntent(selectedPlan, index, ownerId);
        if (!intent) { onNotice(copy("Bu rotanın ayrıntıları aktarmak için yeterli değil.", "This route does not contain enough detail to transfer.", "Kjo rrugë nuk ka hollësi të mjaftueshme për t’u transferuar.")); return; }
        setSelectedPlan(null);
        onPrepareCockpit(intent);
      } : undefined} />
      <Sheet open={!!unavailableCountry} title={unavailableCountry ? countryName(unavailableCountry.alpha3, unavailableCountry.name) : copy("Favori ülken", "Your favourite country")} onClose={() => setUnavailableCountry(null)}>
        {unavailableCountry && <div className="saved-plan-detail">
          <CountryFlag code={alpha2FromAlpha3(unavailableCountry.alpha3)} label={countryName(unavailableCountry.alpha3, unavailableCountry.name)}/>
          <h3>{copy("Bu ülke için hazır rota henüz yok", "No ready-made route for this country yet")}</h3>
          <p>{copy("Ülke favorilerinde kayıtlı kalıyor. Haritada yerlerini keşfedip kaydedebilir ve kendi gezi sıranı oluşturabilirsin.", "This country stays in your favourites. Explore its places on the map, save them and make your own day list.", "Ky shtet mbetet te të preferuarat. Eksploro vendet e tij në hartë, ruaji dhe krijo rendin tënd të vizitave.")}</p>
          {onOpenCountryMap && <button type="button" className="primary-wide" onClick={() => { const country = alpha2FromAlpha3(unavailableCountry.alpha3); setUnavailableCountry(null); onOpenCountryMap(country); }}>{copy("Bu ülkeyi haritada keşfet", "Explore this country on the map", "Eksploro këtë shtet në hartë")}</button>}
          <button type="button" className="secondary-wide" onClick={() => { setUnavailableCountry(null); onNavigate("route"); }}>{copy("Farklı rota fikirleri bul", "Find other route ideas")}</button>
          <button type="button" className="secondary-wide" onClick={() => setUnavailableCountry(null)}>{copy("Favorilerime dön", "Back to favourites")}</button>
        </div>}
      </Sheet>
    </div>
  );
}

function DeleteConfirmation({ pending, account, unavailable = false, onReadAgain, onCancel, onConfirm }: {
  pending: PendingDelete | null;
  account: boolean;
  unavailable?: boolean;
  onReadAgain?: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { copy } = useI18n();
  return <Sheet open={Boolean(pending)} title={copy("Kaydı sil", "Delete item")} onClose={onCancel}>
    <div className="delete-confirmation">
      <span><Icon name="trash" size={24} /></span>
      <p>{pending?.kind === "event" ? account ? copy(
        "Etkinlik kayıtlarından çıkarılacak; silme işlemi eşitlendiğinde hesabında ve diğer cihazlarında da geçerli olacak. Bu cihazdaki hatırlatıcısı iptal edilecek. Seyahate eklediğin ayrı liste öğesi değişmez.",
        "The event will be removed from your saved events. Once synced, the removal applies to your account and other devices too. Its reminder on this device will be cancelled. An item already added to a trip checklist stays there.",
        "Aktiviteti do të hiqet nga aktivitetet e ruajtura. Pas sinkronizimit, heqja zbatohet edhe në llogarinë dhe pajisjet e tjera. Kujtesa në këtë pajisje do të anulohet. Një artikull i shtuar më parë në listën e udhëtimit mbetet aty.",
      ) : copy(
        "Etkinlik bu cihazdaki kayıtlarından çıkarılacak ve varsa hatırlatıcısı iptal edilecek. Seyahate eklediğin ayrı liste öğesi değişmez.",
        "The event will be removed from this device and its reminder cancelled. An item already added to a trip checklist stays there.",
        "Aktiviteti do të hiqet nga kjo pajisje dhe kujtesa e tij do të anulohet. Një artikull i shtuar më parë në listën e udhëtimit mbetet aty.",
      ) : account ? copy("Bu rota cihazından ve LetsGo2Travel hesabından silinecek. Bu işlem geri alınamaz.", "This route will be deleted from your device and LetsGo2Travel account. This cannot be undone.") : copy("Bu rota cihazından kaldırılacak. Sonrasında Geri al düğmesini kullanabilirsin.", "This route will be removed from your device. You can use Undo afterwards.")}</p>
      {unavailable && <div className="daily-load-error" role="status"><p>{copy("Cihazdaki kayıtların kontrol edilemedi. Kayıtların değiştirilmedi; yeniden okuyabilirsin.", "On-device records could not be checked. Nothing was changed; you can retry reading them.", "Regjistrimet në pajisje nuk u kontrolluan. Asgjë nuk u ndryshua; provo t’i lexosh përsëri.")}</p><button type="button" onClick={onReadAgain}>{copy("Yeniden oku", "Read again", "Lexo përsëri")}</button></div>}
      <div><button className="secondary-wide" data-autofocus onClick={onCancel}>{copy("Vazgeç", "Cancel")}</button><button className="danger-wide" disabled={unavailable} onClick={onConfirm}>{copy("Sil", "Delete")}</button></div>
    </div>
  </Sheet>;
}

function PlanDetail({ selected, accessToken, onClose, onPrepareCockpit, onOpenMap }: { selected: SelectedPlan | null; accessToken: string; onClose: () => void; onPrepareCockpit?: (index: number) => void; onOpenMap?: (journey: MapJourney) => void }) {
  const { copy, dateLocale, locale } = useI18n();
  const normalizedSummary = typeof selected?.plan.summary === 'string' ? selected.plan.summary.normalize('NFC').replace(/\s+/g, ' ').trim() : null;
  const displayRoutes = selected?.plan.routes.map(route => {
    const display = savedRouteDisplay(route, locale);
    return route.mapJourney ? display : { ...display, ...plannerEntry(normalizePlannerPassport(selected.input || {}), route.country, locale) };
  }) || [];
  const tierLabel = selected?.input?.tier === "economy" ? copy("Ekonomik", "Economy", "Ekonomik") : selected?.input?.tier === "plus" ? "Plus" : copy("Orta", "Balanced", "Mesatar");
  return <Sheet open={Boolean(selected)} title={copy("Rota planın", "Your route plan")} onClose={onClose} size="large">
    {selected && <div className="saved-plan-detail">
      <header><small>{{tr:"Kayıt tarihi", en:"Saved on", sq:"Ruajtur më", ro:"Salvat la"}[locale]} · {date(selected.createdAt, dateLocale)}{selected.input?.days ? ` · ${selected.input.days}` : ""}</small><h3>{selected.title}</h3><p><RouteTranslation text={selected.plan.summary} sourceLocale={selected.plan.routes[0]?.mapJourney?.planning?.locale} accessToken={accessToken}/></p></header>
      {selected.input?.party && <p className="saved-planner-preferences">{copy(`${selected.input.party.adults} yetişkin, ${selected.input.party.children} çocuk`, `${selected.input.party.adults} adults, ${selected.input.party.children} children`, `${selected.input.party.adults} të rritur, ${selected.input.party.children} fëmijë`)}{selected.input.party.children > 0 ? ` · ${copy("Çocuk yaşları", "Child ages", "Moshat e fëmijëve")}: ${selected.input.party.childAges.join(", ")}` : ""} · {selected.input.tier === "economy" ? copy("Ekonomik", "Economy", "Ekonomik") : selected.input.tier === "plus" ? "Plus" : copy("Orta", "Balanced", "Mesatar")}</p>}
      {displayRoutes.map((route, index) => <article key={`${route.name}-${index}`}>
        <div className="saved-plan-route-head"><span>{index + 1}</span><div><small>{route.mapJourney ? copy('Haritalı günlük plan','Daily map itinerary','Program ditor në hartë') : `${route.country} · ${route.visaStatus}`}</small><strong>{route.name}</strong></div></div>
        {(typeof route.why !== 'string' || route.why.normalize('NFC').replace(/\s+/g, ' ').trim() !== normalizedSummary) && <p><RouteTranslation text={route.why} sourceLocale={route.mapJourney?.planning && !route.mapJourney.planning.edited ? route.mapJourney.planning.locale : route.mapJourney ? locale : undefined} accessToken={accessToken}/></p>}
        {route.mapJourney && onOpenMap && <button className="primary-wide" onClick={() => onOpenMap(route.mapJourney!)}><Icon name="map" size={18}/>{copy('Haritada aç ve düzenle','Open and edit on map','Hap dhe ndrysho në hartë')}</button>}
        {onPrepareCockpit && <button type="button" className="primary-wide" onClick={() => onPrepareCockpit(index)}><Icon name="calendar" size={18}/>{copy("Bu rotayı seyahatlerime ekle", "Add this route to My trips", "Shto këtë itinerar te Udhëtimet e mia")}</button>}
        {route.visaNote && <p><RouteTranslation text={route.visaNote} accessToken={accessToken}/></p>}
        {route.visaVerifiedAt && <small>{copy("Kaynak kontrol tarihi", "Source checked")}: {route.visaVerifiedAt}</small>}
        {route.visaSourceUrl && <button className="secondary-wide" onClick={() => void openExternal(route.visaSourceUrl!)}>{copy("Resmî giriş kaynağını aç", "Open official entry source")}</button>}
        <div className="saved-plan-facts">{!route.mapJourney && <span><small>{copy("Bütçe", "Budget")}</small><strong>{selected.input?.tier ? tierLabel : route.estimatedBudget}</strong></span>}<span><small>{copy("Süre", "Duration")}</small><strong>{route.mapJourney ? route.idealDuration : <RouteTranslation text={route.idealDuration} accessToken={accessToken}/>}</strong></span></div>
        {selected.input && !route.mapJourney && <SavedBudgetDetails route={route} input={selected.input}/>}
        {Array.isArray(route.dailyPlan) && route.dailyPlan.length > 0 && <div className="saved-plan-days"><strong>{route.mapJourney ? copy("Günlük programın", "Your daily itinerary", "Programi yt ditor") : copy("Örnek gezi planı", "Sample itinerary")}</strong>{route.dailyPlan.map((day) => <div key={day}><Icon name="check" size={15} /><span>{route.mapJourney ? day : <RouteTranslation text={day} accessToken={accessToken}/>}</span></div>)}</div>}
        {Array.isArray(route.warnings) && route.warnings.length > 0 && <div className="saved-plan-warnings">{route.warnings.map((warning) => <div key={warning}><Icon name="alert" size={15} /><span><RouteTranslation text={warning} accessToken={accessToken}/></span></div>)}</div>}
      </article>)}
      <button className="primary-wide" onClick={onClose}><Icon name="check" size={18} /> {copy("Planı gördüm", "Done")}</button>
    </div>}
  </Sheet>;
}

function SavedBudgetDetails({ route, input }: { route: RouteSuggestion; input: PlannerInput }) {
  const { copy } = useI18n();
  const [open, setOpen] = useState(false);
  return <details className="planner-cost-methodology" onToggle={event => setOpen(event.currentTarget.open)}><summary>{copy("Kaydedilen tercihlerle maliyet analizi", "Cost analysis with saved preferences", "Analiza e kostos me preferencat e ruajtura")}</summary>{open && <RouteBudgetAnalysis route={route} input={input}/>}</details>;
}

function Empty({ icon, title, text, action, onAction, guide }: { icon: TravelToolArtworkKind; title: string; text: string; action: string; onAction: () => void; guide?: 'saved-routes-empty' }) {
  return <div className="empty-state" data-guide={guide}><span className="plans-empty-artwork"><TravelToolArtwork kind={icon} size={80}/></span><strong>{title}</strong><p>{text}</p><button className="primary-button empty-state-action" onClick={onAction}><Icon name="route" size={17} />{action}</button></div>;
}
