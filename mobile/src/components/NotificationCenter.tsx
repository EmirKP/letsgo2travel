import { formatAppDate } from "../lib/localeFormatting";
import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVisaAppointmentNotifications, listAlerts, markVisaAppointmentNotificationRead } from "../lib/api";
import {
  getReadNotificationIds,
  getSavedRoutePlans,
  hasSeenRelease,
  markNotificationsRead,
} from "../lib/storage";
import type { AppNotification, FlightAlert, ViewId, VisaAppointmentNotification } from "../types";
import { config, releaseId } from "../lib/config";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { useI18n } from "../lib/i18n";
import { socialRead, socialWrite } from "../lib/social";
import "./notification-center.css";

type SocialNotification = { id: string; kind: 'comment'|'reply'|'follow'; author: {username:string;key:string}; postId: string|null; commentId: string|null; createdAt:string; readAt:string|null };

type SocialInbox = { items: SocialNotification[]; nextOffset: number | null; unreadCount: number; allReadConfirmed: boolean };
function checkedSocialNotifications(value: unknown): SocialInbox {
  if (!value || typeof value !== "object" || !Array.isArray((value as { items?: unknown }).items)) {
    throw new Error("Invalid notifications response");
  }
  const items = (value as { items: unknown[] }).items;
  if (!items.every(item => {
    if (!item || typeof item !== "object") return false;
    const row = item as SocialNotification;
    return typeof row.id === "string" && ["comment", "reply", "follow"].includes(row.kind)
      && row.author && typeof row.author.username === "string" && typeof row.author.key === "string"
      && typeof row.createdAt === "string" && Number.isFinite(Date.parse(row.createdAt))
      && (row.readAt === null || typeof row.readAt === "string")
      && (row.postId === null || typeof row.postId === "string")
      && (row.commentId === null || typeof row.commentId === "string");
  })) throw new Error("Invalid notifications response");
  const page = value as {nextOffset?: unknown; unreadCount?: unknown};
  if (page.nextOffset != null && (!Number.isSafeInteger(page.nextOffset) || Number(page.nextOffset) <= 0)
    || page.unreadCount !== undefined && (!Number.isInteger(page.unreadCount) || Number(page.unreadCount) < 0)) throw new Error("Invalid notifications response");
  return {items: items as SocialNotification[], nextOffset: page.nextOffset as number | null ?? null,
    unreadCount: typeof page.unreadCount === "number" ? page.unreadCount : (items as SocialNotification[]).filter(item => !item.readAt).length,
    allReadConfirmed: page.unreadCount === 0 && (items as SocialNotification[]).every(item => Boolean(item.readAt))};
}

function formatDate(value: string, locale = "tr-TR") {
  try {
    return formatAppDate(new Date(value), locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return value;
  }
}

type NotificationCenterProps = {
  open: boolean;
  ownerId?: string | null;
  accessToken: string;
  online: boolean;
  onClose: () => void;
  onNavigate: (view: ViewId) => void;
  onOpenRelease: () => void;
  onUnreadChange: (count: number) => void;
  onOpenSocial?: (intent:{postId?:string;commentId?:string;profileKey?:string})=>void;
};

export function NotificationCenter(props: NotificationCenterProps) {
  return <NotificationCenterSession key={JSON.stringify([props.ownerId || "", props.accessToken])} {...props} />;
}

function NotificationCenterSession({ open, ownerId, accessToken, online, onClose, onNavigate, onOpenRelease, onUnreadChange, onOpenSocial }: NotificationCenterProps) {
  const { copy, dateLocale } = useI18n();
  const [visaNotifications, setVisaNotifications] = useState<VisaAppointmentNotification[]>([]);
  const [triggeredAlerts, setTriggeredAlerts] = useState<FlightAlert[]>([]);
  const [socialNotifications,setSocialNotifications] = useState<SocialNotification[]>([]);
  const retainedSocialIds = useRef<string[]>([]);
  const [observedReadIds, setObservedReadIds] = useState<Set<string>>(() => new Set());
  const [socialUnread, setSocialUnread] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const moreRequest = useRef<AbortController | null>(null);
  const readingOlder = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const pageFocus = useRef<{trigger: HTMLButtonElement; id: string} | null>(null);
  const socialReadRevision = useRef(0);
  const readFeedbackRevision = useRef(0);
  const allReadObservation = useRef(0);
  const pendingSocialReads = useRef(new Set<string>());
  const acknowledgedSocialReads = useRef(new Set<string>());
  const completedAllReads = useRef(0);
  const previouslyOpen = useRef(open);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; moreRequest.current?.abort(); }; }, []);
  const [loading, setLoading] = useState(Boolean(open && online && accessToken));
  const readSummary = useRef<HTMLSpanElement>(null);
  const [serverWarning, setServerWarning] = useState("");
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [failedSocialReads, setFailedSocialReads] = useState<string[]>([]);
  const [readIds, setReadIds] = useState<string[]>(() => getReadNotificationIds(ownerId));
  const [storageTick, setStorageTick] = useState(0);

  const acceptReadObservation = useCallback((page: SocialInbox, feedbackRevision: number) => {
    if (!page.allReadConfirmed) {
      // The server can already see an individual read while its acknowledgement
      // is still in flight. The new total already excludes that row.
      for (const item of page.items) {
        const id = `social-${item.id}`;
        if (item.readAt && pendingSocialReads.current.has(id)) acknowledgedSocialReads.current.add(id);
      }
      return true;
    }
    // A GET may confirm the current read-state goal, never a historical POST.
    // Older snapshots must not dismiss an action/failure that happened later.
    if (feedbackRevision !== readFeedbackRevision.current) return false;
    socialReadRevision.current++;
    allReadObservation.current++;
    completedAllReads.current++;
    setFailedSocialReads([]);
    return true;
  }, []);

  useEffect(() => {
    const update = () => setStorageTick((value) => value + 1);
    window.addEventListener("l2t:storage-change", update);
    return () => window.removeEventListener("l2t:storage-change", update);
  }, []);

  useEffect(() => setReadIds(getReadNotificationIds(ownerId)), [ownerId, storageTick]);
  useEffect(() => {
    if (open && !previouslyOpen.current) setRefreshTick(value => value + 1);
    previouslyOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!accessToken || !online) return;
    const refresh = () => {
      // A refresh replaces the first page. Keep the reader's place until
      // the sheet closes instead of dropping the row under keyboard focus.
      if (open && (readingOlder.current || moreRequest.current)) return;
      if (typeof document === "undefined" || document.visibilityState !== "hidden") setRefreshTick(value => value + 1);
    };
    const timer = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); if (typeof document !== "undefined") document.removeEventListener("visibilitychange", refresh); };
  }, [accessToken, online, open]);

  useEffect(() => {
    moreRequest.current?.abort();
    moreRequest.current = null;
    pageFocus.current = null;
    setLoadingMore(false);
    if (!accessToken || !online) {
      setLoading(false);
      return;
    }
    let active = true;
    const readRevision = socialReadRevision.current;
    const feedbackRevision = readFeedbackRevision.current;
    const controller = new AbortController();
    setLoading(open);
    setServerWarning("");
    setRefreshFailed(false);
    // Render each source as it completes, even when another source times out.
    void Promise.allSettled([
      getVisaAppointmentNotifications(accessToken, controller.signal).then(rows => {
        if (active) setVisaNotifications(rows.slice(0, 10));
      }),
      listAlerts(accessToken, undefined, controller.signal).then(rows => {
        if (active) setTriggeredAlerts(rows.filter(item => item.status === "triggered" || item.last_notified_at).slice(0, 6));
      }),
      socialRead<unknown>({section:'notifications'},accessToken,controller.signal).then(checkedSocialNotifications).then(page => {
        if (!active) return;
        if (readRevision !== socialReadRevision.current) { setRefreshTick(value => value + 1); return; }
        if (!acceptReadObservation(page, feedbackRevision)) return;
        readingOlder.current = false;
        retainedSocialIds.current = page.items.map(item => item.id);
        setSocialNotifications(page.items); setObservedReadIds(new Set());
        setNextOffset(page.nextOffset); setSocialUnread(page.unreadCount);
      }),
    ]).then(results => {
        if (active && results.some(result => result.status === "rejected")) setRefreshFailed(true);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [accessToken, acceptReadObservation, online, ownerId, refreshTick]);

  const notifications = useMemo<AppNotification[]>(() => {
    const items: AppNotification[] = [{
      id: `release-${releaseId}`,
      title: `LetsGo2Travel ${config.appVersion}`,
      message: copy(
        "Dijital pasaportunda damga biriktir, şehir bütçelerini karşılaştır ve kalan durakları yarına taşı.",
        "Collect passport stamps, compare city budgets and move remaining stops to tomorrow.",
        "Mblidh vula në pasaportë, krahaso buxhetet e qyteteve dhe kalo ndalesat e mbetura për nesër.",
      ),
      createdAt: "2026-12-20T15:00:00.000Z",
      kind: "release",
      view: "home",
    }];

    const latestRoute = getSavedRoutePlans(ownerId)[0];
    if (latestRoute) items.push({
      id: `route-${latestRoute.id}`,
      title: copy("Rotan seni bekliyor", "Your route is waiting"),
      message: copy(`${latestRoute.plan.routes.map((route) => route.name).join(" · ")} planına kaldığın yerden devam et.`, `Continue your ${latestRoute.plan.routes.map((route) => route.name).join(" · ")} plan.`, `Vazhdo planin tënd ${latestRoute.plan.routes.map((route) => route.name).join(" · ")}.`),
      createdAt: latestRoute.createdAt,
      kind: "route",
      view: "trips",
    });

    for (const alert of triggeredAlerts) items.push({
      id: `price-${alert.id}-${alert.last_notified_at || alert.last_checked_price || "triggered"}`,
      title: copy(`${alert.origin_code} → ${alert.destination_code} fiyat alarmı`, `${alert.origin_code} → ${alert.destination_code} price alert`, `Njoftim çmimi ${alert.origin_code} → ${alert.destination_code}`),
      message: alert.last_checked_price
        ? copy(`${alert.departure_date} gidişi için son kontrol fiyatı ${new Intl.NumberFormat("tr-TR").format(alert.last_checked_price)} TL.`, `Last checked price for ${alert.departure_date}: TRY ${new Intl.NumberFormat("en-GB").format(alert.last_checked_price)}.`, `Çmimi i fundit i kontrolluar për ${alert.departure_date}: ${new Intl.NumberFormat("sq-AL").format(alert.last_checked_price)} TRY.`)
        : copy("Alarmın tetiklendi. Ayrıntılar için fiyat alarmlarını aç.", "Your alert was triggered. Open Price Alerts for details."),
      createdAt: alert.last_notified_at || alert.last_checked_at || alert.created_at,
      kind: "price",
      view: "alerts",
    });

    for (const notification of visaNotifications) items.push({
      id: `visa-${notification.id}`,
      title: notification.title || copy("Vize takibinde güncelleme", "Visa tracking update"),
      message: notification.message || copy("Takip ayrıntılarını kontrol et.", "Check tracking details."),
      createdAt: notification.created_at,
      kind: "visa",
      view: "passport",
    });
    for(const item of socialNotifications) items.push({id:`social-${item.id}`,title:`@${item.author.username}`,message:item.kind==='follow'?copy('Seni takip etmeye başladı.','Started following you.','Filloi të të ndjekë.'):item.kind==='reply'?copy('Yorumuna yanıt yazdı.','Replied to your comment.','Iu përgjigj komentit tënd.'):copy('Gönderine yorum yazdı.','Commented on your post.','Komentoi në postimin tënd.'),createdAt:item.createdAt,kind:'social',view:'community'});
    return items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [copy, ownerId, storageTick, triggeredAlerts, visaNotifications,socialNotifications]);

  const isRead = useCallback((item: AppNotification) => {
    if(item.kind==='social')return socialNotifications.some(n=>`social-${n.id}`===item.id && Boolean(n.readAt || observedReadIds.has(n.id)));
    if (readIds.includes(item.id)) return true;
    if (item.kind === "release" && hasSeenRelease(releaseId)) return true;
    if (!item.id.startsWith("visa-")) return false;
    return Boolean(visaNotifications.find((notification) => `visa-${notification.id}` === item.id)?.read_at);
  }, [observedReadIds, readIds, visaNotifications,socialNotifications]);
  const unread = useMemo(() => socialUnread + notifications.filter((item) => item.kind !== "social" && !isRead(item)).length, [isRead, notifications, socialUnread]);
  useEffect(() => onUnreadChange(unread), [onUnreadChange, unread]);

  const markRead = useCallback((ids: string[]) => {
    const next = markNotificationsRead(ids, ownerId);
    setReadIds(next);
  }, [ownerId]);

  const openNotification = (item: AppNotification) => {
    if (item.kind !== "social") markRead([item.id]);
    const visaId = item.id.startsWith("visa-") ? item.id.slice(5) : "";
    if (visaId && accessToken) void markVisaAppointmentNotificationRead(visaId, accessToken).catch(() => undefined);
    if(item.kind==='social'&&accessToken&&!pendingSocialReads.current.has(item.id)&&!acknowledgedSocialReads.current.has(item.id)&&socialNotifications.some(row=>`social-${row.id}`===item.id&&!row.readAt&&!observedReadIds.has(row.id))) {
      readFeedbackRevision.current++;
      const observedBefore = allReadObservation.current;
      pendingSocialReads.current.add(item.id);
      void socialWrite('notifications-read',{id:item.id.slice(7)},accessToken).then(() => {
        if (!alive.current || observedBefore !== allReadObservation.current) return;
        const wasUnread = !acknowledgedSocialReads.current.has(item.id);
        acknowledgedSocialReads.current.add(item.id);
        setFailedSocialReads(previous => previous.filter(id => id !== item.id));
        setSocialNotifications(previous => previous.map(row => `social-${row.id}` === item.id ? {...row,readAt:new Date().toISOString()} : row));
        if (wasUnread) { socialReadRevision.current++; setSocialUnread(value => Math.max(0,value-1)); }
      }).catch(() => {
        if (alive.current && observedBefore === allReadObservation.current && !acknowledgedSocialReads.current.has(item.id)) {
          readFeedbackRevision.current++;
          setFailedSocialReads(previous => previous.includes(item.id) ? previous : [...previous, item.id]);
        }
      }).finally(() => pendingSocialReads.current.delete(item.id));
    }
    onClose();
    if(item.kind==='social'&&onOpenSocial){const social=socialNotifications.find(n=>`social-${n.id}`===item.id);if(social){onOpenSocial(social.kind==='follow'?{profileKey:social.author.key}:{postId:social.postId||undefined,commentId:social.commentId||undefined});return;}}
    if (item.kind === "release") onOpenRelease();
    else if (item.view) onNavigate(item.view);
  };

  const markAllRead = (event: MouseEvent<HTMLButtonElement>) => {
    // The action disappears when the count reaches zero. Keep keyboard
    // navigation in the toolbar without taking focus back on a late reply.
    const summary = readSummary.current;
    if (summary && summary.ownerDocument.activeElement === event.currentTarget) summary.focus({ preventScroll: true });
    markRead(notifications.filter(item => item.kind !== "social").map((item) => item.id));
    if (!accessToken) return;
    void Promise.allSettled(visaNotifications.filter((item) => !item.read_at).map((item) => markVisaAppointmentNotificationRead(item.id, accessToken)));
    if (!socialUnread) return;
    readFeedbackRevision.current++;
    const observedBefore = allReadObservation.current;
    const completedBefore = completedAllReads.current;
    const pageBefore = retainedSocialIds.current;
    void socialWrite('notifications-read',{},accessToken).then(() => {
      if (!alive.current || observedBefore !== allReadObservation.current || completedBefore !== completedAllReads.current) return;
      // A newer page can contain activity that arrived after this write.
      // Only a fresh server count can reconcile it with the bulk receipt.
      if (pageBefore !== retainedSocialIds.current) {
        setRefreshTick(value => value + 1);
        return;
      }
      completedAllReads.current++;
      setFailedSocialReads([]);
      socialReadRevision.current++;
      for (const item of socialNotifications) acknowledgedSocialReads.current.add(`social-${item.id}`);
      for (const id of pendingSocialReads.current) acknowledgedSocialReads.current.add(id);
      setSocialUnread(0); setSocialNotifications(previous => previous.map(row => ({...row,readAt:row.readAt || new Date().toISOString()})));
    }).catch(() => {
      if (alive.current && observedBefore === allReadObservation.current && completedBefore === completedAllReads.current) {
        readFeedbackRevision.current++;
        setFailedSocialReads(previous => previous.includes("all") ? previous : [...previous, "all"]);
      }
    });
  };

  useEffect(() => {
    const focus = pageFocus.current;
    if (loadingMore || !focus) return;
    pageFocus.current = null;
    if (!open || !list.current) return;
    const doc = list.current.ownerDocument;
    if (doc.activeElement !== focus.trigger && (focus.trigger.isConnected || doc.activeElement !== doc.body)) return;
    const row = Array.from(list.current.querySelectorAll<HTMLButtonElement>('[data-notification]'))
      .find(item => item.dataset.notification === focus.id);
    (row ?? readSummary.current)?.focus();
  }, [open, loadingMore, socialNotifications]);

  const loadOlder = async (trigger?: HTMLButtonElement) => {
    if (moreRequest.current || nextOffset === null || !accessToken || !online) return;
    const controller = new AbortController(); moreRequest.current = controller; setLoadingMore(true);
    const readRevision = socialReadRevision.current;
    const feedbackRevision = readFeedbackRevision.current;
    try {
      const page = checkedSocialNotifications(await socialRead<unknown>({section:"notifications",offset:nextOffset},accessToken,controller.signal));
      if (!controller.signal.aborted) {
        if (page.nextOffset !== null && page.nextOffset <= nextOffset) throw Error("Pagination did not advance");
        if (readRevision !== socialReadRevision.current) { setRefreshTick(value => value + 1); return; }
        if (!acceptReadObservation(page, feedbackRevision)) return;
        readingOlder.current = true;
        const known = new Set(retainedSocialIds.current);
        if (trigger && trigger.ownerDocument.activeElement === trigger) {
          const firstNew = page.items.find(item => !known.has(item.id));
          if (firstNew || page.nextOffset === null) pageFocus.current = {trigger, id:firstNew ? `social-${firstNew.id}` : ""};
        }
        const retainedIds = [...new Set([...known, ...page.items.map(item => item.id)])];
        retainedSocialIds.current = retainedIds;
        setSocialNotifications(previous => [...new Map([...previous,...page.items].map(item => [item.id,item])).values()]);
        // Project the observed state only onto currently retained rows. Fresh
        // row data replaces this decoration; no timestamp or hidden ID is made.
        setObservedReadIds(previous => page.allReadConfirmed
          ? new Set(retainedIds)
          : new Set([...previous].filter(id => !page.items.some(item => item.id === id))));
        setNextOffset(page.nextOffset); setSocialUnread(page.unreadCount);
      }
    } catch { if (!controller.signal.aborted) setServerWarning(copy("Eski bildirimler yüklenemedi. Tekrar dene.", "Could not load older notifications. Try again.", "Njoftimet e vjetra nuk u ngarkuan. Provo sërish.")); }
    finally { if (moreRequest.current === controller) { moreRequest.current = null; if (alive.current) setLoadingMore(false); } }
  };

  const readWarning = failedSocialReads.length ? copy("Okundu bilgisi kaydedilemedi. Tekrar dene.", "Could not save read status. Try again.", "Gjendja e leximit nuk u ruajt. Provo sërish.") : "";
  return <Sheet open={open} title={copy("Bildirimler", "Notifications")} onClose={onClose} size="large" className="notification-center">
    <div className="notification-toolbar">
      <span ref={readSummary} role="status" tabIndex={-1}>{unread
        ? copy(`${unread} okunmamış bildirim`, `${unread} unread notifications`, `${unread} njoftime të palexuara`)
        : loading ? copy("Yenileniyor", "Refreshing")
        : refreshFailed || !online ? copy("Kayıtlı bildirimler", "Saved notifications", "Njoftimet e ruajtura")
        : copy("Tüm bildirimleri gördün", "You're all caught up")}</span>
      {unread > 0 && <button onClick={markAllRead}>{copy("Tümünü okundu yap", "Mark all as read")}</button>}
      {loading && <div className="notification-refresh" role="progressbar" aria-label={copy("Yenileniyor", "Refreshing")} />}
    </div>

    <div className="notification-list" ref={list} aria-busy={loading || loadingMore}>
      {notifications.map((item) => {
        const unreadItem = !isRead(item);
        return <button type="button" className={unreadItem ? "notification-item unread" : "notification-item"} key={item.id} data-notification={item.id} onClick={() => openNotification(item)}>
          <span className={`notification-icon kind-${item.kind}`}><Icon name={item.kind === "social" ? "users" : item.kind === "price" ? "bell" : item.kind === "route" ? "route" : item.kind === "release" ? "sparkles" : "passport"} size={20} /></span>
          <span>
            {unreadItem && <span className="sr-only">{copy("Okunmadı", "Unread", "I palexuar")} · </span>}
            <strong>{item.kind === "social" ? item.title.split(/([._-])/).map((part, index) =>
              index % 2 ? [part, <wbr key={index}/>] : part) : item.title}</strong>
            <small>{item.message}</small>
            <em>{formatDate(item.createdAt, dateLocale)}</em>
          </span>
          {unreadItem ? <i /> : <Icon name="chevron" size={16} />}
        </button>;
      })}
    </div>
    {nextOffset !== null && <button type="button" className="secondary-wide" disabled={!online} aria-disabled={loadingMore || !online} onClick={event => void loadOlder(event?.currentTarget)}>{loadingMore ? copy("Yenileniyor", "Refreshing") : copy("Eski bildirimleri göster", "Show older notifications", "Shfaq njoftimet e vjetra")}</button>}
    {refreshFailed && online && <div className="info-box notification-error" role="alert">
      <p>{copy("Bazı bildirimler yenilenemedi. Varsa son alınan bilgiler gösteriliyor.", "Some notifications could not refresh. Last loaded items are shown when available.", "Disa njoftime nuk u rifreskuan. Shfaqen të dhënat e fundit kur janë të disponueshme.")}</p>
      <button type="button" onClick={event => {
        if (event?.currentTarget === readSummary.current?.ownerDocument.activeElement) readSummary.current?.focus();
        setRefreshTick(value => value + 1);
      }}>{copy("Tekrar dene","Retry","Provo sërish")}</button>
    </div>}
    {(serverWarning || readWarning) && <div className="info-box" role="alert"><Icon name="info" size={19} /><p>{[serverWarning, readWarning].filter(Boolean).join(" ")}</p></div>}
    {!online && <div className="info-box"><Icon name="offline" size={19} /><p>{copy("Çevrimdışısın. Kayıtlı bildirimler gösteriliyor; canlı bildirimler bağlantı geldiğinde yenilenir.", "You're offline. Saved notifications are shown; live notifications will refresh when you're connected.")}</p></div>}
  </Sheet>;
}
