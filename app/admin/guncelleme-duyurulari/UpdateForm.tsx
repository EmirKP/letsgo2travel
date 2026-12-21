"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, Pause, Send } from "lucide-react";
import { isAppVersion, isPushId, isUpdateSchedule, type UpdateLanguage, type UpdatePlatform, type UpdateSchedule } from "@/lib/push/update-contract";
import styles from "./updates.module.css";

const platforms: Record<UpdatePlatform, string> = { ios: "iOS", android: "Android" };
const languages: Record<UpdateLanguage, string> = { tr: "Türkçe", en: "İngilizce", sq: "Arnavutça", ro: "Romence" };
const locales = Object.keys(languages) as UpdateLanguage[];
type Target = { platform: UpdatePlatform; version: string };
type Summary = Target & {
  previewId: string;
  configured: boolean;
  canSchedule?: boolean;
  schedules?: UpdateSchedule[];
  eligible: number;
  accepted: number;
  failed: number;
  pending: number;
  remaining: number;
  messages: Record<UpdateLanguage, { title: string; body: string }>;
};

class RequestError extends Error {}

async function post(body: object, signal: AbortSignal) {
  const response = await fetch("/api/admin/update-notifications", {
    method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error",
    cache: "no-store", headers: { "Content-Type": "application/json" },
    signal, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new RequestError(typeof data?.error === "string" ? data.error : "İşlem tamamlanamadı.");
  }
  return data;
}

async function request(target: Target, signal: AbortSignal, previewId?: string): Promise<Summary> {
  const data = await post(previewId
    ? { ...target, action: "send", confirm: true, previewId }
    : { ...target, action: "preview" }, signal);
  if (data?.platform !== target.platform || data.version !== target.version ||
      !isPushId(data.previewId) || (previewId && data.previewId !== previewId) ||
      (data.schedules !== undefined && (!Array.isArray(data.schedules) || !data.schedules.every(isUpdateSchedule))) ||
      typeof data.configured !== "boolean" ||
      ![data.eligible, data.accepted, data.failed, data.pending, data.remaining].every(n => Number.isSafeInteger(n) && n >= 0) ||
      data.eligible !== data.accepted + data.failed + data.pending + data.remaining ||
      !locales.every(lang => typeof data.messages?.[lang]?.title === "string" && data.messages[lang].title.trim() &&
        typeof data.messages[lang].body === "string" && data.messages[lang].body.trim())) {
    throw new RequestError("Önizleme doğrulanamadı.");
  }
  return data;
}

const istanbulTime = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul", dateStyle: "medium", timeStyle: "short",
});

export default function UpdateForm({ initialSchedules = [] }: { initialSchedules?: UpdateSchedule[] }) {
  const [platform, setPlatform] = useState<UpdatePlatform>("ios");
  const [version, setVersion] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [schedules, setSchedules] = useState(initialSchedules);
  const [later, setLater] = useState(false);
  const [localTime, setLocalTime] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"idle" | "loading" | "ready" | "sending" | "stopping" | "stopped" | "done" | "saving">("idle");
  const active = useRef<AbortController | null>(null);
  const stopRequested = useRef(false);
  const sending = phase === "sending" || phase === "stopping";
  const busy = phase === "loading" || phase === "saving" || sending;
  const valid = isAppVersion(version);
  const scheduled = schedules.some(job => job.platform === platform && job.version === version);
  const canSend = !scheduled && phase === "ready" && summary?.configured && summary.remaining > 0 &&
    summary.platform === platform && summary.version === version;

  useEffect(() => () => active.current?.abort(), []);

  useEffect(() => {
    if (!canSend) return;
    const timer = window.setTimeout(() => {
      if (active.current) return;
      setSummary(null);
      setPhase("idle");
      setConfirmed(false);
      setError("Önizlemenin süresi doldu. Devam etmek için yeniden önizle.");
    }, 15 * 60 * 1000);
    return () => window.clearTimeout(timer);
  }, [canSend, summary?.previewId]);

  function reset() {
    setSummary(null);
    setLocalTime("");
    setLater(false);
    setNotice("");
    setConfirmed(false);
    setError("");
    setPhase("idle");
  }

  async function cancel(job: UpdateSchedule) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    reset();
    setPhase("saving");
    try {
      const result = await post({ action: "cancel", platform: job.platform, version: job.version,
        scheduleId: job.id }, controller.signal);
      if (controller.signal.aborted) return;
      if (result?.cancelled !== job.id) throw new RequestError("İptal işlemi doğrulanamadı.");
      setSchedules(list => list.filter(item => item.id !== job.id));
      setNotice("Plan iptal edildi. Başlamış bir grup varsa o gruptan sonra gönderim durur.");
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof RequestError ? reason.message : "İptal doğrulanamadı. Sayfayı yenile.");
    } finally {
      if (!controller.signal.aborted) setPhase("idle");
      active.current = null;
    }
  }

  async function run(action: "preview" | "send" | "schedule") {
    if (active.current || !valid) return;
    if (action !== "preview" && (!canSend || !confirmed || !summary || (action === "schedule") !== later)) return;
    const controller = new AbortController();
    active.current = controller;
    stopRequested.current = false;
    setError("");
    setNotice("");
    setConfirmed(false);
    const target = { platform, version };
    try {
      if (action === "preview") {
        setLater(false);
        setLocalTime("");
        setPhase("loading");
        setSummary(null);
        const preview = await request(target, controller.signal);
        if (controller.signal.aborted) return;
        if (preview.schedules) setSchedules(preview.schedules);
        setSummary(preview);
        setPhase("ready");
      } else if (action === "schedule" && summary?.canSchedule === true) {
        const when = new Date(localTime);
        const delay = when.getTime() - Date.now();
        if (!Number.isFinite(delay) || delay <= 0 || delay > 7 * 86400000) {
          setError("Önümüzdeki yedi gün içinden bir saat seç.");
          return;
        }
        setPhase("saving");
        const sendAt = when.toISOString();
        const job = await post({ ...target, action, confirm: true, previewId: summary.previewId, sendAt }, controller.signal);
        if (controller.signal.aborted) return;
        if (!isUpdateSchedule(job) || job.id !== summary.previewId || job.version !== version ||
            job.platform !== platform || job.sendAt !== sendAt) throw new RequestError("Planlama doğrulanamadı.");
        setSchedules(list => [...list, job]);
        reset();
        setNotice("Duyuru planlandı. Gönderim sırasında cihaz izinleri yeniden kontrol edilecek.");
      } else if (action === "send" && summary) {
        setPhase("sending");
        let remaining = summary.remaining;
        while (remaining > 0 && !stopRequested.current) {
          const result = await request(target, controller.signal, summary.previewId);
          if (controller.signal.aborted) return;
          setSummary(result);
          if (!result.configured || result.remaining >= remaining) {
            throw new RequestError("Gönderim ilerlemedi.");
          }
          remaining = result.remaining;
        }
        setPhase(remaining === 0 ? "done" : "stopped");
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      setPhase("idle");
      setSummary(null);
      const message = reason instanceof RequestError ? reason.message : "Sunucudan yanıt alınamadı.";
      setError(`${message} Güncel durumu görmek için yeniden önizle.`);
    } finally {
      active.current = null;
    }
  }

  return (
    <>
      <form className={styles.form} onSubmit={event => { event.preventDefault(); void run("preview"); }}>
        <label>Platform
          <select value={platform} disabled={busy} onChange={event => {
            reset();
            setPlatform(event.target.value as UpdatePlatform);
          }}>
            <option value="ios">iOS · App Store</option>
            <option value="android">Android · Google Play</option>
          </select>
        </label>
        <label>Yayımlanan sürüm
          <input type="text" required maxLength={17} autoComplete="off" placeholder="Örn. 1.4.5"
            disabled={busy} value={version} aria-invalid={!!version && !valid}
            onChange={event => { reset(); setVersion(event.target.value.trim()); }} />
        </label>
        <button type="submit" disabled={!valid || busy}>
          <Eye size={18} aria-hidden /> {phase === "loading" ? "Hazırlanıyor…" : summary ? "Yeniden önizle" : "Önizle"}
        </button>
      </form>
      {version && !valid && <p>Sürümü 1.4.5 biçiminde, başa fazladan sıfır eklemeden yaz.</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {schedules.length > 0 && (
        <section className={styles.summary}>
          <h2>Planlı duyurular</h2>
          {schedules.map(job => (
            <div key={job.id} className={styles.job}>
              <div>
                <strong>{platforms[job.platform]} {job.version} · {job.state === "running" ? "Gönderiliyor" : "Sırada"}</strong>
                <p><time dateTime={job.sendAt}>{istanbulTime.format(new Date(job.sendAt))}</time> · İstanbul saati</p>
              </div>
              <button type="button" disabled={busy} aria-label={`${platforms[job.platform]} ${job.version} planını iptal et`}
                onClick={() => void cancel(job)}>Planı iptal et</button>
            </div>
          ))}
        </section>
      )}
      {summary && (
        <section className={styles.summary}>
          <h2>{platforms[platform]} {summary.version} · {summary.eligible.toLocaleString("tr-TR")} cihaz</h2>
          <dl className={styles.metrics}>
            <div><dt>Kalan</dt><dd>{summary.remaining.toLocaleString("tr-TR")}</dd></div>
            <div><dt>Sağlayıcı kabul etti</dt><dd>{summary.accepted.toLocaleString("tr-TR")}</dd></div>
            <div><dt>Sonucu belirsiz</dt><dd>{summary.pending.toLocaleString("tr-TR")}</dd></div>
            <div><dt>Başarısız</dt><dd>{summary.failed.toLocaleString("tr-TR")}</dd></div>
          </dl>
          <p>Kabul sayısı, bildirimlerin cihaza ulaştığını garanti etmez.</p>
          <h3>Bildirim önizlemesi</h3>
          <ul className={styles.messages}>
            {locales.map(lang => (
              <li key={lang}>
                <small>{languages[lang]}</small>
                <strong lang={lang}>{summary.messages[lang].title}</strong>
                <span lang={lang}>{summary.messages[lang].body}</span>
              </li>
            ))}
          </ul>
          <div role="status">
            {scheduled ? "Bu sürüm için planlı duyuru var. Değiştirmek için önce planı iptal et."
              : !summary.configured ? "Bu platform için telefon bildirimi gönderimi sunucuda etkin değil."
              : phase === "done" ? "Gönderim tamamlandı. Sonuçları yukarıda görebilirsin."
              : phase === "stopped" ? "Gönderim durduruldu. Kalan cihazlara devam etmek için yeniden önizle."
              : phase === "stopping" ? "Devam eden grup bitince gönderim duracak."
              : sending ? `Gönderiliyor. ${summary.remaining.toLocaleString("tr-TR")} cihaz kaldı. Bu sayfayı açık tut.`
              : !summary.remaining ? "Bu sürüm için gönderim bekleyen cihaz yok."
              : canSend ? "Önizleme 15 dakika geçerli. Gönderimi gruplar arasında durdurabilirsin." : null}
          </div>
          {canSend && (
            <>
              {summary.canSchedule === true && (
                <div className={styles.timing}>
                  <button type="button" aria-pressed={later} onClick={() => {
                    setLater(!later);
                    setConfirmed(false);
                    setError("");
                  }}>{later ? "Hemen göndermeye dön" : "Gönderim saati seç"}</button>
                  {later && (
                    <>
                      <label>Gönderim zamanı · {Intl.DateTimeFormat().resolvedOptions().timeZone}
                        <input type="datetime-local" required value={localTime}
                          onChange={event => { setLocalTime(event.target.value); setConfirmed(false); setError(""); }} />
                      </label>
                      <p>Önümüzdeki 7 gün içinden seç. Gönderim seçtiğin saatten sonraki ilk kontrolde başlar. Bir saat sonra kalan gönderimler durur.</p>
                    </>
                  )}
                </div>
              )}
              <label className={styles.confirm}>
                <input type="checkbox" disabled={later && !localTime} checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
                <span>{platforms[platform]} {summary.version} sürümünün {platform === "ios" ? "App Store’da" : "Google Play’de"} yayında olduğunu doğruladım. Kalan {summary.remaining.toLocaleString("tr-TR")} cihaza bu duyuruyu {later ? "seçtiğim saatte" : "şimdi"} göndermeyi onaylıyorum.</span>
              </label>
              <button type="button" className={styles.send} disabled={!confirmed} onClick={() => void run(later ? "schedule" : "send")}>
                <Send size={18} aria-hidden /> {later ? "Duyuruyu planla" : "Duyuruyu gönder"}
              </button>
            </>
          )}
          {sending && (
            <button type="button" disabled={phase === "stopping"} onClick={() => {
              stopRequested.current = true;
              setPhase("stopping");
            }}><Pause size={18} aria-hidden /> Bu gruptan sonra durdur</button>
          )}
        </section>
      )}
    </>
  );
}
