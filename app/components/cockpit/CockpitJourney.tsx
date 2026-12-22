"use client";

import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/lib/supabase-client";
import { readWebJourney, WebTripConflict, type WebJourney } from "@/lib/cockpit/web-data";
import { saveWebJourney, type JourneyAttachment } from "./web-journey";
import CockpitAttachmentEditor from "./CockpitAttachmentEditor";
import { SavedBudgetComparison } from "../../../mobile/src/components/SavedBudgetComparison";
import type { Trip } from "./types";
import styles from "./Cockpit.module.css";

export function JourneyContent({ journey, trip }: { journey: WebJourney; trip: Trip }) {
  const money = (amount: number, currency: string) => new Intl.NumberFormat("tr-TR", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
  const { route, budget } = journey;
  // Navigation only. Mobile still loads this trip through its signed-in
  // owner's account. Never encode a session, reservation or route contents.
  const mobileLink = route && route.ownerId === trip.userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(trip.id)
    ? "letsgo2travel://cockpit?tripId=" + trip.id + "&open=itinerary" : null;
  const personal = budget?.model === "personal-budget-v1" && "totalRange" in budget.estimate ? budget.estimate : null;
  // A saved snapshot keeps the rate used when it was created, including when
  // today's rate is unavailable. It is not a newly priced booking quote.
  const budgetCurrency = budget?.displayTotal === null ? "GBP" : budget?.displayCurrency || "GBP";
  const budgetRate = budget?.displayTotal === null ? 1 : budget?.exchangeRate?.rate ?? 1;
  const range = (value: { low: number; high: number }) => `${money(value.low * budgetRate, budgetCurrency)} – ${money(value.high * budgetRate, budgetCurrency)}`;
  return <>
    {route && <article className={`${styles.card} ${styles.journeyCard}`}>
      <span className={styles.cardEyebrow}>KAYITLI SEYAHAT PROGRAMIN</span><h2>{route.route.name}</h2><p>{route.route.why}</p>
      {route.dates && (route.dates.startDate !== trip.startDate || route.dates.endDate !== trip.endDate) && <p role="status">Seyahat tarihlerin değişti. Kayıtlı programın günlerini yeni tarihlerine göre gözden geçir.</p>}
      <ol>{route.route.dailyPlan.map((day, index) => <li key={index}><strong>{index + 1}. gün</strong><p>{day}</p></li>)}</ol>
      <small>Seçtiğin rotanın seyahatine eklenmiş kopyasıdır; kaynak rota silinse de burada kalır.</small>
      {mobileLink && <details className={styles.mobileRoute}>
        <summary>Rotayı telefonumda aç</summary>
        <p>Telefonunda aynı hesapla giriş yap ve kamerayla kodu okut. Eski sürümlerde programını Seyahat Kokpiti’nde bulabilirsin.</p>
        <QRCodeSVG title="Seyahat programını LetsGo2Travel uygulamasında aç" value={mobileLink} size={176} marginSize={4} level="M"/>
        <a href={mobileLink}>Bu cihazda uygulamayı aç</a>
      </details>}
    </article>}
    {budget && <article className={`${styles.card} ${styles.journeyCard}`}>
      <span className={styles.cardEyebrow}>KAYITLI BÜTÇE TAHMİNİN</span>
      {budget.comparison ? <SavedBudgetComparison budget={budget} locale="tr"/> : <><h2>{budget.city}</h2>
      <strong className={styles.budgetTotal}>{personal ? range(personal.totalRange) : money(budget.displayTotal ?? budget.estimate.total, budgetCurrency)}</strong>
      <p>{budget.estimate.days} gün · {budget.estimate.people} kişi · {budget.estimate.nights} gece{personal && budget.personalPreferences?.accommodation === "hostel" ? <> · {personal.people} yatak</> : <> · {budget.estimate.rooms} oda</>}</p>
      {personal && <p>Kişi başı seyahat: {range(personal.perPersonRange)} · Kişi başı günlük: {range(personal.perPersonDayRange)}</p>}
      <dl><div><dt>Konaklama</dt><dd>{personal ? range(personal.ranges.hotel) : money(budget.estimate.hotel, "GBP")}</dd></div><div><dt>{personal ? "Yeme içme (tüm öğünler)" : "Akşam yemeği"}</dt><dd>{personal ? range(personal.ranges.meals) : money(budget.estimate.meals, "GBP")}</dd></div><div><dt>{personal ? "Şehir içi ulaşım" : "Toplu taşıma"}</dt><dd>{personal ? range(personal.ranges.travel) : money(budget.estimate.travel, "GBP")}</dd></div>{personal && <><div><dt>Etkinlik payı</dt><dd>{personal.ranges.activities ? range(personal.ranges.activities) : "Henüz eklenmedi"}</dd></div><div><dt>Yedek bütçe</dt><dd>{range(personal.ranges.contingency)}</dd></div></>}</dl>
      <p>{personal ? personal.partial ? "Etkinlik veya ulaşım fiyatları eksik olduğundan kısmi planlama aralığıdır. Uçuş ve şehirler arası ulaşım dahil değildir." : "Planlama aralığıdır; canlı otel teklifi değildir. Uçuş ve şehirler arası ulaşım dahil değildir." : "Kısmi tahmin; uçuş ve diğer harcamalar dahil değildir."} Bu tutar harcama kaydı veya belirlenmiş bütçe hedefi değildir.</p>
      <p>Kaynak fiyat ayı: {budget.sourceMonth}. {budget.exchangeRate && <>Kur: 1 GBP = {budget.exchangeRate.rate} {budget.displayCurrency} · {budget.exchangeRate.date} · {budget.exchangeRate.provider}.</>}</p>
      </>}
      <a href={budget.sourceUrl} target="_blank" rel="noopener noreferrer">Kaynak fiyat araştırması</a>
    </article>}
  </>;
}

export default function CockpitJourney({ trip, onReloadTrip }: { trip: Trip; onReloadTrip: (id: string) => Promise<Trip> }) {
  const tripId = trip.id, ownerId = trip.userId;
  const [journey, setJourney] = useState<WebJourney | null>(null), [error, setError] = useState("");
  const [loading, setLoading] = useState(true), [reload, setReload] = useState(0);
  const [ready, setReady] = useState(false), [saving, setSaving] = useState(false), [conflict, setConflict] = useState(false), [message, setMessage] = useState("");
  const generation = useRef(0), pending = useRef(false);
  useEffect(() => {
    const version = ++generation.current;
    setLoading(true); setReady(false); setJourney(null); setError("");
    void readWebJourney(supabase, { id: tripId, userId: ownerId }).then(value => { if (version === generation.current) { setJourney(value); setReady(true); setConflict(false); } }).catch(cause => { if (version === generation.current) setError(cause instanceof Error ? cause.message : "Program yüklenemedi."); }).finally(() => { if (version === generation.current) setLoading(false); });
    return () => { generation.current = version + 1; };
  }, [tripId, ownerId, reload]);
  const attach = async (intent: JourneyAttachment) => {
    if (!ready || conflict || pending.current) return;
    const version = generation.current;
    pending.current = true; setSaving(true); setError(""); setMessage("");
    try {
      const saved = await saveWebJourney(supabase, trip, intent, journey);
      if (version !== generation.current) return;
      setJourney(saved); setMessage("Seyahatine eklendi. Aynı hesabın uygulamasında kokpiti yenileyince görünür.");
    } catch (cause) {
      if (version !== generation.current) return;
      setConflict(cause instanceof WebTripConflict);
      setError(cause instanceof Error ? cause.message : "Seyahate eklenemedi.");
    } finally { if (version === generation.current) { pending.current = false; setSaving(false); } }
  };
  const refresh = async () => {
    if (pending.current) return;
    const version = generation.current;
    pending.current = true; setLoading(true); setReady(false);
    try {
      await onReloadTrip(tripId);
      if (version === generation.current) { setMessage("Güncel kayıt yüklendi. Seçimini kontrol edip eklemeyi yeniden onayla."); setReload(value => value + 1); }
    } catch (cause) { if (version === generation.current) { setLoading(false); setError(cause instanceof Error ? cause.message : "Seyahat yüklenemedi."); } }
    finally { if (version === generation.current) pending.current = false; }
  };
  return <section aria-label="Kayıtlı rota ve bütçe" className={styles.journeySection}>
    {loading && <p role="status">Kayıtlı rota ve bütçe yükleniyor…</p>}
    {error && <div className={styles.errorNotice} role="alert"><p>{error}</p><button type="button" disabled={loading || saving} onClick={() => void refresh()}>{conflict ? "Güncel kaydı yükle ve gözden geçir" : "Yeniden dene"}</button></div>}
    {!loading && !error && journey && <JourneyContent journey={journey} trip={trip}/>}
    {!loading && !error && (!journey || !journey.route && !journey.budget) && <p className={styles.demoNotice}>Bu seyahate henüz rota veya bütçe eklenmedi. Aşağıdan kayıtlı rotanı seçebilir, bütçe tahminini özelleştirebilirsin.</p>}
    {message && <p role="status">{message}</p>}
    {saving && <p role="status">Seyahate ekleniyor…</p>}
    <CockpitAttachmentEditor trip={trip} journey={journey} disabled={!ready || loading || saving || conflict} onAttach={attach}/>
    <button type="button" className={styles.reloadJourney} disabled={loading || saving} onClick={() => void refresh()}>Rota ve bütçeyi yenile</button>
  </section>;
}
