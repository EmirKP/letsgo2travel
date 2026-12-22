"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase-client";
import { readWebJourney, readWebTrips, type WebJourney } from "@/lib/cockpit/web-data";
import { saveWebJourney } from "./cockpit/web-journey";
import type { Trip } from "./cockpit/types";
import { CostsScreen } from "../../mobile/src/screens/CostsScreen";
import { SavedBudgetComparison } from "../../mobile/src/components/SavedBudgetComparison";
import { Sheet } from "../../mobile/src/components/Sheet";
import { useI18n } from "../../mobile/src/lib/i18n";
import { budgetTripContext } from "../../mobile/src/lib/budgetTripContext";
import type { BudgetCockpitIntent } from "../../mobile/src/lib/budgetCockpitIntent";
import "./budget-calculator-web.css";

export default function BudgetCalculatorWeb({ onOpenCountryNews }: { onOpenCountryNews: (code: string) => void }) {
  const [ownerId, setOwnerId] = useState<string | null>();
  useEffect(() => {
    let live = true;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (live) setOwnerId(session?.user.id ?? null);
    });
    // Keep the calculator available to guests even if session recovery fails.
    void supabase.auth.getSession().then(({ data }) => {
      if (live) setOwnerId(owner => owner === undefined ? data.session?.user.id ?? null : owner);
    }).catch(() => { if (live) setOwnerId(owner => owner ?? null); });
    return () => { live = false; data.subscription.unsubscribe(); };
  }, []);
  return <Calculator key={ownerId || "guest"} ownerId={ownerId ?? null} onOpenCountryNews={onOpenCountryNews}/>;
}

function Calculator({ownerId, onOpenCountryNews}: {ownerId: string | null; onOpenCountryNews: (code: string) => void}) {
  const [budget, setBudget] = useState<BudgetCockpitIntent>();
  return <>
    <CostsScreen ownerId={ownerId} onOpenCountryNews={onOpenCountryNews} onPrepareCockpitBudget={setBudget}/>
    {budget && budget.ownerId === ownerId && <SaveBudget budget={budget} onClose={() => setBudget(undefined)}/>}
  </>;
}

function SaveBudget({budget, onClose}: {budget: BudgetCockpitIntent; onClose: () => void}) {
  const { locale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => ({tr, en, sq, ro})[locale];
  const [trips, setTrips] = useState<Trip[]>();
  const [target, setTarget] = useState<Trip>();
  const [previous, setPrevious] = useState<WebJourney | null>();
  const [status, setStatus] = useState<"loading" | "ready" | "saving" | "saved" | "error">("loading");
  const [revision, refresh] = useState(0);
  const pending = useRef(false);
  const owner = budget.ownerId;
  useEffect(() => {
    if (!owner) return;
    let active = true;
    void readWebTrips(supabase, owner).then(rows => {
      if (!active) return;
      setTrips(rows);
      setStatus("ready");
    }).catch(() => { if (active) setStatus("error"); });
    return () => { active = false; };
  }, [owner, revision]);
  useEffect(() => {
    if (!target) return;
    let active = true;
    void readWebJourney(supabase, target).then(value => {
      if (!active) return;
      setPrevious(value);
      setStatus("ready");
    }).catch(() => { if (active) setStatus("error"); });
    return () => { active = false; };
  }, [target]);
  const save = async () => {
    if (!target || !owner || target.userId !== owner || previous === undefined || status !== "ready" || pending.current) return;
    pending.current = true;
    setStatus("saving");
    try {
      const result = await saveWebJourney(supabase, target, budget, previous);
      if (!result?.budget || result.budget.createdAt !== budget.createdAt ||
          result.budget.comparison?.amount !== budget.comparison?.amount) throw new Error();
      setStatus("saved");
    } catch { setStatus("error"); }
    finally { pending.current = false; }
  };
  return <Sheet open title={t("Seyahate ekle", "Add to trip", "Shto në udhëtim", "Adaugă în călătorie")}
    dismissible={status !== "saving"} onClose={onClose}>
    <div className="web-budget-save">
      {budget.comparison ? <SavedBudgetComparison budget={budget} locale={locale} review/> :
        <strong>{budget.city} · {new Intl.NumberFormat(locale, {style:"currency",currency:budget.displayTotal === null ? "GBP" : budget.displayCurrency}).format(budget.displayTotal ?? budget.estimate.total)}</strong>}
      {!owner ? <Link href="/auth/login?next=/butce-hesapla">{t("Giriş yap", "Sign in", "Hyr", "Autentifică-te")}</Link>
        : status === "saved" || trips?.length === 0 ? <>
          <p role="status">{status === "saved" ? t("Bütçe seyahatine eklendi.", "Budget added to your trip.", "Buxheti u shtua në udhëtim.", "Bugetul a fost adăugat în călătorie.")
            : t("Önce bir seyahat oluştur.", "Create a trip first.", "Krijo një udhëtim fillimisht.", "Creează mai întâi o călătorie.")}</p>
          <Link href="/seyahat-kokpiti">{t("Seyahatlerimi aç", "Open my trips", "Hap udhëtimet e mia", "Deschide călătoriile mele")}</Link>
        </> : status === "error" ? <>
          <p role="alert">{t("Kayıt doğrulanamadı. Seyahatlerini yenileyip tekrar seç.", "Cannot confirm the save. Reload and select a trip again.", "Ruajtja nuk u konfirmua. Rifresko dhe zgjidh sërish udhëtimin.", "Salvarea nu a fost confirmată. Reîncarcă și alege din nou călătoria.")}</p>
          <button type="button" onClick={() => {
            setTrips(undefined); setTarget(undefined); setPrevious(undefined); setStatus("loading"); refresh(n => n+1);
          }}>{t("Yenile", "Reload", "Rifresko", "Reîncarcă")}</button>
        </> : <>
          {trips && <label>{t("Hangi seyahat?", "Which trip?", "Cili udhëtim?", "Ce călătorie?")}
            <select value={target?.id || ""} disabled={status === "saving"} onChange={event => {
              setPrevious(undefined); setStatus("loading"); setTarget(trips.find(trip => trip.id === event.target.value));
            }}>
              <option disabled value="">{t("Seyahat seç", "Choose a trip", "Zgjidh udhëtimin", "Alege o călătorie")}</option>
              {trips.map(trip => <option key={trip.id} value={trip.id}>{trip.destinationCity || trip.destinationCountry} · {trip.startDate} – {trip.endDate}</option>)}
            </select>
          </label>}
          {status === "loading" && <p role="status">{t("Yükleniyor…", "Loading…", "Po ngarkohet…", "Se încarcă…")}</p>}
          {target && budgetTripContext(budget, target).differs && <p role="note">{t("Yer veya tarih farklı. Tahmin değişmeden saklanacak.", "Place or dates differ. The estimate will be saved unchanged.", "Vendi ose datat ndryshojnë. Vlerësimi do të ruhet pa ndryshime.", "Locul sau datele diferă. Estimarea va fi salvată fără modificări.")}</p>}
          {previous?.budget && <p role="note">{t("Bu seyahatin kayıtlı bütçesi değişecek.", "This trip’s saved budget will be replaced.", "Buxheti i ruajtur do të zëvendësohet.", "Bugetul salvat va fi înlocuit.")}</p>}
          <button type="button" disabled={status !== "ready" || !target || previous === undefined} onClick={() => void save()}>
            {status === "saving" ? t("Kaydediliyor…", "Saving…", "Po ruhet…", "Se salvează…") : t("Bütçeyi kaydet", "Save budget", "Ruaj buxhetin", "Salvează bugetul")}
          </button>
        </>}
    </div>
  </Sheet>;
}
