"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase-client";
import { ItineraryEditor, type RouteDateProps, type RouteRequest } from "@/mobile/src/components/ItineraryEditor";
import styles from "./SharedRoutes.module.css";

type Summary = { id: string; title: string; startDate: string; endDate: string };
const localeIndex = {tr:0, en:1, sq:2, ro:3} as const;
const denied = (status: number) => Object.assign(new Error("Shared route unavailable"), {status});

function DayField({ label, onChange, ...props }: RouteDateProps) {
  return <label>{label}<input {...props} onChange={e => onChange(e.currentTarget.value)} /></label>;
}

export default function SharedRoutes({ ownerId }: { ownerId: string }) {
  const [open,setOpen] = useState(false);
  const [trips,setTrips] = useState<Summary[] | null>(null);
  const [failed,setFailed] = useState(false);
  const [ready,setReady] = useState(false);
  const [attempt,retry] = useState(0);
  const [lang,setLang] = useState<keyof typeof localeIndex>("tr");
  useEffect(() => {
    const html = document.documentElement;
    const update = () => {
      const code = html.lang.toLowerCase().split("-")[0];
      setLang(code === "ro" || code === "sq" || code === "en" ? code : "tr");
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(html,{attributes:true,attributeFilter:["lang"]});
    return () => observer.disconnect();
  },[]);
  const request = useCallback<RouteRequest>(async (path,options) => {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session || data.session.user.id !== ownerId) throw denied(401);
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) throw new DOMException("Cancelled","AbortError");
    options.signal?.addEventListener("abort",abort,{once:true});
    const timeout = window.setTimeout(abort,options.timeoutMs ?? 15000);
    try {
      const res = await fetch(path, {
        method: options.method ?? "GET", cache:"no-store", signal:controller.signal,
        headers:{Authorization:"Bearer "+data.session.access_token, "Content-Type":"application/json"},
        body: options.body === undefined ? undefined : JSON.stringify(options.body)
      });
      if (!res.ok) throw denied(res.status);
      return await res.json();
    } finally {
      window.clearTimeout(timeout);
      options.signal?.removeEventListener("abort",abort);
    }
  },[ownerId]);
  useEffect(() => {
    if (!open) return;
    const read = new AbortController();
    void request<{data:Summary[]}>("/api/trip-collaboration",{signal:read.signal}).then(({data}) => {
      if (!read.signal.aborted) { setTrips(data); setReady(true); }
    }).catch((error) => {
      if (read.signal.aborted) return;
      if (error?.status === 401 || error?.status === 403) setTrips(null);
      setFailed(true);
    });
    return () => read.abort();
  },[open,attempt,request]);
  const t = (...s:[string,string,string,string]) => s[localeIndex[lang]];
  const dateText = (day:string) => {
    const date = new Date(day+"T12:00:00Z");
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(lang,{dateStyle:"medium",timeZone:"UTC"}).format(date) : "";
  };
  return <div className={styles.panel}>
    <button type="button" aria-expanded={open} onClick={()=>{
      setFailed(false);setReady(false);setOpen(!open);
    }}>{t("Ortak rotalarım","My shared routes","Itineraret e përbashkëta","Traseele mele comune")} <span aria-hidden="true">{open?"−":"+"}</span></button>
    {open && (failed ? <button type="button" onClick={()=>{setFailed(false);retry(n=>n+1);}}>{t("Yüklenemedi. Tekrar dene","Couldn’t load. Retry","Nuk u ngarkua. Provo përsëri","Nu s-a încărcat. Reîncearcă")}</button>
      : !ready ? <p role="status">{t("Yükleniyor…","Loading…","Po ngarkohet…","Se încarcă…")}</p>
      : !trips?.length && <p>{t("Henüz ortak seyahatin yok.","No shared trips yet.","Ende nuk ke udhëtime të përbashkëta.","Nu ai încă nicio călătorie comună.")}</p>)}
    <div hidden={!open || !ready}>
      {trips?.map(trip=><ItineraryEditor key={ownerId+trip.id} trip={trip} request={request} DateField={DayField}
        active={open && ready} heading={[trip.title,dateText(trip.startDate)].filter(Boolean).join(" · ")} label={t} dateText={dateText} />)}
    </div>
  </div>;
}
