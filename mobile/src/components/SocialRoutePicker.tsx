import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { Sheet } from "./Sheet";
import { useI18n } from "../lib/i18n";
import { createAppDateFormatter } from "../lib/localeFormatting";
import { readSavedLibrarySnapshot, saveRoutePlan } from "../lib/storage";
import { readableSavedRoute } from "../lib/routeOutbox";
import { addJourneyStop, decodeStoredMapJourney, type JourneyPlace } from "../lib/mapJourney";
import { saveMapJourney } from "../lib/mapJourneyStorage";
import { appendSocialPlace, findSocialRoute } from "../lib/socialRoute";
import type { SocialPlace } from "../lib/social";
import "./travel-share.css";

const SocialMapLookup = lazy(() => import("./SocialPlaceImport").then(module => ({ default: module.SocialMapLookup })));

function readRoutes(ownerId?: string | null) {
  const { items, unavailable } = readSavedLibrarySnapshot(ownerId).routes;
  if (unavailable || !items.every(readableSavedRoute) || new Set(items.map(plan => plan.id)).size !== items.length) return null;
  return items;
}

type Props = {
  place: SocialPlace;
  ownerId?: string | null;
  onClose: () => void;
  onNotice: (message: string) => void;
  onCreate: (place: SocialPlace) => void;
};

export function SocialRoutePicker({ place, ownerId, onClose, onNotice, onCreate }: Props) {
  const { copy, locale, dateLocale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => ({ tr, en, sq, ro })[locale];
  const [plans, setPlans] = useState(() => readRoutes(ownerId));
  const options = useMemo(() => {
    const format = createAppDateFormatter(dateLocale, { day:"numeric", month:"short", year:"numeric", timeZone:"UTC" });
    return (plans || []).flatMap(saved => saved.plan.routes.map((route, index) => {
      const date = new Date(route.mapJourney?.startDate || saved.createdAt);
      const label = [route.name || route.cityOrRegion, Number.isFinite(date.getTime()) && format(date)].filter(Boolean).join(" · ");
      return { saved, route, label, key: JSON.stringify([saved.id, index]) };
    }));
  }, [dateLocale, plans]);
  const [selected, setSelected] = useState(options[0]?.key || "");
  const [day, setDay] = useState(0);
  const [point, setPoint] = useState<JourneyPlace | null>(null);
  const [error, setError] = useState("");
  const finished = useRef(false);
  const chosen = options.find(item => item.key === selected);
  const mapped = chosen?.route.mapJourney !== undefined;
  // A saved map is one whole plan. Do not rewrite documents with other suggestions.
  const journey = useMemo(() => chosen?.saved.plan.routes.length === 1 && chosen.route.mapJourney?.id === chosen.saved.id
    ? decodeStoredMapJourney(chosen.route.mapJourney) : null, [chosen]);
  const duplicate = journey?.stops.find(stop => stop.place.id === point?.id);
  const already = t("Bu durak zaten rotanda.", "Already in your itinerary.", "Kjo ndalesë është në itinerar.", "Oprirea este deja în traseu.");
  const dayName = (n: number) => copy(n+". gün", "Day "+n, "Dita "+n);
  const days = journey?.dayCount ?? chosen?.route.dailyPlan?.length ?? 0;
  const unavailable = t("Kayıtlı rotalar okunamadı.", "Could not read saved routes.", "Itineraret e ruajtura nuk u lexuan.", "Nu s-au putut citi traseele salvate.");

  function choose(key: string) {
    setSelected(key);
    setPoint(null);
    setDay(0);
    setError("");
  }

  function add() {
    if (finished.current || !chosen || (mapped && (!journey || !point || duplicate))) return;
    try {
      const latest = readRoutes(ownerId);
      if (!latest) { setError(unavailable); return; }
      const current = latest.find(item => item.id === chosen.saved.id);
      const index = current ? findSocialRoute(current, chosen.route) : -1;
      const route = current?.plan.routes[index];
      // Reordering route alternatives is fine, but never append to a replaced
      // day or silently merge a stale map after a concurrent edit.
      if (!current || !route || current.createdAt !== chosen.saved.createdAt ||
          JSON.stringify(route.mapJourney) !== JSON.stringify(chosen.route.mapJourney) ||
          route.dailyPlan?.[day] !== chosen.route.dailyPlan?.[day]) {
        setPlans(latest);
        choose("");
        setError(t("Rota değişti. Güncel rotayı kontrol edip tekrar seç.", "Route changed. Review the updated plan and select again.",
          "Itinerari ndryshoi. Kontrolloje dhe zgjidh sërish.", "Traseul s-a schimbat. Verifică planul și selectează din nou."));
        return;
      }
      if (journey && point) {
        const next = addJourneyStop(journey, point, day + 1);
        if (next === journey) { setError(already); return; }
        saveMapJourney(next, ownerId, locale);
      } else {
        const next = appendSocialPlace(current, index, day, place.name);
        if (next === current) { setError(already); return; }
        saveRoutePlan(next, ownerId);
      }
    } catch {
      setError(t("Durak eklenemedi. Rotayı ve cihaz alanını kontrol et.", "Could not add the stop. Check the route and device storage.",
        "Ndalesa nuk u shtua. Kontrollo itinerarin dhe hapësirën.", "Oprirea nu a fost adăugată. Verifică traseul și spațiul disponibil."));
      return;
    }
    finished.current = true;
    onNotice(copy("Yer rotana eklendi. Planlar bölümünden açabilirsin.", "Place added to your route. Open it in Plans.", "Vendi u shtua në itinerar. Hape te Planet."));
    onClose();
  }

  return <Sheet open className="share-places" step={point ? "review" : "choose"}
    title={copy("Rotama ekle", "Add to my route", "Shto në itinerarin tim")} onClose={onClose}>
    <div className="share-form">
      <div className="share-place-review">
        <h3>{point?.name || place.name}</h3>
        {point && <p>{point.address || [point.latitude.toFixed(4), point.longitude.toFixed(4)].join(", ")}</p>}
        {point && <button type="button" className="share-change-place" onClick={() => { setPoint(null); setError(""); }}>
          {t("Başka yer seç", "Choose another place", "Zgjidh një vend tjetër", "Alege alt loc")}
        </button>}
      </div>
      {!plans ? <>
        <p role="alert">{unavailable}</p>
        <button type="button" className="secondary-wide" onClick={() => setPlans(readRoutes(ownerId))}>{copy("Tekrar dene", "Try again", "Provo sërish")}</button>
      </> : options.length ? <>
        <label>{copy("Kayıtlı rota", "Saved route", "Itinerari i ruajtur")}
          <select value={selected} onChange={event => choose(event.target.value)}>
            {!chosen && <option value="">{t("Rota seç", "Choose a route", "Zgjidh itinerarin", "Alege traseul")}</option>}
            {options.map(({ key, label }, index) => <option key={key} value={key}>{index+1}. {label}</option>)}
          </select>
        </label>
        {mapped && !journey && <p role="alert">{unavailable}</p>}
        {journey && <div hidden={!!point}>
          <Suspense fallback={<p role="status">{copy("Yükleniyor…", "Loading…", "Po ngarkohet…")}</p>}>
            <SocialMapLookup key={selected} name={place.name} center={journey.center} locale={locale} ownerId={ownerId}
              onPick={value => { setError(""); setPoint(value); }}/>
          </Suspense>
        </div>}
        {duplicate ? <p role="status">{already} · {dayName(duplicate.day)}</p> : chosen && (!mapped || (journey && point)) && <>
          <label>{copy("Gün", "Day", "Dita")}
            <select value={day} onChange={event => { setDay(Number(event.target.value)); setError(""); }}>
              {Array.from({ length: days }, (_, index) => <option key={index} value={index}>{dayName(index+1)}</option>)}
            </select>
          </label>
          <button type="button" className="primary-wide" disabled={!days} onClick={add}>{copy("Bu güne ekle", "Add to this day", "Shto në këtë ditë")}</button>
        </>}
      </> : <p>{copy("Henüz kayıtlı rotan yok. Bu yer için bir plan oluşturabilirsin.", "No saved routes yet. Create a plan for this place.", "Nuk ke itinerare të ruajtura. Krijo një plan për këtë vend.")}</p>}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="secondary-wide" onClick={() => {
        if (finished.current) return;
        finished.current = true;
        onClose();
        onCreate(point ? { name: point.name } : place);
      }}>{copy("Yeni rota oluştur", "Create a new route", "Krijo itinerar të ri")}</button>
    </div>
  </Sheet>;
}
