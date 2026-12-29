import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ToggleEvent } from "react";
import { countApprovedCountries } from "../../../lib/leaderboard/verified";
import { Icon } from "../components/Icon";
import { TravelToolArtwork } from "../components/TravelToolArtwork";
import { ProfilePhoto } from "../components/ProfilePhoto";
import { CommunityProfileInline } from "../components/CommunityProfileSheet";
import { AppearancePicker } from "../components/AppearancePicker";
import { TextSizePicker } from "../components/TextSizePicker";
import { NotificationPreferences } from "../components/NotificationPreferences";
import { UpdateAnnouncementPreference } from "../components/UpdateAnnouncementPreference";
import { Sheet } from "../components/Sheet";
import { CommunityBlocksSheet } from "../components/CommunitySafetySheet";
import { LegalSheet, type LegalSlug } from "../components/LegalSheet";
import { SupportSheet } from "../components/SupportSheet";
import { COUNTRY_LIST } from "../data/countries";
import { profileIdsForAlpha3 } from "../data/countryCodes";
import { alpha3FromAlpha2 } from "../data/countryIso";
import { reconcileProfileCountries } from "../lib/profileCountries";
import { favoriteVersion, pendingProfileWrites, trackProfileWrite } from "../lib/profileSync";
import { onAccountResume } from "../lib/accountResume";
import { config } from "../lib/config";
import { getTravelVerifications, sendTestPushNotification } from "../lib/api";
import { VerificationForm } from "../components/VerificationForm";
import { addPluginListener, plugin } from "../lib/capacitor";
import { shareContent } from "../lib/native";
import { disablePush, enablePushForUser, getPushPermissionState, isPushEnabledForDevice, type PushPermissionSummary } from "../lib/push";
import { getSupabaseDataErrorMessage, getUserProfile, updateUserProfile, type UserProfileData } from "../lib/supabaseData";
import {
  getFavoriteDestinations,
  getMobilePreferences,
  getSavedRoutePlans,
  getVisitedCountries,
  getPendingGuestDataSync,
  saveMobilePreferences,
  setFavoriteDestinations,
  setVisitedCountries,
  toggleVisitedCountry,
} from "../lib/storage";
import type { AuthUser, Country, FavoriteDestination, MobilePreferences, TravelVerification, ViewId } from "../types";
import { useI18n } from "../lib/i18n";
import type { SocialPlace } from "../lib/social";
import "./reference-community-profile.css";
import "./profile-passport-polish.css";
import { ExplorerLandscape, PassportEntry } from '../components/PassportEntry';
import { ExplorerHighlights } from '../components/ExplorerHighlights';
import { cardHandle, cardTotals, explorerCollection } from '../lib/explorerCollection';
import { useVisitProof } from '../lib/useVisitProof';
import { readPastVisits } from '../lib/pastVisits';
import { readVisitSeals } from '../lib/visitSeal';
import { readJourneyStamps, subscribeStamps } from '../lib/journeyStamps';
import { TravelMemoriesEntry } from '../components/TravelMemoriesEntry';
import "./profile-feature-artwork.css";
import "./profile-community.css";
import { normalizeSearchText } from "../lib/searchText";
import "../components/country-picker-search.css";
import "./profile-motion.css";
import "../components/explorer-highlights.css";

function displayName(user: AuthUser | null) {
  if (!user) return "Misafir Kaşif";
  return String(user.user_metadata?.full_name || user.user_metadata?.name || user.user_metadata?.username || user.email?.split("@")[0] || "Gezgin");
}

function explorerLevel(count: number) {
  if (count >= 25) return "Dünya Gezgini";
  if (count >= 10) return "Deneyimli Kaşif";
  if (count >= 5) return "Rota Meraklısı";
  return "Yeni Kaşif";
}

function profileIdsForDestinations(original: string[], destinations: FavoriteDestination[]) {
  return profileIdsForAlpha3(original, destinations.map(country => country.alpha3));
}

const emptyVerifications: TravelVerification[] = [];
function localStamps(ownerId?: string | null) {
  try { return readVisitSeals(ownerId); }
  catch { return []; } // Unreadable local stamps remain untouched.
}

type ProfileScreenProps = {
  user: AuthUser | null;
  ownerId?: string | null;
  accessToken: string;
  isAdmin: boolean;
  visitedCountriesRequest?: number;
  onVisitedCountriesHandled?: () => void;
  onOpenLeague?: () => void;
  onOpenAccount: () => void;
  onSaveProfileIdentity?: (fullName: string, username: string) => Promise<void>;
  profileEditRequest?: number;
  onProfileEditHandled?: () => void;
  onProfileEditingChange?: (editing: boolean) => void;
  onNavigate: (view: ViewId) => void;
  onOpenRelease: () => void;
  onOpenOnboarding: () => void;
  onNotice: (message: string) => void;
  onOpenCommunityQuestion: (id: string) => void;
  onAddSocialPlace?: (place: SocialPlace) => void;
};

declare const __TRIP_REHEARSAL__: boolean;
const TripRehearsal = typeof __TRIP_REHEARSAL__ !== "undefined" && __TRIP_REHEARSAL__
  ? lazy(() => import("../components/TripRehearsal")) : null;

// The browser cannot see the fixed navigation bars when it scrolls to a
// newly expanded setting or the next Tab target.
function revealPreference(target: Element, opening: boolean) {
  const bounds = target.getBoundingClientRect();
  const top = (document.querySelector(".shared-topbar")?.getBoundingClientRect().bottom ?? 0) + 6;
  const bottom = (document.querySelector(".bottom-nav")?.getBoundingClientRect().top ?? window.innerHeight) - 8;
  if (bounds.top >= top && bounds.bottom <= bottom) return;
  const shift = opening ? bounds.bottom - bottom : (bounds.top + bounds.bottom - top - bottom) / 2;
  if (opening && shift <= 0) return;
  window.scrollBy({
    top: shift,
    behavior: opening && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
  });
}

function revealOpenGroup(event: ToggleEvent<HTMLDetailsElement>) {
  const group = event.currentTarget;
  if (!group.open) return;
  window.requestAnimationFrame(() => {
    if (!group.open || !group.isConnected || group.closest("[inert]")) return;
    const first = group.querySelector(".settings-card > :first-child, .appearance-picker");
    if (first) revealPreference(first, true);
  });
}

function revealTabbedPreference(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  const section = event.currentTarget;
  window.requestAnimationFrame(() => {
    const current = document.activeElement;
    if (current && section.contains(current)) revealPreference(current.closest("label") ?? current, false);
  });
}

export function ProfileScreen(props: ProfileScreenProps) {
  // Every account gets a separate editor instance. Token rotation within the
  // same account keeps its existing write barrier and optimistic draft.
  return <ProfileScreenForAccount key={`${props.user?.id || "guest"}:${props.ownerId || "guest"}`} {...props}/>;
}

function ProfileScreenForAccount({ user, ownerId, accessToken, isAdmin, visitedCountriesRequest = 0, onVisitedCountriesHandled, onOpenLeague, onOpenAccount, onSaveProfileIdentity, profileEditRequest = 0, onProfileEditHandled, onProfileEditingChange, onNavigate, onOpenRelease, onOpenOnboarding, onNotice, onOpenCommunityQuestion, onAddSocialPlace }: ProfileScreenProps) {
  const { copy, countryName, locale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === "ro" ? ro : copy(tr, en, sq);
  const verification = useVisitProof(user?.id, accessToken);
  const [tick, setTick] = useState(0);
  const identityRef = useRef<HTMLElement>(null);
  const [visitedOpen, setVisitedOpen] = useState(false);
  useEffect(() => {
    if (!visitedCountriesRequest) return;
    setVisitedOpen(true);
    onVisitedCountriesHandled?.();
  }, [visitedCountriesRequest, onVisitedCountriesHandled]);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [legalSlug, setLegalSlug] = useState<LegalSlug | null>(null);
  const [supportOpen, setSupportOpen] = useState(false);
  const [rehearsal,setRehearsal] = useState(false);
  const sharing = useRef(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [preferences, setPreferences] = useState<MobilePreferences>(() => getMobilePreferences());
  const [profile, setProfile] = useState<UserProfileData | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState(false);
  const [profileReload, setProfileReload] = useState(0);
  const [profileBusy, setProfileBusy] = useState("");
  const profileWrite = useRef<Promise<UserProfileData> | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      // The shared owner-scoped barrier still tracks the server operation.
      // Only this discarded editor's pointer is released.
      profileWrite.current = null;
    };
  }, []);
  const guardedNotice = useCallback((message: string) => {
    if (active.current) onNotice(message);
  }, [onNotice]);
  const [verificationState, setVerificationState] = useState<{ owner: string | null; rows: TravelVerification[]; status: "loading" | "ready" | "error" }>({ owner: null, rows: [], status: "ready" });
  const verificationOwnerMatches = verificationState.owner === (user?.id || null);
  const verifications = verificationOwnerMatches ? verificationState.rows : emptyVerifications;
  const verificationLoading = Boolean(user && (!verificationOwnerMatches || verificationState.status === "loading"));
  const verificationError = verificationOwnerMatches && verificationState.status === "error";
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [pushState, setPushState] = useState<PushPermissionSummary>("unsupported");
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [nativeVersion, setNativeVersion] = useState<{ version: string; build: string } | null>(null);
  useEffect(() => { let current = true; const app = plugin("App"); if (app?.getInfo) void app.getInfo().then((raw: unknown) => { const info = raw as {version?:unknown;build?:unknown}; if (current && typeof info?.version === "string" && typeof info?.build === "string") setNativeVersion({version:info.version,build:info.build}); }).catch(() => {}); return () => { current = false; }; }, []);

  useEffect(() => {
    const update = () => setTick((value) => value + 1);
    window.addEventListener("l2t:storage-change", update);
    const unsubscribe = subscribeStamps(ownerId, update);
    return () => {
      unsubscribe();
      window.removeEventListener("l2t:storage-change", update);
    };
  }, [ownerId]);

  useEffect(() => {
    let active = true;
    const refreshPushState = () => {
      void getPushPermissionState().then((state) => {
        if (!active) return;
        setPushState(state);
        setPushEnabled(state === "granted" && isPushEnabledForDevice());
      });
    };
    refreshPushState();
    // Kullanıcı iOS Ayarlar'dan izni değiştirip geri döndüğünde durum
    // güncellensin: uygulama öne gelince yeniden oku.
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshPushState();
    };
    document.addEventListener("visibilitychange", onVisible);
    let appStateHandle: { remove: () => Promise<void> } | null = null;
    void addPluginListener("App", "appStateChange", (event) => {
      if (event.isActive) refreshPushState();
    }).then((handle) => {
      if (!active) { void handle?.remove().catch(() => undefined); return; }
      appStateHandle = handle;
    });
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      void appStateHandle?.remove().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!user || !accessToken) {
      setProfile(null);
      setVerificationState({ owner: null, rows: [], status: "ready" });
      setProfileLoading(false);
      setProfileError(false);
      return;
    }

    setProfileLoading(true);
    setProfileError(false);
    setVerificationState({ owner: user.id, rows: [], status: "loading" });
    const refresh = async () => {
      // Token rotation can reconnect this effect while an optimistic edit is
      // still saving. Read only after it settles, never a pre-write snapshot.
      const pending = pendingProfileWrites(user.id);
      if (pending) await pending;
      if (!active) return;
      const version = favoriteVersion(user.id);
      const [profileResult, verificationResult] = await Promise.allSettled([getUserProfile(user.id, accessToken), getTravelVerifications(accessToken)]);
      if (!active) return;
      setVerificationState({ owner: user.id, rows: verificationResult.status === "fulfilled" ? verificationResult.value : [], status: verificationResult.status === "fulfilled" ? "ready" : "error" });
      if (profileResult.status !== "fulfilled" || !profileResult.value) {
        setProfileError(true);
        onNotice(profileResult.status === "rejected"
          ? getSupabaseDataErrorMessage(profileResult.reason, copy("Profil eşitlenemedi.", "Your profile could not be synced."))
          : copy("Profil kaydı bulunamadı.", "Your profile record could not be found."));
        return;
      }

      const remote = profileResult.value;
      const pendingImport = Boolean(ownerId && getPendingGuestDataSync(ownerId)?.profile);
      const mergedVisited = reconcileProfileCountries(remote.visitedCountries, getVisitedCountries(ownerId), pendingImport);
      const mergedWishlist = reconcileProfileCountries(remote.wishlistCountries, getFavoriteDestinations(ownerId), pendingImport);
      setVisitedCountries(mergedVisited, ownerId);
      if (version === favoriteVersion(user.id)) setFavoriteDestinations(mergedWishlist, ownerId);
      setProfile(remote);
    };
    void refresh().finally(() => { if (active) setProfileLoading(false); });
    return () => { active = false; };
  }, [accessToken, copy, onNotice, ownerId, user, profileReload]);

  useEffect(() => onAccountResume(() => {
    if (user && accessToken && !profileBusy) setProfileReload(value => value + 1);
  }), [user, accessToken, profileBusy]);

  const visited = useMemo(() => getVisitedCountries(ownerId), [ownerId, tick]);
  const favorites = useMemo(() => getFavoriteDestinations(ownerId), [ownerId, tick]);
  const routes = useMemo(() => getSavedRoutePlans(ownerId), [ownerId, tick]);
  const rawName = displayName(user);
  const name = !user && rawName === "Misafir Kaşif" ? copy("Misafir Kaşif", "Guest Explorer") : rawName;
  const documentedCount = countApprovedCountries(verifications);
  const approvedCount = countApprovedCountries(verifications, verification.seals.map(seal => seal.code));
  const pendingCount = verifications.filter(item => item.status === "pending").length;
  const countryCountText = t(`${approvedCount} doğrulanmış ülke`, `${approvedCount} approved ${approvedCount === 1 ? "country" : "countries"}`,
    `${approvedCount} shtete të verifikuara`, `${approvedCount} țări verificate`);
  const level = explorerLevel(approvedCount);
  const levelName = (name: string) => name === "Dünya Gezgini" ? t(name, "World Traveller", "Eksplorues i botës", "Călător mondial")
    : name === "Deneyimli Kaşif" ? t(name, "Seasoned Explorer", "Eksplorues me përvojë", "Explorator experimentat")
    : name === "Rota Meraklısı" ? t(name, "Route Enthusiast", "Adhurues i itinerareve", "Pasionat de trasee")
    : t(name, "New Explorer", "Eksplorues i ri", "Explorator nou");
  const localizedLevel = levelName(level);
  const goal = approvedCount < 5 ? 5 : approvedCount < 10 ? 10 : 25;
  const goalName = levelName(explorerLevel(goal));
  const remaining = Math.max(0, goal - approvedCount);
  const progress = Math.min(100, (approvedCount / goal) * 100);
  const verificationStatusText = verificationLoading || verification.loading
    ? copy("Doğrulamalar yükleniyor…", "Loading verifications…", "Duke ngarkuar verifikimet…")
    : verificationError || (verification.error && !verification.enabled) ? copy("Doğrulama durumu alınamadı", "Verification status unavailable", "Statusi i verifikimit nuk është i disponueshëm") : "";
  const visitedCodes = useMemo(() => new Set(visited.map(item => item.alpha3)), [visited]);
  const passportCodes = useMemo(() => [...visitedCodes], [visitedCodes]);
  // Project online visits onto the map without ever rewriting manual marks.
  const pastVisits = useMemo(() => readPastVisits(ownerId), [ownerId, tick]);
  const mapCodes = useMemo(() => [...new Set([...passportCodes, ...verification.seals.map(seal => seal.code),
    ...(pastVisits || []).map(visit => visit.code)])], [passportCodes, verification.seals, pastVisits]);
  const collection = useMemo(() => explorerCollection(passportCodes, verifications, verification.seals,
    localStamps(ownerId), readJourneyStamps(ownerId), pastVisits || []), [ownerId, passportCodes, verifications, verification.seals, pastVisits]);
  const totals = cardTotals(collection, routes.length, favorites.length, verificationStatusText ? null : approvedCount);
  const explorerCard = { collection, totals, handle: cardHandle(profile?.username), level: verificationStatusText ? "" : localizedLevel };
  const visitedPreview = useMemo(() => visited.slice(0, 3).map(item => countryName(item.alpha3, item.name)).join(" · "), [countryName, visited]);

  const updatePreference = (key: keyof MobilePreferences, value: boolean) => {
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    saveMobilePreferences(next);
  };

  const pushStateText = pushState === "unsupported"
    ? copy("Bu cihazda kullanılamıyor", "Not available on this device")
    : pushEnabled
      ? copy("Açık · Telefon bildirimlerini kapat", "On · Turn off phone notifications")
      : pushState === "denied"
        ? copy("İzin verilmedi · Cihaz ayarlarından izin verip tekrar dene", "Permission denied · Enable it in device settings")
        : copy("Kapalı · Telefon bildirimlerini aç", "Off · Turn on phone notifications");

  const togglePushSetting = async () => {
    if (!active.current || pushBusy || pushState === "unsupported") return;
    setPushBusy(true);
    try {
      if (pushEnabled) {
        const ok = await disablePush(() => active.current ? accessToken : "", user?.id || "");
        if (!active.current) return;
        setPushEnabled(false);
        onNotice(ok ? copy("Telefon bildirimleri kapatıldı.", "Phone notifications are off.") : copy("Telefon bildirimleri bu cihazda kapatıldı.", "Phone notifications are off on this device."));
        return;
      }
      if (!user || !accessToken) {
        onOpenAccount();
        return;
      }
      const result = await enablePushForUser(() => active.current ? accessToken : "");
      if (!active.current) return;
      if (result.ok) {
        setPushEnabled(true);
        setPushState("granted");
        onNotice(copy("Telefon bildirimleri açıldı. Güncelleme duyurularını ayrıca seçebilirsin.", "Phone notifications are on. You can choose app update notifications separately."));
      } else if (result.reason === "denied") {
        setPushState("denied");
        onNotice(copy("Bildirim izni verilmedi. İzni cihaz ayarlarından açabilirsin; e-posta bildirimleri çalışmaya devam eder.", "Notification permission was denied. Enable it in device settings; email alerts will keep working."));
      } else if (result.reason === "unsupported") {
        setPushState("unsupported");
        onNotice(copy("Telefon bildirimleri yalnızca uygulamanın cihaz sürümünde açılabilir.", "Phone notifications are available only in the installed app."));
      } else {
        onNotice(copy("Telefon bildirimleri şu an açılamadı. Daha sonra tekrar dene.", "Phone notifications could not be enabled. Try again later."));
      }
    } catch {
      if (active.current) onNotice(copy("Telefon bildirimleri değiştirilemedi. Yeniden dene.", "Phone notifications could not be changed. Try again.", "Njoftimet e telefonit nuk mund të ndryshoheshin. Provo sërish."));
    } finally {
      if (active.current) setPushBusy(false);
    }
  };

  const sendTestPush = async () => {
    if (!active.current || testBusy || !user || !accessToken) return;
    setTestBusy(true);
    try {
      const result = await sendTestPushNotification(accessToken);
      if (!active.current) return;
      onNotice(
        locale === "tr" && result.message
          ? result.message
          : result.success
            ? copy("Test bildirimi gönderildi.", "Test notification sent.")
            : copy("Test bildirimi gönderilemedi.", "Test notification could not be sent."),
      );
    } catch {
      if (active.current) onNotice(copy("Test bildirimi şu an gönderilemedi. Biraz sonra tekrar dene.", "The test notification could not be sent. Try again shortly."));
    } finally {
      if (active.current) setTestBusy(false);
    }
  };

  const toggleCountry = async (country: Omit<FavoriteDestination, "createdAt">) => {
    if (!active.current || profileWrite.current || profileBusy || (user && (profileLoading || profileError || !profile))) return;
    const previous = getVisitedCountries(ownerId);
    const next = toggleVisitedCountry(country, ownerId);
    setTick((value) => value + 1);
    if (!user || !accessToken || !profile) return;

    setProfileBusy(`country-${country.alpha3}`);
    try {
      const pending = trackProfileWrite(user.id, updateUserProfile(user.id, {
        visitedCountries: profileIdsForDestinations(profile.visitedCountries, next),
      }, accessToken));
      profileWrite.current = pending;
      const updated = await pending;
      if (!updated) throw new Error("profile missing");
      if (!active.current) return;
      setProfile(updated);
      onNotice(copy("Ziyaret haritan web hesabınla eşitlendi.", "Your visited map is synced with your web account."));
    } catch (error) {
      // Roll back only the original owner's optimistic device selection. A
      // new instance for that owner waits for this operation before reading.
      setVisitedCountries(previous, ownerId);
      if (!active.current) return;
      setTick((value) => value + 1);
      onNotice(getSupabaseDataErrorMessage(error, copy("Ziyaret kaydedilemedi; değişiklik geri alındı.", "The visit could not be saved; the change was reverted.")));
    } finally {
      if (active.current) { profileWrite.current = null; setProfileBusy(""); }
    }
  };

  const toggleLeaderboard = async (enabled: boolean) => {
    if (!active.current || !user || !accessToken || !profile || profileWrite.current || profileBusy || profileLoading || profileError) return;
    setProfileBusy("leaderboard");
    const previous = profile;
    setProfile({ ...profile, optInLeaderboard: enabled });
    try {
      const pending = trackProfileWrite(user.id, updateUserProfile(user.id, { optInLeaderboard: enabled }, accessToken));
      profileWrite.current = pending;
      const updated = await pending;
      if (!updated) throw new Error("profile missing");
      if (!active.current) return;
      setProfile(updated);
      onNotice(enabled ? copy("Kaşifler Ligi'ne katıldın.", "You joined the Explorer League.") : copy("Profilin ligden gizlendi.", "Your profile is hidden from the league."));
    } catch (error) {
      if (!active.current) return;
      setProfile(previous);
      onNotice(getSupabaseDataErrorMessage(error, copy("Lig tercihi kaydedilemedi.", "Your league preference could not be saved.")));
    } finally {
      if (active.current) { profileWrite.current = null; setProfileBusy(""); }
    }
  };

  const shareCard = async () => {
    if (!active.current || sharing.current) return;
    sharing.current = true;
    setShareBusy(true);
    try {
      const shared = await shareContent({
        title: copy("LetsGo2Travel Kaşif Kartım", "My LetsGo2Travel Explorer Card"),
        text: t(`${totals.countries} ülke ziyaret ettim, ${favorites.length} ülkeyi favoriledim.`, `I visited ${totals.countries} countries and saved ${favorites.length} countries.`, `Kam vizituar ${totals.countries} shtete dhe kam ruajtur ${favorites.length} shtete.`, `Am vizitat ${totals.countries} țări și am salvat ${favorites.length} țări.`),
        url: "https://www.letsgo2travel.com.tr",
      });
      if (active.current) onNotice(shared ? copy("Kaşif kartın paylaşmaya hazır.", "Your Explorer Card is ready to share.") : copy("Paylaşım açılamadı.", "Sharing could not be opened."));
    } finally {
      sharing.current = false;
      if (active.current) setShareBusy(false);
    }
  };

  const explorerTitle = t("KAŞİF KARTIN", "YOUR EXPLORER CARD", "KARTA JOTE E EKSPLORUESIT", "CARDUL TĂU DE EXPLORATOR");
  return <div className="screen profile-screen reference-profile profile-polished">
    <section className="explorer-card" aria-label={explorerTitle}>
      <div className="ec-cover">
        <div className="explorer-card-head"><span className="profile-feature-artwork"><TravelToolArtwork kind="globe" size={48} /></span>
          <div><small>{explorerTitle}</small><strong>{verificationStatusText ? t("Seyahatlerim", "My travels", "Udhëtimet e mia", "Călătoriile mele") : localizedLevel}</strong></div>
          <button type="button" aria-busy={shareBusy} aria-disabled={shareBusy} onClick={() => void shareCard()} aria-label={copy("Kaşif kartını paylaş", "Share Explorer Card")} title={t("Özeti metin olarak paylaş", "Share summary as text", "Ndaj përmbledhjen si tekst", "Trimite rezumatul ca text")}>{shareBusy ? <span className="button-loader" /> : <Icon name="share" size={18} />}</button>
        </div>
        <ExplorerLandscape codes={collection.codes}/>
      </div>
      <div className="explorer-stats">
        <div><strong>{totals.countries}</strong><span>{t("Ülke", "Countries", "Shtete", "Țări")}</span></div>
        <div><strong>{totals.cities}</strong><span>{t("Şehir", "Cities", "Qytete", "Orașe")}</span></div>
        <div><strong>{totals.continents}</strong><span>{t("Kıta", "Continents", "Kontinente", "Continente")}</span></div>
        <div><strong>{totals.routes}</strong><span>{t("Rota", "Routes", "Itinerare", "Trasee")}</span></div>
        <div><strong>{totals.favourites}</strong><span>{t("Favori", "Favourites", "Të preferuara", "Favorite")}</span></div>
        <div><strong>{totals.stamps}</strong><span>{t("Damga", "Stamps", "Vula", "Ștampile")}</span></div>
      </div>
      <div className="ec-level">
        <p className="explorer-verification-note">{verificationStatusText || t(
          `${approvedCount} doğrulanmış ülke · ${approvedCount * 10} lig puanı`,
          `${approvedCount} verified countries · ${approvedCount * 10} league points`,
          `${approvedCount} shtete të verifikuara · ${approvedCount * 10} pikë lige`,
          `${approvedCount} țări verificate · ${approvedCount * 10} puncte în ligă`)}</p>
        {!verificationStatusText && <div className="explorer-progress">
          <span role="progressbar" aria-label={goalName} aria-valuenow={Math.min(goal, approvedCount)} aria-valuemax={goal}>
            <i style={{ transform: `scaleX(${progress / 100})` }} />
          </span>
          <small>{remaining ? t(
            `${goalName} için ${remaining} ülke daha doğrula`,
            `Verify ${remaining} more ${remaining === 1 ? 'country' : 'countries'} to reach ${goalName}`,
            `Verifiko edhe ${remaining} shtete për nivelin ${goalName}`,
            `Mai verifică ${remaining} țări pentru nivelul ${goalName}`)
            : t('En yüksek seviyeye ulaştın', 'You reached the highest level', 'Ke arritur nivelin më të lartë', 'Ai atins nivelul maxim')}</small>
        </div>}
      </div>
      <div className="ec-actions">
        <PassportEntry ownerId={ownerId} codes={passportCodes} collectedCodes={collection.codes} approved={verifications}
          verification={verification} edit={()=>setVisitedOpen(true)} pastVisits={pastVisits} card={explorerCard}
          add={profileBusy || (user && (profileLoading || profileError || !profile)) ? undefined : code=>{
            const country=COUNTRY_LIST.find(row=>row.alpha3===code);
            if(country&&!getVisitedCountries(ownerId).some(row=>row.alpha3===code))void toggleCountry(country);
          }}/>
        <ExplorerHighlights key={ownerId || 'guest'} {...explorerCard} storyCodes={passportCodes}/>
      </div>
    </section>
    <section className="profile-hero" ref={identityRef}>
      <div className="profile-identity">
        <ProfilePhoto key={user?.id || "guest"} userId={user?.id} accessToken={accessToken} name={name} onSignIn={onOpenAccount} onNotice={guardedNotice}/>
        <div><small>{user ? documentedCount > 0 ? copy("BELGELİ GEZGİN", "VERIFIED TRAVELLER") : copy("HESAP AÇIK", "SIGNED IN") : copy("MİSAFİR MODU", "GUEST MODE")}</small><h1>{name}</h1><p>{user?.email || copy("Kayıtlarını bu cihazda güvenle saklıyorsun.", "Your saved items are kept safely on this device.")}</p></div>
      </div>
      <button className="profile-account-action" aria-haspopup="dialog" onClick={onOpenAccount} aria-label={user ? copy("Hesabı yönet", "Manage account") : copy("Giriş yap", "Sign in")}><Icon name={user ? "settings" : "user"} size={18} /><span>{user ? copy("Hesap", "Account") : copy("Giriş yap", "Sign in")}</span></button>
    </section>

    {user && accessToken ? <CommunityProfileInline
      profileKey={`user:${user.id}`} userId={user.id} accessToken={accessToken}
      revision={profileReload} onOpenAccount={onOpenAccount}
      identityFullName={String(user.user_metadata?.full_name || user.user_metadata?.name || "")}
      identityNeedsCompletion={!String(user.user_metadata?.full_name || '').trim() || !String(user.user_metadata?.username || '').trim()}
      onSaveIdentity={onSaveProfileIdentity} editRequest={profileEditRequest} onEditRequestHandled={onProfileEditHandled}
      onEditingChange={onProfileEditingChange}
      onOpenQuestion={onOpenCommunityQuestion} onAddPlace={onAddSocialPlace}
      onEditProfile={() => {
        const photo = identityRef.current?.querySelector<HTMLButtonElement>(".profile-photo");
        photo?.focus(); photo?.click();
      }}
    /> : <section className="profile-community-signin">
      <Icon name="camera" size={25}/><div><h2>{copy("Anılarını burada biriktir", "Keep your memories here", "Ruaj kujtimet e tua këtu")}</h2><p>{copy("Gönderilerini paylaş, gezginleri takip et ve sohbetlere katıl.", "Share posts, follow travellers and join conversations.", "Ndaj postime, ndiq udhëtarë dhe bashkohu në biseda.")}</p></div>
      <button type="button" className="secondary-wide" aria-haspopup="dialog" onClick={onOpenAccount}>{copy("Giriş yap", "Sign in", "Hyr")}</button>
    </section>}

    <section className="profile-section">
      {profileError && <div className="info-box error" role="alert"><p>{copy("Profil bilgilerin yüklenemedi. Cihazdaki kayıtların korunuyor.", "Your profile could not load. Your saved device data is kept.", "Profili nuk u ngarkua. Të dhënat në pajisje ruhen.")}</p><button type="button" onClick={() => setProfileReload(value => value + 1)}>{copy("Tekrar dene", "Retry", "Provo sërish")}</button></div>}
      <div className="section-heading"><div><span>{copy("SEYAHAT PROFİLİN", "YOUR TRAVEL PROFILE")}</span><h2>{copy("Kaşif alanın", "Explorer space")}</h2></div></div>
      {isAdmin && <div className="profile-action-list profile-admin-list"><button className="admin-entry" onClick={() => onNavigate("admin")}><span className="profile-feature-artwork"><TravelToolArtwork kind="settings" size={56} /></span><div><strong>{copy("Admin Paneli", "Admin Console")}</strong><small>{copy("Site ve uygulamanın canlı yönetim merkezi", "Live management for web and app")}</small></div><Icon name="chevron" size={17} /></button></div>}
      <div className="profile-action-list profile-travel-shortcuts">
        <TravelMemoriesEntry key={ownerId||'guest'} ownerId={ownerId} visited={mapCodes} onEdit={()=>setVisitedOpen(true)}/>
        <button onClick={() => onNavigate("passport")}><span className="profile-feature-artwork"><TravelToolArtwork kind="passport" size={76} /></span><div><strong>{copy("Pasaport tercihim", "My passport preference", "Preferenca ime e pasaportës")}</strong><small>{copy("Seyahatte kullanacağın ülke ve pasaport türü", "Issuing country and passport type for your trip", "Shteti lëshues dhe lloji i pasaportës për udhëtimin")}</small></div><Icon name="chevron" size={17} /></button>
        <button aria-haspopup="dialog" onClick={() => setVisitedOpen(true)}><span className="profile-feature-artwork"><TravelToolArtwork kind="globe" size={76} /></span><div><strong>{copy("Ziyaret ettiğim ülkeler", "Countries I've visited")}</strong><small>{visited.length ? visitedPreview : copy("Haritana ilk ülkeyi ekle", "Add your first country")}</small></div><Icon name="chevron" size={17} /></button>
        <button onClick={() => onNavigate("trips")}><span className="profile-feature-artwork"><TravelToolArtwork kind="saved" size={76} /></span><div><strong>{copy("Kaydedilenler", "Saved")}</strong><small>{copy("Seyahatlerin, uçuşların, rotaların ve diğer kayıtların", "Your trips, flights, routes and saved items", "Udhëtimet, fluturimet, itineraret dhe ruajtjet e tua")}</small></div><Icon name="chevron" size={17} /></button>
        <button onClick={() => onNavigate("alerts")}><span className="profile-feature-artwork"><TravelToolArtwork kind="alerts" size={76} /></span><div><strong>{copy("Fiyat Alarmlarım", "Price Alerts")}</strong><small>{copy("Takip ettiğin rotalar ve hedef fiyatlar", "Tracked routes and target prices")}</small></div><Icon name="chevron" size={17} /></button>
      </div>
    </section>

    <section className="profile-section" aria-labelledby="profile-community-heading">
      <div className="section-heading"><div><h2 id="profile-community-heading">{copy("Toplulukta sen", "You in the community")}</h2></div></div>
      <div className="profile-action-list">
        <button onClick={onOpenLeague || (() => onNavigate("community"))}><span className="profile-feature-artwork"><TravelToolArtwork kind="league" size={56} /></span><div><strong>{copy("Kaşifler Ligi", "Explorer League")}</strong><small>{copy("Gezgin sıralaması ve topluluk", "Traveller ranking and community")}</small></div><Icon name="chevron" size={16} /></button>
        <button aria-haspopup="dialog" onClick={() => user ? setVerificationOpen(true) : onOpenAccount()}><span className="profile-feature-artwork"><TravelToolArtwork kind="passport" size={56} /></span><div><strong>{copy("Belgeli Gezgin", "Verified Traveller")}</strong><small>{user ? verificationStatusText || t(`${countryCountText} · ${pendingCount} bekleyen`, `${countryCountText} · ${pendingCount} pending`, `${countryCountText} · ${pendingCount} në pritje`, `${countryCountText} · ${pendingCount} în așteptare`) : copy("Giriş yaparak doğrulama durumunu gör", "Sign in to view verification status")}</small></div><Icon name="chevron" size={16} /></button>
      </div>
    </section>

    <section className="profile-section profile-settings" onKeyDown={revealTabbedPreference} aria-labelledby="profile-settings-heading">
      <div className="section-heading"><div><span>{copy("SANA GÖRE", "MAKE IT YOURS", "SIPAS TEJE")}</span><h2 id="profile-settings-heading" tabIndex={-1}>{copy("Tercihler ve gizlilik", "Preferences & privacy", "Preferencat dhe privatësia")}</h2></div></div>
      <details className="profile-preference-group" onToggle={revealOpenGroup}>
        <summary><span className="profile-preference-icon profile-feature-artwork"><TravelToolArtwork kind="alerts" size={56}/></span><span><strong>{copy("Bildirimler", "Notifications")}</strong><small>{copy("Uygulama içi ve telefon bildirimleri", "In-app and phone notifications")}</small></span><Icon name="chevron" size={18}/></summary>
      <h3 className="profile-notification-subheading">{copy("Bu cihaz", "This device", "Kjo pajisje")}</h3>
      <div className="settings-card">
        <label><span><Icon name="bell" size={19} /><em><strong>{copy("Uygulama içi bildirimler", "In-app notifications")}</strong><small>{copy("Rota ve vize güncellemeleri", "Route and visa updates")}</small></em></span><input type="checkbox" checked={preferences.inAppNotifications} onChange={(event) => updatePreference("inAppNotifications", event.target.checked)} /></label>
        <button disabled={pushBusy || pushState === "unsupported"} onClick={() => void togglePushSetting()}><span><Icon name="bell" size={19} /><em><strong>{copy("Telefon bildirimleri", "Phone notifications")}</strong><small>{pushStateText}</small></em></span>{pushBusy ? <span className="button-loader dark" /> : <Icon name="chevron" size={17} />}</button>
        {user && accessToken && <UpdateAnnouncementPreference accessToken={accessToken} pushEnabled={pushEnabled} pushBusy={pushBusy} />}
        {user && pushEnabled && (
          <button disabled={testBusy} onClick={() => void sendTestPush()}><span><Icon name="sparkles" size={19} /><em><strong>{copy("Test bildirimi gönder", "Send test notification")}</strong><small>{copy("Bildirimlerin bu cihazda çalıştığını doğrula", "Check that notifications work on this device")}</small></em></span>{testBusy ? <span className="button-loader dark" /> : <Icon name="chevron" size={17} />}</button>
        )}
      </div>
      {user && accessToken && <section className="profile-account-notifications" aria-labelledby="profile-account-notifications-title"><h3 className="profile-notification-subheading" id="profile-account-notifications-title">{copy("Hesabının bildirim türleri", "Your account notification types", "Llojet e njoftimeve të llogarisë")}</h3><NotificationPreferences key={user.id} accessToken={accessToken}/></section>}
      </details>
      <details className="profile-preference-group" onToggle={revealOpenGroup}><summary><span className="profile-feature-artwork"><TravelToolArtwork kind="settings" size={48}/></span><span><strong>{copy("Görünüm", "Appearance", "Pamja")}</strong><small>{copy("Tema ve yazı boyutu", "Theme and text size", "Tema dhe madhësia e tekstit")}</small></span><Icon name="chevron" size={18}/></summary><div className="profile-appearance-settings"><AppearancePicker/><TextSizePicker/></div></details>
      <details className="profile-preference-group" onToggle={revealOpenGroup}>
        <summary><span className="profile-preference-icon profile-feature-artwork"><TravelToolArtwork kind="privacy" size={56}/></span><span><strong>{copy("Gizlilik ve hesap", "Privacy & account", "Privatësia dhe llogaria")}</strong><small>{copy("Görünürlük, veri hakları ve yasal metinler", "Visibility, data rights and legal documents", "Dukshmëria, të drejtat e të dhënave dhe dokumentet ligjore")}</small></span><Icon name="chevron" size={18}/></summary>
      <div className="settings-card">
        {user && <label><span><Icon name="users" size={19} /><em><strong>{copy("Kaşifler Ligi'nde görün", "Appear in Explorer League")}</strong><small>{copy("Yalnız güvenli profil özeti paylaşılır", "Only a safe profile summary is shared")}</small></em></span><input type="checkbox" checked={profile?.optInLeaderboard || false} disabled={!profile || profileLoading || profileError || Boolean(profileBusy)} onChange={(event) => void toggleLeaderboard(event.target.checked)} /></label>}
        <button aria-haspopup="dialog" onClick={() => user && accessToken ? setBlocksOpen(true) : onOpenAccount()}><span><Icon name="unlock" size={19} /><em><strong>{copy("Engellenen kullanıcılar", "Blocked users")}</strong><small>{copy("Engellediğin kişileri gör ve engeli kaldır", "View and unblock people")}</small></em></span><Icon name="chevron" size={17} /></button>
        <button type="button" aria-haspopup="dialog" onClick={() => setLegalSlug("gizlilik-politikasi")}><span><Icon name="lock" size={19}/><em><strong>{copy("Gizlilik Politikası", "Privacy Policy", "Politika e privatësisë")}</strong><small>{copy("Veri kullanım bilgileri ve gizlilik hakların", "How data is used and your privacy rights", "Si përdoren të dhënat dhe të drejtat e privatësisë")}</small></em></span><Icon name="chevron" size={17}/></button>
        <button type="button" aria-haspopup="dialog" onClick={() => setLegalSlug("kullanim-sartlari")}><span><Icon name="book" size={19}/><em><strong>{copy("Kullanım Şartları", "Terms of Use", "Kushtet e përdorimit")}</strong><small>{copy("Hizmet koşullarını uygulama içinde oku", "Read the service terms in the app", "Lexo kushtet e shërbimit në aplikacion")}</small></em></span><Icon name="chevron" size={17}/></button>
        <button type="button" aria-haspopup="dialog" onClick={onOpenAccount}><span><Icon name="trash" size={19}/><em><strong>{copy("Hesap ve veri silme", "Account & data deletion", "Fshirja e llogarisë dhe të dhënave")}</strong><small>{copy("Hesap bölümünden uygulama içinde talep et", "Request it inside the account section", "Kërkoje nga seksioni i llogarisë në aplikacion")}</small></em></span><Icon name="chevron" size={17}/></button>
      </div>
      </details>
      <details className="profile-preference-group" onToggle={revealOpenGroup}>
        <summary><span className="profile-preference-icon profile-feature-artwork"><TravelToolArtwork kind="settings" size={56}/></span><span><strong>{copy("Uygulama ve yardım", "App & help", "Aplikacioni dhe ndihma")}</strong><small>{copy("Eğitim, destek ve uygulama ayarları", "Lessons, support and app settings", "Udhëzime, ndihmë dhe cilësimet e aplikacionit")}</small></span><Icon name="chevron" size={18}/></summary>
        <div className="settings-card">
          {TripRehearsal&&<button type="button" aria-haspopup="dialog" onClick={()=>setRehearsal(true)}><span><Icon name="plane" size={19}/><em>
            <strong>{locale==="ro"?"Simulează o călătorie":copy("Seyahat simülasyonu","Trip simulator","Simulimi i udhëtimit")}</strong>
            <small>TestFlight · İstanbul · Paris</small>
          </em></span><Icon name="chevron" size={17}/></button>}
          <button type="button" onClick={onOpenOnboarding}><span><Icon name="compass" size={19}/><em><strong>{copy("Nasıl kullanılır?", "How to use the app", "Si përdoret aplikacioni?")}</strong><small>{copy("Gerçek düğmeler üzerinde kısa ipuçları", "Short tips on the real controls", "Këshilla të shkurtra mbi kontrollet reale")}</small></em></span><Icon name="chevron" size={17}/></button>
          <button type="button" aria-haspopup="dialog" onClick={() => setSupportOpen(true)}><span><Icon name="message" size={19}/><em><strong>{copy("Destek ve sorun bildir", "Support & report a problem", "Ndihmë dhe raporto një problem")}</strong><small>{copy("Sorununu anlat, istersen ekran görüntüsü ekle", "Describe a problem and optionally add a screenshot", "Përshkruaj problemin dhe shto pamje ekrani nëse dëshiron")}</small></em></span><Icon name="chevron" size={17}/></button>
          <label><span><Icon name="sparkles" size={19} /><em><strong>{copy("Dokunma titreşimi", "Touch feedback")}</strong><small>{copy("Desteklenen cihazlarda hafif geri bildirim", "Gentle feedback on supported devices")}</small></em></span><input type="checkbox" checked={preferences.haptics} onChange={(event) => updatePreference("haptics", event.target.checked)} /></label>
          <button aria-haspopup="dialog" onClick={onOpenRelease}><span><Icon name="info" size={19} /><em><strong>{copy("Sürüm yenilikleri", "What's new")}</strong><small>{copy(`Build ${config.buildNumber} ile gelenleri gör`, `See what's included in Build ${config.buildNumber}`, `Shiko çfarë përfshin versioni ${config.buildNumber}`)}</small></em></span><Icon name="chevron" size={17} /></button>
        </div>
      <p className="profile-version">LetsGo2Travel {nativeVersion?.version || config.appVersion} · Build {nativeVersion?.build || config.buildNumber}<br/>{config.updateId} · {config.sourceCommit}</p>
      </details>
    </section>

    {blocksOpen && user && accessToken && <CommunityBlocksSheet key={user.id} accessToken={accessToken} onClose={() => setBlocksOpen(false)} onChanged={() => { if (active.current) { setProfileReload(value => value + 1); onNotice(copy("Kullanıcının engeli kaldırıldı.", "User unblocked.")); } }} />}
    {legalSlug && <LegalSheet open slug={legalSlug} onClose={() => setLegalSlug(null)} />}
    {TripRehearsal&&rehearsal&&<Suspense fallback={<Sheet open title="TestFlight" onClose={()=>setRehearsal(false)}><progress/></Sheet>}>
      <TripRehearsal onClose={()=>setRehearsal(false)}/>
    </Suspense>}
    {supportOpen && <SupportSheet key={ownerId || "guest"} open onClose={() => setSupportOpen(false)} accessToken={accessToken} ownerId={ownerId} screen="profile" />}

    {visitedOpen && <VisitedCountriesSheet
      visited={visitedCodes} busy={profileBusy}
      disabled={Boolean(profileBusy) || Boolean(user && (profileLoading || profileError || !profile))}
      onToggle={toggleCountry} onClose={() => setVisitedOpen(false)}
    />}

    <Sheet open={verificationOpen} title={copy("Belgeli Gezgin", "Verified Traveller")} onClose={() => setVerificationOpen(false)} size="large">
      <div className="verification-summary">
        <span className="profile-feature-artwork"><TravelToolArtwork kind="passport" size={56} /></span>
        <div><small>{t("SEYAHAT DOĞRULAMALARI", "TRAVEL VERIFICATIONS", "VERIFIKIMET E UDHËTIMIT", "VERIFICĂRI DE CĂLĂTORIE")}</small>
          <strong>{verificationStatusText || countryCountText}</strong>
          <p>{t("Her ülke bir kez sayılır. Konumla doğrulamak için dijital pasaportunu aç.",
            "Each country counts once. Open your digital passport to verify with location.",
            "Çdo shtet numërohet një herë. Hap pasaportën digjitale për verifikim me vendndodhje.",
            "Fiecare țară se numără o singură dată. Deschide pașaportul digital pentru verificare prin locație.")}</p>
        </div>
      </div>
      {verification.error && <button type="button" className="secondary-wide" disabled={verification.busy} onClick={() => void verification.run()}>
        {t("Konum damgalarını yeniden yükle", "Reload location stamps", "Ringarko vulat e vendndodhjes", "Reîncarcă ștampilele de locație")}
      </button>}
      {verification.seals.length > 0 && <div className="verification-list">
        {verification.seals.map(seal => <article key={seal.code}>
          <span className="verification-status status-approved"><Icon name="compass" size={17} /></span>
          <div>
            <strong>{countryName(seal.code, COUNTRY_LIST.find(c => c.alpha3===seal.code)?.name || seal.code)}</strong>
            <small>{t("Konumla doğrulandı", "Verified by location", "Verifikuar me vendndodhje", "Verificat prin locație")} · <time dateTime={seal.date}>{seal.date}</time></small>
          </div>
        </article>)}
      </div>}

      {user && accessToken && <VerificationForm
        accessToken={accessToken}
        onNotice={guardedNotice}
        onSubmitted={() => {
          if (active.current) setProfileReload(value => value + 1);
        }}
      />}

      <div className="verification-list">
        {verificationLoading && <p role="status">{copy("Doğrulamalar yükleniyor…", "Loading verifications…", "Duke ngarkuar verifikimet…")}</p>}
        {verificationError && <div className="info-box error" role="alert"><p>{copy("Doğrulamalar yüklenemedi. Başvuruların silinmedi; tekrar deneyebilirsin.", "Verifications could not load. Your submissions were not removed; try again.", "Verifikimet nuk u ngarkuan. Aplikimet nuk janë fshirë; provo sërish.")}</p><button type="button" onClick={() => setProfileReload(value => value + 1)}>{copy("Tekrar dene", "Retry", "Provo sërish")}</button></div>}
        {verifications.map((item) => <article key={item.id}>
          <span className={`verification-status status-${item.status || "pending"}`}><Icon name={item.status === "approved" ? "check" : item.status === "rejected" ? "close" : "info"} size={17} /></span>
          <div>
            <strong>{countryName(alpha3FromAlpha2(item.country_code || ""), item.country_name || item.country_code || copy("Seyahat belgesi", "Travel document"))}</strong>
            <small>{item.status === "approved" ? copy("Onaylandı", "Approved") : item.status === "rejected" ? copy("Reddedildi", "Rejected") : item.status === "expired" ? copy("Süresi doldu", "Expired") : copy("İnceleniyor", "Under review")}</small>
            {item.status === "rejected" && item.admin_note && <p className="verification-reject-note">{copy("Ret nedeni", "Reason")}: {item.admin_note}</p>}
          </div>
        </article>)}
        {!verificationStatusText && !verification.seals.length && !verifications.length && <div className="empty-state compact">
          <span><Icon name="shield" size={26} /></span>
          <strong>{t("Henüz doğrulama yok", "No verifications yet", "Ende pa verifikime", "Nicio verificare încă")}</strong>
          <p>{t("Dijital pasaportunda konumla doğrulama yapabilir veya buradan belge gönderebilirsin.",
            "Verify with location in your digital passport or submit a document here.",
            "Verifiko me vendndodhje në pasaportën digjitale ose dërgo një dokument këtu.",
            "Verifică prin locație în pașaportul digital sau trimite un document aici.")}</p>
        </div>}
      </div>
    </Sheet>
  </div>;
}

// Own the filter inside the open sheet. Typing must not re-render the public
// profile, travel memories or verification history behind it.
function VisitedCountriesSheet({ visited, busy, disabled, onToggle, onClose }: {
  visited: ReadonlySet<string>;
  busy: string;
  disabled: boolean;
  onToggle: (country: Country) => void;
  onClose: () => void;
}) {
  const { copy, countryName } = useI18n();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(60);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const nextRow = useRef<number | null>(null);
  const entries = useMemo(() => COUNTRY_LIST.map(country => {
    const label = countryName(country.alpha3, country.name);
    return { country, label, terms: normalizeSearchText(`${country.name} ${label}`) };
  }), [countryName]);
  const term = normalizeSearchText(query);
  const matches = useMemo(() => {
    if (!term) return entries;
    const code = term.toUpperCase();
    const exact = entries.find(item => item.country.alpha3 === code);
    const names = entries.filter(item => item !== exact && item.terms.includes(term));
    return exact ? [exact, ...names] : names;
  }, [entries, term]);

  const search = (value: string) => {
    nextRow.current = null;
    if (results.current) results.current.scrollTop = 0;
    setLimit(60);
    setQuery(value);
  };
  const clear = () => {
    search("");
    input.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const index = nextRow.current;
    if (index === null) return;
    nextRow.current = null;
    const row = results.current?.querySelectorAll<HTMLButtonElement>(".visited-country-list > button")[index];
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [limit]);

  return <Sheet open title={copy("Ziyaret ettiğim ülkeler", "Countries I've visited")} onClose={onClose} size="large" className="country-picker-dialog visited-editor">
    <div className="country-picker-sheet">
      <div className="country-picker-search">
        <Icon name="search" size={18} />
        <input ref={input} id="visited-country-search" type="search" autoComplete="off" value={query}
          aria-label={copy("Ülke ara", "Search countries")} placeholder={copy("Ülke ara", "Search countries")}
          onChange={event => search(event.target.value)} />
        {query && <button type="button" aria-label={copy("Aramayı temizle", "Clear search")} onClick={clear}><Icon name="close" size={17} /></button>}
      </div>
      <p className="country-picker-result-count" role="status">{matches.length === 0
        ? copy("Ülke bulunamadı", "No countries found", "Nuk u gjet asnjë shtet")
        : matches.length === 1 ? copy("1 ülke", "1 country", "1 shtet")
          : copy(`${matches.length} ülke`, `${matches.length} countries`, `${matches.length} shtete`)}</p>
      <div ref={results} className="country-picker-options">
        {matches.length === 0 ? <div className="country-picker-empty">
          <Icon name="search" size={28} />
          <button className="secondary-button" type="button" onClick={clear}>{copy("Aramayı temizle", "Clear search")}</button>
        </div> : <>
          {!term && <p className="visited-helper">{copy("Gittiğin ülkelere dokun. Giriş yaptıysan seçimlerin web seyahat haritanla da eşitlenir.", "Tap the countries you've visited. When signed in, your choices sync with your web travel map.")}</p>}
          <div className="visited-country-list">
            {matches.slice(0, limit).map(({ country, label }) => {
              const selected = visited.has(country.alpha3);
              const saving = busy === `country-${country.alpha3}`;
              return <button type="button" className={selected ? "selected" : ""} key={country.alpha3}
                aria-pressed={selected} aria-busy={saving} disabled={disabled} onClick={() => onToggle(country)}>
                <span><Icon name={selected ? "check" : "plus"} size={17} /></span>
                <strong>{label}</strong>
                <small>{saving ? copy("Kaydediliyor", "Saving") : country.alpha3}</small>
              </button>;
            })}
          </div>
          {limit < matches.length && <div className="visited-more">
            <button className="country-load-more" type="button" onClick={() => { nextRow.current = limit; setLimit(limit + 60); }}>
              {copy("Daha fazla ülke göster", "Show more countries")}
              <span>{copy(`${matches.length - limit} kaldı`, `${matches.length - limit} left`, `Edhe ${matches.length - limit}`)}</span>
            </button>
          </div>}
        </>}
      </div>
    </div>
  </Sheet>;
}
