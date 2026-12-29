import { formatAppDate } from "../lib/localeFormatting";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CountryFlag } from "../components/CountryFlag";
import { CountryPicker } from "../components/CountryPicker";
import { Icon, type IconName } from "../components/Icon";
import { TravelToolArtwork } from "../components/TravelToolArtwork";
import { Sheet } from "../components/Sheet";
import { CommunityBlocksSheet, CommunitySafetySheet } from "../components/CommunitySafetySheet";
import { CommunityPostPhoto } from "../components/CommunityPostPhoto";
import { CommunityProfileSheet } from "../components/CommunityProfileSheet";
import { JoinedEventChats } from "../components/EventCompanionsPanel";
import type { JoinedEventChat } from "../lib/eventCommunity";
import { SocialHub } from "../components/SocialHub";
import { ForumTranslation } from "../components/ForumTranslation";
import { createId } from "../lib/id";
import type { SocialPlace } from "../lib/social";
import { CommunityAvatar } from "../components/CommunityAvatar";
import { OfficialBadge } from "../components/OfficialBadge";
import { SupportSheet } from "../components/SupportSheet";
import { COUNTRY_LIST } from "../data/countries";
import { alpha2FromAlpha3 } from "../data/countryIso";
import { communityRegions, matchesCommunityRegion, type CommunityRegionId } from "../data/communityDiscovery";
import { readCommunityFollows, writeCommunityFollows } from "../lib/communityPreferences";
import { prepareCommunityPhoto } from "../lib/communityPhoto";
import { ApiError, requestJson } from "../lib/api";
import {
  communityCount as count,
  communityProfileKey,
  communityText as text,
  listCommunityPage,
  type CommunityQuestion,
  type CommunitySafetyTarget,
} from "../lib/community";
import { openExternal } from "../lib/native";
import type { AuthUser, ViewId } from "../types";
import { useI18n } from "../lib/i18n";
import communityCover from "../assets/community-reference/community-hero.webp";
import leagueCover from "../assets/community-reference/league-banner.webp";
import cappadocia from "../assets/home-reference/cappadocia.webp";
import bali from "../assets/home-reference/bali.webp";
import tokyo from "../assets/destination-artwork/tokyo.webp";
import "./reference-community-profile.css";
import "./reference-community.css";
import "./community-motion.css";
import "../components/feature-entry-artwork.css";

type CommunityTab = "feed" | "following" | "groups";

// Soru formunda ülke SEÇİLİR (kod yazılmaz); ada göre sıralı, bayraklı.
type CommunityAnswer = {
  id: string;
  body: string;
  createdAt: string;
  username: string;
  authorId: string | null;
  isStarter?: boolean;
  isOfficial?: boolean;
  visitBadge?: string;
  profileKey?: string | null;
  avatarUrl?: string | null;
};

type ReplyOperation = { body: string; requestId: string };
type ReplyDraft = { body: string; revision: number; operation: ReplyOperation | null };

type CommunityQuestionDetail = Omit<CommunityQuestion, "answerCount"> & {
  answers: CommunityAnswer[];
  totalAnswerCount?: number;
  shownAnswerCount?: number;
  hiddenAnswerCount?: number;
  hasFullAccess?: boolean;
  openDiscussion?: boolean;
  nextOffset?: number | null;
};

type CommunityScreenProps = {
  online?: boolean;
  user: AuthUser | null;
  accessToken: string;
  initialCountryCode?: string;
  initialLeagueRequest?: number;
  onLeagueRequestHandled?: () => void;
  onOpenAccount: () => void;
  onNotice: (message: string) => void;
  onNavigate: (view: ViewId) => void;
  onSearchDestination: (query: string) => void;
  onCompleteProfile?: (chat: JoinedEventChat) => void;
  profileChat?: JoinedEventChat | null;
  onProfileChatHandled?: () => void;
  onAddSocialPlace?: (place: SocialPlace) => void;
  initialSocialPostId?: string;
  initialSocialCommentId?: string;
  initialSocialProfileKey?: string;
  onSocialIntentHandled?: () => void;
  initialQuestionId?: string;
  onQuestionIntentHandled?: () => void;
};

export type CommunityLeader = {
  username: string;
  visitedCount: number;
  points: number;
  level: string;
  verified: boolean;
};

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function normalizeLeader(value: unknown): CommunityLeader | null {
  const item = record(value);
  const username = text(item.username, 40);
  if (!username) return null;

  // Doğrulama rozeti yalnızca API açıkça boolean true döndürürse görünür.
  // Ziyaret/puan/seviye değerlerinden doğrulama sonucu türetilmez.
  const verified = item.verified === true
    || item.is_verified === true
    || item.documented_traveler === true
    || item.documentedTraveler === true;

  return {
    username,
    visitedCount: count(item.visitedCount ?? item.visited_count),
    points: count(item.points),
    level: text(item.level, 80),
    verified,
  };
}

function formatQuestionDate(value: string, locale = "tr-TR") {
  try {
    return formatAppDate(new Date(value), locale, { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return value;
  }
}

function questionScopeLabel(countryCode: string, countryLabels: ReadonlyMap<string, string>, general = "Genel") {
  const normalizedCode = countryCode.toUpperCase();
  const label = countryLabels.get(normalizedCode) || countryCode;
  return normalizedCode === "ZZ"
    ? <><span className="community-world-flag" aria-hidden="true"><Icon name="globe" size={18}/></span><b>{general}</b></>
    : <><CountryFlag code={countryCode} label={label} className="community-scope-flag" /><b>{label}</b></>;
}

function userName(user: AuthUser | null) {
  if (!user) return "";
  return text(
    user.user_metadata?.username
      || user.user_metadata?.preferred_username
      || user.email?.split("@")[0],
    40,
  );
}

function initials(username: string) {
  return username.split(/[._\s-]+/).filter(Boolean).slice(0, 2)
    .map(part => part.slice(0, 1).toLocaleUpperCase("tr-TR")).join("") || "K";
}

type CountryLocale = Pick<ReturnType<typeof useI18n>, "locale" | "countryName">;

function buildCountryDirectory({ locale, countryName }: CountryLocale) {
  const countryIndex = COUNTRY_LIST.map(country => {
    const name = countryName(country.alpha3, country.name);
    return { name, alpha2: alpha2FromAlpha3(country.alpha3), searchName: name.toLocaleLowerCase(locale) };
  }).filter(country => /^[A-Z]{2}$/.test(country.alpha2))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  return {
    locale, countryName, countryIndex,
    questionCountryOptions: countryIndex.map(({ alpha2, name }) => ({ code: alpha2, flagCode: alpha2, name })),
    questionCountryLabels: new Map(countryIndex.map(country => [country.alpha2, country.name])),
  };
}

// Only the public directory survives a tab switch. Follows and feed rows
// stay inside the component keyed to the current account.
let lastDirectory: ReturnType<typeof buildCountryDirectory> | undefined;
function countryDirectory(language: CountryLocale) {
  if (lastDirectory?.locale !== language.locale || lastDirectory.countryName !== language.countryName) {
    lastDirectory = buildCountryDirectory(language);
  }
  return lastDirectory;
}

export function CommunityScreen(props: CommunityScreenProps) {
  return <CommunityScreenForAccount key={props.user?.id || "guest"} {...props} />;
}

function CommunityScreenForAccount({ user, accessToken, online = true, initialCountryCode = "", initialLeagueRequest = 0, onLeagueRequestHandled, onOpenAccount, onNotice, onNavigate, onSearchDestination, onAddSocialPlace, initialSocialPostId, initialSocialCommentId, initialSocialProfileKey, onSocialIntentHandled, initialQuestionId, onQuestionIntentHandled, onCompleteProfile, profileChat, onProfileChatHandled }: CommunityScreenProps) {
  const language = useI18n();
  const { copy, dateLocale, locale } = language;
  const { countryIndex, questionCountryOptions, questionCountryLabels } = countryDirectory(language);
  const [tab, setTab] = useState<CommunityTab>("feed");
  const [mode, setMode] = useState<"social" | "forum" | "chats">(() => profileChat ? "chats" : initialSocialPostId ? "social" : "forum");
  const [socialRevision, setSocialRevision] = useState(0);
  const [followingKind, setFollowingKind] = useState<"people" | "countries">("people");
  const followingPeople = tab === "following" && followingKind === "people";
  const [profileKey, setProfileKey] = useState<string | null>(null);
  const [leagueOpen, setLeagueOpen] = useState(false);
  const handledLeagueRequest = useRef(0);
  const [region, setRegion] = useState<CommunityRegionId>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [socialQuery, setSocialQuery] = useState("");
  const [groupSearch, setGroupSearch] = useState("");
  const [chatSearch, setChatSearch] = useState("");
  const [sort, setSort] = useState("newest");
  const [followedCountries, setFollowedCountries] = useState(() => readCommunityFollows(user?.id || null));
  const searchInput = useRef<HTMLInputElement>(null);
  const [leaders, setLeaders] = useState<CommunityLeader[]>([]);
  const [leagueUpdatedAt, setLeagueUpdatedAt] = useState("");
  const leagueLoadedAt = useRef(0);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [questions, setQuestions] = useState<CommunityQuestion[]>([]);
  const [feedForPeople, setFeedForPeople] = useState(false);
  const [feedLoading, setFeedLoading] = useState(true);
  const [serverSearch, setServerSearch] = useState<string | null>(null);
  const [feedNextOffset, setFeedNextOffset] = useState<number | null>(null);
  const [answersLoading, setAnswersLoading] = useState(false);
  const [answersError, setAnswersError] = useState("");
  const [feedError, setFeedError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [countryFilter, setCountryFilter] = useState(() => /^[A-Z]{2}$/.test(initialCountryCode) ? initialCountryCode : "");
  const [questionOpen, setQuestionOpen] = useState(false);
  const [countryCode, setCountryCode] = useState("");
  const [questionTitle, setQuestionTitle] = useState("");
  const [questionBody, setQuestionBody] = useState("");
  const [questionPhoto, setQuestionPhoto] = useState("");
  const [photoPreparing, setPhotoPreparing] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const photoInput = useRef<HTMLInputElement>(null);
  const photoSelection = useRef(0);
  const postPending = useRef(false);
  const [posting, setPosting] = useState(false);
  const [detailId, setDetailId] = useState("");
  const [detail, setDetail] = useState<CommunityQuestionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [answerBody, setAnswerBody] = useState("");
  const [answerPosting, setAnswerPosting] = useState(false);
  const answerInput = useRef<HTMLTextAreaElement>(null);
  const answerPending = useRef(false);
  // Text and its retry identity stay in this account's mounted screen only.
  // Closing a sheet, opening another topic or changing language does not erase
  // them; account changes discard the keyed instance and its private drafts.
  const answerDrafts = useRef(new Map<string, ReplyDraft>());
  const answerRevision = useRef(0);
  const currentDetailId = useRef("");
  const questionOperation = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [safetyTarget, setSafetyTarget] = useState<CommunitySafetyTarget | null>(null);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const active = useRef(true);
  const detailGeneration = useRef(0);
  const profileRefreshGeneration = useRef(0);
  const requestGeneration = useRef(0);
  const feedOnline = useRef(online);
  const feedGeneration = useRef(0);
  const feedController = useRef<AbortController | null>(null);
  const currentUsername = useMemo(() => userName(user).toLocaleLowerCase("tr-TR"), [user]);
  const shownAnswerCount = detail?.answers.length || 0;
  const answerRemaining = 4000 - answerBody.length;
  const hiddenAnswerCount = count(detail?.hiddenAnswerCount);
  const totalAnswerCount = Math.max(
    count(detail?.totalAnswerCount),
    shownAnswerCount + hiddenAnswerCount,
  );
  const feedCountries = useMemo(() => {
    const codes = Array.from(new Set(questions.map((question) => question.countryCode)));
    if (countryFilter && !codes.includes(countryFilter)) codes.unshift(countryFilter);
    return codes.slice(0, 8);
  }, [countryFilter, questions]);
  const searchableQuestions = useMemo(() => new Map(questions.map(question => [
    question, [question.title, question.body, question.username, questionCountryLabels.get(question.countryCode)].join(" ").toLocaleLowerCase(locale),
  ])), [locale, questionCountryLabels, questions]);
  const filteredQuestions = useMemo(() => {
    if (followingPeople !== feedForPeople) return [];
    const query = search.trim().toLocaleLowerCase(locale);
    return questions.filter(question => (!countryFilter || question.countryCode === countryFilter)
      && matchesCommunityRegion(question.countryCode, region)
      && (tab !== "following" || followingKind !== "countries" || followedCountries.includes(question.countryCode))
      && (sort !== "unanswered" || question.answerCount === 0)
      && (!query || serverSearch === search || searchableQuestions.get(question)?.includes(query)))
      .sort((a, b) => sort === "answered" ? b.answerCount - a.answerCount || b.createdAt.localeCompare(a.createdAt) : b.createdAt.localeCompare(a.createdAt));
  }, [countryFilter, feedForPeople, followedCountries, followingKind, followingPeople, locale, questions, region, search, searchableQuestions, serverSearch, sort, tab]);
  const regions = useMemo(() => communityRegions(locale), [locale]);
  const groups = useMemo(() => {
    if (mode !== "forum" || tab !== "groups") return [];
    const query = groupSearch.trim().toLocaleLowerCase(locale);
    return countryIndex.filter(country => matchesCommunityRegion(country.alpha2, region) && country.searchName.includes(query));
  }, [countryIndex, groupSearch, locale, mode, region, tab]);
  const tabs: { id: CommunityTab; label: string; icon: IconName }[] = [
    { id: "feed", label: copy("Soru & Cevap", "Questions & Answers", "Pyetje & Përgjigje"), icon: "info" },
    { id: "following", label: copy("Takip Ettiklerim", "Following"), icon: "users" },
    { id: "groups", label: copy("Ülke Grupları", "Country Groups"), icon: "globe" },
  ];
  const inspirations = [
    { image: cappadocia, query: "Kapadokya", label: copy("Seyahat rotası", "Travel route"), title: copy("Kapadokya’da yeni bir sabah", "A new morning in Cappadocia"), body: copy("Peri bacaları, vadiler ve gökyüzünü renklendiren balonlar. Kendi rotanı oluştur.", "Fairy chimneys, valleys and colourful balloons. Build your own route."), country: copy("Türkiye", "Turkey"), code: "TR" },
    { image: tokyo, query: "Tokyo", label: copy("Şehir keşfi", "City discovery"), title: copy("Japonya’nın iki farklı yüzü", "Discover two sides of Japan"), body: copy("Tokyo’nun hareketli sokaklarından sakin tapınaklara. Keşfetmeye buradan başla.", "From lively Tokyo streets to quiet temples. Start exploring here."), country: copy("Japonya", "Japan"), code: "JP" },
    { image: bali, query: "Bali", label: copy("İlham al", "Find inspiration"), title: copy("Bali’de adanın ritmini yakala", "Find your island rhythm in Bali"), body: copy("Yeşilin ve mavinin buluştuğu rotalar. Bir sonraki seyahatine ilham bul.", "Where green meets blue. Find inspiration for your next journey."), country: copy("Endonezya", "Indonesia"), code: "ID" },
  ];
  const startQuestion = () => {
    if (!user || !accessToken) return onOpenAccount();
    if (countryFilter && countryFilter !== "ZZ") setCountryCode(countryFilter);
    setQuestionOpen(true);
  };
  const toggleFollow = (code: string) => {
    const next = followedCountries.includes(code) ? followedCountries.filter(item => item !== code) : [...followedCountries, code];
    if (!writeCommunityFollows(user?.id || null, next)) return onNotice(copy("Tercihin kaydedilemedi. Tekrar dene.", "Your preference could not be saved. Try again."));
    setFollowedCountries(next);
  };

  const groupScope = mode === "forum" && tab === "groups";
  const scopedSearch = mode === "chats" ? chatSearch : mode === "social" ? socialQuery : groupScope ? groupSearch : search;
  const setScopedSearch = mode === "chats" ? setChatSearch : mode === "social" ? setSocialQuery : groupScope ? setGroupSearch : setSearch;
  const searchLabel = mode === "chats" ? locale === "ro" ? "Caută conversații" : copy("Sohbetlerde ara", "Search chats", "Kërko biseda")
    : mode === "social" ? copy("Gönderilerde ara", "Search posts", "Kërko postime")
      : groupScope ? locale === "ro" ? "Caută grupuri de țară" : copy("Ülke gruplarında ara", "Search country groups", "Kërko grupe vendesh")
        : copy("Soru ve cevaplarda ara", "Search questions and answers", "Kërko pyetje dhe përgjigje");
  const searchEntry = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    setSearchOpen(false);
    setScopedSearch("");
    window.requestAnimationFrame(() => searchEntry.current?.focus({ preventScroll: true }));
  };
  // Switching sections updates the query without summoning the keyboard again.
  useEffect(() => { if (searchOpen) searchInput.current?.focus(); }, [searchOpen]);
  useEffect(() => {
    if (mode !== "forum") return;
    const selected = document.getElementById(`community-tab-${tab}`);
    const strip = selected?.parentElement;
    if (!selected || !strip || strip.scrollWidth <= strip.clientWidth) return;
    const left = selected.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    const clipped = left < 0 ? left : Math.max(0, left + selected.offsetWidth - strip.clientWidth);
    if (clipped) strip.scrollBy({ left: clipped, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, [mode, tab, locale]);
  useEffect(() => { if (profileChat) setMode("chats"); }, [profileChat]);

  useEffect(() => {
    if (initialLeagueRequest <= 0 || initialLeagueRequest === handledLeagueRequest.current) return;
    handledLeagueRequest.current = initialLeagueRequest;
    setLeagueOpen(true);
    onLeagueRequestHandled?.();
  }, [initialLeagueRequest, onLeagueRequestHandled]);

  useEffect(() => {
    setCountryFilter(/^[A-Z]{2}$/.test(initialCountryCode) ? initialCountryCode : "");
    if (initialCountryCode) setMode("forum");
  }, [initialCountryCode]);
  useEffect(() => {
    if (initialSocialProfileKey) { setProfileKey(initialSocialProfileKey); onSocialIntentHandled?.(); }
    if (initialSocialPostId) setMode("social");
  }, [initialSocialProfileKey, initialSocialPostId]);

  const openGroup = (code: string) => {
    setCountryFilter(code);
    setRegion("all");
    setSearch("");
    setTab("feed");
    // The previous scroll offset may be hundreds of groups down the page.
    window.requestAnimationFrame(() => {
      const context = document.getElementById("community-selected-country");
      context?.focus({ preventScroll: true });
      context?.scrollIntoView?.({ block: "center", behavior: "instant" });
    });
  };

  const selectTab = (nextTab: CommunityTab) => {
    setTab(nextTab);
    window.requestAnimationFrame(() => document.getElementById(`community-tab-${nextTab}`)?.focus());
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.findIndex(item => item.id === tab);
    selectTab(tabs[event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length].id);
  };

  const load = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    leagueLoadedAt.current = Date.now();
    setError("");
    try {
      const response = await requestJson<{ data?: unknown; generatedAt?: string }>("/api/kasifler-ligi", { timeoutMs: 15_000 });
      if (generation !== requestGeneration.current) return;
      if (!Array.isArray(response.data)) throw new Error("invalid_league_response");
      const rows = response.data.slice(0, 100);
      leagueLoadedAt.current = Date.now();
      setLeagueUpdatedAt(response.generatedAt || new Date().toISOString());
      setLeaders(rows.flatMap((item) => {
        const leader = normalizeLeader(item);
        return leader ? [leader] : [];
      }));
    } catch {
      if (generation === requestGeneration.current) {
        setError(copy("Gezgin sıralaması şu anda yüklenemedi. Bağlantını kontrol edip tekrar dene.", "The traveller ranking could not be loaded. Check your connection and try again."));
      }
    } finally {
      if (generation === requestGeneration.current) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, [copy]);

  const feedCountriesKey = useMemo(() => {
    if (!countryFilter && region === "all" && (tab !== "following" || followingKind !== "countries")) return "";
    return [...countryIndex.map(country => country.alpha2), "ZZ"].filter(code => (!countryFilter || code === countryFilter)
      && matchesCommunityRegion(code, region) && (tab !== "following" || followingKind !== "countries" || followedCountries.includes(code))).join(",") || "NONE";
  }, [countryFilter, region, tab, followingKind, countryIndex, followedCountries]);
  const searchCountryKey = useMemo(() => {
    const query = search.trim().toLocaleLowerCase(locale);
    return query ? countryIndex.filter(country => country.searchName.includes(query)).map(country => country.alpha2).join(",") : "";
  }, [countryIndex, search, locale]);
  const cancelFeed = useCallback(() => {
    feedGeneration.current += 1;
    feedController.current?.abort();
    feedController.current = null;
  }, []);
  const loadFeed = useCallback(async (offset = 0) => {
    // A delayed update can request a refresh after connectivity was lost.
    if (!active.current || !feedOnline.current) return;
    cancelFeed();
    const generation = feedGeneration.current;
    const controller = new AbortController();
    feedController.current = controller;
    setFeedLoading(true);
    setFeedError("");
    setMoreError("");
    if (!offset) setFeedNextOffset(null);
    try {
      const next = feedCountriesKey === "NONE" || (followingPeople && !accessToken) ? { data: [], nextOffset: null } : await listCommunityPage(accessToken, {
        signal: controller.signal,
        countries: feedCountriesKey ? feedCountriesKey.split(",") : undefined, searchCountries: searchCountryKey ? searchCountryKey.split(",") : undefined, search, offset, following: followingPeople,
      });
      if (generation !== feedGeneration.current) return;
      setQuestions(previous => offset ? [...previous, ...next.data.filter(item => !previous.some(old => old.id === item.id))] : next.data);
      setFeedForPeople(followingPeople);
      setFeedNextOffset(next.nextOffset);
      setServerSearch(search);
    } catch {
      if (generation === feedGeneration.current) {
        const showError = offset ? setMoreError : setFeedError;
        showError(copy("Topluluk akışı şu anda yüklenemedi. Bağlantını kontrol edip tekrar dene.", "The community feed could not be loaded. Check your connection and try again."));
      }
    } finally {
      if (generation === feedGeneration.current) {
        feedController.current = null;
        setFeedLoading(false);
      }
    }
  }, [accessToken, cancelFeed, copy, feedCountriesKey, followingPeople, search, searchCountryKey]);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      requestGeneration.current += 1;
      cancelFeed();
      detailGeneration.current += 1;
    };
  }, [cancelFeed]);

  const feedVisible = mode === "forum" && !groupScope;
  useEffect(() => {
    feedOnline.current = online;
    if (!feedVisible) return;
    if (!online) {
      // Prior cleanup already invalidated the in-flight page and its timer.
      // Keep the visible posts searchable until this query can be reloaded.
      setFeedLoading(false);
      setFeedError("");
      setMoreError("");
      setFeedNextOffset(null);
      return;
    }
    // Local results update immediately. Invalidate the previous page while
    // waiting for typing to settle so its offset cannot leak into this query.
    let timer: number | undefined;
    if (search.trim()) {
      setFeedLoading(true);
      setFeedError("");
      setMoreError("");
      setFeedNextOffset(null);
      timer = window.setTimeout(() => void loadFeed(), 220);
    } else void loadFeed();
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      cancelFeed();
    };
  }, [cancelFeed, feedVisible, loadFeed, online, search]);

  useEffect(() => {
    // Lig verisi, kullanıcı yalnız akışa bakarken gereksiz bir ağ ve veri
    // tabanı isteği oluşturmasın. İlk kez Lig sekmesi açıldığında yüklenir.
    if (leagueOpen && (!loaded || (leagueLoadedAt.current > 0 && Date.now() - leagueLoadedAt.current > 60_000)) && !loading) void load();
  }, [load, loaded, loading, leagueOpen]);

  const updateAnswerDraft = (body: string) => {
    if (!detailId) return;
    const previous = answerDrafts.current.get(detailId);
    answerDrafts.current.set(detailId, {
      body, revision: ++answerRevision.current,
      operation: previous?.operation?.body === body.trim() ? previous.operation : null,
    });
    setAnswerBody(body);
  };

  const openDetail = useCallback(async (questionId: string) => {
    const generation = ++detailGeneration.current;
    currentDetailId.current = questionId;
    setDetailId(questionId);
    setDetail(null);
    setAnswersLoading(false);
    setAnswersError("");
    setDetailError("");
    setAnswerBody(answerDrafts.current.get(questionId)?.body || "");
    setDetailLoading(true);
    try {
      const response = await requestJson<{ data?: CommunityQuestionDetail }>(`/api/country-community/questions/${encodeURIComponent(questionId)}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        timeoutMs: 15_000,
      });
      if (generation !== detailGeneration.current) return;
      if (!response.data) throw new Error(copy("Soru bulunamadı.", "Question not found."));
      setDetail(response.data);
    } catch (requestError) {
      if (generation === detailGeneration.current) {
        setDetailError(locale === "tr" && requestError instanceof ApiError && requestError.message ? requestError.message : copy("Soru detayı yüklenemedi. Tekrar dene.", "Question details could not be loaded. Try again."));
      }
    } finally {
      if (generation === detailGeneration.current) setDetailLoading(false);
    }
  }, [accessToken, copy, locale]);

  const requestedQuestion = useRef<string | null>(null);
  useEffect(() => {
    if (!initialQuestionId) { requestedQuestion.current = null; return; }
    if (requestedQuestion.current === initialQuestionId) return;
    requestedQuestion.current = initialQuestionId;
    setMode("forum");
    void openDetail(initialQuestionId);
    onQuestionIntentHandled?.();
  }, [initialQuestionId, onQuestionIntentHandled, openDetail]);

  const loadMoreAnswers = async () => {
    if (!detail || detail.nextOffset == null || answersLoading) return;
    const generation = detailGeneration.current;
    setAnswersLoading(true);
    setAnswersError("");
    try {
      const response = await requestJson<{ data?: CommunityQuestionDetail }>(`/api/country-community/questions/${encodeURIComponent(detail.id)}?offset=${detail.nextOffset}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined, timeoutMs: 15_000,
      });
      if (generation !== detailGeneration.current) return;
      if (!response.data || response.data.id !== detail.id) throw new Error("invalid_reply_page");
      const page = response.data;
      setDetail(previous => {
        if (!previous) return previous;
        const answers = page.hasFullAccess === false ? page.answers : [...previous.answers, ...page.answers.filter(answer => !previous.answers.some(old => old.id === answer.id))];
        return { ...page, answers, shownAnswerCount: answers.length };
      });
    } catch {
      if (generation === detailGeneration.current) setAnswersError(copy("Diğer cevaplar yüklenemedi. Tekrar dene.", "More replies could not be loaded. Try again.", "Përgjigjet e tjera nuk u ngarkuan. Provo sërish."));
    } finally {
      if (generation === detailGeneration.current) setAnswersLoading(false);
    }
  };

  const closeDetail = () => {
    detailGeneration.current += 1;
    currentDetailId.current = "";
    setDetailId("");
    setDetail(null);
    setAnswersLoading(false);
    setAnswersError("");
    setDetailError("");
    setAnswerBody("");
    setUnlocking(false);
  };

  const openSafety = useCallback((target: CommunitySafetyTarget) => {
    if (!user || !accessToken) return onOpenAccount();
    if (target.authorId === user.id) return;
    setSafetyTarget(target);
  }, [user, accessToken, onOpenAccount, setSafetyTarget]);

  const authorButton = useCallback((item: CommunityAnswer | CommunityQuestion) => {
    const key = communityProfileKey(item);
    const content = <><CommunityAvatar username={item.username} avatarUrl={item.avatarUrl}/><strong>@{item.username}<OfficialBadge isOfficial={item.isOfficial} /></strong></>;
    return key ? <button type="button" className="community-author-button" aria-haspopup="dialog"
      onClick={() => setProfileKey(key)}
      aria-label={copy(`@${item.username} profilini aç`, `Open @${item.username}'s profile`, `Hap profilin e @${item.username}`)}
    >{content}</button> : <span className="community-author-self">{content}</span>;
  }, [copy]);

  const postByline = useCallback((item: CommunityAnswer | CommunityQuestion, scopeCountry: string) => <div className="community-post-byline cs-post-identity">
    {authorButton(item)}
    {"visitBadge" in item && !!scopeCountry && scopeCountry!=="ZZ" && item.visitBadge===scopeCountry &&
      <span className="community-visit-badge">{locale==="ro"?"✓ Vizită verificată":copy("✓ Ziyaret doğrulandı","✓ Visit verified","✓ Vizitë e verifikuar")}</span>}
    <p className="community-post-context"><time dateTime={item.createdAt}>{formatQuestionDate(item.createdAt, dateLocale)}</time><span className="community-meta-separator" aria-hidden="true">·</span><span className="community-post-country" aria-label={locale === "ro" ? "Țara subiectului" : copy("Konu ülkesi", "Topic country", "Vendi i temës")}>{questionScopeLabel(scopeCountry, questionCountryLabels, copy("Genel", "General"))}</span></p>
  </div>, [authorButton, copy, dateLocale, locale, questionCountryLabels]);

  // Filtering and sorting only select existing elements. Opening a discussion or
  // typing a draft must not rebuild the list or reformat every date behind it.
  const cardsByQuestion = useMemo(() => feedVisible ? new Map(questions.map(question => [question, <article key={question.id}>
    <header className="community-meta-header">{postByline(question, question.countryCode)}
      {question.authorId !== user?.id && <button type="button" className="cs-post-options" aria-haspopup="dialog" aria-label={copy(`@${question.username} için kullanıcı seçenekleri`, `User options for @${question.username}`, `Veprimet për përdoruesin @${question.username}`)} onClick={() => openSafety({ targetType: "question", targetId: question.id, authorId: question.authorId, username: question.username })}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/></svg></button>}
    </header>
    {question.photoUrl && <CommunityPostPhoto photoUrl={question.photoUrl} accessToken={accessToken} alt={copy(`${question.username} tarafından paylaşılan fotoğraf: ${question.title}`, `Photo shared by ${question.username}: ${question.title}`, `Fotografi e ndarë nga ${question.username}: ${question.title}`)}/>}
    <ForumTranslation text={question.body} title={question.title} accessToken={accessToken}>{(display, displayTitle) => <button type="button" className="community-question-open" aria-haspopup="dialog" onClick={() => void openDetail(question.id)} aria-label={copy(`Soruyu aç: ${displayTitle}`, `Open question: ${displayTitle}`, `Hap pyetjen: ${displayTitle}`)}><h3>{displayTitle}</h3><p>{display}</p></button>}</ForumTranslation>
    <footer><button type="button" className="cs-post-answers" aria-haspopup="dialog" aria-label={copy(`${question.answerCount} yanıt: ${question.title}`, `${question.answerCount} replies: ${question.title}`, `${question.answerCount} përgjigje: ${question.title}`)} onClick={() => void openDetail(question.id)}><Icon name="message" size={18}/><span>{copy(`${question.answerCount} yanıt`, `${question.answerCount} replies`, `${question.answerCount} përgjigje`)}</span><Icon name="chevron" size={17}/></button></footer>
  </article>])) : null,
    [accessToken, copy, feedVisible, questions, openDetail, openSafety, postByline, user?.id]);
  const feedCards = useMemo(() => filteredQuestions.map(question => cardsByQuestion?.get(question)), [cardsByQuestion, filteredQuestions]);

  const contentOptions = (item: CommunityAnswer | CommunityQuestion, targetType: "question" | "answer") => item.authorId !== user?.id && <button type="button" className="community-content-options" aria-haspopup="dialog"
    aria-label={targetType === "answer"
      ? copy(`@${item.username} kullanıcısının bu cevabı için seçenekler`, `Options for this answer by @${item.username}`, `Opsionet për këtë përgjigje nga @${item.username}`)
      : copy("Bu paylaşım için seçenekler", "Options for this post", "Opsionet për këtë postim")}
    onClick={() => openSafety({ targetType, targetId: item.id, authorId: item.authorId, username: item.username })}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/></svg>
  </button>;

  const refreshOwnCommunityIdentity = async () => {
    void loadFeed();
    if (!user || !accessToken) return;
    const generation = ++profileRefreshGeneration.current;
    const accountId = user.id;
    const key = `user:${accountId}`;
    try {
      const response = await requestJson<{ profile?: { key: string; userId: string | null; username: string; avatarUrl: string | null; isOfficial?: boolean } }>(`/api/country-community/profiles/${encodeURIComponent(key)}?section=posts&offset=0`, {
        headers: { Authorization: `Bearer ${accessToken}` }, timeoutMs: 15_000,
      });
      const identity = response.profile;
      if (!active.current || generation !== profileRefreshGeneration.current || identity?.key !== key || identity.userId !== accountId) return;
      const updated = { username: identity.username, profileKey: key, avatarUrl: identity.avatarUrl, isOfficial: identity.isOfficial === true };
      // Refresh author metadata only. The current discussion, paged answers,
      // reply draft and any in-flight reply submission remain intact.
      setDetail(previous => previous ? { ...previous,
        ...(previous.authorId === accountId ? updated : {}),
        answers: previous.answers.map(answer => answer.authorId === accountId ? { ...answer, ...updated } : answer),
      } : previous);
    } catch { /* Keep the existing discussion and its unsent reply on failure. */ }
  };

  const onBlocked = (blockedId: string) => {
    setSafetyTarget(null);
    setProfileKey(null);
    setSocialRevision(value => value + 1);
    setQuestions((rows) => rows.filter((row) => row.authorId !== blockedId));
    // Reload server-derived counts and access state after filtering any blocked reply.
    if (detail?.authorId === blockedId) closeDetail();
    else if (detail) void openDetail(detail.id);
    void loadFeed();
    onNotice(copy("Kullanıcı engellendi. Engellenen hesaplar bölümünden yönetebilirsin.", "User blocked. You can manage this in Blocked accounts."));
  };

  const submitAnswer = async () => {
    if (!user || !accessToken) return onOpenAccount();
    if (!detail) return;
    const body = answerBody.trim();
    if (body.length < 3) return onNotice(copy("Cevap en az 3 karakter olmalı.", "Your answer must be at least 3 characters."));
    if (answerPending.current) return;
    const generation = detailGeneration.current;
    const existingDraft = answerDrafts.current.get(detail.id);
    const operation = existingDraft?.operation?.body === body ? existingDraft.operation : { body, requestId: createId() };
    const submittedDraft: ReplyDraft = { body: answerBody, revision: existingDraft?.revision ?? ++answerRevision.current, operation };
    answerDrafts.current.set(detail.id, submittedDraft);
    answerPending.current = true;
    setAnswerPosting(true);
    try {
      const result = await requestJson<{ moderation?: { action?: string } }>("/api/country-community/answers", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: { countryCode: detail.countryCode, questionId: detail.id, body, requestId: operation.requestId },
      });
      const currentDraft = answerDrafts.current.get(detail.id);
      const unchangedDraft = currentDraft?.revision === submittedDraft.revision && currentDraft.operation === operation;
      if (unchangedDraft) answerDrafts.current.delete(detail.id);
      if (!active.current) return;
      // Even if the sheet closed while sending, this account's feed must
      // reflect the saved reply. A late response must never reopen the sheet.
      if (result.moderation?.action === "visible") void loadFeed();
      // A same-topic sheet may have been reopened while sending. Clear only
      // that confirmed draft, never a newer edit or another topic's text.
      if (unchangedDraft && currentDetailId.current === detail.id) setAnswerBody("");
      if (generation !== detailGeneration.current) return;
      onNotice(result.moderation?.action === "visible" ? copy("Cevabın yayınlandı.", "Your answer is live.") : copy("Cevabın incelemeye alındı.", "Your answer was sent for review."));
      if (result.moderation?.action === "visible") {
        await openDetail(detail.id);
      }
    } catch (requestError) {
      // Open discussions have no badge requirement. Protected topics and
      // blocked interactions may still reject a write.
      if (!active.current || generation !== detailGeneration.current) return;
      onNotice(locale === "tr" && requestError instanceof ApiError && requestError.message
        ? requestError.message
        : copy("Cevap gönderilemedi. Tekrar dene.", "The answer could not be sent. Try again."));
    } finally {
      answerPending.current = false;
      if (active.current) setAnswerPosting(false);
    }
  };

  const replyToAnswer = (answer: CommunityAnswer) => {
    if (!user || !accessToken) return onOpenAccount();
    const mention = `@${answer.username.replace(/ · Örnek profil$/, "")} `;
    if (!answerBody.startsWith(mention)) {
      if (mention.length + answerBody.length > 4000) return onNotice(copy("Cevabını biraz kısaltıp tekrar dene.", "Shorten your answer a little and try again.", "Shkurto pak përgjigjen dhe provo sërish."));
      updateAnswerDraft(mention + answerBody);
    }
    window.requestAnimationFrame(() => answerInput.current?.focus());
  };

  const unlockReplies = async () => {
    if (!user || !accessToken) return onOpenAccount();
    if (!detail || unlocking) return;
    const generation = detailGeneration.current;
    setUnlocking(true);
    try {
      await requestJson<{ data?: { unlocked?: boolean } }>(
        `/api/country-community/questions/${encodeURIComponent(detail.id)}/unlock`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
          timeoutMs: 15_000,
        },
      );
      if (!active.current || generation !== detailGeneration.current) return;
      onNotice(copy("Ülke kilidi açıldı. Tüm cevaplar artık görünür.", "Country access unlocked. All answers are now visible."));
      await openDetail(detail.id);
    } catch (requestError) {
      if (!active.current || generation !== detailGeneration.current) return;
      onNotice(locale === "tr" && requestError instanceof ApiError && requestError.message
        ? requestError.message
        : copy("Ülke kilidi şu anda açılamadı. Tekrar dene.", "Country access could not be unlocked. Try again."));
    } finally {
      if (active.current) setUnlocking(false);
    }
  };

  const submitQuestion = async () => {
    if (!user || !accessToken) return onOpenAccount();
    if (!/^[A-Z]{2}$/.test(countryCode)) return onNotice(copy("Önce soru sorduğun ülkeyi seç.", "Choose the country your question is about."));
    if (questionTitle.trim().length < 5) return onNotice(copy("Başlık en az 5 karakter olmalı.", "The title must be at least 5 characters."));
    if (questionBody.trim().length < 10) return onNotice(copy("Açıklama en az 10 karakter olmalı.", "The description must be at least 10 characters."));
    if (postPending.current || photoPreparing) return;
    const fingerprint = JSON.stringify([countryCode, questionTitle.trim(), questionBody.trim(), questionPhoto]);
    if (questionOperation.current?.fingerprint !== fingerprint) questionOperation.current = { fingerprint, requestId: createId() };
    const operation = questionOperation.current;
    postPending.current = true;
    setPosting(true);
    try {
      const result = await requestJson<{ data?: { status?: string }; moderation?: { action?: string } }>(questionPhoto ? "/api/country-community/photo-posts" : "/api/country-community/questions", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: { countryCode, title: questionTitle.trim(), body: questionBody.trim(), category: "general", requestId: operation.requestId, ...(questionPhoto ? { photo: questionPhoto } : {}) },
        timeoutMs: 30_000,
      });
      if (questionOperation.current === operation) questionOperation.current = null;
      if (!active.current) return;
      setQuestionOpen(false);
      setCountryCode("");
      setQuestionTitle("");
      setQuestionBody("");
      setQuestionPhoto("");
      setPhotoError("");
      if (result.moderation?.action === "visible") await loadFeed();
      onNotice(result.data?.status === "rejected" ? copy("Bu paylaşım reddedildi. Durumunu profilinin Forum bölümünde görebilirsin.", "This post was rejected. You can see its status in the Forum section of your profile.", "Ky postim u refuzua. Gjendjen e tij mund ta shohësh te Forumi në profil.")
        : result.data?.status === "hidden" || result.data?.status === "closed" ? copy("Bu paylaşım artık yayında değil. Durumunu profilinin Forum bölümünde görebilirsin.", "This post is no longer published. You can see its status in the Forum section of your profile.", "Ky postim nuk është më i publikuar. Gjendjen e tij mund ta shohësh te Forumi në profil.")
          : result.moderation?.action === "visible" ? copy("Paylaşımın toplulukta yayınlandı.", "Your post is live in the community.") : copy("Paylaşımın incelemeye alındı.", "Your post was sent for review."));
    } catch (requestError) {
      if (!active.current) return;
      onNotice(questionPhoto && requestError instanceof ApiError && requestError.status === 404
        ? copy("Fotoğraflı paylaşım henüz kullanıma açık değil. Taslağın burada duruyor.", "Photo posting is not available yet. Your draft is still here.")
        : locale === "tr" && requestError instanceof Error ? requestError.message : copy("Paylaşım gönderilemedi. Taslağın burada duruyor.", "The post could not be sent. Your draft is still here."));
    } finally {
      postPending.current = false;
      if (active.current) setPosting(false);
    }
  };

  const selectPhoto = async (file?: File) => {
    if (!file || postPending.current || !user) return;
    const selection = ++photoSelection.current;
    setPhotoPreparing(true);
    setPhotoError("");
    try {
      const photo = await prepareCommunityPhoto(file);
      if (active.current && selection === photoSelection.current) setQuestionPhoto(photo);
    } catch (error) {
      if (active.current && selection === photoSelection.current) setPhotoError(
        error instanceof Error && error.message === "photo_size"
          ? copy("12 MB'den küçük bir fotoğraf seç.", "Choose a photo smaller than 12 MB.")
          : copy("Bu fotoğraf açılamadı. JPEG, PNG veya WebP olarak tekrar seç.", "This photo could not be opened. Try a JPEG, PNG or WebP image."),
      );
    } finally {
      if (active.current && selection === photoSelection.current) setPhotoPreparing(false);
    }
  };

  const pendingStats = feedLoading || feedError || (!online && !questions.length);
  return <div className="screen community-native-screen reference-community community-social">
    <section className="cs-hero" aria-labelledby="community-welcome-title">
      <img className="cs-hero-image" src={communityCover} alt="" width={1600} height={800} fetchPriority="high"/>
      <div className="cs-hero-tools"><p>{copy("Gezginler bir arada, dünya daha yakın.", "Travellers together, the world closer.")}</p><button type="button" aria-label={copy("Toplulukta ara", "Search community")} aria-expanded={searchOpen} aria-controls="community-search" onClick={() => { setSearchOpen(open => !open); if (searchOpen) setScopedSearch(""); }}><Icon name="search" size={23}/></button></div>
      <div className="cs-hero-copy"><h1 id="community-welcome-title">{copy("Topluluk", "Community")}</h1><p>{copy("Aynı tutkuyu paylaşan gezginlerle tanış, ilham al, deneyimlerini paylaş.", "Meet travellers who share your passion, find inspiration and share experiences.")}</p></div>
      <p className="cs-handwritten" aria-hidden="true">{copy("Daha Fazla", "More")}<br/>{copy("Hikâye", "Stories")}<br/><span>{copy("Daha Fazla Sen", "More You")}</span></p>
      <div className="cs-stats" aria-label={copy("Son yüklenen topluluk akışı", "Latest loaded community feed")}>
        <div><Icon name="users" size={24}/><span><strong>{pendingStats ? "—" : new Set(questions.filter(item => !item.isStarter && item.authorId).map(item => item.authorId)).size}</strong><small>{copy("Akışta gezgin", "In this feed")}</small></span></div>
        <div><Icon name="globe" size={24}/><span><strong>{countryIndex.length}</strong><small>{copy("Ülke grubu", "Country groups")}</small></span></div>
        <div><Icon name="users" size={24}/><span><strong>{pendingStats ? "—" : questions.length}</strong><small>{copy("Güncel paylaşım", "Recent posts")}</small></span></div>
      </div>
    </section>

    <div className="cs-surface">
      {!searchOpen && <button type="button" className="cs-search-entry" ref={searchEntry} aria-label={searchLabel} aria-describedby={scopedSearch ? "community-current-query" : undefined} onClick={() => setSearchOpen(true)}>
        <Icon name="search" size={20}/>{scopedSearch ? <strong id="community-current-query">{scopedSearch}</strong> : searchLabel}
      </button>}
      <div id="community-search" className="cs-search-panel" hidden={!searchOpen}>
        <label htmlFor="community-search-input">{searchLabel}</label><div className="cs-group-search"><Icon name="search" size={20}/><input ref={searchInput} id="community-search-input" type="search" onKeyDown={event => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            closeSearch();
          }
        }} autoComplete="off" maxLength={120} value={scopedSearch} onChange={event => setScopedSearch(event.target.value)} placeholder={mode === "chats" ? locale === "ro" ? "Eveniment sau oraș…" : copy("Etkinlik veya şehir…", "Event or city…", "Aktivitet ose qytet…") : groupScope ? copy("Ülke ara", "Search countries", "Kërko vende") : mode === "social" ? copy("Yer, gezgin veya fotoğraf açıklaması…", "Place, traveller or photo caption…", "Vend, udhëtar ose përshkrim fotografie…") : copy("Ülke, konu veya gezgin…", "Country, topic or traveller…", "Vend, temë ose udhëtar…")}/><button type="button" aria-label={copy("Aramayı kapat", "Close search")} onClick={closeSearch}><Icon name="close" size={20}/></button></div>
      </div>

      <div className="community-mode-switch" data-mode={mode} role="group" aria-label={copy("Topluluk görünümü", "Community view", "Pamja e komunitetit")}><button type="button" aria-pressed={mode === "forum"} onClick={() => setMode("forum")}>{copy("Forum", "Forum", "Forumi")}</button><button type="button" aria-pressed={mode === "social"} onClick={() => setMode("social")}>{copy("Gönderiler", "Posts", "Postimet")}</button><button type="button" aria-pressed={mode === "chats"} onClick={() => setMode("chats")}>{locale === "ro" ? "Conversații" : copy("Sohbetler", "Chats", "Bisedat")}</button></div>
      {mode === "chats" ? <JoinedEventChats initialChat={profileChat} onInitialChatHandled={onProfileChatHandled} onCompleteProfile={onCompleteProfile} ownerId={user?.id} accessToken={accessToken} onOpenAccount={onOpenAccount} onNotice={onNotice} onOpenProfile={setProfileKey} onDiscoverEvents={() => onNavigate("events")} searchQuery={chatSearch}/> : mode === "social" ? <SocialHub searchQuery={socialQuery} userId={user?.id} accessToken={accessToken} onOpenAccount={onOpenAccount} onOpenProfile={setProfileKey} onBlocked={onBlocked} onAddPlace={onAddSocialPlace || (place => onSearchDestination(place.name))} revision={socialRevision} initialPostId={initialSocialPostId} initialCommentId={initialSocialCommentId} onIntentHandled={onSocialIntentHandled}/> : <>
      <div className="cs-tabs" role="tablist" aria-label={copy("Topluluk bölümleri", "Community sections")}>
        {tabs.map(item => <button key={item.id} id={`community-tab-${item.id}`} type="button" role="tab" aria-selected={tab === item.id} aria-controls={`community-panel-${item.id}`} tabIndex={tab === item.id ? 0 : -1} className={tab === item.id ? "active" : ""} onKeyDown={handleTabKeyDown} onClick={() => setTab(item.id)}><Icon name={item.icon} size={20}/>{item.label}</button>)}
      </div>
      <button type="button" className="cs-compose" onClick={startQuestion} aria-label={copy("Gönderi Paylaş", "Share a Post")} aria-haspopup="dialog"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m16 3 5 5L8 21H3v-5ZM14 5l5 5"/></svg>{copy("Soru sor veya deneyimini paylaş", "Ask a question or share your experience", "Bëj pyetje ose ndaj përvojën")}</button>
      <details className="cs-region-disclosure"><summary><Icon name="globe" size={18}/>{copy("Bölgeye göre filtrele", "Filter by region", "Filtro sipas rajonit")}<Icon name="chevron" size={17}/></summary>
      <div className="cs-regions" role="group" aria-label={copy("Bölgeye göre keşfet", "Discover by region")}>
        {regions.map(item => <button key={item.id} type="button" className={region === item.id ? "active" : ""} aria-pressed={region === item.id} onClick={() => { setRegion(item.id); setCountryFilter(""); }}><span className={item.id === "all" ? "cs-region-world" : undefined}>{item.id !== "all" && item.image ? <img src={item.image} alt="" width={80} height={80} loading="lazy"/> : <TravelToolArtwork kind="globe" size={64}/>}</span><strong>{item.label}</strong></button>)}
      </div>
      </details>



      {tab === "groups" && <section id="community-panel-groups" role="tabpanel" aria-labelledby="community-tab-groups" className="cs-groups" tabIndex={0}>
        <div className="cs-section-heading"><h2>{copy("Ülke Grupları", "Country Groups")}</h2><span>{groups.length}</span></div><p className="cs-section-intro">{copy("Bir ülke seç, gezginlerin sorularına katıl. Takip ettiğin gruplar bu cihazda saklanır.", "Choose a country and join the conversation. Followed groups are saved on this device.")}</p>
        <div className="cs-group-grid">{groups.map(country => <article key={country.alpha2}><button type="button" className="cs-group-open" onClick={() => openGroup(country.alpha2)}><CountryFlag code={country.alpha2} label={country.name}/><span><strong>{country.name}</strong><small>{copy("Soruları gör", "View questions", "Shiko pyetjet")}</small></span></button><button type="button" className="cs-follow" aria-label={copy(`${country.name} grubunu ${followedCountries.includes(country.alpha2) ? "takipten çıkar" : "takip et"}`, `${followedCountries.includes(country.alpha2) ? "Unfollow" : "Follow"} ${country.name} group`, `${followedCountries.includes(country.alpha2) ? "Mos e ndiq më" : "Ndiq"} grupin ${country.name}`)} aria-pressed={followedCountries.includes(country.alpha2)} onClick={() => toggleFollow(country.alpha2)}><Icon name={followedCountries.includes(country.alpha2) ? "check" : "plus"} size={20}/></button></article>)}</div>
        {!groups.length && <div className="empty-state"><Icon name="search" size={28}/><strong>{copy("Bu aramada ülke bulunamadı", "No countries found")}</strong><button type="button" className="secondary-button" onClick={() => { setGroupSearch(""); setRegion("all"); }}>{copy("Tüm ülkeleri göster", "Show all countries")}</button></div>}
      </section>}


      {(tab === "feed" || tab === "following") && <section id={`community-panel-${tab}`} className="community-feed cs-feed" role="tabpanel" aria-labelledby={`community-tab-${tab}`} tabIndex={0}>
        <div className="cs-section-heading cs-feed-heading"><div><h2>{tab === "following" ? copy("Takip Ettiklerim", "Following") : copy("Topluluktan En Yeniler", "Latest from the Community")}</h2></div><label className="cs-sort"><span className="sr-only">{copy("Akışı sırala", "Sort the feed")}</span><select value={sort} onChange={event => setSort(event.target.value)}><option value="newest">{copy("En Yeni", "Newest")}</option><option value="answered">{copy("En Çok Cevap", "Most Answered")}</option><option value="unanswered">{copy("Cevap Bekleyen", "Unanswered")}</option></select></label></div>
        {tab === "following" && <>
          <div className="cs-following-switch" role="group" aria-label={copy("Takip akışı", "Following feed", "Postimet që ndjek")}>
            <button type="button" aria-pressed={followingKind === "people"} onClick={() => setFollowingKind("people")}>{copy("Gezginler", "Travellers", "Udhëtarët")}</button>
            <button type="button" aria-pressed={followingKind === "countries"} onClick={() => setFollowingKind("countries")}>{copy("Ülke grupları", "Country groups", "Grupet e vendeve")}</button>
          </div>
          <div className="cs-following-info"><p>{followingPeople ? copy("Takip ettiğin kişilerin yeni paylaşımları burada.", "New posts from the people you follow appear here.", "Postimet e reja të personave që ndjek shfaqen këtu.") : copy("Takip ettiğin ülke gruplarının son paylaşımları. Tercihlerin bu cihazda saklanır.", "Latest posts from your followed country groups. Preferences are saved on this device.")}</p>{!followingPeople && <button type="button" onClick={() => setTab("groups")}>{copy("Grupları seç", "Choose groups")}<Icon name="plus" size={16}/></button>}</div>
        </>}
        {countryFilter && <div id="community-selected-country" className="cs-active-country" role="group" tabIndex={-1} aria-label={questionCountryLabels.get(countryFilter) || countryFilter}>{questionScopeLabel(countryFilter, questionCountryLabels, copy("Genel", "General"))}<button type="button" aria-label={copy("Ülke filtresini kaldır", "Clear country filter")} onClick={() => setCountryFilter("")}><Icon name="close" size={16}/></button>{countryFilter !== "ZZ" && <button type="button" className="cs-follow-country" aria-pressed={followedCountries.includes(countryFilter)} onClick={() => toggleFollow(countryFilter)}><Icon name={followedCountries.includes(countryFilter) ? "check" : "plus"} size={16}/>{followedCountries.includes(countryFilter) ? copy("Takip ediliyor", "Following") : copy("Grubu takip et", "Follow group")}</button>}</div>}
        {feedCountries.length > 1 && <div className="community-country-filters" role="group" aria-label={copy("Ülke topluluğunu filtrele", "Filter country community")}><button type="button" className={!countryFilter ? "active" : ""} aria-pressed={!countryFilter} onClick={() => setCountryFilter("")}>{copy("Tümü", "All")}</button>{feedCountries.filter(code => matchesCommunityRegion(code, region)).map(code => <button type="button" key={code} className={countryFilter === code ? "active" : ""} aria-pressed={countryFilter === code} onClick={() => setCountryFilter(code)}>{questionScopeLabel(code, questionCountryLabels, copy("Genel", "General"))}</button>)}</div>}
        {!online && <div className="community-connection" role="status">
          <Icon name="offline" size={19}/>
          <span>{copy("Çevrimdışısın. Bağlantı gelince forum yenilenecek.", "You're offline. The forum will refresh when you reconnect.", "Je jashtë linje. Forumi do të rifreskohet kur të rilidhesh.")}</span>
        </div>}
        {online && feedError && <div className="info-box error community-native-error" role="alert"><Icon name="alert" size={20}/><p>{feedError}</p><button disabled={feedLoading} onClick={() => void loadFeed()}>{copy("Tekrar dene", "Try again")}</button></div>}
        {online && feedLoading && !questions.length ? <div className="skeleton-list community-native-loading" role="status" aria-label={copy("Paylaşımlar yükleniyor", "Loading posts")}><div/><div/><div/></div>
          : filteredQuestions.length ? <div className="cs-posts">{feedCards}</div>
          : online && !feedError && !feedLoading && feedNextOffset === null && <div className="empty-state cs-empty">
            <span><TravelToolArtwork kind={followingPeople ? "community" : tab === "following" ? "globe" : "community"} size={72}/></span>
            <strong>{followingPeople ? !user ? copy("Gezginleri takip etmek için giriş yap", "Sign in to follow travellers", "Hyr për të ndjekur udhëtarët") : copy("Takip akışında henüz paylaşım yok", "No posts in your following feed yet", "Ende nuk ka postime nga ndjekjet") : tab === "following" && !followedCountries.length ? copy("İlgini çeken ülkelerle başla", "Start with countries you love") : copy("Burada henüz paylaşım yok", "No posts here yet")}</strong>
            <p>{followingPeople ? copy("Bir gezginin profilini açıp takip et; yeni paylaşımları burada görünsün.", "Open a traveller's profile and follow them to see their new posts here.", "Hap profilin e një udhëtari dhe ndiqe për të parë postimet e reja këtu.") : tab === "following" && !followedCountries.length ? copy("Ülke gruplarını takip et, yeni sorularını burada bul.", "Follow country groups to find their latest questions here.") : copy("Seçtiğin filtrelere uygun güncel paylaşım bulunamadı. İlk soruyu sen sorabilirsin.", "No recent posts match your filters. You can ask the first question.")}</p>
            <button type="button" className="secondary-button" onClick={() => { if (followingPeople && !user) onOpenAccount(); else if (tab === "following" && !followingPeople && !followedCountries.length) setTab("groups"); else { setCountryFilter(""); setRegion("all"); setSearch(""); setSort("newest"); setTab("feed"); } }}>{followingPeople && !user ? copy("Giriş yap", "Sign in", "Hyr") : tab === "following" && !followingPeople && !followedCountries.length ? copy("Ülke gruplarını keşfet", "Explore country groups") : copy("Tüm paylaşımları gör", "See all posts")}</button>
          </div>}
        {online && moreError && <div className="info-box error community-native-error cs-more-error" role="alert">
          <Icon name="alert" size={20}/><p>{moreError}</p>
        </div>}
        {online && feedNextOffset !== null && <button type="button" className="secondary-wide" aria-busy={feedLoading} disabled={feedLoading} onClick={() => void loadFeed(feedNextOffset)}>{copy("Daha fazla paylaşım yükle", "Load more posts", "Ngarko më shumë postime")}</button>}
        {online && sort !== "newest" && feedNextOffset !== null && <p className="field-hint">{copy("Sıralama yüklenen paylaşımlara uygulanır. Diğer sonuçlar için daha fazla yükle.", "Sorting applies to loaded posts. Load more to see other results.", "Renditja zbatohet për postimet e ngarkuara. Ngarko më shumë për rezultatet e tjera.")}</p>}
      </section>}
      <details className="cs-extras"><summary>{copy("Lig ve seyahat fikirleri", "League and travel ideas", "Liga dhe ide udhëtimi")}<Icon name="chevron" size={17}/></summary>
      <section className="cs-league-banner" aria-labelledby="cs-league-title">
        <img src={leagueCover} alt="" width={1200} height={300} loading="lazy"/>
        <span className="cs-trophy" aria-hidden="true"><TravelToolArtwork kind="league" size={56}/></span><div><h2 id="cs-league-title">{copy("Kaşifler Ligi", "Explorers League")}</h2><p>{copy("Ziyaretini doğrula, ligde yerini al!", "Verify your visits and join the league!", "Verifiko vizitat dhe hyr në ligë!")}</p></div>
        <button type="button" aria-haspopup="dialog" onClick={() => setLeagueOpen(true)}>{copy("Ligi Keşfet", "Explore League")}<Icon name="chevron" size={20}/></button>
      </section>
      {tab === "feed" && region === "all" && !countryFilter && !search && <section className="cs-inspiration" aria-labelledby="cs-inspiration-title">
        <div className="cs-section-heading"><h2 id="cs-inspiration-title">{copy("Keşfetmeye Değer", "Worth Exploring")}</h2><button type="button" onClick={() => onNavigate("explore")}>{copy("Tümünü Gör", "See All")}<Icon name="chevron" size={17}/></button></div>
        <div className="cs-inspiration-grid">{inspirations.map(item => <article key={item.code}><button type="button" className="cs-inspiration-open" onClick={() => onSearchDestination(item.query)}><div className="cs-inspiration-photo"><img src={item.image} alt="" width={320} height={205} loading="lazy" decoding="async"/><span>{item.label}</span></div><div className="cs-inspiration-copy"><h3>{item.title}</h3><p>{item.body}</p><small><CountryFlag code={item.code} label={item.country}/>{item.country}<Icon name="chevron" size={16}/></small></div></button></article>)}</div>
        <p className="cs-editorial-note">{copy("LetsGo2Travel’den seyahat fikirleri", "Travel ideas from LetsGo2Travel")}</p>
      </section>}
      </details>
      </>}
      <div className="community-safety-toolbar" aria-label={copy("Topluluk güvenliği ve destek", "Community safety and support")}>
        <button type="button" onClick={() => user && accessToken ? setBlocksOpen(true) : onOpenAccount()}><Icon name="unlock" size={17}/><span>{copy("Engellenenler", "Blocked users")}<small>{copy("Engeli kaldır", "Unblock")}</small></span></button>
        <button type="button" onClick={() => setSupportOpen(true)}><Icon name="mail" size={17}/>{copy("Destek", "Support")}</button>
        <button type="button" onClick={() => void openExternal("/topluluk-kurallari").then(opened => { if (!opened && active.current) onNotice(copy("Topluluk kuralları açılamadı. Tekrar dene.", "Community rules could not be opened. Please retry.")); })}><Icon name="shield" size={17}/>{copy("Topluluk kuralları", "Community rules")}</button>
      </div>
    </div>
    <Sheet open={leagueOpen} title={copy("Kaşifler Ligi", "Explorers League")} onClose={() => setLeagueOpen(false)} size="large"><div className="cs-league-sheet">
      <section className="community-native-summary">
      <div><span><TravelToolArtwork kind="community" size={56} /></span><strong>{leagueUpdatedAt ? leaders.length : "—"}</strong><small>{copy("Listelenen gezgin", "Listed travellers", "Udhëtarë të listuar")}</small></div>
      <button className="secondary-button" disabled={loading} onClick={() => void load()}>
        {loading ? <span className="button-loader dark" /> : <Icon name="refresh" size={17} />} {copy("Yenile", "Refresh")}
      </button>
    </section>

    {!user && <section className="community-account-nudge">
      <span><Icon name="user" size={23} /></span>
      <div><strong>{copy("Kendi kaşif alanını oluştur", "Create your Explorer space")}</strong><p>{copy("Ziyaretlerini aynı hesapta saklamak ve lig tercihini yönetmek için giriş yap.", "Sign in to keep visits together and manage your league preference.")}</p></div>
      <button type="button" onClick={onOpenAccount} aria-label={copy("Giriş yap veya hesap aç", "Sign in or create account")}><Icon name="chevron" size={18} /></button>
    </section>}

    {error && <div className="info-box error community-native-error" role="alert">
      <Icon name="alert" size={20} /><p>{error}</p><button disabled={loading} onClick={() => void load()}>{copy("Tekrar dene", "Try again")}</button>
    </div>}

    {loading && !loaded ? <div className="skeleton-list community-native-loading" aria-label={copy("Gezgin sıralaması yükleniyor", "Loading traveller ranking")}><div /><div /><div /></div>
      : !error && !leaders.length ? <div className="empty-state community-native-empty">
        <span><TravelToolArtwork kind="league" size={72} /></span><strong>{copy("Sıralama henüz boş", "The ranking is empty")}</strong><p>{copy("İlk onaylı ziyaretinle sıralamadaki yerini al.", "Get your first visit approved to join the ranking.", "Mirato vizitën e parë për t’u bashkuar me renditjen.")}</p>
      </div>
      : leaders.length > 0 && <div className="community-leader-list" aria-live="polite">
        {leaders.map((leader, index) => {
          const isCurrentUser = Boolean(currentUsername) && leader.username.toLocaleLowerCase("tr-TR") === currentUsername;
          return <article className={`community-leader-card${isCurrentUser ? " current-user" : ""}`} key={`${leader.username}-${index}`}>
            <span className={`community-rank rank-${Math.min(index + 1, 4)}`}>{index + 1}</span>
            <span className="community-avatar" aria-hidden="true">{initials(leader.username)}</span>
            <div className="community-leader-identity">
              <div><strong>@{leader.username}</strong>{isCurrentUser && <em>{copy("Sen", "You")}</em>}</div>
              <small>{leader.level === "Balkan Kaşifi" || leader.level === "Deneyimli Kaşif"
                ? copy("Deneyimli Kaşif", "Seasoned Explorer", "Eksplorues me përvojë")
                : leader.level || copy("Seviye belirtilmedi", "Level not specified")}</small>
              {leader.verified && <span className="community-verified"><Icon name="shield" size={14} /> {copy("Doğrulanmış gezgin", "Verified traveller")}</span>}
            </div>
            <div className="community-leader-stats">
              <span><strong>{leader.visitedCount}</strong><small>{copy("ülke", "countries")}</small></span>
              <span><strong>{leader.points}</strong><small>{copy("puan", "points")}</small></span>
            </div>
          </article>;
        })}
      </div>}

    <section className="league-milestones" aria-label={copy("Keşif hedeflerin", "Explorer milestones", "Synimet e eksplorimit")}>
      <div className="league-milestones-heading"><TravelToolArtwork kind="passport" size={52}/><div><strong>{copy("Her yolculuk bir iz bırakır", "Every journey leaves a mark", "Çdo udhëtim lë një gjurmë")}</strong><p>{copy("Belgelerin incelensin, keşiflerin değer kazansın.", "Have your evidence reviewed and your travels count.", "Verifiko dokumentet që udhëtimet e tua të vlejnë.")}</p></div></div>
      <div className="league-milestone-grid">{[{ target: 1, tr: "İlk iz", en: "First step", sq: "Hapi i parë" }, { target: 5, tr: "Rota Meraklısı", en: "Route Enthusiast", sq: "Entuziast itinerarësh" }, { target: 25, tr: "Dünya Gezgini", en: "World Traveller", sq: "Udhëtar i botës" }].map(goal => {
        return <div key={goal.target} className="league-milestone"><Icon name="flag" size={22}/><strong>{copy(goal.tr, goal.en, goal.sq)}</strong><small>{goal.target} {copy("onaylı ülke", "approved countries", "shtete të miratuara")}</small><em>{copy("Keşif hedefi", "Milestone", "Synim")}</em></div>;
      })}</div>
    </section>
    <div className="cs-league-explainer"><strong>{copy("Sıralama nasıl hesaplanır?", "How is the ranking calculated?", "Si llogaritet renditja?")}</strong><p>{copy("Belgesi incelenip onaylanan her farklı ülke 10 puan kazandırır. Aynı ülke bir kez sayılır. Yalnızca işaretlenen, bekleyen veya reddedilen ziyaretler puan kazandırmaz.", "Each distinct country with approved documentary evidence earns 10 points. Repeated countries count once. Self-reported, pending and rejected visits earn no points.", "Çdo shtet me dokument të miratuar jep 10 pikë, vetëm një herë. Vizitat e shënuara vetë, në pritje ose të refuzuara nuk japin pikë.")}</p>{user && <button type="button" className="secondary-wide" onClick={() => { setLeagueOpen(false); onNavigate("profile"); }}>{copy("Ziyaretini belgeyle doğrula", "Verify a visit with evidence", "Verifiko një vizitë me dokument")}</button>}{leagueUpdatedAt && <small>{copy("Son başarılı güncelleme", "Last successful update", "Përditësimi i fundit i suksesshëm")}: {formatAppDate(new Date(leagueUpdatedAt), dateLocale, { hour: "2-digit", minute: "2-digit" })}</small>}</div>
    <div className="info-box community-privacy-note"><Icon name="shield" size={20} /><p>{copy("Sıralama yalnızca katılmayı seçen kullanıcıları ve güvenli profil özetlerini gösterir.", "The ranking shows only people who opted in and a safe profile summary.")}</p></div>
    </div></Sheet>
    <Sheet open={questionOpen} title={copy("Deneyimini paylaş", "Share your experience")} dismissible={!posting} onClose={() => { if (!postPending.current) { photoSelection.current++; setPhotoPreparing(false); setQuestionOpen(false); } }}>
      <p className="cs-compose-intro">{copy("Gezinden bir anı paylaş ya da gezginlere bir soru sor.", "Share a travel experience or ask fellow travellers a question.")}</p>
      <div id="community-question-compose" className="form-card community-question-form">
        <CountryPicker value={countryCode} options={questionCountryOptions} onChange={(value) => { if (!posting) setCountryCode(value); }} label={copy("Ülke", "Country")} placeholder={copy("Hangi ülkeyle ilgili?", "Which country is this about?")} />
        <label>{copy("Başlık", "Title")}<input disabled={posting} value={questionTitle} maxLength={160} onChange={(event) => setQuestionTitle(event.target.value)} placeholder={copy("Ne paylaşmak istersin?", "What would you like to share?")} /></label>
        <label>{copy("Açıklama", "Description")}<textarea disabled={posting} value={questionBody} maxLength={4000} onChange={(event) => setQuestionBody(event.target.value)} placeholder={copy("Deneyimini veya sorunu buraya yaz…", "Write your experience or question here…")} /></label>
        <div className="cs-photo-field" aria-busy={photoPreparing}>
          {questionPhoto && <div className="cs-photo-preview"><img src={questionPhoto} alt={copy("Paylaşıma eklenecek fotoğraf", "Photo to attach to your post")}/><button type="button" disabled={posting} aria-label={copy("Fotoğrafı kaldır", "Remove photo")} onClick={() => { photoSelection.current++; setQuestionPhoto(""); setPhotoPreparing(false); setPhotoError(""); }}><Icon name="close" size={18}/></button></div>}
          <input ref={photoInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" tabIndex={-1} aria-label={copy("Paylaşım fotoğrafı", "Post photo")} disabled={posting || photoPreparing} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void selectPhoto(file); }}/>
          <button type="button" className="cs-add-photo" disabled={posting || photoPreparing} onClick={() => photoInput.current?.click()}><Icon name="camera" size={20}/>{photoPreparing ? copy("Fotoğraf hazırlanıyor…", "Preparing photo…") : questionPhoto ? copy("Fotoğrafı değiştir", "Change photo") : copy("Fotoğraf ekle", "Add photo")}<small>{copy("İsteğe bağlı", "Optional")}</small></button>
          {photoError && <p role="alert" className="cs-photo-error">{photoError}</p>}
          {questionPhoto && <p className="cs-photo-note">{copy("Fotoğraflı paylaşımlar incelemeden sonra yayınlanır.", "Posts with photos appear after review.")}</p>}
        </div>
        <button className="primary-wide" disabled={posting || photoPreparing} onClick={() => void submitQuestion()}>{posting ? <span className="button-loader" /> : <Icon name="users" size={18} />} {posting ? copy("Gönderiliyor", "Sending") : copy("Topluluğa gönder", "Post to community")}</button>
      </div>
    </Sheet>

    <Sheet open={Boolean(detailId)} title={copy("Soru detayı", "Question details")} onClose={closeDetail} size="large">
      {detailLoading && <div className="skeleton-list"><div /><div /></div>}
      {detailError && !detailLoading && <div className="info-box error" role="alert"><Icon name="alert" size={19} /><p>{detailError}</p><button onClick={() => detailId && void openDetail(detailId)}>{copy("Tekrar dene", "Try again")}</button></div>}
      {detail && !detailLoading && <div className="community-question-detail" data-autofocus tabIndex={-1}>
        <header className="community-meta-header">{postByline(detail, detail.countryCode)}{contentOptions(detail, "question")}</header>
        {detail.photoUrl && <CommunityPostPhoto photoUrl={detail.photoUrl} accessToken={accessToken} alt={copy(`${detail.username} tarafından paylaşılan fotoğraf: ${detail.title}`, `Photo shared by ${detail.username}: ${detail.title}`, `Fotografi e ndarë nga ${detail.username}: ${detail.title}`)}/>}
        <ForumTranslation text={detail.body} title={detail.title} accessToken={accessToken}>{(display, displayTitle) => <><h3>{displayTitle}</h3><p>{display}</p></>}</ForumTranslation>
        <div className="community-answers">
          <div className="section-heading"><div><span>{copy("CEVAPLAR", "ANSWERS")}</span><h2>{totalAnswerCount ? copy(`${totalAnswerCount} cevap`, `${totalAnswerCount} answers`, `${totalAnswerCount} përgjigje`) : copy("Henüz cevap yok", "No answers yet")}</h2>{totalAnswerCount > 0 && <small>{hiddenAnswerCount > 0 ? copy(`${shownAnswerCount} gösteriliyor · ${hiddenAnswerCount} kilitli`, `${shownAnswerCount} shown · ${hiddenAnswerCount} locked`, `${shownAnswerCount} të shfaqura · ${hiddenAnswerCount} të kyçura`) : shownAnswerCount < totalAnswerCount ? copy(`${shownAnswerCount} gösteriliyor`, `${shownAnswerCount} shown`, `${shownAnswerCount} të shfaqura`) : copy("Tüm cevaplar gösteriliyor", "All answers shown")}</small>}</div></div>
          {detail.answers.map((answer) => <article key={answer.id} className="community-answer">
            <header className="community-meta-header">{postByline(answer, detail.countryCode)}{contentOptions(answer, "answer")}</header>
            <ForumTranslation text={answer.body} accessToken={accessToken}>{display => <p>{display}</p>}</ForumTranslation>
            <button type="button" className="community-reply-action" disabled={answerPosting} onClick={() => replyToAnswer(answer)} aria-label={copy(`@${answer.username} kullanıcısına yanıt yaz`, `Reply to @${answer.username}`, `Përgjigju @${answer.username}`)}><Icon name="message" size={15}/>{copy("Yanıt yaz", "Reply", "Përgjigju")}</button>
          </article>)}
          {answersError && <p role="alert">{answersError}</p>}
          {detail.nextOffset != null && <button type="button" className="secondary-wide" disabled={answersLoading} onClick={() => void loadMoreAnswers()}>{copy("Diğer cevapları yükle", "Load more replies", "Ngarko përgjigje të tjera")}</button>}
          {hiddenAnswerCount > 0 && <div className="empty-inline community-unlock-box"><Icon name="lock" size={18} /><div><strong>{copy(`${hiddenAnswerCount} cevap kilitli`, `${hiddenAnswerCount} answers locked`, `${hiddenAnswerCount} përgjigje të kyçura`)}</strong><span>{copy("Ücretsiz hesabınla ülke kilidini açıp tüm deneyimleri okuyabilirsin.", "Use your free account to unlock this country and read every experience.")}</span><button type="button" className="secondary-wide" disabled={unlocking} onClick={() => user ? void unlockReplies() : onOpenAccount()}>{unlocking ? <span className="button-loader dark" /> : <Icon name={user ? "unlock" : "user"} size={17} />} {user ? (unlocking ? copy("Açılıyor", "Unlocking") : copy("Tüm cevapların kilidini aç", "Unlock all answers")) : copy("Giriş yap ve kilidi aç", "Sign in and unlock")}</button></div></div>}
          {!shownAnswerCount && !hiddenAnswerCount && <div className="empty-inline"><Icon name="info" size={18} /><div><strong>{copy("İlk cevabı sen yaz", "Write the first answer")}</strong><span>{copy("Deneyimini paylaşarak gezginlere yardım et.", "Share your experience to help travellers.")}</span></div></div>}
        </div>
        {user ? <div className="community-answer-form">
          <div className="community-answer-form-heading">
            <span><Icon name="users" size={18} /></span>
            <div><strong>{copy("Deneyimini paylaş", "Share your experience")}</strong><small>{detail.openDiscussion === true
              ? locale === "ro" ? "Nu ai nevoie de insignă. Evită datele personale." : copy("Bu tartışma için rozet gerekmez. Kişisel bilgilerini paylaşma.", "No badge needed here. Keep personal information private.", "Nuk nevojitet distinktiv. Mos ndaj të dhëna personale.")
              : copy("Kısa, açık ve kişisel bilgi içermeyen bir cevap yaz.", "Write a clear answer without personal information.")}</small></div>
          </div>
          <label htmlFor="community-answer-body"><span>{copy("Cevabın", "Your answer")}</span><textarea ref={answerInput} disabled={answerPosting} id="community-answer-body" value={answerBody} maxLength={4000} onChange={(event) => updateAnswerDraft(event.target.value)} placeholder={copy("Yaşadığın deneyimi ve faydalı ayrıntıları buraya yaz…", "Write your experience and useful details here…")} /></label>
          <div className="community-answer-form-meta"><small>{answerBody.trim().length < 3 ? copy("Göndermek için en az 3 karakter yaz.", "Write at least 3 characters to send.") : copy("Göndermeye hazır", "Ready to send")}</small><span>{answerRemaining}</span></div>
          <button type="button" className="primary-wide" disabled={answerPosting || answerBody.trim().length < 3} onClick={() => void submitAnswer()}>{answerPosting ? <span className="button-loader" /> : <Icon name="users" size={17} />} {answerPosting ? copy("Gönderiliyor", "Sending") : copy("Cevabı gönder", "Send answer")}</button>
        </div> : <button className="secondary-wide" onClick={onOpenAccount}><Icon name="user" size={17} /> {copy("Cevap yazmak için giriş yap", "Sign in to answer")}</button>}
      </div>}
    </Sheet>
    {profileKey && <CommunityProfileSheet profileKey={profileKey} accessToken={accessToken} userId={user?.id || null} onClose={() => setProfileKey(null)} onOpenAccount={onOpenAccount} onEditProfile={() => { setProfileKey(null); onNavigate("profile"); }} onOpenQuestion={(id) => { setProfileKey(null); setMode("forum"); void openDetail(id); }} onSafety={openSafety} onBlocked={onBlocked} onFollowChanged={() => { setSocialRevision(value => value + 1); if (followingPeople) void loadFeed(); }} onProfileChanged={() => void refreshOwnCommunityIdentity()} onAddPlace={place => { setProfileKey(null); if (onAddSocialPlace) onAddSocialPlace(place); else onSearchDestination(place.name); }}/>}
    <CommunitySafetySheet target={safetyTarget} accessToken={accessToken} userId={user?.id || ""} onClose={() => setSafetyTarget(null)} onBlocked={onBlocked} onManageBlocks={() => { setSafetyTarget(null); setBlocksOpen(true); }} />
    {blocksOpen && <CommunityBlocksSheet key={user?.id} accessToken={accessToken} onClose={() => setBlocksOpen(false)} onChanged={() => { setSocialRevision(value => value + 1); void loadFeed(); if (detail) void openDetail(detail.id); }} />}
    <SupportSheet open={supportOpen} onClose={() => setSupportOpen(false)} accessToken={accessToken} ownerId={user?.id ?? null} screen="community" />
  </div>;
}
