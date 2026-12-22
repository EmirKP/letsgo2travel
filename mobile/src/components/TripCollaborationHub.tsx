import { DATE_LOCALES, isAppLocale } from "../lib/locale";
import { formatAppDate } from "../lib/localeFormatting";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { isCalendarDate, localIsoDate } from "../lib/dates";
import { useI18n } from "../lib/i18n";
import { shareContent } from "../lib/native";
import {
  collaborationAction,
  tripInviteFromUrl,
  rememberTripInvite,
  getTripCollaboration,
  listSharedTrips,
  type SharedTripSummary,
  type TripCollaborationWorkspace,
  type TripMemberRole,
} from "../lib/tripCollaboration";
import { DateTimeField } from "./DateTimeField";
import { CountryPicker } from "./CountryPicker";
import { COUNTRY_LIST } from "../data/countries";
import { alpha2FromAlpha3 } from "../data/countryIso";
import { createCockpitTrip, getSupabaseDataErrorMessage } from "../lib/supabaseData";
import { activeTripContextFromTrip, clearActiveTripContext, writeActiveTripContext } from "../lib/activeTripContext";
import { readSharedTripInvite, sharedInviteCountdown, sharedInviteMonotonicNow, sharedInviteSeconds, sharedTripCopy, type SharedTripInvite } from "../lib/sharedTripInviteClient";
import { createId } from "../lib/id";
import { CURRENCIES } from "../../../lib/travel-assistant/money";
import { convertedExpense, expenseSharePreview, preparationDetails, readPreparation, type PreparationKind } from "../lib/sharedTripTools";
import { SharedItinerary } from "./SharedItinerary";
import { Icon } from "./Icon";
import { TravelToolArtwork } from "./TravelToolArtwork";
import { CountryFlag } from "./CountryFlag";
import { Sheet } from "./Sheet";
import "./trip-collaboration-artwork.css";

type CollaborationTab = "team" | "vote" | "list" | "budget";
type TripRemovalTarget = Pick<SharedTripSummary, "id" | "title" | "startDate" | "memberCount" | "role">;

type TripCollaborationHubProps = {
  accessToken: string;
  userId: string;
  refreshKey: string;
  initialInviteCode?: string;
  initialEntry?: "create" | "join";
  onInviteHandled?: () => void;
  onNotice: (message: string) => void;
};

const ROLE_LABELS: Record<TripMemberRole, { tr: string; en: string; sq: string }> = {
  owner: { tr: "Sahip", en: "Owner", sq: "Pronar" },
  editor: { tr: "Düzenleyici", en: "Editor", sq: "Redaktues" },
  viewer: { tr: "İzleyici", en: "Viewer", sq: "Shikues" },
};

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function moneyText(value: number, currency: string, locale: string) {
  try {
    return new Intl.NumberFormat(DATE_LOCALES[isAppLocale(locale) ? locale : "tr"], { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function dateText(value: string, locale: string) {
  try {
    return formatAppDate(new Date(`${value}T12:00:00`), DATE_LOCALES[isAppLocale(locale) ? locale : "tr"], { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return value;
  }
}

export function TripCollaborationHub({ accessToken, userId, refreshKey, initialInviteCode, initialEntry, onInviteHandled, onNotice }: TripCollaborationHubProps) {
  const { copy, locale, countryName } = useI18n();
  const [trips, setTrips] = useState<SharedTripSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [joinError, setJoinError] = useState("");
  const [inviteCode, setInviteCode] = useState(() => /^\d{6}$/.test(tripInviteFromUrl(initialInviteCode || "")) ? tripInviteFromUrl(initialInviteCode || "") : "");
  const inviteIntent = useRef({ code: inviteCode, revision: 0 });
  const incomingInvite = useRef<string | undefined>(undefined);
  const [selectedTripId, setSelectedTripId] = useState("");
  const [workspace, setWorkspace] = useState<TripCollaborationWorkspace | null>(null);
  const [workspaceRetry, setWorkspaceRetry] = useState(false);
  const [tab, setTab] = useState<CollaborationTab>("team");
  const [busy, setBusy] = useState("");
  const workspaceHidden = workspaceRetry || busy === "workspace";
  const [shareInvite, setShareInvite] = useState<SharedTripInvite | null>(null);
  const [inviteEnabled, setInviteEnabled] = useState(false);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteTime, setInviteTime] = useState(() => ({ wall: Date.now(), monotonic: sharedInviteMonotonicNow() }));
  const [removeTrip, setRemoveTrip] = useState<TripRemovalTarget | null>(null);
  const [removeError, setRemoveError] = useState("");
  const [optionTitle, setOptionTitle] = useState("");
  const [optionDetails, setOptionDetails] = useState("");
  const [optionType, setOptionType] = useState("activity");
  const [itemKind, setItemKind] = useState<PreparationKind>("pack");
  const [itemTitle, setItemTitle] = useState("");
  const [itemOwner, setItemOwner] = useState("");
  const [budgetAmount, setBudgetAmount] = useState("");
  const [budgetCurrency, setBudgetCurrency] = useState("TRY");
  const [expenseTitle, setExpenseTitle] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseCurrency, setExpenseCurrency] = useState("");
  const [quote, setQuote] = useState({ pair: "", rate: "", date: "", status: "idle" });
  const quoteRequest = useRef(0);
  const [expenseDate, setExpenseDate] = useState(localIsoDate(0));
  const [paidBy, setPaidBy] = useState("");
  const [participantIds, setParticipantIds] = useState<string[]>([]);
  const [entry, setEntry] = useState<"create" | "join" | null>(initialInviteCode ? "join" : initialEntry || null);
  const [newCountry, setNewCountry] = useState("");
  const [newCity, setNewCity] = useState("");
  const [newStart, setNewStart] = useState("");
  const [newEnd, setNewEnd] = useState("");
  // React's busy state disables the next render; the ref also guards two
  // taps/submits delivered before that render commits.
  const actionPending = useRef(false);
  const countryOptions = useMemo(() => COUNTRY_LIST.map(country => ({ code: country.alpha3, name: countryName(country.alpha3, country.name), flagCode: alpha2FromAlpha3(country.alpha3) })).sort((a,b) => a.name.localeCompare(b.name, locale)), [countryName, locale]);
  const selectedRef = useRef("");
  const workspaceRequest = useRef(0);
  const tripRequest = useRef(0);
  const inviteRequest = useRef(0);
  const invitePending = useRef(false);
  const mounted = useRef(true);
  const expenseRequest = useRef<{signature:string;id:string} | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; workspaceRequest.current++; tripRequest.current++; inviteRequest.current++; quoteRequest.current++; }; },[]);
  const label = (tr: string, en: string, sq: string, ro: string) => locale === "ro" ? ro : copy(tr, en, sq);

  const updateInviteCode = useCallback((code: string) => {
    if (inviteIntent.current.code !== code) inviteIntent.current = { code, revision: inviteIntent.current.revision + 1 };
    setInviteCode(code);
  }, []);

  const loadTrips = useCallback(async () => {
    if (!accessToken) return;
    const request = ++tripRequest.current;
    setLoading(true);
    setError("");
    try {
      const next = await listSharedTrips(accessToken);
      if (mounted.current && request === tripRequest.current) setTrips(next);
    } catch (requestError) {
      if (mounted.current && request === tripRequest.current) setError(errorText(requestError, copy("Ortak seyahatler yüklenemedi.", "Shared trips could not be loaded.")));
    } finally {
      if (mounted.current && request === tripRequest.current) setLoading(false);
    }
  }, [accessToken, copy]);

  useEffect(() => { void loadTrips(); }, [loadTrips, refreshKey]);
  useEffect(() => {
    if (incomingInvite.current === initialInviteCode) return;
    incomingInvite.current = initialInviteCode;
    if (!initialInviteCode) return;
    const code = tripInviteFromUrl(initialInviteCode);
    updateInviteCode(/^\d{6}$/.test(code) ? code : "");
    setJoinError(/^\d{6}$/.test(code) ? "" : sharedTripCopy(locale, "expired"));
    setEntry("join");
  }, [initialInviteCode, locale, updateInviteCode]);
  useEffect(() => { if (initialEntry) setEntry(initialEntry); }, [initialEntry]);

  const loadWorkspace = useCallback(async (tripId: string) => {
    const request = ++workspaceRequest.current;
    setWorkspaceRetry(false);
    setBusy("workspace");
    setError("");
    try {
      const next = await getTripCollaboration(tripId, accessToken);
      if (!mounted.current || request !== workspaceRequest.current || selectedRef.current !== tripId) return;
      setWorkspace(next);
      setBudgetAmount(next.budget.targetAmount ? String(next.budget.targetAmount) : "");
      setBudgetCurrency(next.budget.currency || "TRY");
      setPaidBy((current) => next.members.some((member) => member.userId === current) ? current : userId);
      setParticipantIds((current) => current.length && current.every((id) => next.members.some((member) => member.userId === id)) ? current : next.members.map((member) => member.userId));
    } catch (requestError) {
      if (!mounted.current || request !== workspaceRequest.current) return;
      setError(errorText(requestError, copy("Ortak seyahat açılmadı.", "The shared trip could not be opened.")));
      // A transient outage must not unmount an unsaved route. Keep the
      // workspace hidden until retry succeeds, and discard it on denial.
      const status = (requestError as { status?: number } | null)?.status;
      if (status === 0 || (status && status >= 500)) setWorkspaceRetry(true);
      else setWorkspace(null);
    } finally {
      if (mounted.current && request === workspaceRequest.current) setBusy("");
    }
  }, [accessToken, copy, userId]);

  const openTrip = (tripId: string) => {
    selectedRef.current = tripId;
    setSelectedTripId(tripId);
    setExpenseTitle(""); setExpenseAmount(""); expenseRequest.current = null;
    quoteRequest.current++; setExpenseCurrency(""); setQuote({ pair: "", rate: "", date: "", status: "idle" });
    setExpenseDate(localIsoDate(0)); setPaidBy(""); setParticipantIds([]);
    setItemOwner(userId); setItemTitle(""); setItemKind("pack");
    setOptionTitle(""); setOptionDetails(""); setOptionType("activity");
    setWorkspace(null);
    setTab("team");
    inviteRequest.current++; invitePending.current = false;
    setShareInvite(null); setInviteEnabled(false); setInviteLoading(false); setInviteError("");
    void loadWorkspace(tripId);
  };

  const createSharedTrip = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const country = COUNTRY_LIST.find(item => item.alpha3 === newCountry);
    if (!country || !isCalendarDate(newStart) || !isCalendarDate(newEnd) || newEnd < newStart || busy || actionPending.current) return;
    actionPending.current = true;
    setBusy("create"); setError("");
    try {
      // Reuse the ordinary trip and its existing owner membership; invitations,
      // votes and expenses remain on the same backend record.
      const trip = await createCockpitTrip(userId, { destinationCountry: countryName(country.alpha3, country.name), destinationCode: alpha2FromAlpha3(country.alpha3), destinationCity: newCity.trim(), startDate: newStart, endDate: newEnd, appLanguage: locale }, accessToken);
      if (!mounted.current) return;
      const context = activeTripContextFromTrip(trip);
      if (context) writeActiveTripContext(userId, context);
      setEntry(null); setNewCity(""); setNewCountry(""); setNewStart(""); setNewEnd("");
      await loadTrips();
      openTrip(trip.id);
      onNotice(copy("Ortak seyahatin hazır. Arkadaşlarını davet edebilirsin.", "Your shared trip is ready. Invite your friends.", "Udhëtimi i përbashkët është gati. Fto miqtë e tu."));
    } catch (requestError) {
      if (mounted.current) setError(getSupabaseDataErrorMessage(requestError, copy("Seyahat oluşturulamadı. Bilgilerin duruyor; yeniden deneyebilirsin.", "The trip could not be created. Your details are kept; retry when ready.", "Udhëtimi nuk u krijua. Të dhënat ruhen; provo përsëri.")));
    } finally { actionPending.current = false; if (mounted.current) setBusy(current => current === "create" ? "" : current); }
  };

  const useTrip = () => {
    if (!workspace) return;
    const context = activeTripContextFromTrip(workspace.trip);
    if (context && writeActiveTripContext(userId, context)) onNotice(copy("Bu seyahat seçildi. Diğer araçlarda bilgilerini kullanabilirsin.", "Trip selected. You can use its details in the other tools.", "Udhëtimi u zgjodh. Mund t’i përdorësh të dhënat në mjetet e tjera."));
    else onNotice(copy("Seyahat seçimi kaydedilemedi.", "The trip selection could not be saved.", "Zgjedhja e udhëtimit nuk u ruajt."));
  };

  const closeWorkspace = () => {
    selectedRef.current = "";
    quoteRequest.current++;
    workspaceRequest.current++;
    setBusy("");
    setSelectedTripId("");
    setWorkspace(null);
    inviteRequest.current++; invitePending.current = false;
    setShareInvite(null); setInviteEnabled(false); setInviteLoading(false); setInviteError("");
    setError("");
  };

  const mutate = async (key: string, body: Record<string, unknown>, notice?: string, closeAfter = false) => {
    if (busy || actionPending.current) return false;
    actionPending.current = true;
    const operationTrip = selectedRef.current;
    const stillHere = () => mounted.current && selectedRef.current === operationTrip;
    setBusy(key);
    setError("");
    try {
      await collaborationAction(accessToken, body);
      if (!mounted.current) return false;
      if (notice) onNotice(notice);
      if (closeAfter && stillHere()) closeWorkspace();
      await loadTrips();
      if (!closeAfter && stillHere()) await loadWorkspace(operationTrip);
      return stillHere();
    } catch (requestError) {
      if (stillHere()) setError(errorText(requestError, copy("İşlem tamamlanamadı.", "The action could not be completed.")));
      return false;
    } finally {
      actionPending.current = false;
      if (stillHere()) setBusy("");
    }
  };

  const acceptInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = tripInviteFromUrl(inviteCode);
    if (!code || busy || actionPending.current) return;
    actionPending.current = true;
    const revision = inviteIntent.current.revision;
    const stillCurrentInvite = () => mounted.current && inviteIntent.current.revision === revision;
    setBusy("accept");
    setJoinError("");
    try {
      const result = await collaborationAction<{ data: { tripId: string }; message: string }>(accessToken, { action: "accept_invite", inviteCode: code });
      if (!mounted.current) return;
      if (!stillCurrentInvite()) { await loadTrips(); return; }
      updateInviteCode("");
      const handledRevision = inviteIntent.current.revision;
      rememberTripInvite("");
      onInviteHandled?.();
      onNotice(copy("Ortak seyahate katıldın.", "You joined the shared trip."));
      setEntry(null);
      await loadTrips();
      if (mounted.current && inviteIntent.current.revision === handledRevision) openTrip(result.data.tripId);
    } catch (requestError) {
      if (!stillCurrentInvite()) return;
      const code = requestError && typeof requestError === "object" && "code" in requestError ? requestError.code : "";
      if (code === "INVITE_EXPIRED") { rememberTripInvite(""); onInviteHandled?.(); }
      setJoinError(code === "INVITE_EXPIRED" ? sharedTripCopy(locale, "expired") : code === "INVITE_RATE_LIMITED" ? sharedTripCopy(locale, "rateLimited") : code === "COLLAB_SCHEMA_MISSING" ? sharedTripCopy(locale, "unavailable") : errorText(requestError, sharedTripCopy(locale, "joinFailed")));
    } finally {
      actionPending.current = false;
      if (mounted.current && !selectedRef.current) setBusy("");
    }
  };

  const requestInvite = useCallback(async () => {
    if (!workspace || workspace.myRole !== "owner" || invitePending.current || actionPending.current) return;
    const tripId = workspace.trip.id;
    const request = ++inviteRequest.current;
    const requestedAt = Date.now();
    const monotonicStartedAt = sharedInviteMonotonicNow();
    const stillCurrent = () => mounted.current && selectedRef.current === tripId && request === inviteRequest.current;
    invitePending.current = true;
    setInviteLoading(true);
    setInviteError("");
    try {
      const result = await collaborationAction<{ data: { inviteCode: string; expiresAt: string; serverNow: string } }>(accessToken, { action: "create_invite", tripId, role: "editor" });
      if (!stillCurrent()) return;
      // Use the request start, rather than receipt time, to avoid extending a
      // server expiry by a slow response's network delay.
      const next = result.data && readSharedTripInvite(result.data, tripId, requestedAt, monotonicStartedAt);
      if (!next) { setShareInvite(null); setInviteError(sharedTripCopy(locale, "unavailable")); return; }
      setShareInvite(next);
      setInviteTime({ wall: Date.now(), monotonic: sharedInviteMonotonicNow() });
    } catch (requestError) {
      if (stillCurrent()) { setShareInvite(null); setInviteError(requestError && typeof requestError === "object" && "status" in requestError && requestError.status === 503 ? sharedTripCopy(locale, "unavailable") : errorText(requestError, sharedTripCopy(locale, "inviteFailed"))); }
    } finally {
      if (request === inviteRequest.current) invitePending.current = false;
      if (stillCurrent()) setInviteLoading(false);
    }
  }, [accessToken, locale, workspace]);

  const createInvite = () => {
    if (busy || actionPending.current) return;
    setInviteEnabled(true);
    void requestInvite();
  };

  useEffect(() => {
    if (!inviteEnabled || workspaceHidden || !workspace || workspace.myRole !== "owner") return;
    const sync = () => {
      if (document.visibilityState === "hidden") return;
      const now = { wall: Date.now(), monotonic: sharedInviteMonotonicNow() };
      setInviteTime(now);
      if (shareInvite && sharedInviteSeconds(shareInvite, now.wall, now.monotonic) === 0 && !inviteError) void requestInvite();
    };
    // Some iOS clocks suspend while the app sleeps. Revalidate against the
    // server on resume even when the monotonic timer still has time left.
    const resume = () => { if (document.visibilityState !== "hidden") { sync(); if (shareInvite && !inviteError) void requestInvite(); } };
    const interval = window.setInterval(sync, 1000);
    document.addEventListener("visibilitychange", resume);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", resume); };
  }, [inviteEnabled, inviteError, requestInvite, shareInvite, workspace, workspaceHidden]);

  const copyInvite = async () => {
    if (!shareInvite || shareInvite.tripId !== selectedRef.current || !sharedInviteSeconds(shareInvite)) return;
    try {
      await navigator.clipboard.writeText(shareInvite.code);
      if (mounted.current && shareInvite.tripId === selectedRef.current) onNotice(sharedTripCopy(locale, "copied"));
    } catch {
      if (mounted.current && shareInvite.tripId === selectedRef.current) onNotice(sharedTripCopy(locale, "copyFailed"));
    }
  };

  const shareInviteCode = async () => {
    if (!workspace || !shareInvite || shareInvite.tripId !== selectedRef.current || !sharedInviteSeconds(shareInvite)) return;
    const shared = await shareContent({ title: `LetsGo2Travel · ${workspace.trip.title}`, text: `${workspace.trip.title}\n${sharedTripCopy(locale, "codeLabel")}: ${shareInvite.code}\n${sharedTripCopy(locale, "validFor")}: ${sharedInviteCountdown(sharedInviteSeconds(shareInvite))}` });
    if (mounted.current && shareInvite.tripId === selectedRef.current) onNotice(sharedTripCopy(locale, shared ? "shared" : "shareFailed"));
  };

  const confirmRemoveTrip = async () => {
    if (!removeTrip || busy || actionPending.current) return;
    const target = removeTrip;
    actionPending.current = true; setBusy(`remove-${target.id}`); setRemoveError("");
    try {
      await collaborationAction(accessToken, { action: target.role === "owner" ? "delete_trip" : "leave_trip", tripId: target.id });
      if (!mounted.current) return;
      clearActiveTripContext(userId, target.id);
      setTrips(current => current.filter(trip => trip.id !== target.id));
      setRemoveTrip(null);
      if (selectedRef.current === target.id) closeWorkspace();
      onNotice(sharedTripCopy(locale, target.role === "owner" ? "deleted" : "left"));
      await loadTrips();
    } catch (requestError) {
      if (mounted.current) {
        const financialHistory = target.role !== "owner" && requestError && typeof requestError === "object" && "status" in requestError && requestError.status === 409;
        setRemoveError(financialHistory ? sharedTripCopy(locale, "leaveFinancialHistory") : errorText(requestError, sharedTripCopy(locale, "removeFailed")));
      }
    } finally {
      actionPending.current = false;
      if (mounted.current) setBusy(current => current === `remove-${target.id}` ? "" : current);
    }
  };

  const leaveWorkspace = () => {
    if (!workspace || workspace.myRole === "owner") return;
    // A joined trip may open even if the separate list refresh failed. Its
    // current server workspace also takes precedence over a stale list role.
    setRemoveError("");
    setRemoveTrip({ id: workspace.trip.id, title: workspace.trip.title, startDate: workspace.trip.startDate, memberCount: workspace.members.length, role: workspace.myRole });
  };

  const addOption = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workspace || optionTitle.trim().length < 2) return;
    const saved = await mutate("option", { action: "add_option", tripId: workspace.trip.id, title: optionTitle, details: optionDetails, type: optionType }, copy("Öneri oylamaya açıldı.", "The suggestion is open for voting."));
    if (saved) { setOptionTitle(""); setOptionDetails(""); }
  };

  const suggestions = workspace?.options.filter(option => !readPreparation(option)) || [];
  const preparations = (workspace?.options || []).flatMap(option => {
    const row = readPreparation(option);
    return row ? [{ ...option, ...row }] : [];
  });
  const assignedMember = workspace?.members.find(member => member.userId === itemOwner);
  const addPreparation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workspace || !assignedMember || itemTitle.trim().length < 2 || workspace.myRole === "viewer") return;
    const saved = await mutate("preparation", {
      action: "add_option", tripId: workspace.trip.id, title: itemTitle.trim(), type: "other",
      details: preparationDetails(itemKind, assignedMember),
    });
    if (saved) setItemTitle("");
  };

  const saveBudget = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workspace) return;
    await mutate("budget", { action: "set_budget", tripId: workspace.trip.id, targetAmount: budgetAmount || 0, currency: budgetCurrency }, copy("Ortak bütçe güncellendi.", "Shared budget updated."));
  };

  const base = workspace?.budget.currency || "TRY";
  const currency = expenseCurrency || base;
  const converting = currency !== base;
  const quoteMatches = quote.pair === `${currency}:${base}`;
  const conversion = converting && quoteMatches
    ? convertedExpense(expenseTitle, expenseAmount, currency, base, quote.rate, quote.date)
    : null;
  const split = expenseSharePreview(converting ? conversion?.amount ?? "" : expenseAmount, participantIds);
  const chooseCurrency = async (source: string) => {
    const request = ++quoteRequest.current;
    const pair = `${source}:${base}`;
    setExpenseCurrency(source === base ? "" : source);
    setQuote({ pair, rate: "", date: "", status: source === base ? "idle" : "loading" });
    if (source === base) return;
    try {
      const { loadQuote } = await import("../lib/travelAssistant");
      if (quoteRequest.current !== request) return;
      const fx = await loadQuote(source, base);
      if (quoteRequest.current === request) setQuote({ pair, rate: String(fx.rate), date: fx.date, status: "ready" });
    } catch {
      if (quoteRequest.current === request) setQuote({ pair, rate: "", date: "", status: "failed" });
    }
  };
  const addExpense = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workspace || !split || !isCalendarDate(expenseDate) || expenseDate > localIsoDate()) return;
    if (expenseTitle.trim().length < 2 || (converting && (!conversion || conversion.tooLong))) return;
    const body = { action:"add_expense", tripId:workspace.trip.id, title:conversion?.title ?? expenseTitle, amount:conversion?.amount ?? expenseAmount, spentAt:expenseDate, paidBy, participantIds, currency:base };
    const signature = JSON.stringify(body);
    if (expenseRequest.current?.signature !== signature) expenseRequest.current = {signature,id:createId()};
    const saved = await mutate("expense", { ...body,clientRequestId:expenseRequest.current.id }, copy("Masraf eşit olarak paylaştırıldı.", "The expense was split equally."));
    if (saved) { setExpenseTitle(""); setExpenseAmount(""); expenseRequest.current = null; void chooseCurrency(base); }
  };

  const canEdit = workspace?.myRole === "owner" || workspace?.myRole === "editor";
  const totalSpent = useMemo(() => (workspace?.expenses.filter(expense => expense.currency === workspace.budget.currency).reduce((sum, expense) => sum + Math.round(expense.amount*100), 0) || 0) / 100, [workspace]);
  const progress = workspace?.budget.targetAmount ? Math.round(totalSpent / workspace.budget.targetAmount * 100) : 0;
  const joinFeedback = entry === "join" ? joinError : "";
  const entryError = joinFeedback || error;

  return <>
    <section className="trip-collaboration-hub">
      <div className="trip-entry-actions"><button type="button" onClick={() => { setError(""); setJoinError(""); setEntry("create"); }}><Icon name="plus" size={18}/>{copy("Ortak seyahat oluştur", "Create shared trip", "Krijo udhëtim të përbashkët")}</button><button type="button" onClick={() => { setError(""); setJoinError(""); setEntry("join"); }}><Icon name="users" size={18}/>{sharedTripCopy(locale, "join")}</button></div>

      {entry === "join" && <form className="trip-invite-join" onSubmit={acceptInvite}>
        <label>{sharedTripCopy(locale, "codeLabel")}<input value={inviteCode} maxLength={6} inputMode="numeric" autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" onChange={(event) => { updateInviteCode(event.target.value.replace(/\D/g, "").slice(0, 6)); setJoinError(""); }} placeholder="000000" /></label>
        <button type="submit" disabled={Boolean(busy) || !tripInviteFromUrl(inviteCode)}>{busy === "accept" ? <span className="button-loader dark" /> : <Icon name="users" size={18} />} {copy("Katıl", "Join")}</button>
        <p>{sharedTripCopy(locale, "codeHint")}</p>
      </form>}

      {entry === "create" && <form className="trip-create-form" onSubmit={createSharedTrip}>
        <CountryPicker label={copy("Gidilecek ülke", "Destination country", "Shteti i destinacionit")} placeholder={copy("Ülke seç", "Choose country", "Zgjidh shtetin")} value={newCountry} options={countryOptions} onChange={setNewCountry} disabled={Boolean(busy)}/>
        <label>{copy("Şehir (isteğe bağlı)", "City (optional)", "Qyteti (opsional)")}<input value={newCity} maxLength={100} onChange={event => setNewCity(event.target.value)} disabled={Boolean(busy)}/></label>
        <div className="trip-create-dates"><DateTimeField required type="date" label={copy("Başlangıç", "Start date", "Data e fillimit")} value={newStart} onChange={value => { setNewStart(value); if (!newEnd || newEnd < value) setNewEnd(value); }}/><DateTimeField required type="date" label={copy("Bitiş", "End date", "Data e mbarimit")} value={newEnd} min={newStart || undefined} onChange={setNewEnd}/></div>
        <p>{copy("Mevcut bir seyahate davet için aşağıdaki seyahati aç. Yeni seyahatin rotası, katılımcıları ve masrafları aynı yerde tutulur.", "To invite friends to an existing trip, open it below. A new trip keeps its route, people and expenses together.", "Për të ftuar miq në një udhëtim ekzistues, hape më poshtë. Rruga, pjesëmarrësit dhe shpenzimet ruhen bashkë.")}</p>
        <button type="submit" disabled={Boolean(busy) || !newCountry || !isCalendarDate(newStart) || !isCalendarDate(newEnd) || newEnd < newStart}>{busy === "create" ? <span className="button-loader dark"/> : <Icon name="plus" size={18}/>} {copy("Oluştur ve arkadaşlarını davet et", "Create and invite friends", "Krijo dhe fto miqtë")}</button>
      </form>}

      {entryError && !selectedTripId && <div className="trip-collaboration-error" role="alert"><Icon name="alert" size={18} /><span>{entryError}</span><button type="button" onClick={() => void loadTrips()}>{joinFeedback ? sharedTripCopy(locale, "refreshTrips") : copy("Yenile", "Retry")}</button></div>}
      {loading ? <div className="trip-collaboration-loading" role="status"><span className="button-loader dark" /> {copy("Ortak seyahatler yükleniyor", "Loading shared trips")}</div>
        : trips.length ? <div className="trip-collaboration-list">
          {trips.map((trip) => <div key={trip.id} className="trip-collaboration-row"><button type="button" className="trip-collaboration-open" disabled={Boolean(busy)} onClick={() => openTrip(trip.id)}>
            <span className="trip-collaboration-flag" role={trip.destinationCode ? undefined : "img"} aria-label={trip.destinationCode ? undefined : copy("Seyahat", "Trip")}>{trip.destinationCode ? <CountryFlag code={trip.destinationCode} label={trip.destinationCountry || trip.destinationCode} /> : <Icon name="plane" size={23} />}</span>
            <span><strong>{trip.title}</strong><small>{dateText(trip.startDate, locale)} · {trip.memberCount} {copy("kişi", "people")}</small></span>
            <em>{copy(ROLE_LABELS[trip.role].tr, ROLE_LABELS[trip.role].en, ROLE_LABELS[trip.role].sq)}</em>
            <Icon name="chevron" size={18} />
          </button><button type="button" className="trip-collaboration-remove" disabled={Boolean(busy)} aria-label={`${trip.title} · ${sharedTripCopy(locale, trip.role === "owner" ? "delete" : "leave")}`} onClick={() => { setRemoveError(""); setRemoveTrip(trip); }}><Icon name={trip.role === "owner" ? "trash" : "logout"} size={17}/><span>{sharedTripCopy(locale, trip.role === "owner" ? "deleteShort" : "leaveShort")}</span></button></div>)}
        </div>
        : <p className="trip-collaboration-empty">{copy("İlk ortak seyahatini oluştur veya arkadaşının davetiyle katıl.", "Create your first shared trip or join with a friend's invitation.", "Krijo udhëtimin e parë ose bashkohu me ftesën e një miku.")}</p>}
    </section>

    <Sheet open={Boolean(selectedTripId)} title={copy("Ortak seyahat", "Shared trip")} size="large" onClose={closeWorkspace}>
      {error && <div className="trip-collaboration-error" role="alert"><Icon name="alert" size={18} /><span>{error}</span></div>}
      {workspaceRetry || (!workspace && error) ? <button className="secondary-wide" type="button" onClick={() => void loadWorkspace(selectedTripId)}>{copy("Yeniden dene", "Retry")}</button> : (!workspace || busy === "workspace") && <div className="trip-workspace-loading"><span className="button-loader dark" /><p>{copy("Çalışma alanı hazırlanıyor…", "Preparing workspace…")}</p></div>}
      {workspace && <div className="trip-workspace" hidden={workspaceHidden}>
        <header className="trip-workspace-hero">
          <span className="trip-collaboration-artwork"><TravelToolArtwork kind="community" size={56} /></span>
          <div><small>{copy("ORTAK SEYAHAT", "SHARED TRIP")}</small><h3>{workspace.trip.title}</h3><p>{dateText(workspace.trip.startDate, locale)} – {dateText(workspace.trip.endDate, locale)} · {workspace.members.length} {copy("kişi", "people")}</p></div>
        </header>
        <div className="trip-workspace-actions"><button type="button" onClick={useTrip}><Icon name="check" size={17}/>{copy("Bu seyahati kullan", "Use this trip", "Përdor këtë udhëtim")}</button>{workspace.myRole === "owner" && !inviteEnabled && <button type="button" onClick={createInvite} disabled={Boolean(busy) || inviteLoading}><Icon name="users" size={17}/>{sharedTripCopy(locale, "invite")}</button>}</div>
        <p className="trip-route-summary"><Icon name="route" size={18}/>{[workspace.trip.originIata, workspace.trip.destinationIata].filter(Boolean).join(" → ") || [workspace.trip.destinationCity, workspace.trip.destinationCountry].filter(Boolean).join(", ")}</p>

        {inviteEnabled && workspace.myRole === "owner" && <section className="trip-invitation-card" aria-label={sharedTripCopy(locale, "inviteTitle")} aria-busy={inviteLoading}>
          <div className="trip-invitation-heading"><strong>{sharedTripCopy(locale, "inviteTitle")}</strong>{shareInvite && sharedInviteSeconds(shareInvite, inviteTime.wall, inviteTime.monotonic) > 0 && <span><Icon name="clock" size={14}/>{sharedTripCopy(locale, "validFor")} <time>{sharedInviteCountdown(sharedInviteSeconds(shareInvite, inviteTime.wall, inviteTime.monotonic))}</time></span>}</div>
          {shareInvite && sharedInviteSeconds(shareInvite, inviteTime.wall, inviteTime.monotonic) > 0 ? <>
            <strong className="trip-invitation-digits" dir="ltr">{shareInvite.code}</strong>
            <div className="trip-invitation-actions"><button type="button" onClick={() => void copyInvite()} disabled={inviteLoading}>{sharedTripCopy(locale, "copy")}</button><button type="button" onClick={() => void shareInviteCode()} disabled={inviteLoading}><Icon name="share" size={17}/>{sharedTripCopy(locale, "share")}</button></div>
          </> : !inviteError && <p className="trip-invitation-loading" role="status"><span className="button-loader dark"/>{sharedTripCopy(locale, "refreshing")}</p>}
          {inviteError && <div className="trip-invitation-error" role="alert"><p>{inviteError}</p><button type="button" disabled={inviteLoading || Boolean(busy)} onClick={() => void requestInvite()}>{sharedTripCopy(locale, "retry")}</button></div>}
          <p className="trip-invitation-note">{sharedTripCopy(locale, "renews")}</p>
        </section>}

        <div className="trip-workspace-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "team"} className={tab === "team" ? "active" : ""} onClick={() => setTab("team")}><Icon name="users" size={17} /> {copy("Ekip", "Team")}</button>
          <button type="button" role="tab" aria-selected={tab === "list"} className={tab === "list" ? "active" : ""} onClick={() => setTab("list")}><Icon name="suitcase" size={17} /> {label("Liste", "List", "Lista", "Listă")}</button>
          <button type="button" role="tab" aria-selected={tab === "vote"} className={tab === "vote" ? "active" : ""} onClick={() => setTab("vote")}><Icon name="check" size={17} /> {copy("Oylama", "Voting")}</button>
          <button type="button" role="tab" aria-selected={tab === "budget"} className={tab === "budget" ? "active" : ""} onClick={() => setTab("budget")}><Icon name="wallet" size={17} /> {copy("Bütçe", "Budget")}</button>
        </div>

        <section className="trip-workspace-section" hidden={tab !== "team"}>
          <div className="trip-workspace-title"><div><small>{copy("KATILIMCILAR", "PARTICIPANTS")}</small><h3>{copy("Kim ne yapabilir?", "Who can do what?")}</h3></div></div>
          <p className="trip-workspace-note">{copy("Düzenleyiciler öneri, bütçe ve masraf ekler. İzleyiciler planı görür ve oy kullanır.", "Editors add suggestions, budgets and expenses. Viewers can see the plan and vote.")}</p>
          <div className="trip-member-list">{workspace.members.map((member) => <article key={member.userId}>
            <span>{member.name.slice(0, 1).toUpperCase()}</span>
            <div><strong>{member.name}{member.userId === userId ? copy(" · Sen", " · You") : ""}</strong><small>{copy(ROLE_LABELS[member.role].tr, ROLE_LABELS[member.role].en, ROLE_LABELS[member.role].sq)}</small></div>
            {workspace.myRole === "owner" && member.role !== "owner" ? <>
              <select aria-label={copy(`${member.name} yetkisi`, `${member.name} role`, `Roli i ${member.name}`)} value={member.role} disabled={Boolean(busy)} onChange={(event) => void mutate(`role-${member.userId}`, { action: "set_role", tripId: workspace.trip.id, userId: member.userId, role: event.target.value })}>
                <option value="editor">{copy("Düzenleyici", "Editor")}</option><option value="viewer">{copy("İzleyici", "Viewer")}</option>
              </select>
              <button type="button" className="trip-member-remove" disabled={Boolean(busy)} aria-label={copy("Katılımcıyı çıkar", "Remove participant")} onClick={() => window.confirm(copy(`${member.name} ortak seyahatten çıkarılsın mı?`, `Remove ${member.name} from the shared trip?`, `Të hiqet ${member.name} nga udhëtimi i përbashkët?`)) && void mutate(`remove-${member.userId}`, { action: "remove_member", tripId: workspace.trip.id, userId: member.userId })}><Icon name="close" size={16} /></button>
            </> : <em>{copy(ROLE_LABELS[member.role].tr, ROLE_LABELS[member.role].en, ROLE_LABELS[member.role].sq)}</em>}
          </article>)}</div>
          {workspace.itineraryAvailable && <SharedItinerary key={userId + workspace.trip.id} active={tab === "team" && !workspaceHidden} accessToken={accessToken} trip={workspace.trip} label={label} dateText={day => dateText(day, locale)} />}
          {workspace.myRole !== "owner" && <button type="button" className="danger-wide" disabled={Boolean(busy)} onClick={leaveWorkspace}>{sharedTripCopy(locale, "leave")}</button>}
        </section>

        {tab === "list" && <section className="trip-workspace-section trip-preparations">
          <div className="trip-workspace-title">
            <div><small>{label("BİRLİKTE HAZIRLAN", "GET READY TOGETHER", "PËRGATITUNI BASHKË", "PREGĂTIȚI-VĂ ÎMPREUNĂ")}</small>
            <h3>{label("Valiz ve görevler", "Packing and tasks", "Valixhja dhe detyrat", "Bagaj și sarcini")}</h3></div>
            <button type="button" className="prep-icon" disabled={Boolean(busy)} aria-label={label("Listeyi yenile", "Refresh list", "Rifresko listën", "Actualizează lista")} onClick={() => void loadWorkspace(workspace.trip.id)}><Icon name="refresh" size={19}/></button>
          </div>
          {canEdit && <form className="trip-option-form" onSubmit={addPreparation}>
            <select value={itemKind} onChange={event => setItemKind(event.target.value === "pack" ? "pack" : "task")} aria-label={label("Liste türü", "List type", "Lloji i listës", "Tipul listei")}>
              <option value="pack">{label("Valize ekle", "Pack an item", "Shto në valixhe", "Adaugă în bagaj")}</option>
              <option value="task">{label("Görev ver", "Assign a task", "Cakto detyrë", "Atribuie o sarcină")}</option>
            </select>
            <input maxLength={120} value={itemTitle} onChange={event => setItemTitle(event.target.value)}
              aria-label={label("Eşya veya görev", "Item or task", "Send ose detyrë", "Obiect sau sarcină")}
              placeholder={itemKind === "pack" ? label("Örn. Priz adaptörü", "E.g. Plug adapter", "P.sh. Përshtatës prize", "De ex. Adaptor de priză") : label("Örn. Müzeye bilet al", "E.g. Book museum tickets", "P.sh. Bli bileta muzeu", "De ex. Cumpără bilete la muzeu")} />
            <label>{label("Kim üstlenecek?", "Assigned to", "Kush e merr përsipër?", "Cine se ocupă?")}
              <select value={assignedMember?.userId || ""} onChange={event => setItemOwner(event.target.value)}>
                {!assignedMember && <option value="" disabled>{label("Kişi seç", "Choose a member", "Zgjidh anëtarin", "Alege un membru")}</option>}
                {workspace.members.map(member => <option key={member.userId} value={member.userId}>{member.name}</option>)}
              </select>
            </label>
            <button type="submit" disabled={Boolean(busy) || !assignedMember || itemTitle.trim().length < 2}><Icon name="plus" size={17}/>{label("Ortak listeye ekle", "Add to shared list", "Shto në listën e përbashkët", "Adaugă în lista comună")}</button>
          </form>}
          <p className="trip-workspace-note">{label("Herkes kendi onayını işaretleyebilir. Eski sürümlerde bu maddeler öneri, onaylar oy olarak görünür.", "Each member can confirm separately. Older versions show these items as suggestions and confirmations as votes.", "Çdo anëtar mund të konfirmojë. Versionet e vjetra i tregojnë si sugjerime dhe vota.", "Fiecare membru poate confirma. Versiunile vechi le afișează ca propuneri și voturi.")}</p>
          {(["pack","task"] as const).map(kind => {
            const items = preparations.filter(row => row.kind === kind);
            if (!items.length) return null;
            return <section key={kind} className="prep-list">
              <h4>{kind === "pack" ? label("Valiz", "Packing", "Valixhja", "Bagaj") : label("Görevler", "Tasks", "Detyrat", "Sarcini")} · {items.length}</h4>
              {items.map(item => <article key={item.id}>
                <button type="button" className="prep-check" disabled={Boolean(busy)} aria-pressed={item.votedByMe}
                  aria-label={`${item.title} · ${item.votedByMe ? label("Onayımı geri al", "Undo my confirmation", "Anulo konfirmimin", "Retrage confirmarea") : label("Onayla", "Confirm", "Konfirmo", "Confirmă")}`}
                  onClick={() => void mutate(`check-${item.id}`, { action: "toggle_vote", tripId: workspace.trip.id, optionId: item.id })}>
                  <span>{item.votedByMe && <Icon name="check" size={16}/>}</span>
                  <span><strong>{item.title}</strong><small>{item.assignee} · {label("Onay", "Confirmed", "Konfirmime", "Confirmări")} {item.voteCount}/{workspace.members.length}</small></span>
                </button>
                {canEdit && (workspace.myRole === "owner" || item.createdBy === userId) && <button type="button" className="prep-icon" disabled={Boolean(busy)}
                  aria-label={`${label("Listeden kaldır", "Remove from list", "Hiq nga lista", "Elimină din listă")} · ${item.title}`}
                  onClick={() => window.confirm(`${item.title} · ${label("Ortak listeden kaldırılsın mı?", "Remove from the shared list?", "Të hiqet nga lista e përbashkët?", "Elimini din lista comună?")}`) && void mutate(`remove-item-${item.id}`, { action: "delete_option", tripId: workspace.trip.id, optionId: item.id })}><Icon name="trash" size={17}/></button>}
              </article>)}
            </section>;
          })}
          {!preparations.length && <p className="trip-workspace-empty">{label("Ortak listen henüz boş.", "The shared list is empty.", "Lista është bosh.", "Lista comună este goală.")}</p>}
        </section>}

        {tab === "vote" && <section className="trip-workspace-section">
          <div className="trip-workspace-title"><div><small>{copy("BİRLİKTE KARAR VER", "DECIDE TOGETHER")}</small><h3>{copy("Plan önerileri", "Plan suggestions")}</h3></div><span>{suggestions.length}</span></div>
          {canEdit && <form className="trip-option-form" onSubmit={addOption}>
            <select value={optionType} onChange={(event) => setOptionType(event.target.value)} aria-label={copy("Öneri türü", "Suggestion type")}><option value="activity">{copy("Aktivite", "Activity")}</option><option value="route">{copy("Rota", "Route")}</option><option value="stay">{copy("Konaklama", "Stay")}</option><option value="transport">{copy("Ulaşım", "Transport")}</option><option value="other">{copy("Diğer", "Other")}</option></select>
            <input value={optionTitle} maxLength={120} onChange={(event) => setOptionTitle(event.target.value)} placeholder={copy("Örn. Louvre Müzesi", "E.g. Louvre Museum")} aria-label={copy("Öneri başlığı", "Suggestion title")} />
            <textarea value={optionDetails} maxLength={600} onChange={(event) => setOptionDetails(event.target.value)} placeholder={copy("Neden iyi bir seçenek? (isteğe bağlı)", "Why is it a good option? (optional)")} aria-label={copy("Öneri açıklaması", "Suggestion details")} />
            <button type="submit" disabled={Boolean(busy) || optionTitle.trim().length < 2}><Icon name="plus" size={17} /> {copy("Oylamaya aç", "Start vote")}</button>
          </form>}
          <div className="trip-option-list">{suggestions.map((option) => <article key={option.id} className={option.votedByMe ? "voted" : ""}>
            <div><small>{option.type === "route" ? copy("Rota", "Route") : option.type === "stay" ? copy("Konaklama", "Stay") : option.type === "transport" ? copy("Ulaşım", "Transport") : option.type === "activity" ? copy("Aktivite", "Activity") : copy("Diğer", "Other")}</small><strong>{option.title}</strong>{option.details && <p>{option.details}</p>}<em>{option.creatorName}</em></div>
            <button type="button" aria-pressed={option.votedByMe} disabled={Boolean(busy)} onClick={() => void mutate(`vote-${option.id}`, { action: "toggle_vote", tripId: workspace.trip.id, optionId: option.id })}><Icon name="check" size={17} /><strong>{option.voteCount}</strong><small>{option.votedByMe ? copy("Oy verdin", "Voted") : copy("Oy ver", "Vote")}</small></button>
            {(workspace.myRole === "owner" || option.createdBy === userId) && <button type="button" className="trip-option-delete" disabled={Boolean(busy)} aria-label={copy("Öneriyi sil", "Delete suggestion")} onClick={() => void mutate(`delete-option-${option.id}`, { action: "delete_option", tripId: workspace.trip.id, optionId: option.id })}><Icon name="trash" size={15} /></button>}
          </article>)}{!suggestions.length && <p className="trip-workspace-empty">{copy("Henüz öneri yok. İlk rota, konaklama veya aktivite fikrini ekle.", "No suggestions yet. Add the first route, stay or activity idea.")}</p>}</div>
        </section>}

        {tab === "budget" && <section className="trip-workspace-section">
          <div className="trip-budget-summary">
            <span className="trip-collaboration-artwork"><TravelToolArtwork kind="money" size={56} /></span><div><small>{copy("TOPLAM HARCAMA", "TOTAL SPEND")}</small><strong>{moneyText(totalSpent, workspace.budget.currency, locale)}</strong><p>{workspace.budget.targetAmount ? copy(`${moneyText(workspace.budget.targetAmount, workspace.budget.currency, locale)} bütçenin %${progress}'i`, `${progress}% of ${moneyText(workspace.budget.targetAmount, workspace.budget.currency, locale)} budget`, `${progress}% e buxhetit prej ${moneyText(workspace.budget.targetAmount, workspace.budget.currency, locale)}`) : copy("Henüz hedef bütçe belirlenmedi", "No target budget yet")}</p></div>
            <em>{progress}%</em>
          </div>
          {workspace.expenses.some(expense => expense.currency !== workspace.budget.currency) && <p className="trip-collaboration-error" role="alert">{copy("Eski kayıtların para birimleri farklı. Toplam yalnız bütçenin para birimini içerir; bakiyeler ayrı gösterilir.", "Older entries use different currencies. The total includes only the budget currency; balances are shown separately.")}</p>}
          <progress className="trip-budget-progress" value={Math.min(100, progress)} max={100} aria-label={copy("Bütçe kullanım oranı", "Budget usage")} aria-valuetext={`${progress}%`} />
          {canEdit && <form className="trip-budget-form" onSubmit={saveBudget}>
            <label>{copy("Hedef bütçe", "Target budget")}<input type="number" min="0" max="100000000" step="0.01" inputMode="decimal" value={budgetAmount} onChange={(event) => setBudgetAmount(event.target.value)} placeholder="25000" /></label>
            <label>{copy("Para birimi", "Currency")}<select disabled={workspace.expenses.length > 0 && workspace.expenses.every(expense => expense.currency === workspace.budget.currency)} value={budgetCurrency} onChange={(event) => setBudgetCurrency(event.target.value)}><option value="TRY">TRY</option><option value="EUR">EUR</option><option value="USD">USD</option><option value="GBP">GBP</option><option value="AED">AED</option></select></label>
            <button type="submit" disabled={Boolean(busy)}>{copy("Bütçeyi kaydet", "Save budget")}</button>
          </form>}

          <div className="trip-balance-list"><h3>{copy("Kim alacak, kim ödeyecek?", "Who receives and who owes?")}</h3>{workspace.balances.map((balance) => <div key={`${balance.userId}:${balance.currency}`}><span>{balance.name}</span><strong className={balance.balance < 0 ? "owes" : balance.balance > 0 ? "receives" : ""}>{balance.balance > 0 ? "+" : ""}{moneyText(balance.balance, balance.currency || workspace.budget.currency, locale)}</strong></div>)}</div>

          {canEdit && <form className="trip-expense-form" onSubmit={addExpense}>
            <h3>{copy("Yeni masraf ekle", "Add expense")}</h3>
            <label>{label("Ödeme para birimi", "Payment currency", "Monedha e pagesës", "Moneda plății")}
              <select disabled={Boolean(busy)} value={currency} onChange={event => void chooseCurrency(event.target.value)}>
                {[base, ...CURRENCIES.filter(code => code !== base)].map(code => <option key={code} value={code}>{code}</option>)}
              </select>
            </label>
            <input value={expenseTitle} maxLength={120} onChange={(event) => setExpenseTitle(event.target.value)} placeholder={copy("Örn. Akşam yemeği", "E.g. Dinner")} aria-label={copy("Masraf adı", "Expense name")} />
            <div><label>{copy("Tutar", "Amount")}<input type="number" min="0.01" max="100000000" step="0.01" inputMode="decimal" value={expenseAmount} onChange={(event) => setExpenseAmount(event.target.value)} placeholder="0.00" aria-label={copy("Masraf tutarı", "Expense amount")} /></label><DateTimeField type="date" label={copy("Masraf tarihi", "Expense date")} required value={expenseDate} max={localIsoDate(0)} onChange={setExpenseDate} /></div>
            {converting && <section className="trip-fx">
              <label>1 {currency} = {base}
                <input type="text" inputMode="decimal" maxLength={21} aria-label={`${currency} → ${base}`}
                  value={quoteMatches ? quote.rate : ""} disabled={Boolean(busy)} placeholder={label("Kuru gir", "Enter rate", "Shkruaj kursin", "Introdu cursul")}
                  onChange={event => { quoteRequest.current++; setQuote({ pair: `${currency}:${base}`, rate: event.target.value, date: "", status: "manual" }); }}/>
              </label>
              <p aria-live="polite">
                {quoteMatches && quote.status === "loading" ? label("Kur alınıyor…", "Loading rate…", "Po merret kursi…", "Se încarcă rata…")
                  : quoteMatches && quote.date ? `${label("Referans kuru", "Reference rate", "Kursi referencë", "Curs de referință")} · ${dateText(quote.date, locale)}`
                  : quoteMatches && quote.status === "manual" ? label("Girdiğin kur kullanılacak.", "Your entered rate will be used.", "Do të përdoret kursi yt.", "Se va folosi cursul introdus.")
                  : label("Kur alınamadı. Ödediğin kuru girebilirsin.", "No quote available. Enter the rate you paid.", "Kursi nuk u gjet. Shkruaj kursin tënd.", "Curs indisponibil. Introdu cursul plătit.")}
              </p>
              <button type="button" disabled={Boolean(busy) || quote.status === "loading"} onClick={() => void chooseCurrency(currency)}>{label("Kuru yenile", "Refresh rate", "Rifresko kursin", "Actualizează cursul")}</button>
              {conversion && <strong aria-live="polite">{label("Paylaşılacak toplam", "Total to split", "Totali për ndarje", "Total de împărțit")} · {moneyText(Number(conversion.amount),base,locale)}</strong>}
              {conversion?.tooLong && <p role="alert">{label("Kur bilgisi için masraf adını kısalt.", "Shorten the title to include the rate.", "Shkurto titullin për kursin.", "Scurtează titlul pentru a include cursul.")}</p>}
              {quoteMatches && quote.rate && expenseAmount && !conversion && <p role="alert">{label("Tutarı ve kuru kontrol et.", "Check the amount and rate.", "Kontrollo shumën dhe kursin.", "Verifică suma și cursul.")}</p>}
            </section>}
            <label>{copy("Kim ödedi?", "Who paid?")}<select value={paidBy} onChange={(event) => setPaidBy(event.target.value)}>{workspace.members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>
            <fieldset><legend>{copy("Kimler arasında bölünsün?", "Split between whom?")}</legend>{workspace.members.map((member) => <label key={member.userId}><input type="checkbox" checked={participantIds.includes(member.userId)} onChange={(event) => setParticipantIds((current) => event.target.checked ? [...new Set([...current, member.userId])] : current.filter((id) => id !== member.userId))} /> <span>{member.name}</span></label>)}</fieldset>
            {!!split?.remainder && <div className="trip-fx" role="status">
              <strong>{label("Yuvarlama sonrası kişi payları", "Shares after rounding", "Pjesët pas rrumbullakimit", "Sumele după rotunjire")}</strong>
              {split.shares.map(share => <span key={share.userId}>
                {workspace.members.find(member => member.userId === share.userId)?.name} · {moneyText(share.amount,base,locale)}
              </span>)}
            </div>}
            <button type="submit" disabled={Boolean(busy) || !split || (converting && (!conversion || conversion.tooLong)) || expenseTitle.trim().length < 2 || !isCalendarDate(expenseDate) || expenseDate > localIsoDate()}><Icon name="plus" size={17} /> {copy("Eşit böl ve ekle", "Split equally and add")}</button>
          </form>}

          <div className="trip-expense-list"><h3>{copy("Masraflar", "Expenses")}</h3>{workspace.expenses.map((expense) => <article key={expense.id}>
            <span><Icon name="wallet" size={17} /></span><div><strong>{expense.title}</strong><small>{expense.paidByName} · {dateText(expense.spentAt, locale)} · {expense.shares.length} {copy("kişi", "people")}</small></div><em>{moneyText(expense.amount, expense.currency, locale)}</em>
            {(workspace.myRole === "owner" || expense.createdBy === userId) && <button type="button" disabled={Boolean(busy)} aria-label={copy("Masrafı sil", "Delete expense")} onClick={() => void mutate(`delete-expense-${expense.id}`, { action: "delete_expense", tripId: workspace.trip.id, expenseId: expense.id })}><Icon name="trash" size={15} /></button>}
          </article>)}{!workspace.expenses.length && <p className="trip-workspace-empty">{copy("Henüz masraf eklenmedi.", "No expenses yet.")}</p>}</div>
        </section>}
      </div>}
    </Sheet>
    <Sheet open={Boolean(removeTrip)} title={sharedTripCopy(locale, removeTrip?.role === "owner" ? "delete" : "leave")} onClose={() => { if (!actionPending.current) { setRemoveTrip(null); setRemoveError(""); } }}>
      {removeTrip && <div className="trip-remove-confirmation">
        <strong>{removeTrip.title}</strong>
        <small>{dateText(removeTrip.startDate, locale)} · {removeTrip.memberCount} {copy("kişi", "people")}</small>
        <p>{sharedTripCopy(locale, removeTrip.role === "owner" ? "deleteExplanation" : "leaveExplanation")}</p>
        {removeError && <p className="trip-remove-error" role="alert">{removeError}</p>}
        <button type="button" className="trip-remove-submit" disabled={Boolean(busy)} onClick={() => void confirmRemoveTrip()}>{sharedTripCopy(locale, busy === `remove-${removeTrip.id}` ? removeTrip.role === "owner" ? "deleting" : "leaving" : removeTrip.role === "owner" ? "delete" : "leave")}</button>
        <button type="button" className="secondary-wide" disabled={Boolean(busy)} onClick={() => { setRemoveTrip(null); setRemoveError(""); }}>{sharedTripCopy(locale, "cancel")}</button>
      </div>}
    </Sheet>
  </>;
}
