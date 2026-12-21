import { formatAppDate } from "../lib/localeFormatting";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "../components/Icon";
import { CityHeartButton } from "../components/CityHeartButton";
import { CityPhotoCredits } from "../components/CityPhotoCredits";
import { TravelToolArtwork } from "../components/TravelToolArtwork";
import { HomeShortcutPicker } from "../components/HomeShortcutPicker";
import { useHomeShortcuts } from "../hooks/useHomeShortcuts";
import { appTools, type JourneyToolId, type TravelAssistantTool } from "../lib/appTools";
import { useI18n } from "../lib/i18n";
import { listCockpitTrips, type CockpitTrip } from "../lib/supabaseData";
import { localIsoDate } from "../lib/dates";
import { homeJourneyStep, nextHomeJourney } from "../lib/homeJourney";
import { searchApp, type GlobalSearchResult } from "../lib/globalSearch";
import { cityDestinations, cityImageSizes, popularCities, worldArrivals, type CityDestination } from "../data/cityDestinations";
import daylight from "../assets/home-reference/santorini-daylight-v3.webp";
import festival from "../assets/home-reference/event-festival-v3.webp";
import coastal from "../assets/home-reference/coastal-banner.webp";
import communityTravelers from "../assets/home-reference/community-travelers.webp";
import "./reference-home.css";
import { useTravelDay } from "../hooks/useTravelDay";
import { cacheTripList, readOfflineTrips, forgetOfflineTrip } from "../lib/offlineTrips";
import { TravelDay, TripFinishSheet } from "../components/TravelDay";
import type { JourneyGuideIntent } from "../lib/journeyGuideIntent";
import type { AuthUser, RouteSuggestion, ViewId } from "../types";

type CityStripPosition = { code: string | undefined; offset: number; left: number; width: number };
// Only public catalog position lives here, never saved-city/account records.
// Memory survives a detail/back navigation without writing browser storage.
const cityStripPositions = new Map<string, CityStripPosition>();
type CityView = 'all' | 'europe' | 'world';
// Keep a traveller's selected tab when returning from a city, only for this session.
let lastCityView: { owner: string | null; view: CityView } | undefined;
// The strip uses fixed grid tracks at a given width. Keep its measured edges
// local to the mounted element so a swipe doesn't scan the DOM on every tick.
type CityStripLayout = { width: number; cards: { code: string | undefined; left: number; right: number }[] };
const cityStripLayouts = new WeakMap<HTMLElement, CityStripLayout>();
const countryCatalogLabels = {
  tr: { label: "Ülkeler", action: "Ülkelere göre şehirleri keşfet" },
  en: { label: "Countries", action: "Explore cities by country" },
  sq: { label: "Shtetet", action: "Zbulo qytetet sipas shtetit" },
  ro: { label: "Țări", action: "Descoperă orașele după țară" },
};

function rememberCityStrip(element: HTMLElement | null, scope: string) {
  if (!element) return;
  const left = Math.max(0, element.scrollLeft);
  if (!Number.isFinite(left)) return;
  // Entering a city without moving the strip needs no anchor. A hidden
  // row reports zero too, so only clear an old position on a visible row.
  const saved = cityStripPositions.get(scope);
  if (!left) {
    if (saved && element.clientWidth > 0) cityStripPositions.delete(scope);
    return;
  }
  const width = element.clientWidth;
  if (width <= 0 || (saved?.left === left && saved.width === width)) return;
  let layout = cityStripLayouts.get(element);
  if (layout?.width !== width) {
    const cards = Array.from(element.querySelectorAll<HTMLElement>("[data-home-city-code]"), card => {
      const start = card.offsetLeft;
      return { code: card.dataset.homeCityCode, left: start, right: start + card.offsetWidth };
    });
    layout = { width, cards };
    cityStripLayouts.set(element, layout);
  }
  const anchor = layout.cards.find(card => card.right > left + 6) ?? layout.cards.at(-1);
  cityStripPositions.delete(scope);
  cityStripPositions.set(scope, { code: anchor?.code, offset: anchor ? left - anchor.left : 0, left, width });
  if (cityStripPositions.size > 12) {
    const oldest = cityStripPositions.keys().next().value;
    if (oldest !== undefined) cityStripPositions.delete(oldest);
  }
}

function restoreCityStrip(element: HTMLElement, scope: string) {
  const saved = cityStripPositions.get(scope);
  if (!saved) {
    element.scrollLeft = 0;
    return;
  }
  const anchor = saved.code ? Array.from(element.querySelectorAll<HTMLElement>("[data-home-city-code]")).find(card => card.dataset.homeCityCode === saved.code) : undefined;
  const left = anchor ? anchor.offsetLeft + saved.offset : saved.left;
  element.scrollLeft = Math.max(0, Math.min(element.scrollWidth - element.clientWidth, left));
}

const HomeCityTile = memo(function HomeCityTile({ city, eager, saved, saveLabel, compactAt, onOpen, onPrepare, onToggle }: {
  city: CityDestination;
  eager: boolean;
  saved: boolean;
  saveLabel: string;
  compactAt: number;
  onOpen: (city: CityDestination) => void;
  onPrepare?: () => void;
  onToggle?: (code: string) => void;
}) {
  const longName = city.name.split(/\s+/u).some(word => Array.from(word).length >= compactAt);
  return <article className="rh-city-tile" data-home-city-code={city.code} data-home-long-name={longName ? "true" : undefined}>
    <button type="button" onPointerDown={onPrepare} onFocus={onPrepare} className={`rh-city-card rh-city-card-v2 rh-city-${city.code.toLowerCase()}`} aria-label={city.name} aria-describedby={`home-city-${city.code}-country`} onClick={() => onOpen(city)}>
      <img {...cityImageSizes(city, "portrait")} src={city.photo} alt="" width={400} height={600} loading={eager ? "eager" : "lazy"} decoding="async"/>
      <span className="rh-city-caption rh-city-caption-v2"><span className="rh-city-name-line"><strong>{city.name}</strong></span><small id={`home-city-${city.code}-country`}>{city.country}</small></span>
    </button>
    {onToggle && <CityHeartButton className="rh-city-heart" label={`${city.name}: ${saveLabel}`} saved={saved} onToggle={() => onToggle(city.code)}/>}
  </article>;
});

function Arrow() {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h15m-6-7 7 7-7 7" /></svg>;
}

function HeadingArtwork({ kind }: { kind: "city" | "shortcuts" }) {
  const art = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const icon = art.current;
    if (!icon || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) icon.classList.toggle("is-visible", entry.isIntersecting);
    });
    observer.observe(icon);
    return () => observer.disconnect();
  }, []);
  const id = `home-heading-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return <svg ref={art} className={`rh-heading-art rh-heading-art-${kind}`} width={40} height={40} viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={`${id}-blue`} x1="12" y1="20" x2="48" y2="55" gradientUnits="userSpaceOnUse"><stop stopColor="#3EACFF"/><stop offset="1" stopColor="#0865E5"/></linearGradient>
      <linearGradient id={`${id}-gold`} x1="30" y1="8" x2="45" y2="30" gradientUnits="userSpaceOnUse"><stop stopColor="#FFE47B"/><stop offset="1" stopColor="#FFBE29"/></linearGradient>
    </defs>
    {kind === "city" ? <>
      <circle className="rh-heading-backdrop" cx="32" cy="32" r="28"/>
      <g className="rh-heading-sun">
        <circle cx="43" cy="19" r="8" fill={`url(#${id}-gold)`}/>
        <path d="M43 7V5m0 28v-2M31 19h-2m28 0h-2M34.5 10.5 33 9m20 20-1.5-1.5m0-17L53 9" stroke="#FFC533" strokeWidth="2" strokeLinecap="round"/>
      </g>
      <path className="rh-heading-cloud" d="M9 20h14a4 4 0 0 0 0-8 5 5 0 0 0-9-2 5 5 0 0 0-5 10Z" fill="#FFF" stroke="#94CEFA" strokeWidth="1.5"/>
      <path d="M9 53V32l8-7 8 7v21H9Z" fill="#69C4FF"/>
      <path d="M24 53V22a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v31H24Z" fill={`url(#${id}-blue)`}/>
      <path d="M40 53V37a3 3 0 0 1 3-3h9a3 3 0 0 1 3 3v16H40Z" fill="#1383F0"/>
      <path d="M31 19v-6m-2 15h6m-6 7h6m-6 7h6M15 35h4m-4 7h4m26-1h5m-5 7h5" stroke="#FFF" strokeWidth="2.3" strokeLinecap="round"/>
      <path d="M8 54h48" stroke="#085BC9" strokeWidth="2.5" strokeLinecap="round"/>
      <path className="rh-heading-city-route" d="M12 58h39" stroke="#FFC632" strokeWidth="2.7" strokeLinecap="round" strokeDasharray="3 7"/>
    </> : <>
      <circle cx="32" cy="33" r="25" fill="#054EA8" opacity=".18"/>
      <circle cx="32" cy="31" r="25" fill={`url(#${id}-blue)`} stroke="#77C8FF" strokeWidth="1.5"/>
      <circle cx="32" cy="31" r="19" fill="#F3FAFF"/>
      <path d="M32 14v3m0 28v3M15 31h3m28 0h3M20 19l2 2m20 20 2 2m0-24-2 2M22 41l-2 2" stroke="#7ABAF0" strokeWidth="1.8" strokeLinecap="round"/>
      <circle cx="32" cy="9.5" r="1.6" fill="#FFE07A"/>
      <g className="rh-heading-compass-needle">
        <path d="m32 15 7 16-7 16-7-16 7-16Z" fill="#0B6CDF"/>
        <path d="m32 15 7 16H25l7-16Z" fill={`url(#${id}-gold)`}/>
        <path d="m32 15 7 16-7 16V15Z" fill="#003F951A"/>
      </g>
      <circle cx="32" cy="31" r="3.2" fill="#FFF" stroke="#0B6CDF" strokeWidth="1.5"/>
    </>}
  </svg>;
}

export function HomeScreen({ online, onOpenTravelPack, onOpenDay, user, ownerId, accessToken, refreshToken, onRefreshSettled, onNavigate, onOpenTool, onOpenJourneyTool, onOpenGuide, onOpenGlobalSearch, onOpenCountry, onOpenTrip, onOpenCommunity, onSearchDestination, onOpenCity, onOpenAllCities, onPrepareCity, onPrepareCatalogue, savedCityCodes, onToggleCitySaved, initialSearchQuery }: {
  user: AuthUser | null; ownerId?: string | null; accessToken?: string; refreshToken?: number;
  onRefreshSettled?: (token: number) => void;
  onNavigate: (view: ViewId) => void; onOpenCommunity: (countryCode?: string) => void;
  onOpenDay?: (intent: JourneyGuideIntent) => void;
  online?: boolean;
  onOpenTravelPack?: (request: { journeyId?: string; tripId?: string; day?: number }) => void;
  onOpenTrip?: (id: string, section?: "today") => void; onOpenSaved?: (section: "routes" | "places" | "events") => void;
  onSurprise: (route: RouteSuggestion) => void; onBuildRoute: (route: RouteSuggestion) => void; onNotice: (message: string) => void;
  onSearchDestination?: (query: string) => void; onToggleSaved?: (route: RouteSuggestion) => void;
  onOpenGlobalSearch?: (query: string) => void; onOpenTool?: (tool: TravelAssistantTool) => void;
  onOpenJourneyTool?: (tool: JourneyToolId) => void; onOpenGuide?: () => void;
  onOpenCountry?: (code: string) => void;
  onPrepareCity?: () => void; onPrepareCatalogue?: () => void;
  onOpenCity?: (code: string) => void; onOpenAllCities?: () => void;
  savedCityCodes?: string[]; onToggleCitySaved?: (code: string) => void;
  initialSearchQuery?: string;
  savedRouteIds?: string[];
}) {
  const { locale, copy, dateLocale } = useI18n();
  const cityLabel = useCallback((tr: string, en: string, sq: string, ro: string) =>
    locale === 'ro' ? ro : copy(tr, en, sq), [locale, copy]);
  const [cityView, setCityView] = useState<CityView>(() =>
    lastCityView?.owner === (ownerId || null) ? lastCityView.view : 'world');
  const popularOnly = cityView === 'europe';
  const cities = useMemo(() => cityDestinations(locale, true), [locale]);
  const stripCities = useMemo(() => popularOnly ? popularCities(cities) : cities, [cities, popularOnly]);
  const globalCities = useMemo(() => cityView === 'world' ? worldArrivals(locale, cities) : [], [cityView, locale, cities]);
  const cityScope = JSON.stringify([ownerId || null, locale, cityView]);
  const cityStrip = useRef<HTMLElement | null>(null);
  const [carouselPaused, setCarouselPaused] = useState(() => cityStripPositions.has(cityScope));
  const [motionAllowed, setMotionAllowed] = useState(false);
  // Advance by one native snap point. Swiping, focusing a card or scrolling
  // with the wheel stops autoplay until the traveller explicitly restarts it.
  useEffect(() => {
    const row = cityStrip.current;
    if (!row?.scrollBy || typeof IntersectionObserver === "undefined") return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!visible || document.hidden || motion.matches || carouselPaused) return;
      timer = window.setTimeout(() => {
        const first = row.children[0] as HTMLElement | undefined;
        const second = row.children[1] as HTMLElement | undefined;
        if (!first || !second || row.scrollLeft + row.clientWidth >= row.scrollWidth - 2) {
          setCarouselPaused(true);
          return;
        }
        row.scrollBy({ left: second.offsetLeft - first.offsetLeft, behavior: "smooth" });
        schedule();
      }, 6500);
    };
    const motionChange = () => { setMotionAllowed(!motion.matches); schedule(); };
    const observer = new IntersectionObserver(entries => {
      visible = entries.some(e => e.isIntersecting && e.intersectionRatio >= .7);
      schedule();
    }, { threshold: .7 });
    observer.observe(row);
    motionChange();
    motion.addEventListener?.("change", motionChange);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
      motion.removeEventListener?.("change", motionChange);
    };
  }, [carouselPaused, cityScope]);
  const cityVisibility = useRef<IntersectionObserver | null>(null);
  const bindCityStrip = useCallback((element: HTMLElement | null) => {
    if (cityStrip.current === element) return;
    rememberCityStrip(cityStrip.current, cityScope);
    if (cityStrip.current) cityStripLayouts.delete(cityStrip.current);
    cityVisibility.current?.disconnect();
    cityVisibility.current = null;
    cityStrip.current = element;
    if (!element) return;
    // Callback refs restore before paint; an anchor also survives width changes.
    restoreCityStrip(element, cityScope);
    if (typeof IntersectionObserver === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(entries => {
      if (cityStrip.current !== element) return;
      for (const entry of entries) if (entry.isIntersecting) {
        (entry.target as HTMLElement).dataset.homeCityVisible = "true";
        observer.unobserve(entry.target);
      }
    }, { root: element, threshold: 0.12 });
    cityVisibility.current = observer;
    element.querySelectorAll<HTMLElement>("[data-home-city-code]").forEach(card => {
      if (!card.dataset.homeCityVisible) observer.observe(card);
    });
  }, [cityScope]);
  const shortcuts = useHomeShortcuts(ownerId);
  const [editingShortcuts, setEditingShortcuts] = useState(false);
  const [query, setQuery] = useState(initialSearchQuery ?? "");
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  // The public catalog is local and cached. Typing never starts an AI or account request.
  const suggestions = useMemo(() => query.trim().length >= 2 ? searchApp(query, locale).slice(0, 6) : [], [query, locale]);
  const showSuggestions = searchFocused && query.trim().length >= 2;
  const [trip, setTrip] = useState<{ owner: string; value: CockpitTrip | null; rows: CockpitTrip[] } | null>(null);
  const [tripRequest, setTripRequest] = useState<{ owner: string; state: "ready" | "error" } | null>(null);
  const offline=online===false||(online===undefined&&typeof navigator!=="undefined"&&navigator.onLine===false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    const settled = () => { if (active && refreshToken) onRefreshSettled?.(refreshToken); };
    if(ownerId&&accessToken&&offline){
      const rows=readOfflineTrips(ownerId);
      void Promise.resolve().then(()=>{
        if(!active)return;
        setTrip(previous=>previous?.owner===ownerId?previous:{owner:ownerId,rows,value:nextHomeJourney(rows,localIsoDate(0))});
        setTripRequest({owner:ownerId,state:"ready"});
        settled();
      });
    }else if (ownerId && accessToken) void listCockpitTrips(ownerId, accessToken).then(items => {
      if (!active) return;
      cacheTripList(ownerId,items);
      const upcoming = nextHomeJourney(items, localIsoDate(0));
      setTrip({ owner: ownerId, value: upcoming, rows: items });
      setTripRequest({ owner: ownerId, state: "ready" });
    }).catch(error => {
      if (!active) return;
      if (error?.status===0 && error.code!=="aborted" || error?.status>=500 || error instanceof TypeError) {
        const rows=readOfflineTrips(ownerId);
        if(rows.length)setTrip(previous=>previous?.owner===ownerId?previous:{owner:ownerId,rows,value:nextHomeJourney(rows,localIsoDate(0))});
      }else if(error?.status===401||error?.status===403)setTrip(null);
      setTripRequest({owner:ownerId,state:"error"});
    }).finally(settled);
    else settled();
    return () => { active = false; };
  }, [ownerId, accessToken, refreshToken, retry, onRefreshSettled, offline]);
  useEffect(()=>{
    if(!ownerId||!accessToken||online!==undefined)return;
    const retryOnline=()=>setRetry(attempt=>attempt+1);
    window.addEventListener("online",retryOnline);
    return ()=>window.removeEventListener("online",retryOnline);
  },[ownerId,accessToken,online]);
  const nextTrip = trip && trip.owner === ownerId && user ? trip.value : null;
  const dayView = useTravelDay(cities,ownerId,accessToken,trip?.owner===ownerId && user ? trip?.rows : undefined,refreshToken,offline);
  const [closing,setClosing]=useState<{owner?:string|null;view:NonNullable<typeof dayView>}>();
  const homeHero = useRef<HTMLElement>(null);
  const returningFromTrip = useRef(false);
  const sameOwner = (user?.id||null)===(ownerId||null);
  // A successful save removes today's plan. Hold the reviewed card behind
  // the dialog until dismissal so Discover doesn't jump in underneath it.
  const review = sameOwner && closing?.owner===ownerId ? closing?.view : undefined;
  const today = sameOwner ? review ?? dayView : null;
  useLayoutEffect(() => {
    if (closing || !returningFromTrip.current) return;
    returningFromTrip.current = false;
    const hero = homeHero.current;
    if (!hero || hero.closest('[inert]')) return;
    // The opener went away with the finished trip. Give keyboard users a
    // real return point, including when the old card was scrolled down.
    window.scrollTo({top:0,behavior:"instant"});
    hero.closest("main")?.focus({preventScroll:true});
    if (window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) {
      hero.animate?.([{opacity:.72, transform:"translateY(6px)"},{opacity:1,transform:"none"}],
        {duration:210, easing:"cubic-bezier(.2,.75,.25,1)"});
    }
  }, [closing]);
  const saved = !today && !nextTrip && onOpenCity && savedCityCodes?.length
    ? cities.filter(city => savedCityCodes.includes(city.code) && !!(city.heroPhoto || city.photo)) : [];
  const featured = saved.length ? saved[Math.floor(Date.parse(localIsoDate(0)) / 86400000) % saved.length] : undefined;
  const closeTrip=(id:string)=>{
    if(ownerId)forgetOfflineTrip(ownerId,id);
    setTrip(snapshot=>{
      if(!snapshot||snapshot.owner!==ownerId)return snapshot;
      const rows=snapshot.rows.filter(item=>item.id!==id);
      return {...snapshot,rows,value:nextHomeJourney(rows,localIsoDate(0))};
    });
  };
  const loading = Boolean(ownerId && accessToken && tripRequest?.owner !== ownerId);
  const failed = Boolean(ownerId && tripRequest?.owner === ownerId && tripRequest.state === "error");
  const cached=!!(today?.trip && onOpenTravelPack && (offline||failed||today.cached));
  const step = nextTrip ? homeJourneyStep(nextTrip, localIsoDate(0)) : null;
  const openTrip = (section?: "today") => nextTrip && onOpenTrip ? onOpenTrip(nextTrip.id, section) : onNavigate("cockpit");
  const search = useCallback((value: string) => onSearchDestination ? onSearchDestination(value.trim()) : onNavigate("explore"),
    [onSearchDestination, onNavigate]);
  const selectSuggestion = (result: GlobalSearchResult) => {
    setSearchFocused(false); setActiveSuggestion(-1); setQuery(result.title);
    if (result.kind === "tool") {
      if (result.guide && onOpenGuide) onOpenGuide();
      else if (result.journeyTool && onOpenJourneyTool) onOpenJourneyTool(result.journeyTool);
      else if (result.tool && onOpenTool) onOpenTool(result.tool);
      else onNavigate(result.view);
    }
    else if (result.kind === "city") {
      if (result.destinationCode && onOpenCity) onOpenCity(result.destinationCode);
      else search(result.query);
    }
    else if (result.kind === "country") { if (onOpenCountry) onOpenCountry(result.countryCode); else search(result.title); }
  };
  const submitSearch = () => {
    if (showSuggestions && activeSuggestion >= 0 && suggestions[activeSuggestion]) { selectSuggestion(suggestions[activeSuggestion]); return; }
    setSearchFocused(false); setActiveSuggestion(-1);
    if (onOpenGlobalSearch) onOpenGlobalSearch(query.trim()); else search(query);
  };
  const tripTitle = nextTrip && ([nextTrip.destinationCity, nextTrip.destinationCountry].filter(Boolean).join(", ") || nextTrip.flightNumber || copy("Seyahatin", "Your trip"));
  const labelDate = (value: string) => formatAppDate(new Date(value + "T12:00:00"), dateLocale, { day: "numeric", month: "short" });
  const tools = appTools(locale);
  const features = shortcuts.views.flatMap(id => { const tool = tools.find(item => item.id === id); return tool ? [tool] : []; });
  const compactShortcutLabels: Record<string, string> = {
    route: copy("Rota", "Route", "Itinerar"), explore: copy("Ülkeler", "Explore", "Shtete"),
    passport: copy("Vize", "Visa", "Viza"), trips: copy("Planlar", "Plans", "Planet"),
    companion: copy("Araçlar", "Tools", "Mjete"), costs: copy("Bütçe", "Budget", "Buxheti"),
  };
  // The shell refreshes these callbacks when unrelated overlays open. Use
  // only the latest committed actions without changing every tile's props.
  const cityActions = useRef({ onOpenCity, onToggleCitySaved, search });
  useLayoutEffect(() => {
    cityActions.current = { onOpenCity, onToggleCitySaved, search };
  }, [onOpenCity, onToggleCitySaved, search]);
  const openFromStrip = useCallback((city: CityDestination) => {
    rememberCityStrip(cityStrip.current, cityScope);
    const actions = cityActions.current;
    if (actions.onOpenCity) actions.onOpenCity(city.code);
    else actions.search(city.name);
  }, [cityScope]);
  const toggleFromStrip = useCallback((code: string) => cityActions.current.onToggleCitySaved?.(code), []);
  const canSave = Boolean(onToggleCitySaved);
  const [mapError, setMapError] = useState(false);
  const openWebsite = useCallback(async (url: string) => {
    setCarouselPaused(true);
    setMapError(false);
    try {
      const { openExternal } = await import("../lib/native");
      if (!(await openExternal(url))) setMapError(true);
    } catch { setMapError(true); }
  }, []);
  const cityTiles = useMemo(() => {
    if (cityView === 'world') {
      const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
      const unit = cityLabel('mn', 'M', 'mln', 'mil.');
      const open = cityLabel('Haritada gör', 'See on map', 'Shih në hartë', 'Vezi pe hartă');
      return globalCities.map((city, index) => <article key={city.code} className="rh-city-tile rh-world-tile" data-home-city-code={city.code}>
        <button type="button" className={`rh-city-card rh-city-card-v2 rh-city-${city.code.toLowerCase()}`}
          aria-label={`${city.rank}. ${city.name} · ${number.format(city.millions)} ${unit} · ${open}`}
          onClick={() => void openWebsite('https://maps.apple.com/?q=' + encodeURIComponent(city.name + ', ' + city.country))}>
          <img {...cityImageSizes(city, "portrait")} src={city.photo} alt="" loading={index < 4 ? 'eager' : 'lazy'} decoding="async" width={400} height={600}/>
          <span className="rh-world-rank">{city.rank}</span>
          <span className="rh-city-caption rh-city-caption-v2"><span className="rh-city-name-line"><strong>{city.name}</strong></span>
            <small>{number.format(city.millions)} {unit} <Icon name="external" size={12}/></small>
          </span>
        </button>
      </article>);
    }
    const removeLabel = locale === "ro" ? "Elimină din salvate" : copy("Kaydedilenlerden çıkar", "Remove from saved", "Hiqe nga të ruajturat");
    const saveLabel = locale === "ro" ? "Salvează orașul" : copy("Şehri kaydet", "Save city", "Ruaj qytetin");
    return stripCities.map((city, index) => {
      const saved = savedCityCodes?.includes(city.code) ?? false;
      return <HomeCityTile key={city.code} city={city} eager={index < 4} compactAt={locale === "en" ? 6 : 7}
        saved={saved} saveLabel={saved ? removeLabel : saveLabel} onPrepare={onPrepareCity}
        onOpen={openFromStrip} onToggle={canSave ? toggleFromStrip : undefined}/>;
    });
  }, [stripCities, copy, locale, openFromStrip, onPrepareCity, canSave, toggleFromStrip, savedCityCodes, cityView, globalCities, openWebsite, cityLabel]);
  const pauseCarousel = () => setCarouselPaused(true);
  const chooseCityView = (next: typeof cityView) => {
    if (next === cityView) return;
    lastCityView = { owner: ownerId || null, view: next };
    setCityView(next);
    setMapError(false);
    setCarouselPaused(true);
  };

  return <div className="screen home-screen reference-home">
    {review&&<TripFinishSheet key={review.finalStart} owner={ownerId} token={accessToken} view={review} offline={offline}
      onTripClosed={closeTrip} onClose={finished=>{returningFromTrip.current=finished;setClosing(undefined);}}/>}
    <section ref={homeHero} className={today ? "td-home" : featured ? "rh-hero rh-picked" : "rh-hero"} aria-labelledby="rh-title">
      {today ? <TravelDay view={today} user={user} owner={ownerId} cached={cached} onOpenDay={cached ? intent=>onOpenTravelPack?.(intent) : onOpenDay} onFinish={()=>setClosing({owner:ownerId,view:today})}
        onTrip={id=>cached?onOpenTravelPack?.({tripId:id,journeyId:today.plan?.id,day:today.day||undefined}):onOpenTrip?onOpenTrip(id,today.upcoming!==undefined||today.departure||id!==today.trip?.id?undefined:"today"):onNavigate("cockpit")}
        onPack={onOpenTravelPack ? ()=>onOpenTravelPack({journeyId:today.plan?.id,tripId:today.trip?.id,day:today.day||undefined}) : undefined}
        onPlans={()=>onNavigate("trips")} refresh={refreshToken}/> : <>
      <img className="rh-hero-photo" src={featured?.heroPhoto || featured?.photo || daylight} alt="" fetchPriority="high" width={1536} height={1024}/>
      {featured ? <div className="rh-hero-copy">
        <h1 id="rh-title">{locale==="ro"?"Din favoritele tale":copy("Favorilerinden","From your favorites","Nga të preferuarat")}<span>{featured.name}</span></h1>
        <button type="button" className="rh-saved-link" onPointerDown={onPrepareCity} onFocus={onPrepareCity} onClick={()=>onOpenCity?.(featured.code)}>
          {locale==="ro"?"Descoperă orașul":copy("Şehri keşfet","Explore the city","Zbulo qytetin")}<Arrow/>
        </button>
      </div> : <div className="rh-hero-copy"><h1 id="rh-title">{copy("Sıradaki hikâyen", "Your next story", "Historia jote e radhës")}<span>{copy("nerede?", "starts where?", "ku fillon?")}</span></h1><p className="rh-hero-subtitle">{copy("Hayal et, planla, keşfet.", "Dream, plan, explore.", "Ëndërro, planifiko, zbulo.")}</p></div>}
      </>}
      <div className="rh-search-shell" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setSearchFocused(false); setActiveSuggestion(-1); } }}>
        <form className="rh-search" role="search" onSubmit={event => { event.preventDefault(); submitSearch(); }}>
          <Icon name="search" size={28}/><label className="sr-only" htmlFor="home-destination-search">{copy("Ülke, şehir, araç, kayıtlı rota veya seyahat ara", "Search countries, cities, tools, saved routes or trips", "Kërko shtete, qytete, mjete, itinerare ose udhëtime të ruajtura")}</label>
          <input id="home-destination-search" data-guide="home-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded={showSuggestions} aria-controls={showSuggestions ? "home-search-options" : undefined} aria-activedescendant={showSuggestions && activeSuggestion >= 0 && suggestions[activeSuggestion] ? `home-search-option-${activeSuggestion}` : undefined} maxLength={120} enterKeyHint="search" autoComplete="off" placeholder={copy("Şehir, ülke veya araç ara", "Search cities, countries or tools", "Kërko qytet, shtet ose mjet")} value={query} onFocus={() => setSearchFocused(true)} onChange={event => { setQuery(event.target.value); setSearchFocused(true); setActiveSuggestion(-1); }} onKeyDown={event => {
            if (event.key === "Escape") { event.preventDefault(); setSearchFocused(false); setActiveSuggestion(-1); }
            else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && suggestions.length) { event.preventDefault(); setSearchFocused(true); setActiveSuggestion(index => event.key === "ArrowDown" ? (index + 1) % suggestions.length : (index <= 0 ? suggestions.length - 1 : index - 1)); }
          }}/>
          <button type="submit" aria-haspopup={onOpenGlobalSearch ? "dialog" : undefined} aria-label={onOpenGlobalSearch ? copy("Uygulamada ara", "Search the app", "Kërko në aplikacion") : copy("Destinasyon ara", "Search destinations", "Kërko destinacione")}><Icon name="search" size={28}/></button>
        </form>
        {showSuggestions && <div className="rh-search-suggestions">
          <ul id="home-search-options" role="listbox" aria-label={copy("Arama önerileri", "Search suggestions", "Sugjerime kërkimi")}>
            {suggestions.map((result, index) => <li key={result.id} id={`home-search-option-${index}`} role="option" aria-selected={activeSuggestion === index} onMouseDown={event => event.preventDefault()} onClick={() => selectSuggestion(result)}>
              <span className="rh-suggestion-art" aria-hidden="true">{result.kind === "city" && result.photo ? <img src={result.photo} alt="" width={38} height={38}/> : <TravelToolArtwork kind={result.kind === "tool" ? result.icon : "globe"} size={36}/>}</span><span><strong>{result.title}</strong><small>{result.subtitle}</small></span><Icon name="chevron" size={18}/>
            </li>)}
          </ul>
          {!suggestions.length && <p role="status">{copy("Bu yazıyla eşleşen öneri yok. Bir şehir veya araç adı dene.", "No matching suggestion. Try a city or tool name.", "Nuk ka sugjerim. Provo emrin e një qyteti ose mjeti.")}</p>}
          {onOpenGlobalSearch && <button type="button" className="rh-search-all" onClick={() => { setSearchFocused(false); onOpenGlobalSearch(query.trim()); }}>{copy("Tüm sonuçları ve kayıtlarımı ara", "Search all results and my saved items", "Kërko të gjitha rezultatet dhe ruajtjet e mia")}<Arrow/></button>}
        </div>}
      </div>
    </section>
    <div className="rh-content">
      <section className="rh-city-discovery" aria-labelledby="rh-city-title">
        <div className="rh-city-section-bar">
          <div className="rh-city-heading"><HeadingArtwork kind="city"/><h2 id="rh-city-title">{cityView === 'world'
            ? cityLabel('Dünyanın en çok ziyaret edilen şehirleri', 'Most visited cities worldwide', 'Qytetet më të vizituara në botë', 'Cele mai vizitate orașe din lume')
            : copy("Bir şehirle başla", "Start with a city", "Fillo me një qytet")}</h2></div>
          <button type="button" className="rh-city-view-all" onPointerDown={onPrepareCatalogue} onFocus={onPrepareCatalogue} aria-label={countryCatalogLabels[locale].action} onClick={() => { rememberCityStrip(cityStrip.current, cityScope); if (onOpenAllCities) onOpenAllCities(); else onNavigate("explore"); }}>{countryCatalogLabels[locale].label}<Arrow/></button>
        </div>
        <div className="rh-city-sort" role="group" aria-labelledby="rh-city-title">
          <button type="button" aria-pressed={cityView === 'world'} onClick={() => chooseCityView("world")}>
            {cityLabel("İlk 10", "Top 10", "Top 10", "Top 10")}
          </button>
          <button type="button" aria-pressed={cityView === 'all'} onClick={() => chooseCityView("all")}>
            {locale === "ro" ? "Toate" : copy("Tümü", "All", "Të gjitha")}
          </button>
          <button type="button" aria-pressed={popularOnly} onClick={() => chooseCityView("europe")}>
            {locale === "ro" ? "Europa" : copy("Avrupa", "Europe", "Evropë")}
          </button>
          {motionAllowed && <button type="button" className="rh-city-pause"
            aria-label={carouselPaused ? cityLabel("Kaydırmayı sürdür", "Resume scrolling", "Vazhdo lëvizjen", "Reia derularea")
              : cityLabel("Kaydırmayı duraklat", "Pause scrolling", "Ndalo lëvizjen", "Oprește derularea")}
            onClick={() => {
              const row = cityStrip.current;
              if (carouselPaused && row && row.scrollLeft + row.clientWidth >= row.scrollWidth - 2) row.scrollLeft = 0;
              setCarouselPaused(!carouselPaused);
            }}>
            <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
              <path d={carouselPaused ? 'M4 1L15 8L4 15Z' : 'M3 2H7V14H3ZM9 2H13V14H9Z'}/>
            </svg>
          </button>}
        </div>
        {popularOnly && <p className="rh-city-source" role="status">{locale === "ro" ? "După numărul de înnoptări în Europa" : copy("Avrupa’da geceleme sayısına göre", "Europe by overnight stays", "Sipas netqëndrimeve në Evropë")} · Eurostat 2025</p>}
        {cityView === 'world' && <p className="rh-city-source" role="status">
          <span>{cityLabel("Uluslararası varışlar", "International arrivals", "Mbërritje ndërkombëtare", "Sosiri internaționale")}</span>
          <button type="button" onClick={() => void openWebsite("https://www.statista.com/chart/35880/top-cities-for-international-visitors-in-2025/")}>Euromonitor 2025 <Icon name="external" size={12}/></button>
        </p>}
        {mapError && <p className="rh-city-source" role="alert">{cityLabel('Bağlantı açılamadı. Tekrar dene.', 'Could not open the link. Try again.', 'Lidhja nuk u hap. Provo përsëri.', 'Linkul nu s-a deschis. Încearcă din nou.')}</p>}
        <nav key={cityScope} className="rh-city-chips" ref={bindCityStrip} onScroll={event => rememberCityStrip(event.currentTarget, cityScope)}
          onPointerDown={pauseCarousel} onWheel={pauseCarousel} onFocus={pauseCarousel} onKeyDown={pauseCarousel}
          aria-label={copy("Hızlı keşfet", "Quick discoveries", "Zbulime të shpejta")}>{cityTiles}</nav>
        {cityView === 'world' && <CityPhotoCredits destinations={globalCities} compact/>}
      </section>
      <div className="rh-shortcuts-heading"><div className="rh-shortcuts-title"><HeadingArtwork kind="shortcuts"/><h2>{copy("Kısayollarım", "My shortcuts", "Shkurtoret e mia")}</h2></div><button type="button" aria-haspopup="dialog" onClick={() => setEditingShortcuts(true)}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 15l-1 6Z"/></svg>{copy("Düzenle", "Edit", "Ndrysho")}</button></div>
      <nav className="rh-features" style={{ "--shortcut-count": features.length } as CSSProperties} aria-label={copy("Seyahatini planla", "Plan your journey", "Planifiko udhëtimin")}>{features.map(feature => <button key={feature.id} data-guide={feature.id === "route" ? "home-route" : undefined} type="button" aria-label={`${feature.label} — ${feature.text}`} onClick={() => feature.tool && onOpenTool ? onOpenTool(feature.tool) : onNavigate(feature.view)}><TravelToolArtwork kind={feature.icon} size={68}/><strong><span className="rh-shortcut-full">{feature.label}</span><span className="rh-shortcut-compact">{compactShortcutLabels[feature.id] || feature.label}</span></strong><small>{feature.text}</small></button>)}</nav>
      <button type="button" data-guide="home-events" className="rh-event-radar" onClick={() => onNavigate("events")}><span className="rh-event-copy"><Icon name="calendar" size={27}/><strong>{copy("Etkinlik Radarı", "Event Radar", "Radar aktivitetesh")}</strong><small>{copy("Gideceğin şehirde neler var?", "What's on in your next city?", "Çfarë ka në qytetin ku po shkon?")}</small><span>{copy("Etkinlikleri keşfet", "Explore events", "Eksploro aktivitetet")}<Arrow/></span></span><img className="rh-event-photo" src={festival} alt="" width={900} height={600} loading="lazy" decoding="async"/></button>
      {nextTrip && nextTrip.id !== today?.trip?.id && step && <section className="rh-personal-banner rh-has-trip" aria-labelledby="rh-personal-title" aria-busy={loading}><img src={coastal} alt="" width={1600} height={533} loading="lazy"/><div className="rh-personal-copy"><p className="rh-eyebrow">{copy("SIRADAKİ SEYAHATİN", "YOUR NEXT TRIP", "UDHËTIMI YT I RADHËS")}</p><h2 id="rh-personal-title">{tripTitle}</h2>
        <p>{labelDate(nextTrip.startDate)} – {labelDate(nextTrip.endDate)}{step.stage === "preparing" && step.total > 0 ? ` · ${step.completed}/${step.total} ${copy("hazırlık tamam", "tasks ready")}` : ""}</p><button type="button" className="rh-yellow-button" onClick={() => openTrip(step.stage === "travelling" ? "today" : undefined)}>{step.stage === "travelling" ? copy("Bugünün Programı", "Today's Itinerary", "Programi i sotëm") : step.stage === "wrap-up" ? copy("Seyahati Tamamla", "Finish Trip") : copy("Seyahatimi Aç", "Open My Trip")}<Arrow/></button>
      </div><p className="rh-banner-handwritten" aria-hidden="true">{copy("İyi yolculuklar", "Happy travels")}<br/><span>{copy("her zaman…", "always…")}</span></p></section>}
      {loading && <p className="rh-trip-feedback" role="status">{copy("Seyahatin hazırlanıyor…", "Getting your trip ready…")}</p>}
      {failed && !offline && <div className="rh-trip-feedback" role="status"><span>{copy(nextTrip ? "Seyahat bilgileri yenilenemedi." : "Kayıtlı seyahatin şu an yüklenemedi.", "Your trip details couldn't be refreshed.")}</span><button type="button" onClick={() => { setTripRequest(null); setRetry(value => value + 1); }}>{copy("Yeniden dene", "Try again")}</button></div>}
      <section className="rh-community"><div className="rh-community-avatars" aria-hidden="true">{[0, 1, 2].map(index => <span key={index}><img src={communityTravelers} alt="" loading="lazy" style={{ objectPosition: `${index * 50}% center` }}/></span>)}</div><div><h2>{copy("Gezgin Topluluğu", "Traveller Community")}</h2><p>{copy("Deneyimlerini paylaş, ilham al,", "Share experiences, find inspiration,")}<br/>{copy("yeni arkadaşlar edin.", "make new friends.")}</p></div><button type="button" onClick={() => onOpenCommunity()}>{copy("Topluluğa Katıl", "Join the Community")}<Arrow/></button></section>
      <CityPhotoCredits destinations={cities} compact/>
    </div>
    {editingShortcuts && <HomeShortcutPicker key={ownerId ? `user-${ownerId}` : "guest"} views={shortcuts.views} onSave={shortcuts.save} onClose={() => setEditingShortcuts(false)}/>}
  </div>;
}
