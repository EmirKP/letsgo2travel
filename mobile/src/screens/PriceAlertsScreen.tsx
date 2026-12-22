import { formatAppDate } from "../lib/localeFormatting";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AirportField } from "../components/AirportField";
import { DateTimeField } from "../components/DateTimeField";
import { Icon } from "../components/Icon";
import { TravelToolArtwork } from "../components/TravelToolArtwork";
import "./price-alert-artwork.css";
import { PageHero } from "../components/PageHero";
import { ApiError, createAlert, deleteAlert, listAlerts, requestJson, restoreAlert, updateAlert, type AlertMutationResponse } from "../lib/api";
import { NotificationPreferences } from "../components/NotificationPreferences";
import type { SocialNotificationPreferences } from "../../../lib/community/social-contract";
import type { AirportOption } from "../lib/airports";
import { clampLocalDate, isPastLocalDate, localIsoDate } from "../lib/dates";
import { alertCurrency, alertWindow, checkedPrice, fareChecks, observePrices, priceChart, readPriceHistory, savePriceHistory, type PriceHistory } from "../lib/alertWindow";
import { enablePushForUser, isPushAvailable } from "../lib/push";
import type { AuthUser, FlightAlert } from "../types";
import { useI18n } from "../lib/i18n";
import { translateCopy, type AppLocale } from '../lib/locale';

const FlightFareMap = lazy(() => import("../components/FlightFareMap"));

type PriceAlertsScreenProps = {
  user: AuthUser | null;
  accessToken: string;
  onOpenAccount: () => void;
  onNotice: (message: string) => void;
};

type AlertForm = {
  origin: AirportOption | null;
  destination: AirportOption | null;
  departureDate: string;
  returnDate: string;
  targetPrice: string;
  notifyEmail: boolean;
  notifyPush: boolean;
};

const EMPTY_FORM: AlertForm = {
  origin: null,
  destination: null,
  departureDate: "",
  returnDate: "",
  targetPrice: "",
  notifyEmail: true,
  notifyPush: false,
};

function formatDate(value: string, locale = "tr-TR") {
  try {
    return formatAppDate(new Date(`${value}T12:00:00`), locale, { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return value;
  }
}

function formatDateTime(value: string, locale = "tr-TR") {
  try {
    return formatAppDate(new Date(value), locale, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return value;
  }
}

function formError(form: AlertForm, locale: AppLocale = "tr") {
  const message = (tr: string, en: string) => translateCopy(locale, tr, en);
  if (!form.origin) return message("Kalkış havalimanını listeden seç.", "Choose the departure airport from the list.");
  if (!form.destination) return message("Varış havalimanını listeden seç.", "Choose the arrival airport from the list.");
  if (form.origin.iata === form.destination.iata) return message("Kalkış ve varış aynı olamaz.", "Departure and arrival cannot be the same.");
  if (!form.departureDate) return message("Gidiş tarihini seç.", "Choose a departure date.");
  if (isPastLocalDate(form.departureDate)) return message("Gidiş tarihi geçmiş bir gün olamaz.", "The departure date cannot be in the past.");
  if (form.departureDate > localIsoDate(730)) return message("Gidiş tarihi bugünden itibaren iki yıl içinde olmalı.", "The departure date must be within two years from today.");
  if (form.targetPrice) {
    const price = Number(form.targetPrice);
    if (!Number.isFinite(price) || price <= 0) return message("Hedef fiyat pozitif bir sayı olmalı.", "Target price must be a positive number.");
  }
  if (!form.notifyEmail && !form.notifyPush) return message("En az bir bildirim kanalı seçmelisin.", "Choose at least one notification channel.");
  return "";
}

function errorText(error: unknown, fallback: string, locale: AppLocale) {
  if (locale === "tr" && error instanceof ApiError && error.message) return error.message;
  return fallback;
}

function responseNotice(result: AlertMutationResponse, fallback: string, locale: AppLocale, preferServerMessage = false) {
  if (locale !== "tr") {
    const hasWarning = Boolean(result.warning?.trim()) || Boolean(result.warnings?.some((item) => item?.trim()));
    return hasWarning ? `${fallback} ${translateCopy(locale, "Bir veya daha fazla bildirim kanalını kontrol etmen gerekiyor.", "One or more delivery channels may need attention.", "Një ose më shumë kanale njoftimesh duhen kontrolluar.")}` : fallback;
  }
  const warnings = [result.warning, ...(Array.isArray(result.warnings) ? result.warnings : [])]
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    .map((item) => item.trim());
  const headline = preferServerMessage && result.message?.trim() ? result.message.trim() : fallback;
  return [...new Set([headline, ...warnings])].join(" ");
}

function isActiveAlert(alert: FlightAlert) {
  return alert.is_active !== false;
}

function hasAlertChannel(alert: FlightAlert) {
  return alert.notify_email !== false || alert.notify_push === true;
}

export function PriceAlertsScreen({ user, accessToken, onOpenAccount, onNotice }: PriceAlertsScreenProps) {
  const { copy, dateLocale, locale } = useI18n();
  const label = (tr: string, en: string, sq: string, ro: string) => locale === "ro" ? ro : copy(tr, en, sq);
  const [alerts, setAlerts] = useState<FlightAlert[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<AlertForm>(EMPTY_FORM);
  const [days, setDays] = useState(1);
  const [supportsReturnDates, setSupportsReturnDates] = useState(false);
  const singleReturn = !!form.returnDate && !supportsReturnDates;
  const [confirmed, setConfirmed] = useState("");
  const [history, setHistory] = useState<PriceHistory>({});
  const [historyTemporary, setHistoryTemporary] = useState(false);
  const historyCache = useRef<PriceHistory | null>(null);
  const ownerSession = useRef(0);
  const firstDate = form.returnDate || form.departureDate;
  const fixedDeparture = form.returnDate ? form.departureDate : "";
  const invalidReturn = !!form.returnDate && (!fixedDeparture || firstDate < fixedDeparture || firstDate > localIsoDate(730));
  const datePlan = alertWindow(alerts, form.origin?.iata || "", form.destination?.iata || "", firstDate, days, fixedDeparture);
  const approval = JSON.stringify([user?.id, form.origin?.iata, form.destination?.iata, form.targetPrice, form.notifyEmail, form.notifyPush, days, fixedDeparture, firstDate, datePlan.pending]);
  const limitExceeded = datePlan.pending.length > datePlan.available;
  const outOfRange = datePlan.dates.some(date => date > localIsoDate(730));
  const blocked = invalidReturn || (days > 1 && Boolean(singleReturn || loadError || outOfRange || limitExceeded || !datePlan.pending.length));
  const storeHistory = useCallback((next: PriceHistory) => {
    if (!user?.id) return;
    historyCache.current = next;
    setHistory(next);
    setHistoryTemporary(!savePriceHistory(user.id, next));
  }, [user]);
  const [pushBusy, setPushBusy] = useState(false);
  const [undoDelete, setUndoDelete] = useState<{ alert: FlightAlert; expiresAt: number } | null>(null);
  const [preferences, setPreferences] = useState<SocialNotificationPreferences | null>(null);
  const [preferencesError, setPreferencesError] = useState(false);
  const [preferencesAttempt, setPreferencesAttempt] = useState(0);
  const loadGeneration = useRef(0);
  const mutationLock = useRef(false);
  const deletedIds = useRef(new Set<string>());
  const priceFormat = useMemo(() => new Intl.NumberFormat(dateLocale), [dateLocale]);

  const getToken = useCallback(() => accessToken, [accessToken]);

  useEffect(() => {
    const controller = new AbortController();
    setPreferences(null); setPreferencesError(false);
    if (accessToken) void requestJson<{data: SocialNotificationPreferences}>("/api/country-community/social/preferences", {
      headers: {Authorization: `Bearer ${accessToken}`}, signal: controller.signal,
    }).then(result => {
      if (controller.signal.aborted) return;
      if (typeof result.data?.price_alert_email !== "boolean" || typeof result.data?.price_alert_push !== "boolean") throw Error("Invalid alert preferences");
      setPreferences(result.data);
    }).catch(() => { if (!controller.signal.aborted) setPreferencesError(true); });
    return () => controller.abort();
  }, [accessToken, preferencesAttempt]);

  const channelLabel = (kind: "email" | "push") => {
    const label = kind === "email" ? copy("E-posta", "Email") : copy("Telefon bildirimi", "Phone notification");
    return preferences?.[kind === "email" ? "price_alert_email" : "price_alert_push"] === false
      ? `${label} · ${copy("genel ayarlarda kapalı", "muted in settings", "çaktivizuar te cilësimet")}` : label;
  };

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    if (!user || !accessToken) {
      setSupportsReturnDates(false);
      setAlerts([]);
      setLoadError("");
      setActionError("");
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError("");
    try {
      const next = await listAlerts(accessToken, supported => {
        if (generation === loadGeneration.current) setSupportsReturnDates(supported);
      });
      if (generation !== loadGeneration.current) return;
      const visible = next.filter((alert) => !deletedIds.current.has(alert.id));
      setLoadedFor(user.id);
      setAlerts(visible);
      storeHistory(observePrices(historyCache.current ?? readPriceHistory(user.id), visible));
      return visible;
    } catch (requestError) {
      if (generation === loadGeneration.current) setLoadError(errorText(requestError, copy("Fiyat alarmların yüklenemedi.", "Your price alerts could not be loaded."), locale));
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [accessToken, copy, locale, user, storeHistory]);

  useEffect(() => {
    void load();
    return () => { loadGeneration.current += 1; };
  }, [load]);

  useEffect(() => {
    deletedIds.current.clear();
    setUndoDelete(null);
    return () => { ownerSession.current += 1; historyCache.current = null; };
  }, [user?.id]);

  useEffect(() => {
    if (!undoDelete) return;
    const timer = window.setTimeout(() => setUndoDelete(null), Math.max(0, undoDelete.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [undoDelete]);

  const beginMutation = useCallback((id: string) => {
    if (!accessToken || mutationLock.current) return false;
    mutationLock.current = true;
    // A list request started before this change must not overwrite it.
    loadGeneration.current += 1;
    setLoading(false);
    setBusy(id);
    setActionError("");
    return true;
  }, [accessToken]);

  const endMutation = useCallback(() => {
    mutationLock.current = false;
    setBusy("");
  }, []);

  const requestPushOptIn = useCallback(async () => {
    if (!isPushAvailable()) {
      onNotice(copy("Telefon bildirimleri yalnızca uygulamanın cihaz sürümünde açılabilir. E-posta ile devam edebilirsin.", "Phone notifications are available only in the installed app. You can continue with email."));
      return false;
    }
    setPushBusy(true);
    try {
      const result = await enablePushForUser(getToken);
      if (result.ok) return true;
      if (result.reason === "denied") {
        onNotice(copy("Bildirim izni verilmedi. E-posta bildirimleri çalışmaya devam eder; izni cihaz ayarlarından açabilirsin.", "Notification permission was denied. Email alerts will continue; enable permission in device settings."));
      } else {
        onNotice(copy("Telefon bildirimi şu an açılamadı. E-posta ile devam edebilirsin.", "Phone notifications could not be enabled. You can continue with email."));
      }
      return false;
    } finally {
      setPushBusy(false);
    }
  }, [copy, getToken, onNotice]);

  const toggleFormPush = async (checked: boolean) => {
    if (!checked) {
      if (!form.notifyEmail) {
        setActionError(copy("En az bir bildirim kanalı açık kalmalı. Önce e-posta bildirimini aç.", "Keep at least one notification channel on. Enable email first."));
        return;
      }
      setActionError("");
      setForm((current) => ({ ...current, notifyPush: false }));
      return;
    }
    setActionError("");
    setForm((current) => ({ ...current, notifyPush: true }));
    const enabled = await requestPushOptIn();
    // İzin verilmezse kutu geri kapatılır; form e-posta ile gönderilebilir.
    if (!enabled) setForm((current) => ({ ...current, notifyPush: false }));
  };

  const toggleFormEmail = (checked: boolean) => {
    if (!checked && !form.notifyPush) {
      setActionError(copy("En az bir bildirim kanalı açık kalmalı. Telefon bildirimi istiyorsan önce onu aç.", "Keep at least one notification channel on. Enable phone notifications first if you want to turn off email."));
      return;
    }
    setActionError("");
    setForm((current) => ({ ...current, notifyEmail: checked }));
  };

  const submitAlert = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || !accessToken || busy || loading) return;
    const validation = formError(form, locale);
    if (validation) {
      setActionError(validation);
      return;
    }
    if (blocked || (days > 1 && confirmed !== approval)) return;
    if (!beginMutation("create")) return;
    const session = ownerSession.current;
    const dates = days > 1 ? datePlan.pending : [firstDate];
    setConfirmed("");
    try {
      const result = await createAlert({
        originCode: form.origin!.iata,
        originLabel: form.origin!.city || form.origin!.name,
        destinationCode: form.destination!.iata,
        destinationLabel: form.destination!.city || form.destination!.name,
        ...(fixedDeparture
          ? { departureDate: fixedDeparture, ...(dates.length > 1 ? { returnDates: dates } : { returnDate: dates[0] }) }
          : dates.length > 1 ? { departureDates: dates } : { departureDate: dates[0] }),
        targetPrice: form.targetPrice ? Number(form.targetPrice) : null,
        notifyEmail: form.notifyEmail,
        notifyPush: form.notifyPush,
      }, accessToken);
      if (session !== ownerSession.current) return;
      const received = fixedDeparture ? result.createdReturnDates : result.createdDates;
      if (!result.success || (dates.length > 1 && (!Array.isArray(received)
        || received.length !== dates.length || dates.some((date, index) => received[index] !== date)))) {
        throw Error("Unconfirmed price alert dates");
      }
      setForm(EMPTY_FORM);
      setDays(1);
      setFormOpen(false);
      if (days === 1) onNotice(responseNotice(result, copy("Fiyat alarmın kuruldu.", "Your price alert is active."), locale, true));
      else onNotice(responseNotice(result, label("Kurulan alarm sayısı", "Alerts created", "Njoftime të krijuara", "Alerte create") + ": " + dates.length, locale));
      await load();
    } catch (requestError) {
      if (session !== ownerSession.current) return;
      const failure = requestError instanceof ApiError && requestError.status === 429
        ? label("Saatlik deneme sınırına ulaşıldı. Bir saat sonra tekrar dene.", "Hourly limit reached. Try again in one hour.", "U arrit kufiri për orë. Provo pas një ore.", "Ai atins limita orară. Încearcă peste o oră.")
        : errorText(requestError, label("Alarm kaydı doğrulanamadı. Listeyi kontrol et.", "Couldn't confirm the alert. Check the list.", "Njoftimi nuk u konfirmua. Kontrollo listën.", "Alerta nu a putut fi confirmată. Verifică lista."), locale);
      if (days === 1) setActionError(failure);
      else {
        // A lost response may hide a committed batch. Only report the dates
        // the list confirms, then ask for consent again for any remainder.
        const latest = await load();
        if (session !== ownerSession.current) return;
        if (!latest) setActionError(failure);
        else {
          const refreshed = alertWindow(latest, form.origin!.iata, form.destination!.iata, firstDate, days, fixedDeparture);
          const missing = dates.filter(date => refreshed.pending.includes(date));
          if (refreshed.pending.length === 0) {
            setFormOpen(false);
            setForm(EMPTY_FORM);
            setDays(1);
            onNotice(label("Seçilen tarihler alarm listende.", "All selected dates are on your alert list.", "Të gjitha datat e zgjedhura janë në listë.", "Toate datele selectate sunt pe lista de alerte."));
          } else {
            const first = missing[0] ?? refreshed.pending[0];
            setActionError(label("Onaylanan", "Confirmed", "Konfirmuar", "Confirmate") + " " + (dates.length - missing.length) + "/" + dates.length + " · " + formatDate(first, dateLocale) + " · " + failure);
          }
        }
      }
    } finally {
      endMutation();
    }
  };

  const patchAlert = async (
    alert: FlightAlert,
    body: Partial<{ is_active: boolean; notify_email: boolean; notify_push: boolean }>,
    notice: string,
    failNotice: string,
  ) => {
    if (!beginMutation(alert.id)) return;
    try {
      const result = await updateAlert(alert.id, body, accessToken);
      // A refresh started during the PATCH may still hold its earlier snapshot.
      loadGeneration.current += 1;
      setLoading(false);
      setAlerts((current) => current.map((item) => item.id === alert.id ? { ...item, ...body, ...(body.is_active === undefined ? {} : { status: body.is_active ? "active" : "paused" }) } : item));
      onNotice(responseNotice(result, notice, locale));
    } catch (requestError) {
      // İstek başarısızsa ekrandaki doğrulanmış son listeyi koru. Kullanıcı
      // isterse üstteki Yenile düğmesiyle sunucudan yeniden eşitleyebilir.
      setActionError(errorText(requestError, failNotice, locale));
    } finally {
      endMutation();
    }
  };

  const toggleActive = (alert: FlightAlert) => {
    if (isPastLocalDate(alert.departure_date)) {
      setActionError(copy("Bu alarmın gidiş tarihi geçti. Yeni bir tarih için alarm oluştur.", "This alert's departure date has passed. Create an alert for a new date.", "Data e nisjes për këtë njoftim ka kaluar. Krijo një njoftim për një datë të re."));
      return;
    }
    const nextActive = alert.is_active === false;
    if (nextActive && !hasAlertChannel(alert)) {
      setActionError(copy("Bu alarmı başlatmadan önce e-posta veya telefon bildirimini aç.", "Enable email or phone notifications before restarting this alert."));
      return;
    }
    void patchAlert(
      alert,
      { is_active: nextActive },
      nextActive ? copy("Alarm yeniden başlatıldı.", "Alert restarted.") : copy("Alarm duraklatıldı.", "Alert paused."),
      copy("Alarm durumu güncellenemedi.", "Alert status could not be updated."),
    );
  };

  const toggleEmailChannel = (alert: FlightAlert, checked: boolean) => {
    if (!checked && isActiveAlert(alert) && alert.notify_push !== true) {
      setActionError(copy("Aktif alarmın son bildirim kanalını kapatamazsın. Önce telefon bildirimini aç veya alarmı durdur.", "You cannot turn off the last channel on an active alert. Enable phone notifications or pause the alert first."));
      return;
    }
    void patchAlert(
      alert,
      { notify_email: checked },
      checked ? copy("E-posta bildirimi açıldı.", "Email notifications enabled.") : copy("E-posta bildirimi kapatıldı.", "Email notifications disabled."),
      copy("Bildirim kanalı güncellenemedi.", "Notification channel could not be updated."),
    );
  };

  const togglePushChannel = async (alert: FlightAlert, checked: boolean) => {
    if (!checked) {
      if (isActiveAlert(alert) && alert.notify_email === false) {
        setActionError(copy("Aktif alarmın son bildirim kanalını kapatamazsın. Önce e-posta bildirimini aç veya alarmı durdur.", "You cannot turn off the last channel on an active alert. Enable email or pause the alert first."));
        return;
      }
      void patchAlert(alert, { notify_push: false }, copy("Bu alarm için telefon bildirimi kapatıldı.", "Phone notifications disabled for this alert."), copy("Bildirim kanalı güncellenemedi.", "Notification channel could not be updated."));
      return;
    }
    const enabled = await requestPushOptIn();
    if (!enabled) return;
    void patchAlert(alert, { notify_push: true }, copy("Bu alarm için telefon bildirimi açıldı.", "Phone notifications enabled for this alert."), copy("Bildirim kanalı güncellenemedi.", "Notification channel could not be updated."));
  };

  const removeAlert = useCallback(async (alert: FlightAlert) => {
    if (!beginMutation(alert.id)) return;
    try {
      await deleteAlert(alert.id, accessToken);
      deletedIds.current.add(alert.id);
      if (historyCache.current?.[alert.id]) {
        const next = { ...historyCache.current };
        delete next[alert.id];
        storeHistory(next);
      }
      setAlerts((current) => current.filter((item) => item.id !== alert.id));
      setUndoDelete({ alert, expiresAt: Date.now() + 6_000 });
    } catch (requestError) {
      setActionError(errorText(requestError, copy("Alarm silinemedi.", "The alert could not be deleted."), locale));
    } finally {
      endMutation();
    }
  }, [accessToken, beginMutation, copy, endMutation, locale, storeHistory]);

  const undoRemoveAlert = useCallback(async () => {
    if (!undoDelete || Date.now() >= undoDelete.expiresAt || !beginMutation(undoDelete.alert.id)) return;
    const alert = undoDelete.alert;
    setUndoDelete(null);
    // The server may commit even if the response is lost. Any subsequent fresh
    // GET is authoritative; never keep a local tombstone over a restore attempt.
    deletedIds.current.delete(alert.id);
    const active = alert.is_active !== false && !isPastLocalDate(alert.departure_date);
    try {
      await restoreAlert(alert.id, active, accessToken);
      // A refresh during restore may still hold the earlier deleted state.
      loadGeneration.current += 1;
      setLoading(false);
      deletedIds.current.delete(alert.id);
      setAlerts((current) => [{ ...alert, is_active: active, status: active ? "active" : "paused" }, ...current.filter((item) => item.id !== alert.id)]);
      onNotice(copy("Alarm geri alındı.", "Alert restored.", "Njoftimi u rikthye."));
    } catch (requestError) {
      setActionError(errorText(requestError, copy("Alarm geri alınamadı. Listeyi yenileyip tekrar kontrol et.", "The alert could not be restored. Refresh the list to check its status.", "Njoftimi nuk u rikthye. Rifresko listën për të kontrolluar gjendjen."), locale));
    } finally {
      endMutation();
    }
  }, [accessToken, beginMutation, copy, endMutation, locale, onNotice, undoDelete]);

  if (!user || !accessToken) {
    return <div className="screen alerts-screen">
      <PageHero scene="city" title={copy("Fiyat Alarmlarım", "Price Alerts")} subtitle={copy("Takip ettiğin rotalar, tek bir yerde.", "Your tracked routes, all in one place.")} />
      <div className="login-required">
        <span className="alert-state-artwork"><TravelToolArtwork kind="privacy" size={80} /></span>
        <h2>{copy("Alarmların için giriş yap", "Sign in for price alerts")}</h2>
        <p>{copy("Fiyat alarmların hesabına bağlı saklanır ve web ile mobilde birlikte çalışır.", "Your alerts are linked to your account and stay in sync on web and mobile.")}</p>
        <button className="primary-wide" onClick={onOpenAccount}><Icon name="user" size={18} /> {copy("Giriş yap / hesap aç", "Sign in / create account")}</button>
      </div>
    </div>;
  }

  const mapped = loadedFor === user.id ? fareChecks(alerts, history, localIsoDate(0)) : [];
  return <div className="screen alerts-screen">
    <PageHero scene="city" title={copy("Fiyat Alarmlarım", "Price Alerts")} subtitle={copy("Takip ettiğin rotalar, tek bir yerde.", "Your tracked routes, all in one place.")} />

    <div className="alerts-toolbar">
      <button type="button" className="primary-button" disabled={Boolean(busy) || loading} onClick={() => { setFormOpen((open) => !open); setActionError(""); setConfirmed(""); }}>
        <Icon name={formOpen ? "close" : "plus"} size={18} /> {formOpen ? copy("Formu kapat", "Close form") : copy("Alarm kur", "Create alert")}
      </button>
      <button type="button" className="secondary-button" disabled={loading || Boolean(busy)} onClick={() => void load()}>
        {loading ? <span className="button-loader dark" /> : <Icon name="refresh" size={17} />} {copy("Yenile", "Refresh")}
      </button>
    </div>

    <p className="alert-refresh-help">{copy("Yenile, kayıtlı alarmları ve son fiyat kontrolünü getirir. Yeni fiyatlar günlük olarak kontrol edilir.", "Refresh loads saved alerts and their last price check. New prices are checked daily.", "Rifresko ngarkon njoftimet e ruajtura dhe kontrollin e fundit. Çmimet e reja kontrollohen çdo ditë.")}</p>

    {preferencesError && <div className="info-box" role="alert"><p>{copy("Genel bildirim tercihleri alınamadı. Kanal durumunu doğrulamak için tekrar dene.", "Notification preferences could not load. Retry to check delivery channels.", "Preferencat e njoftimeve nuk u ngarkuan. Provo sërish për të kontrolluar kanalet.")}</p><button type="button" className="secondary-button" onClick={() => setPreferencesAttempt(value => value + 1)}>{copy("Tekrar dene", "Retry", "Provo sërish")}</button></div>}
    {preferences && (!preferences.price_alert_email || !preferences.price_alert_push) && <details className="alert-global-preferences">
      <summary><Icon name="bell" size={19}/><span>{copy("Genel bildirim tercihlerini kontrol et", "Check notification settings", "Kontrollo cilësimet e njoftimeve")}</span><Icon name="chevron" size={16}/></summary>
      <p>{copy("Genel ayarlarda kapalı bir kanal bu alarmda seçili olsa da bildirim göndermez. Tercihini buradan değiştirebilirsin.", "A globally muted channel will not send notifications, even when selected on an alert. You can change your preference here.", "Një kanal i çaktivizuar te cilësimet nuk dërgon njoftime, edhe kur është zgjedhur këtu. Mund ta ndryshosh më poshtë.")}</p>
      <NotificationPreferences accessToken={accessToken} onSaved={setPreferences}/>
    </details>}

    {undoDelete && <div className="alert-undo" role="status">
      <span>{copy("Alarm silindi.", "Alert deleted.", "Njoftimi u fshi.")}</span>
      <button type="button" disabled={Boolean(busy)} onClick={() => void undoRemoveAlert()}>{copy("Geri al", "Undo", "Zhbëj")}</button>
    </div>}

    {formOpen && <form className="form-card alert-form" onSubmit={submitAlert} inert={busy === "create"}>
      <AirportField label={copy("Nereden", "From")} required value={form.origin} onChange={(origin) => setForm({ ...form, origin })} />
      <AirportField label={copy("Nereye", "To")} required value={form.destination} onChange={(destination) => setForm({ ...form, destination })} />
      <div className="form-grid two stack-narrow">
        <DateTimeField type="date" required label={copy("Gidiş tarihi", "Departure date")} min={localIsoDate(0)} max={localIsoDate(730)} value={form.departureDate} onChange={(requested) => {
          const next = clampLocalDate(requested, localIsoDate(0), localIsoDate(730));
          setForm({ ...form, departureDate: next });
          if (requested && requested !== next) onNotice(copy("Geçmiş bir gidiş tarihi seçilemez.", "A past departure date cannot be selected."));
        }} />
        <DateTimeField type="date" label={label("Dönüş tarihi (isteğe bağlı)", "Return date (optional)", "Data e kthimit (opsionale)", "Data întoarcerii (opțional)")}
          min={form.departureDate || localIsoDate(0)} max={localIsoDate(730)} value={form.returnDate}
          onChange={returnDate => { if (returnDate && !supportsReturnDates) setDays(1); setConfirmed(""); setForm({ ...form, returnDate }); }} />
        {form.returnDate && <button type="button" className="secondary-wide" onClick={() => { setConfirmed(""); setForm({ ...form, returnDate: "" }); }}>
          {label("Dönüşü kaldır", "Remove return date", "Hiq datën e kthimit", "Elimină data întoarcerii")}
        </button>}
        {invalidReturn && <small role="alert">{label("Gidişi seç ve dönüş tarihini kontrol et.", "Choose departure and check the return date.", "Zgjidh nisjen dhe kontrollo datën e kthimit.", "Alege plecarea și verifică data întoarcerii.")}</small>}
        <label>{copy("Hedef fiyat (TL, isteğe bağlı)", "Target price (TRY, optional)")}<input type="number" min={1} step={1} inputMode="numeric" value={form.targetPrice} onChange={(event) => setForm({ ...form, targetPrice: event.target.value })} placeholder={copy("Boşsa %5 düşüşte haber verilir", "Leave empty for a 5% drop alert")} /></label>
      </div>
      <fieldset className="alert-window">
        <legend>{form.returnDate
          ? label("Takip edilecek dönüş tarihleri", "Return dates to track", "Datat e kthimit për t’u ndjekur", "Date de întoarcere de urmărit")
          : label("Takip edilecek tarihler", "Dates to track", "Datat për t’u ndjekur", "Date de urmărit")}</legend>
        {singleReturn && <small>{label("Şu anda tek dönüş günü seçebilirsin.", "One return day is currently available.", "Tani mund të zgjedhësh një ditë kthimi.", "Momentan poți selecta o zi de întoarcere.")}</small>}
        <div style={{flexWrap:"wrap"}}>{(singleReturn ? [1] : [1, 2, 3, 5, 7]).map(n => <button key={n} type="button" aria-pressed={n === days} onClick={() => { setDays(n); setConfirmed(""); setActionError(""); }}>
          {n === 1 ? label("Tek gün", "One day", "Një ditë", "O zi") : n + " " + label("gün", "days", "ditë", "zile")}
        </button>)}</div>
        {days > 1 && <div aria-live="polite" className="alert-window-preview">
          <small>{label("Her tarih için ayrı alarm kurulur. Seçtiğin aralık tek deneme sayılır. Saatte en fazla 3 deneme yapabilirsin.", "Each date gets its own alert. The whole range counts as one of three attempts per hour.", "Çdo datë ka njoftim më vete. I gjithë intervali llogaritet si një nga tri përpjekjet në orë.", "Fiecare dată are propria alertă. Întregul interval contează ca una dintre cele trei încercări pe oră.")}</small>
          {datePlan.dates.map(date => <span key={date}>{formatDate(date, dateLocale)}
            {!datePlan.pending.includes(date) && <small>{label("Zaten kayıtlı", "Already tracked", "E regjistruar", "Deja urmărită")}</small>}
          </span>)}
          {loadError ? <strong>{label("Önce listeyi yenile.", "Refresh your list first.", "Rifresko listën më parë.", "Reîncarcă întâi lista.")}</strong>
          : outOfRange ? <strong>{label("Daha erken bir başlangıç tarihi seç.", "Choose an earlier start date.", "Zgjidh një datë më të hershme.", "Alege o dată de început mai devreme.")}</strong>
          : limitExceeded && <strong>{label("Daha az gün seç. Kalan alarm hakkı", "Choose fewer dates. Available slots", "Zgjidh më pak data. Vende të lira", "Alege mai puține zile. Locuri disponibile") + ": " + datePlan.available}</strong>}
        </div>}
      </fieldset>
      <fieldset className="alert-channels" aria-describedby="alert-channel-help">
        <legend>{copy("Bildirim kanalları · en az biri zorunlu", "Notification channels · choose at least one")}</legend>
        <label><input type="checkbox" checked={form.notifyEmail} onChange={(event) => toggleFormEmail(event.target.checked)} /> {channelLabel("email")}</label>
        <label><input type="checkbox" checked={form.notifyPush} disabled={pushBusy} onChange={(event) => void toggleFormPush(event.target.checked)} /> {channelLabel("push")}</label>
        <p className="alert-push-note" id="alert-channel-help">{copy("En az bir kanal açık kalmalı.", "At least one channel must stay on.")}{form.notifyPush && preferences?.price_alert_push === false ? copy(" Telefon bildirimleri genel ayarlarda kapalı; bildirim almak için oradan açmalısın.", " Phone notifications are muted in settings; enable them there to receive alerts.", " Njoftimet në telefon janë të çaktivizuara në cilësime; aktivizoji atje për të marrë njoftime.") : copy(" Telefon bildirimi için genel tercihin ve cihaz iznin açık olmalı.", " Phone notifications require your general preference and device permission to be enabled.", " Njoftimet në telefon kërkojnë që preferenca e përgjithshme dhe leja e pajisjes të jenë aktive.")}</p>
      </fieldset>
      {days > 1 && !blocked && form.origin && form.destination && <label className="alert-batch-confirm">
        <input type="checkbox" checked={confirmed === approval} onChange={event => setConfirmed(event.target.checked ? approval : "")} />
        {label("Her yeni tarih için ayrı alarm kurmayı onaylıyorum", "I confirm one alert for each new date", "Konfirmoj një njoftim për çdo datë të re", "Confirm câte o alertă pentru fiecare dată nouă") + " (" + datePlan.pending.length + ")"}
      </label>}
      <button className="primary-wide" disabled={Boolean(busy) || loading || pushBusy || blocked || (days > 1 && confirmed !== approval)} type="submit">
        {busy === "create" ? <span className="button-loader" /> : <Icon name="bell" size={18} />} {busy === "create" ? copy("Kaydediliyor", "Saving") : copy("Alarmı kur", "Create alert")}
      </button>
    </form>}

    {actionError && <div className="info-box error" role="alert"><Icon name="alert" size={19} /><p>{actionError}</p></div>}

    {loadError && <div className="info-box error alert-load-error" role="alert">
      <Icon name="alert" size={19} />
      <div>
        <strong>{alerts.length ? copy("Liste yenilenemedi", "List could not refresh") : copy("Alarmlar yüklenemedi", "Alerts could not be loaded")}</strong>
        <p>{loadError}{alerts.length ? copy(" Ekrandaki son kayıtların korunuyor.", " Your most recent items remain on screen.") : copy(" Bağlantını kontrol edip tekrar dene.", " Check your connection and try again.")}</p>
      </div>
      <button type="button" className="secondary-button" disabled={loading} onClick={() => void load()}>
        {loading ? <span className="button-loader dark" /> : <Icon name="refresh" size={16} />} {copy("Tekrar dene", "Try again")}
      </button>
    </div>}

    {historyTemporary && <p role="status">{label("Cihazdaki fiyat geçmişi güncellenemedi.", "Could not update price history on this device.", "Historiku i çmimeve në pajisje nuk u përditësua.", "Nu s-a putut actualiza istoricul prețurilor pe acest dispozitiv.")}</p>}
    {mapped.length > 0 && !formOpen && <Suspense fallback={null}>
      <FlightFareMap key={user.id} checks={mapped}/>
    </Suspense>}
    <div className="saved-list alert-list" aria-busy={loading}>
      {loading && !alerts.length
        ? <div className="skeleton-list" role="status" aria-label={copy("Fiyat alarmları yükleniyor", "Loading price alerts")}><div /><div /></div>
        : alerts.length ? alerts.map((alert) => {
          const paused = alert.is_active === false;
          const expired = isPastLocalDate(alert.departure_date);
          const series = history[alert.id];
          const points = series?.points || [];
          const graph = priceChart(points);
          const currency = alertCurrency(alert);
          const unit = currency === "TRY" && locale === "tr" ? "TL" : currency;
          const current = checkedPrice(alert);
          const fare = (price: number) => priceFormat.format(price) + " " + unit;
          return <article className={`saved-card alert-card ${expired ? "expired" : paused ? "paused" : ""}`} key={alert.id}>
            <div className="saved-card-head">
              <span className="saved-icon alert-card-artwork"><TravelToolArtwork kind="alerts" size={56} /></span>
              <div>
                <small>{expired ? copy("SÜRESİ DOLDU", "EXPIRED", "KA SKADUAR") : alert.is_active === false ? copy("DURAKLATILDI", "PAUSED") : alert.status === "triggered" ? copy("HEDEF YAKALANDI", "TARGET REACHED") : copy("TAKİPTE", "TRACKING")} · {formatDate(alert.departure_date, dateLocale)} {copy("gidiş", "departure")}</small>
                {alert.return_date && <small>{formatDate(alert.return_date, dateLocale)} {label("dönüş", "return", "kthim", "întoarcere")}</small>}
                <strong>{alert.origin_label || alert.origin_code} ({alert.origin_code}) → {alert.destination_label || alert.destination_code} ({alert.destination_code})</strong>
              </div>
              <button type="button" disabled={Boolean(busy)} onClick={() => void removeAlert(alert)} aria-label={copy("Alarmı sil", "Delete alert")}><Icon name="trash" size={18} /></button>
            </div>
            <div className="alert-metrics">
              <div><span>{copy("Hedef", "Target")}</span><strong>{alert.target_price ? fare(alert.target_price) : copy(`%${alert.threshold_percent || 5} düşüş`, `${alert.threshold_percent || 5}% drop`, `${alert.threshold_percent || 5}% ulje`)}</strong></div>
              <div><span>{copy("Son kontrol", "Last checked")}</span><strong>{current && alert.last_checked_at
                ? fare(current.price) + " · " + formatDateTime(alert.last_checked_at, dateLocale)
                : alert.last_checked_price ? fare(alert.last_checked_price) + " · " + label("Önceki fiyat", "Previous fare", "Çmimi i mëparshëm", "Preț anterior")
                : copy("Henüz fiyat verisi yok", "No price data yet")}</strong></div>
            </div>
            <details className="alert-history">
              <summary>{label("Fiyat geçmişi", "Price history", "Historiku i çmimeve", "Istoricul prețurilor")}</summary>
              <p>{label("Bu cihazda görülen son 30 başarılı fiyat kontrolü.", "Up to 30 successful fare checks seen on this device.", "Deri në 30 kontrolle të suksesshme të çmimit në këtë pajisje.", "Ultimele 30 de verificări reușite văzute pe acest dispozitiv.")}</p>
              {!graph.length ? <p>{label("Grafik için iki farklı kontrol gerekiyor.", "The chart needs two separate checks.", "Grafiku kërkon dy kontrolle të ndryshme.", "Graficul necesită două verificări distincte.")}</p> :
                <svg viewBox="0 0 300 88" aria-hidden="true">
                  <path stroke="currentColor" opacity=".2" strokeDasharray="3 4" d="M6 10H294M6 44H294M6 78H294" />
                  <polygon fill="currentColor" opacity=".08" points={"6,84 " + graph.map(p => p.x + "," + p.y).join(" ") + " 294,84"} />
                  <polyline fill="none" stroke="currentColor" strokeWidth="2.5" points={graph.map(p => p.x + "," + p.y).join(" ")} />
                  {graph.map((p, index) => <circle key={points[index].at} cx={p.x} cy={p.y} r="3" fill="currentColor" />)}
                </svg>}
              {!!points.length && <>
                {points.length > 1 && <p>
                  {label("En düşük", "Lowest", "Më i ulëti", "Minim")} {fare(Math.min(...points.map(point => point.price)))}
                  {" · "}{label("İlk kontrole göre", "Since first check", "Nga kontrolli i parë", "De la prima verificare")}{" "}
                  {new Intl.NumberFormat(dateLocale, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 })
                    .format(points[points.length - 1].price / points[0].price - 1)}
                </p>}
                <ol>{points.map(point => <li key={point.at}>
                  <time dateTime={new Date(point.at).toISOString()}>{formatDateTime(new Date(point.at).toISOString(), dateLocale)}</time>
                  <strong>{fare(point.price)}</strong>
                </li>)}</ol>
                <button type="button" disabled={Boolean(busy) || loading} onClick={() => storeHistory({ ...history, [alert.id]: { currency, points: [], clearedThrough: points[points.length - 1].at } })}>
                  {label("Geçmişi bu cihazdan sil", "Clear history on this device", "Fshi historikun në këtë pajisje", "Șterge istoricul de pe acest dispozitiv")}
                </button>
              </>}
            </details>
            {alert.last_error_message && <div className="alert-server-warning" role="status">
              <Icon name="alert" size={17} />
              <div><strong>{copy("Bildirim uyarısı", "Notification warning")}</strong><p>{alert.last_error_message}</p></div>
            </div>}
            {expired && <p className="alert-expired-note">{copy("Gidiş tarihi geçti. Bu alarm için fiyat takibi sona erdi.", "The departure date has passed. Price tracking has ended for this alert.", "Data e nisjes ka kaluar. Ndjekja e çmimit ka përfunduar për këtë njoftim.")}</p>}
            {!expired && <fieldset className="alert-channels compact">
              <legend className="sr-only">{copy("Bu alarmın bildirim kanalları", "Notification channels for this alert")}</legend>
              <label><input type="checkbox" checked={alert.notify_email !== false} disabled={Boolean(busy) || pushBusy} onChange={(event) => toggleEmailChannel(alert, event.target.checked)} /> {channelLabel("email")}</label>
              <label><input type="checkbox" checked={alert.notify_push === true} disabled={Boolean(busy) || pushBusy} onChange={(event) => void togglePushChannel(alert, event.target.checked)} /> {channelLabel("push")}</label>
            </fieldset>}
            {!expired && <button type="button" className="secondary-wide" disabled={Boolean(busy) || pushBusy} onClick={() => toggleActive(alert)}>
              {busy === alert.id ? <span className="button-loader dark" /> : <Icon name={paused ? "check" : "close"} size={17} />} {paused ? copy("Başlat", "Resume") : copy("Durdur", "Pause")}
            </button>}
          </article>;
        }) : !loadError && !actionError ? <div className="empty-state compact">
          <span className="alert-state-artwork"><TravelToolArtwork kind="alerts" size={80} /></span>
          <strong>{copy("Henüz fiyat alarmın yok", "No price alerts yet")}</strong>
          <p>{copy("Bir rota ve gidiş tarihi seç; fiyat hedefe inince e-posta veya telefon bildirimiyle haber verelim.", "Choose a route and departure date; we'll notify you when the fare reaches your target.")}</p>
          <button type="button" className="primary-wide" onClick={() => setFormOpen(true)}><Icon name="plus" size={17} /> {copy("İlk alarmını kur", "Create your first alert")}</button>
        </div> : null}
    </div>
  </div>;
}
