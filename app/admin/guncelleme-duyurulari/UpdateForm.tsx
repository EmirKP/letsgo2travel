"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, Pause, Send } from "lucide-react";
import { isAppVersion, isPushId, type UpdateLanguage, type UpdatePlatform } from "@/lib/push/update-contract";
import styles from "./updates.module.css";

const platforms: Record<UpdatePlatform, string> = { ios: "iOS", android: "Android" };
const languages: Record<UpdateLanguage, string> = { tr: "Türkçe", en: "İngilizce", sq: "Arnavutça", ro: "Romence" };
const locales = Object.keys(languages) as UpdateLanguage[];
type Target = { platform: UpdatePlatform; version: string };
type Summary = Target & {
  previewId: string;
  configured: boolean;
  eligible: number;
  accepted: number;
  failed: number;
  pending: number;
  remaining: number;
  messages: Record<UpdateLanguage, { title: string; body: string }>;
};

class RequestError extends Error {}

async function request(target: Target, signal: AbortSignal, previewId?: string): Promise<Summary> {
  const body = previewId
    ? { ...target, action: "send", confirm: true, previewId }
    : { ...target, action: "preview" };
  const response = await fetch("/api/admin/update-notifications", {
    method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error",
    cache: "no-store", headers: { "Content-Type": "application/json" },
    signal, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new RequestError(typeof data?.error === "string" ? data.error : "İşlem tamamlanamadı.");
  }
  if (data?.platform !== target.platform || data.version !== target.version ||
      !isPushId(data.previewId) || (previewId && data.previewId !== previewId) ||
      typeof data.configured !== "boolean" ||
      ![data.eligible, data.accepted, data.failed, data.pending, data.remaining].every(n => Number.isSafeInteger(n) && n >= 0) ||
      data.eligible !== data.accepted + data.failed + data.pending + data.remaining ||
      !locales.every(lang => typeof data.messages?.[lang]?.title === "string" && data.messages[lang].title.trim() &&
        typeof data.messages[lang].body === "string" && data.messages[lang].body.trim())) {
    throw new RequestError("Önizleme doğrulanamadı.");
  }
  return data;
}

export default function UpdateForm() {
  const [platform, setPlatform] = useState<UpdatePlatform>("ios");
  const [version, setVersion] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"idle" | "loading" | "ready" | "sending" | "stopping" | "stopped" | "done">("idle");
  const active = useRef<AbortController | null>(null);
  const stopRequested = useRef(false);
  const sending = phase === "sending" || phase === "stopping";
  const busy = phase === "loading" || sending;
  const valid = isAppVersion(version);
  const canSend = phase === "ready" && summary?.configured && summary.remaining > 0 &&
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
    setConfirmed(false);
    setError("");
    setPhase("idle");
  }

  async function run(action: "preview" | "send") {
    if (active.current || !valid) return;
    if (action === "send" && (!canSend || !confirmed || !summary)) return;
    const controller = new AbortController();
    active.current = controller;
    stopRequested.current = false;
    setError("");
    setConfirmed(false);
    const target = { platform, version };
    try {
      if (action === "preview") {
        setPhase("loading");
        setSummary(null);
        const preview = await request(target, controller.signal);
        if (controller.signal.aborted) return;
        setSummary(preview);
        setPhase("ready");
      } else if (summary) {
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
            {!summary.configured ? "Bu platform için telefon bildirimi gönderimi sunucuda etkin değil."
              : phase === "done" ? "Gönderim tamamlandı. Sonuçları yukarıda görebilirsin."
              : phase === "stopped" ? "Gönderim durduruldu. Kalan cihazlara devam etmek için yeniden önizle."
              : phase === "stopping" ? "Devam eden grup bitince gönderim duracak."
              : sending ? `Gönderiliyor. ${summary.remaining.toLocaleString("tr-TR")} cihaz kaldı. Bu sayfayı açık tut.`
              : !summary.remaining ? "Bu sürüm için gönderim bekleyen cihaz yok."
              : canSend ? "Önizleme 15 dakika geçerli. Gönderimi gruplar arasında durdurabilirsin." : null}
          </div>
          {canSend && (
            <>
              <label className={styles.confirm}>
                <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
                <span>{platforms[platform]} {summary.version} sürümünün {platform === "ios" ? "App Store’da" : "Google Play’de"} yayında olduğunu doğruladım. Kalan {summary.remaining.toLocaleString("tr-TR")} cihaza bu duyuruyu göndermeyi onaylıyorum.</span>
              </label>
              <button type="button" className={styles.send} disabled={!confirmed} onClick={() => void run("send")}>
                <Send size={18} aria-hidden /> Duyuruyu gönder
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
