import { useEffect, useRef, useState, type ReactNode } from "react";
import { communityTranslationQueue, type CommunityTranslationResult } from "../lib/communityTranslation";
import { useI18n } from "../lib/i18n";
import type { AppLocale } from "../lib/locale";
import "./forum-translation.css";

type ForumTranslationProps = {
  text: string; title?: string; accessToken: string;
  sourceLocale?: AppLocale; inline?: boolean;
  /** A grouped display can own the notice until this text recovers or unmounts. */
  onUnavailable?: () => () => void;
  children?: (displayText: string, displayTitle?: string) => ReactNode;
};

const RETRY_LIMIT = 2;

export function ForumTranslation(props: ForumTranslationProps) {
  const { locale } = useI18n();
  if (props.sourceLocale === locale) return <>{props.children ? props.children(props.text, props.title) : props.text}</>;
  return <TranslationText key={`${locale}\u0000${props.title || ""}\u0000${props.text}\u0000${props.accessToken}`} {...props} />;
}

function TranslationText({ text, title, accessToken, children, inline, onUnavailable }: ForumTranslationProps) {
  const { copy, locale } = useI18n();
  const element = useRef<HTMLDivElement & HTMLSpanElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<CommunityTranslationResult | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const subscribedAttempt = useRef(0);
  const failedOffline = useRef(false);
  const ready = result?.status === "ready";
  const settled = ready || (!retrying && result?.status === "failed" &&
    (result.retryAt === undefined || attempt >= RETRY_LIMIT));
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      setVisible(entries.some(entry => entry.isIntersecting));
    }, { rootMargin: "120px 0px" });
    if (element.current) observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // Queue eviction must not erase a mounted row's translation or reset its
    // retry limit as it moves in and out of the visible part of the thread.
    if (!visible || settled) return;
    let current = true;
    const retry = attempt > subscribedAttempt.current;
    subscribedAttempt.current = attempt;
    const stop = communityTranslationQueue.subscribe({ text, title, accessToken, locale }, value => {
      if (!current) return;
      failedOffline.current = value.status === "failed" && value.retryOnReconnect === true &&
        typeof navigator !== "undefined" && navigator.onLine === false;
      setResult(value);
      setRetrying(false);
    }, retry);
    return () => { current = false; stop(); };
  }, [text, title, accessToken, locale, visible, attempt, settled]);
  useEffect(() => {
    // Avoid flashing the source on a cache hit, but never leave questions
    // inaccessible behind the translation timeout or the shared quota delay.
    if (!visible || result || showOriginal) return;
    const timer = window.setTimeout(() => setShowOriginal(true), 650);
    return () => window.clearTimeout(timer);
  }, [visible, result, showOriginal]);
  useEffect(() => {
    if (!visible || retrying || result?.status !== "failed" || result.retryAt === undefined || attempt >= RETRY_LIMIT) return;
    let retried = false;
    const retry = () => {
      if (retried || typeof navigator !== "undefined" && !navigator.onLine) return;
      retried = true;
      setRetrying(true);
      setAttempt(value => value + 1);
    };
    const timer = window.setTimeout(retry, Math.max(0, result.retryAt - Date.now()) + 50);
    // Only connectivity failures can bypass the delay. HTTP quotas and invalid
    // sessions never turn a reconnect event into a rapid retry loop.
    const online = () => { if (result.retryOnReconnect || Date.now() >= result.retryAt!) retry(); };
    window.addEventListener("online", online);
    // The fallback can paint before this effect runs. Recover a missed online
    // event only when we actually observed the connection being down.
    if (failedOffline.current && navigator.onLine === true) online();
    return () => { window.clearTimeout(timer); window.removeEventListener("online", online); };
  }, [visible, result, attempt, retrying]);
  const failed = result?.status === "failed";
  useEffect(() => {
    if (failed) return onUnavailable?.();
  }, [failed, onUnavailable]);
  const loading = !result && !showOriginal;
  const Container = inline ? "span" : "div";
  const Text = inline ? "span" : "p";
  const display = ready ? result.text : text;
  const displayTitle = ready ? result.title : title;
  return <Container ref={element} className="forum-translation" lang={ready ? locale : undefined} aria-busy={loading}>
    {!loading ? children ? children(display, displayTitle) : <Text className="forum-translation-text">{display}</Text>
      : <Text className="forum-translation-loading">{copy("İçerik yükleniyor…", "Loading content…", "Përmbajtja po ngarkohet…")}</Text>}
    {!result && showOriginal && !inline && <span className="forum-translation-pending">{copy("Çevriliyor…", "Translating…", "Po përkthehet…")}</span>}
    {failed && !onUnavailable && <span className="forum-translation-fallback">{copy("Çeviri yüklenemedi; özgün metin gösteriliyor.", "Translation unavailable; showing the original text.", "Përkthimi nuk u ngarkua; po shfaqet teksti origjinal.")}</span>}
  </Container>;
}
