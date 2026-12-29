import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { TravelToolArtwork } from "../components/TravelToolArtwork";
import { PageHero } from "../components/PageHero";
import { CountryFlag } from "../components/CountryFlag";
import { CountryPicker } from "../components/CountryPicker";
import { DestinationSearchFallback } from "../components/DestinationSearchFallback";
import { DestinationPhoto } from "../components/DestinationPhoto";
import { alpha2FromAlpha3 } from "../data/countryIso";
import { Sheet } from "../components/Sheet";
import { DISCOVERY_DESTINATIONS, dailyDiscovery, localizedDiscovery, type DiscoveryDestination } from "../data/discovery";
import { flushFavorites } from "../lib/favoriteSync";
import { randomRoute, routeByDestinationCode } from "../data/routes";
import { homeSearchDestinations } from "../data/homeDestinations";
import { reconcileProfileCountries } from "../lib/profileCountries";
import { favoriteVersion, pendingProfileWrites } from "../lib/profileSync";
import { onAccountResume } from "../lib/accountResume";
import { destinationCountryMatches } from "../lib/destinationSearch";
import { normalizeSearchText } from "../lib/searchText";
import {
  addRecentDestination,
  getFavoriteDestinations,
  getPendingGuestDataSync,
  setFavoriteDestinations,
  toggleFavoriteDestination,
} from "../lib/storage";
import { getSupabaseDataErrorMessage, getUserProfile } from "../lib/supabaseData";
import { useI18n } from "../lib/i18n";
import type { RouteSuggestion, ViewId } from "../types";

import { usePassportPreference } from "../hooks/usePassportPreference";
import { hasPassportPreference, preferredEntry } from "../lib/passportPreference";
import { PASSPORTS } from "../../../lib/country-intelligence/passports";
import passportIndex from "../data/passport-index.json";
import { plannerPassportLabel } from "../../../lib/planner-passport";
import { appRegionName } from "../lib/localeFormatting";
import { useActiveTripContext } from "../lib/activeTripContext";
import type { JourneyArea } from "../lib/mapJourneyClient";
import "./explore-reference.css";
import "../components/feature-entry-artwork.css";

const categories = ["Tümü", "Vizesiz", "Şehir", "Deniz", "Uzak rota"] as const;
const searchLanguages = ["tr", "en", "sq", "ro"] as const;

// A country with a ready itinerary should keep its guide. Only use exact
// country aliases here, never infer a country from part of a city name.
function exactCountry(search: string, locale: (typeof searchLanguages)[number]) {
  for (const country of destinationCountryMatches(search, locale)) {
    const names = searchLanguages.map(language => normalizeSearchText(appRegionName(country.alpha2, language, country.name)));
    if (names.includes(search) || country.alpha2.toLowerCase() === search || country.alpha3.toLowerCase() === search) {
      return { ...country, names };
    }
  }
}

export function ExploreScreen({ initialDestinationCode, initialSearchQuery = "", searchRequestId = 0, ownerId, accessToken, online = true, onNavigate, onSurprise, onBuildRoute, onNotice, onPlanPlace, onOpenCountryGuide, onOpenCountryEvents, savedRouteIds = [], onToggleSaved, onOpenSavedRoute }: {
  initialDestinationCode?: string;
  initialSearchQuery?: string;
  searchRequestId?: number;
  ownerId?: string | null;
  accessToken: string;
  online?: boolean;
  onNavigate: (view: ViewId) => void;
  onSurprise: (route: RouteSuggestion) => void;
  onBuildRoute: (route: RouteSuggestion) => void;
  onNotice: (message: string) => void;
  onPlanPlace?: (name: string, area?: JourneyArea) => void;
  onOpenCountryGuide?: (alpha3: string) => void;
  onOpenCountryEvents?: (alpha2: string, city?: string) => void;
  savedRouteIds?: string[];
  onToggleSaved?: (route: RouteSuggestion, passport?: { passportCountry?: string; passportType?: string }) => void;
  onOpenSavedRoute?: (destinationCode: string) => void;
}) {
  const { copy, locale } = useI18n();
  const preference = usePassportPreference(ownerId);
  const passportSelected = hasPassportPreference(preference);
  const [passportEditorOpen, setPassportEditorOpen] = useState(false);
  const [passportDraft, setPassportDraft] = useState({ country: preference.country, type: preference.type });
  const [passportError, setPassportError] = useState(false);
  const passportOptions = useMemo(() => {
    if (!passportEditorOpen) return [];
    return Object.keys(PASSPORTS)
      .map(code => ({ code, name: appRegionName(code, locale) }))
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [passportEditorOpen, locale]);
  const activeTrip = useActiveTripContext(ownerId);
  const travelDate = activeTrip?.startDate;
  const entryFor = (destination: DiscoveryDestination) => preferredEntry(preference, alpha2FromAlpha3(destination.alpha3), locale, travelDate);
  const withEntry = (destination: DiscoveryDestination) => ({ ...localizedDiscovery(destination, locale), entry: passportSelected ? entryFor(destination).label : copy('Pasaport seçilmedi', 'Passport not selected', 'Pasaporta nuk është zgjedhur') });
  const [category, setCategory] = useState<(typeof categories)[number]>("Tümü");
  const [query, setQuery] = useState(initialSearchQuery);
  const searchInput = useRef<HTMLInputElement>(null);
  const [favorites, setFavorites] = useState(() => getFavoriteDestinations(ownerId));
  const [favoritesRetry, setFavoritesRetry] = useState(0);
  const [remoteWishlist, setRemoteWishlist] = useState<string[]>();
  const [favoriteBusy, setFavoriteBusy] = useState("");
  const favoriteWrite = useRef<Promise<unknown> | null>(null);
  const [selectedDestinationValue, setSelectedDestination] = useState<DiscoveryDestination | null>(() => { const item = DISCOVERY_DESTINATIONS.find(item => item.code === initialDestinationCode || item.alpha3 === initialDestinationCode); return item ? localizedDiscovery(item, locale) : null; });
  const [viewedCountry, setViewedCountry] = useState("");
  const selectedDestination = selectedDestinationValue ? withEntry(selectedDestinationValue) : null;
  const featured = withEntry(dailyDiscovery());
  const handledDestinationCode = useRef(initialDestinationCode);
  const handledSearch = useRef({ query: initialSearchQuery, requestId: searchRequestId });

  useEffect(() => {
    // Activity reconnects effects on return; only a new Home request replaces
    // a query the user has edited while exploring.
    if (handledSearch.current.query === initialSearchQuery && handledSearch.current.requestId === searchRequestId) return;
    handledSearch.current = { query: initialSearchQuery, requestId: searchRequestId };
    setQuery(initialSearchQuery);
    setCategory("Tümü");
    if (searchRequestId) setSelectedDestination(null);
  }, [initialSearchQuery, searchRequestId]);

  useEffect(() => {
    if (!initialDestinationCode) {
      handledDestinationCode.current = "";
      return;
    }
    if (handledDestinationCode.current === initialDestinationCode) return;
    handledDestinationCode.current = initialDestinationCode;
    const item = DISCOVERY_DESTINATIONS.find(destination => destination.code === initialDestinationCode || destination.alpha3 === initialDestinationCode);
    if (item) setSelectedDestination(localizedDiscovery(item, locale));
  }, [initialDestinationCode, locale]);

  useEffect(() => {
    const refreshFavorites = () => setFavorites(getFavoriteDestinations(ownerId));
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refreshFavorites();
    };

    refreshFavorites();
    window.addEventListener("l2t:storage-change", refreshFavorites);
    window.addEventListener("storage", refreshFavorites);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.removeEventListener("l2t:storage-change", refreshFavorites);
      window.removeEventListener("storage", refreshFavorites);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [ownerId]);

  useEffect(() => {
    let active = true;
    setFavorites(getFavoriteDestinations(ownerId));
    setRemoteWishlist(undefined);
    if (!ownerId || !accessToken || !online) return () => { active = false; };
    const refresh = async () => {
      // Token refresh and Activity return may reconnect while a save is pending.
      const pending = pendingProfileWrites(ownerId);
      if (pending) await pending;
      if (!active) return;
      const version = favoriteVersion(ownerId);
      const profile = await getUserProfile(ownerId, accessToken);
      if (!active) return;
      if (!profile) throw new Error("profile missing");
      if (version !== favoriteVersion(ownerId)) return;
      const merged = reconcileProfileCountries(profile.wishlistCountries, getFavoriteDestinations(ownerId), Boolean(getPendingGuestDataSync(ownerId)?.profile));
      setFavoriteDestinations(merged, ownerId);
      setFavorites(getFavoriteDestinations(ownerId));
      setRemoteWishlist(profile.wishlistCountries);
    };
    void refresh().catch((error) => {
      if (active) onNotice(getSupabaseDataErrorMessage(error, copy("Favoriler web hesabından alınamadı.", "Favourites could not be loaded from your web account.")));
    });
    return () => { active = false; };
  }, [accessToken, copy, onNotice, ownerId, favoritesRetry, online]);

  useEffect(() => onAccountResume(() => {
    if (ownerId && accessToken && !favoriteBusy) setFavoritesRetry(value => value + 1);
  }), [ownerId, accessToken, favoriteBusy]);

  const search = normalizeSearchText(query);
  const searching = Boolean(search);
  const searchedCountry = useMemo(() => exactCountry(search, locale), [search, locale]);
  const destinations = useMemo(() => DISCOVERY_DESTINATIONS.filter((destination) => {
    if (search) {
      if (searchedCountry) return destination.alpha3 === searchedCountry.alpha3;
      const names = searchLanguages.flatMap(language => {
        const local = localizedDiscovery(destination, language);
        return [local.name, local.country];
      });
      if (destination.code === "TIA") names.push("Tiranë");
      return normalizeSearchText([...names, destination.code, destination.alpha3].join(" ")).includes(search);
    }
    if (category === "Tümü") return true;
    if (category === "Vizesiz") return preferredEntry(preference, alpha2FromAlpha3(destination.alpha3), locale, travelDate).visaFree;
    return destination.tag.toLocaleLowerCase("tr-TR").includes(category.toLocaleLowerCase("tr-TR"));
  }).map((destination) => ({ ...localizedDiscovery(destination, locale), entry: passportSelected ? preferredEntry(preference, alpha2FromAlpha3(destination.alpha3), locale, travelDate).label : copy('Pasaport seçilmedi', 'Passport not selected', 'Pasaporta nuk është zgjedhur') })), [category, copy, locale, passportSelected, preference.country, preference.type, search, searchedCountry, travelDate]);
  // Build the localized route catalogue once per search session rather than
  // reconstructing its daily plans on each keystroke.
  const routeIndex = useMemo(() => {
    if (!searching) return [];
    const catalogues = searchLanguages.map(language => {
      const routes = homeSearchDestinations(language);
      for (const code of ["FCO", "DXB", "BKK"]) {
        if (routes.some(route => route.destinationCode === code)) continue;
        const route = routeByDestinationCode(code, language);
        if (route) routes.push(route);
      }
      return new Map(routes.map(route => [route.destinationCode, route]));
    });
    const codes = new Set(DISCOVERY_DESTINATIONS.map(item => item.code));
    return [...catalogues[searchLanguages.indexOf(locale)]].flatMap(([code, route]) => {
      if (!code || codes.has(code)) return [];
      const variants = catalogues.flatMap(catalogue => catalogue.get(code) || []);
      const terms = normalizeSearchText([...variants.flatMap(item => [item.name, item.country, item.cityOrRegion]), code].join(" "));
      return [{ route, terms, countries: variants.map(item => normalizeSearchText(item.country)) }];
    });
  }, [locale, searching]);
  // Match the country first so TR cannot accidentally match airport code JTR.
  const searchRoutes = routeIndex.filter(item => searchedCountry
    ? item.countries.some(name => searchedCountry.names.includes(name))
    : item.terms.includes(search)).map(item => item.route);
  const routeCount = destinations.length + searchRoutes.length;
  // Some editorial names differ from the system locale (e.g. Shqipëria
  // versus Shqipëri). Resolve those labels via the same catalogue record.
  const guideCountry = useMemo(() => {
    if (!search || !routeCount) return;
    if (searchedCountry) return searchedCountry;
    const destination = DISCOVERY_DESTINATIONS.find(item => searchLanguages.some(language =>
      normalizeSearchText(localizedDiscovery(item, language).country) === search));
    if (destination) {
      const alpha2 = alpha2FromAlpha3(destination.alpha3);
      return { alpha2, alpha3: destination.alpha3, name: appRegionName(alpha2, locale, destination.country) };
    }
    const variants = routeIndex.find(item => item.countries.includes(search))?.countries;
    return variants?.map(name => exactCountry(name, locale)).find(Boolean);
  }, [search, routeCount, searchedCountry, locale, routeIndex]);
  const discoveryState = !search ? "idle" : destinations.length ? "ready" : searchRoutes.length ? "route-only" : "empty";
  const passportLabel = plannerPassportLabel({ passportCountry: preference.country, passportType: preference.type }, locale,
    preference.country ? appRegionName(preference.country, locale) : undefined);

  const surprise = () => {
    const route = randomRoute(locale);
    onSurprise(route);
    onNotice(copy(`${route.name} senin için seçildi.`, `${route.name} was picked for you.`, `${route.name} u zgjodh për ty.`));
  };

  const toggleFavorite = async (destination: DiscoveryDestination) => {
    if (favoriteWrite.current || favoriteBusy) return;
    const saved = !favorites.some(item => item.alpha3 === destination.alpha3);
    try {
      setFavorites(toggleFavoriteDestination({ alpha3: destination.alpha3, name: destination.country }, ownerId, saved));
    } catch {
      onNotice(locale === "ro" ? "Nu am putut salva modificarea. Verifică spațiul disponibil și încearcă din nou." : copy("Favori kaydedilemedi. Cihaz alanını kontrol edip tekrar dene.", "Could not save your favourite. Check device storage and retry.", "Nuk u ruajt. Kontrollo hapësirën e pajisjes dhe provo përsëri."));
      return;
    }
    const localMessage = saved ? copy(`${destination.country} favorilerine eklendi.`, `${destination.country} added to favourites.`, `${destination.country} u shtua te të preferuarat.`) : copy(`${destination.country} favorilerden çıkarıldı.`, `${destination.country} removed from favourites.`, `${destination.country} u hoq nga të preferuarat.`);
    const queued = locale === "ro" ? "Salvat pe dispozitiv. Se va sincroniza la reconectare." : copy("Cihazda kayıtlı. Bağlantı gelince eşitlenecek.", "Saved on this device. Will sync when connected.", "U ruajt në pajisje. Do të sinkronizohet kur të lidhesh.");
    if (!ownerId || !accessToken || !online) {
      onNotice(ownerId ? queued : localMessage);
      return;
    }
    setFavoriteBusy(destination.alpha3);
    try {
      const pending = flushFavorites(ownerId, accessToken, remoteWishlist);
      favoriteWrite.current = pending;
      const result = await pending;
      setRemoteWishlist(typeof result === "object" ? result.saved : undefined);
      setFavorites(getFavoriteDestinations(ownerId));
      if (result === "rejected") onNotice(copy("Favori kaydedilemedi; değişiklik geri alındı.", "The favourite could not be saved; the change was reverted."));
      else onNotice(result === "pending" ? queued : localMessage);
    } finally {
      favoriteWrite.current = null;
      setFavoriteBusy("");
    }
  };

  const openDetails = (destination: DiscoveryDestination) => {
    addRecentDestination({ alpha3: destination.alpha3, name: destination.country }, ownerId);
    setViewedCountry(destination.alpha3);
    setSelectedDestination(destination);
    setPassportEditorOpen(false);
    setPassportError(false);
  };

  const catalogRouteFor = (destination: DiscoveryDestination) => routeByDestinationCode(destination.code, locale) || homeSearchDestinations(locale).find(route => route.destinationCode === destination.code);
  const saveCatalogRoute = (route: RouteSuggestion) => onToggleSaved?.(route, { passportCountry: preference.country, passportType: preference.type });
  const withRouteEntry = (route: RouteSuggestion, destination: DiscoveryDestination): RouteSuggestion => ({ ...route, visaStatus: entryFor(destination).label, visaNote: !passportSelected ? copy("Pasaport seçilmedi; seyahatten önce giriş koşullarını doğrula.", "Passport not selected; verify entry conditions before travelling.", "Pasaporta nuk është zgjedhur; verifiko kushtet e hyrjes përpara udhëtimit.") : copy(`Seçili pasaport: ${preference.country} (${preference.type}). Keşif verisi: ${passportIndex.asOf}; güncel koşulları resmî kaynaktan doğrula.`, `Selected passport: ${preference.country} (${preference.type}). Discovery data: ${passportIndex.asOf}; verify current official entry rules.`, `Pasaporta e zgjedhur: ${preference.country} (${preference.type}). Të dhënat e zbulimit: ${passportIndex.asOf}; verifiko kushtet aktuale të hyrjes në burimet zyrtare.`), visaVerifiedAt: null, visaSourceUrl: undefined, verifiedEntryStatus: undefined });
  const openPassportEditor = () => { setPassportDraft({ country: preference.country, type: preference.type }); setPassportError(false); setPassportEditorOpen(true); };

  const buildRoute = (destination: DiscoveryDestination) => {
    const route = routeByDestinationCode(destination.code, locale) || {
      name: destination.name,
      country: destination.country,
      cityOrRegion: destination.name,
      destinationCode: destination.code,
      why: destination.description,
      visaStatus: destination.entry,
      estimatedBudget: destination.budget,
      idealDuration: copy("4–6 gün", "4–6 days"),
      bestFor: destination.tag,
      difficulty: copy("Orta", "Moderate"),
      firstTimeFriendly: true,
      transportEase: copy("Planlamaya göre değişir", "Depends on your plan"),
      safetyNote: copy("Güncel yerel koşulları ve resmî seyahat duyurularını yola çıkmadan önce kontrol et.", "Check current local conditions and official travel notices before departure."),
      scores: { budget: 8, visaEase: destination.entry === "Vizesiz" || destination.entry === "Kimlikle" ? 10 : 7, firstTime: 8, transport: 7, overall: 84 },
      dailyPlan: destination.highlights.map((highlight, index) => copy(`${index + 1}. Gün: ${highlight}.`, `Day ${index + 1}: ${highlight}.`, `Dita ${index + 1}: ${highlight}.`)),
      warnings: [copy("Giriş koşullarını ve rezervasyonlarını seyahatten önce resmî kaynaklardan doğrula.", "Verify entry requirements and bookings with official sources before travel.")],
    };
    setSelectedDestination(null);
    onBuildRoute(withRouteEntry(route, destination));
  };

  const discoveryActions = <section className="explore-actions" aria-label={copy("Keşif araçları", "Discovery tools", "Mjetet e zbulimit")}>
      {!search && <>
      <button onClick={() => onNavigate("passport")}><span className="explore-feature-artwork"><TravelToolArtwork kind="passport" size={64} /></span><strong>{copy("Pasaport Gücü", "Passport Power")}</strong><small>{copy("Giriş durumları", "Entry rules")}</small></button>
      <button onClick={surprise}><span className="explore-feature-artwork"><TravelToolArtwork kind="explore" size={64} /></span><strong>{copy("Beni Şaşırt", "Surprise Me")}</strong><small>{copy("Akıllı rota", "Smart route")}</small></button>
      <button onClick={() => onNavigate("events")}><span className="explore-feature-artwork"><TravelToolArtwork kind="events" size={64} /></span><strong>{copy("Etkinlik Radarı", "Event Radar")}</strong><small>{copy("Konser ve festival", "Concerts & festivals")}</small></button>
      <button onClick={() => onNavigate("companion")}><span className="explore-feature-artwork"><TravelToolArtwork kind="tools" size={64} /></span><strong>{copy("Yol Yardımcısı", "Travel Companion")}</strong><small>{copy("Şimdi, dil, kurallar", "Now, phrases, rules")}</small></button>
      </>}
      <button type="button" onClick={() => onNavigate("country-news")}><span className="explore-feature-artwork"><TravelToolArtwork kind="globe" size={64}/></span><strong>{copy("Ülke Gündemi", "Country Updates", "Lajme nga shtetet")}</strong><small>{copy("Haberler ve seyahat uyarıları", "News and travel advice", "Lajme dhe këshilla udhëtimi")}</small></button>
      <button type="button" onClick={() => onNavigate("costs")}><span className="explore-feature-artwork"><TravelToolArtwork kind="money" size={64}/></span><strong>{copy("Ülke Maliyetleri", "Country Costs", "Kostot sipas shtetit")}</strong><small>{copy("Şehirlere göre bütçeni hazırla", "Plan your budget by city", "Planifiko buxhetin sipas qytetit")}</small></button>
    </section>;

  const selectedCatalogRoute = selectedDestination ? catalogRouteFor(selectedDestination) : undefined;
  const selectedRouteSaved = Boolean(selectedCatalogRoute?.destinationCode && savedRouteIds.includes(selectedCatalogRoute.destinationCode));
  return <div className={`screen explore-screen${search ? " explore-searching" : ""}`}>
    {search ? <header className="explore-search-heading"><h1>{copy("Şehir ve ülke keşfet", "Explore cities and countries", "Eksploro qytete dhe shtete")}</h1></header> : <PageHero scene="coast" title={copy("Rotaları keşfet", "Explore destinations")} subtitle={copy("Dünyanın bir yerinde, yeni hikâyen seni bekliyor.", "Your next story is waiting somewhere in the world.")} />}

    <label className="discovery-search"><Icon name="search" size={19}/><span className="sr-only">{copy("Şehir veya ülke ara", "Search cities or countries", "Kërko qytete ose shtete")}</span><input data-guide="explore-search" data-guide-complete={search.length >= 2 && destinations.length > 0 ? "true" : "false"} data-guide-discovery={discoveryState} data-guide-return-complete={viewedCountry && !selectedDestination && !favoriteBusy && favorites.some(item => item.alpha3 === viewedCountry) ? "true" : "false"} ref={searchInput} type="search" aria-controls="explore-search-results" value={query} maxLength={120} placeholder={copy("Şehir veya ülke ara…", "Search a city or country…", "Kërko qytet ose shtet…")} onChange={event => setQuery(event.target.value)}/>{query && <button type="button" className="icon-button compact" style={{ minWidth: 44, minHeight: 44 }} onClick={() => { setQuery(""); searchInput.current?.focus(); }} aria-label={copy("Aramayı temizle", "Clear search", "Pastro kërkimin")}><Icon name="close" size={18}/></button>}</label>

    {!search && discoveryActions}

    {!search && <section className="daily-discovery"><DestinationPhoto code={featured.code} countryCode={alpha2FromAlpha3(featured.alpha3)} label={featured.name}/>
      <div className="daily-discovery-copy">
        <span>{copy("GÜNÜN KEŞFİ", "TODAY'S DISCOVERY")} · {featured.entry}</span>
        <h2><CountryFlag code={alpha2FromAlpha3(featured.alpha3)} label={featured.country} /> {featured.name}</h2>
        <p>{featured.description}</p>
        <button onClick={() => openDetails(featured)}>{copy("Ayrıntıları gör", "View details")} <Icon name="chevron" size={17} /></button>
      </div>
      <span className="daily-globe"><Icon name="globe" size={70} /></span>
    </section>}

    <section className="section-block" id="explore-search-results">
      <div className="section-heading"><div><span>{copy("İLHAM PANOSU", "INSPIRATION", "FRYMËZIM")}</span><h2>{search ? copy("Arama sonuçları", "Search results", "Rezultatet e kërkimit") : copy("Sana göre rotalar", "Routes for you", "Itinerare për ty")}</h2></div><small className="favorite-count"><Icon name="heart" size={14} /> {copy("Favori ülkeler", "Favourite countries", "Shtetet e preferuara")}: {favorites.length}</small></div>
      {search && <p role="status">{routeCount === 1
        ? locale === "ro" ? `S-a găsit un traseu pregătit pentru „${query.trim()}”.` : copy(`“${query.trim()}” için 1 hazır rota bulundu.`, `1 ready-made route found for “${query.trim()}”.`, `U gjet 1 itinerar i gatshëm për “${query.trim()}”.`)
        : copy(`“${query.trim()}” için ${routeCount} hazır rota bulundu.`, `${routeCount} ready-made routes found for “${query.trim()}”.`, `U gjetën ${routeCount} itinerare të gatshme për “${query.trim()}”.`)}</p>}
      {guideCountry && onOpenCountryGuide && <button type="button" className="explore-country-guide" onClick={() => onOpenCountryGuide(guideCountry.alpha3)}>
        <span aria-hidden="true" className="explore-guide-flag"><CountryFlag code={guideCountry.alpha2} label={guideCountry.name} /></span>
        <strong>{guideCountry.name}</strong>
        <span className="explore-guide-label">{copy("Ülke rehberi", "Country guide", "Udhëzuesi i shtetit")}</span>
        <Icon name="chevron" size={16} />
      </button>}
      <button type="button" className="secondary-wide explore-passport-context" onClick={() => onNavigate("passport")}><span>{copy("Pasaportun", "Your passport", "Pasaporta jote")}:</span><strong>{passportLabel}</strong><span>{copy("Değiştir", "Change", "Ndrysho")}</span></button>
      {!search && <div className="chip-scroll explore-filter" role="group" aria-label={copy("Rotaları kategoriye göre filtrele", "Filter routes by category")}>
        {categories.map((item) => <button type="button" key={item} className={category === item ? "active" : ""} aria-pressed={category === item} onClick={() => setCategory(item)}>{copy(item, ({ "Tümü": "All", "Vizesiz": "Visa-free", "Şehir": "City", "Deniz": "Coast", "Uzak rota": "Long-haul" } as const)[item], ({ "Tümü": "Të gjitha", "Vizesiz": "Pa vizë", "Şehir": "Qytet", "Deniz": "Bregdet", "Uzak rota": "Destinacione të largëta" } as const)[item])}</button>)}
      </div>}
      <div className="discovery-grid">
        {destinations.map((destination) => {
          const favorite = favorites.some((item) => item.alpha3 === destination.alpha3);
          return <article className="discovery-card" key={destination.alpha3}>
            <div className="discovery-visual"><DestinationPhoto code={destination.code} countryCode={alpha2FromAlpha3(destination.alpha3)} label={destination.name}/>
              <span className="destination-flag"><CountryFlag code={alpha2FromAlpha3(destination.alpha3)} label={destination.country} /></span>
              <button className={favorite ? "favorite active" : "favorite"} disabled={Boolean(favoriteBusy)} onClick={() => void toggleFavorite(destination)} aria-label={favorite ? copy(`${destination.country} ülkesini favorilerden çıkar`, `Remove ${destination.country} from favourite countries`, `Hiq ${destination.country} nga shtetet e preferuara`) : copy(`${destination.country} ülkesini favorilere ekle`, `Add ${destination.country} to favourite countries`, `Shto ${destination.country} te shtetet e preferuara`)}>{favoriteBusy === destination.alpha3 ? <span className="button-loader" /> : <Icon name="heart" size={17} />}</button>
              <small>{destination.entry}</small>
              <h3>{destination.name}</h3>
              <p>{destination.country}</p>
            </div>
            <div className="discovery-body"><span>{destination.tag}</span><button data-guide="explore-place" onClick={() => openDetails(destination)} aria-label={copy(`${destination.name} ayrıntılarını aç`, `Open ${destination.name} details`, `Hap hollësitë për ${destination.name}`)}>{copy("İncele", "View", "Shiko")} <Icon name="chevron" size={15} /></button></div>
          </article>;
        })}
        {searchRoutes.map(route => <article className="discovery-card" key={route.destinationCode}>
          <div className="discovery-visual"><DestinationPhoto code={route.destinationCode} label={route.name}/><h3>{route.name}</h3><p>{route.country}</p></div>
          <div className="discovery-body"><span>{route.idealDuration}</span><button type="button" onClick={() => onBuildRoute(route)} aria-label={copy(`${route.name} rotasını planla`, `Plan ${route.name}`, `Planifiko ${route.name}`)}>{copy("Planla", "Plan", "Planifiko")}<Icon name="chevron" size={15}/></button></div>
          {onToggleSaved && <div className="discovery-route-save"><button type="button" aria-pressed={savedRouteIds.includes(route.destinationCode || '')} onClick={() => saveCatalogRoute(route)}><Icon name={savedRouteIds.includes(route.destinationCode || '') ? 'check' : 'bookmark'} size={16}/>{savedRouteIds.includes(route.destinationCode || '') ? copy('Rota kaydedildi', 'Itinerary saved', 'Itinerari u ruajt') : copy('Rotayı kaydet', 'Save itinerary', 'Ruaj itinerarin')}</button>{savedRouteIds.includes(route.destinationCode || '') && onOpenSavedRoute && <button type="button" onClick={() => onOpenSavedRoute(route.destinationCode!)}>{copy('Kaydedilen rotayı aç', 'Open saved itinerary', 'Hap itinerarin e ruajtur')}<Icon name="chevron" size={15}/></button>}</div>}
        </article>)}
      </div>
      {search && !destinations.length && !searchRoutes.length && <div className="discovery-search-empty"><DestinationSearchFallback query={query} onPlanPlace={(name, area) => { if (onPlanPlace) onPlanPlace(name, area); else onNavigate("route"); }} onOpenCountryGuide={code => { if (onOpenCountryGuide) onOpenCountryGuide(code); else onNavigate("country-news"); }} onOpenCountryEvents={onOpenCountryEvents}/><p>{copy("Bu arama için hazır rotamız henüz yok. Farklı bir şehir veya ülke deneyebilir ya da tercihlerine göre rota oluşturabilirsin.", "We don't have a ready-made route for this search yet. Try another city or country, or create a route around your preferences.", "Ende nuk kemi itinerar të gatshëm për këtë kërkim. Provo një qytet ose shtet tjetër, ose krijo një itinerar sipas preferencave të tua.")}</p><button type="button" className="secondary-wide" onClick={() => { setQuery(copy("Tiran", "Tirana", "Tiranë")); searchInput.current?.focus(); }}>{copy("Tiran ile dene", "Try Tirana", "Provo Tiranën")}</button><button type="button" className="secondary-wide" onClick={() => { if (onPlanPlace) onPlanPlace(query.trim()); else onNavigate("route"); }}><Icon name="route" size={18}/>{copy("Tercihlerimle rota oluştur", "Create a route for me", "Krijo itinerar për mua")}</button></div>}
    </section>

    {search && discoveryActions}

    <Sheet open={Boolean(selectedDestination)} title={copy("Rota ayrıntıları", "Route details")} onClose={() => setSelectedDestination(null)} size="large">
      {selectedDestination && <div className="destination-detail">
        <div className="destination-detail-hero"><DestinationPhoto code={selectedDestination.code} countryCode={alpha2FromAlpha3(selectedDestination.alpha3)} label={selectedDestination.name}/>
          <span>{selectedDestination.entry} · {selectedDestination.tag}</span>
          <div><small><CountryFlag code={alpha2FromAlpha3(selectedDestination.alpha3)} label={selectedDestination.country} /> {selectedDestination.country}</small><h3>{selectedDestination.name}</h3><p>{selectedDestination.description}</p></div>
        </div>
        <section className="destination-passport-inline" aria-label={copy('Pasaport ve giriş durumu', 'Passport and entry status', 'Pasaporta dhe kushtet e hyrjes')}>
          {!passportSelected ? <p><Icon name="passport" size={19}/><span>{copy('Giriş durumunu görmek için seyahatte kullanacağın pasaportu seç.', 'Choose the passport you will use to see entry conditions.', 'Zgjidh pasaportën që do të përdorësh për të parë kushtet e hyrjes.')}</span></p> : <p><Icon name="passport" size={19}/><span>{passportLabel}</span></p>}
          {!passportEditorOpen && <button type="button" className="secondary-wide" onClick={openPassportEditor}>{passportSelected ? copy('Pasaportu değiştir', 'Change passport', 'Ndrysho pasaportën') : copy('Pasaport seç', 'Choose passport', 'Zgjidh pasaportën')}</button>}
          {passportEditorOpen && <form onSubmit={event => { event.preventDefault(); if (!hasPassportPreference(passportDraft)) return; if (!preference.setPreference(passportDraft.country, passportDraft.type)) { setPassportError(true); return; } setPassportEditorOpen(false); setPassportError(false); }}>
            <CountryPicker value={passportDraft.country} options={passportOptions} label={copy('Pasaportu düzenleyen ülke', 'Passport issuing country', 'Shteti që lëshon pasaportën')} placeholder={copy('Ülke seç', 'Choose country', 'Zgjidh shtetin')} onChange={country => { setPassportDraft(current => ({ ...current, country })); setPassportError(false); }}/>
            <label>{copy('Pasaport türü', 'Passport type', 'Lloji i pasaportës')}<select value={passportDraft.type} onChange={event => { setPassportDraft(current => ({ ...current, type: event.target.value })); setPassportError(false); }}><option value="">{copy('Tür seç', 'Choose type', 'Zgjidh llojin')}</option><option value="ordinary">{copy('Umuma mahsus (normal)', 'Ordinary (regular)', 'E zakonshme')}</option><option value="special">{copy('Hususi', 'Special', 'Speciale')}</option><option value="service">{copy('Hizmet', 'Service', 'Shërbimi')}</option><option value="diplomatic">{copy('Diplomatik', 'Diplomatic', 'Diplomatike')}</option></select></label>
            {passportError && <p role="alert">{copy('Pasaportun kaydedilemedi. Tekrar dene; önceki seçimin korundu.', 'Your passport choice could not be saved. Retry; your previous choice is kept.', 'Zgjedhja e pasaportës nuk u ruajt. Provo sërish; zgjedhja e mëparshme ruhet.')}</p>}
            <div className="destination-passport-actions"><button type="submit" className="primary-wide" disabled={!hasPassportPreference(passportDraft)}>{copy('Pasaportu kaydet', 'Save passport', 'Ruaj pasaportën')}</button><button type="button" className="secondary-wide" onClick={() => { setPassportEditorOpen(false); setPassportError(false); }}>{copy('Vazgeç', 'Cancel', 'Anulo')}</button></div>
          </form>}
        </section>
        <div className="destination-facts">
          <div><span><Icon name="calendar" size={17} /></span><small>{copy("En iyi dönem", "Best season")}</small><strong>{selectedDestination.bestMonths}</strong></div>
          <div><span><Icon name="wallet" size={17} /></span><small>{copy("Bütçe profili", "Budget profile")}</small><strong>{selectedDestination.budget}</strong></div>
        </div>
        <section className="destination-highlights"><small>{copy("ÖNE ÇIKANLAR", "HIGHLIGHTS")}</small><div>{selectedDestination.highlights.map((highlight) => <span key={highlight}><Icon name="check" size={14} />{highlight}</span>)}</div></section>
        <section className="destination-tip"><span><Icon name="sparkles" size={19} /></span><div><small>{copy("YEREL PLANLAMA NOTU", "LOCAL PLANNING NOTE")}</small><p>{selectedDestination.localTip}</p></div></section>
        <p className="destination-disclaimer"><Icon name="info" size={14} /> {copy("Giriş koşulları değişebilir; seyahatten önce resmî kaynağı doğrula.", "Entry rules can change; verify the official source before travel.")}</p>
        <button type="button" data-guide="explore-back" className="secondary-wide" onClick={() => setSelectedDestination(null)}><Icon name="back" size={18}/>{copy("Keşfe dön", "Back to exploring", "Kthehu te eksplorimi")}</button>
        <div className="destination-detail-actions">
          {selectedCatalogRoute && onToggleSaved && <button type="button" className="secondary-wide destination-save-route" aria-pressed={selectedRouteSaved} aria-label={selectedRouteSaved ? copy('Rotayı kayıtlardan çıkar', 'Remove saved itinerary', 'Hiq itinerarin e ruajtur') : copy('Rotayı kaydet', 'Save itinerary', 'Ruaj itinerarin')} onClick={() => saveCatalogRoute(withRouteEntry(selectedCatalogRoute, selectedDestination))}><Icon name={selectedRouteSaved ? 'check' : 'bookmark'} size={18}/>{selectedRouteSaved ? copy('Rota kaydedildi', 'Itinerary saved', 'Itinerari u ruajt') : copy('Rotayı kaydet', 'Save itinerary', 'Ruaj itinerarin')}</button>}
          {selectedRouteSaved && onOpenSavedRoute && <button type="button" className="secondary-wide destination-open-route" onClick={() => { setSelectedDestination(null); onOpenSavedRoute(selectedCatalogRoute!.destinationCode!); }}>{copy('Kaydedilen rotayı aç', 'Open saved itinerary', 'Hap itinerarin e ruajtur')}<Icon name="chevron" size={17}/></button>}
          <button data-guide="explore-save" className="secondary-wide destination-save-country" disabled={Boolean(favoriteBusy)} aria-busy={Boolean(favoriteBusy)} aria-pressed={favorites.some((item) => item.alpha3 === selectedDestination.alpha3)} onClick={() => void toggleFavorite(selectedDestination)}><Icon name="heart" size={18} /> {favorites.some((item) => item.alpha3 === selectedDestination.alpha3) ? copy(`${selectedDestination.country} ülkesini favorilerden çıkar`, `Remove ${selectedDestination.country} from favourite countries`, `Hiq ${selectedDestination.country} nga shtetet e preferuara`) : copy(`${selectedDestination.country} ülkesini favorilere ekle`, `Add ${selectedDestination.country} to favourite countries`, `Shto ${selectedDestination.country} te shtetet e preferuara`)}</button>
          <button className="primary-wide" onClick={() => buildRoute(selectedDestination)}><Icon name="route" size={18} /> {copy("Bu rotayı planla", "Plan this route")}</button>
        </div>
      </div>}
    </Sheet>
  </div>;
}
