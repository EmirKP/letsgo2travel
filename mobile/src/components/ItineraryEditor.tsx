import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { createId } from "../lib/id";
import { isCalendarDate } from "../lib/dates";

type Stop = { id: string; day: string; title: string };
type Route = { revision: number; stops: Stop[]; role: "owner" | "editor" | "viewer" };
type Attempt = Stop & { removing?: boolean };
type Draft = Stop & { revision: number; original?: Stop; merged?: boolean; review?: boolean; attempt?: Attempt };
// Merge only disjoint changes into an unsent draft. A rejected save, a
// deletion, or competing edits to the same field always require review.
function updateDraft(draft: Draft | null, route: Route): Draft | null {
  if (!draft || route.role === "viewer") return null;
  // A POST can commit even when the response is lost. Match the exact ID
  // sent by this editor, never another teammate's similarly named stop.
  const attempt = draft.attempt;
  if (attempt && route.revision > draft.revision) {
    const saved = route.stops.find(stop => stop.id === attempt.id);
    const unchanged = draft.title.trim() === attempt.title && draft.day === attempt.day;
    if (attempt.removing && !saved && unchanged) return null;
    if (!attempt.removing && saved) {
      // Changes on a different field may already have arrived. Compare the
      // submitted fields only, then rebase any further typing on that edit.
      const applied = (attempt.title === draft.original?.title || saved.title === attempt.title)
        && (attempt.day === draft.original?.day || saved.day === attempt.day);
      if (applied) {
        if (unchanged) return null;
        draft = { ...draft, id: saved.id, original: attempt, review: false, attempt: undefined };
      } else if (!draft.id) {
        return { ...draft, id: saved.id, original: attempt, review: true, attempt: undefined };
      }
    }
  }
  if (draft.review || route.revision <= draft.revision) return draft;
  if (!draft.id) return route.stops.length < 80
    ? { ...draft, revision: route.revision, merged: true } : draft;
  const base = draft.original;
  const latest = route.stops.find(stop => stop.id === draft.id);
  if (!base || !latest) return draft;
  for (const field of ["day","title"] as const) {
    if (latest[field] !== base[field] && draft[field] !== base[field] && draft[field] !== latest[field]) return draft;
  }
  return { id: latest.id, original: latest, revision: route.revision, merged: true,
    day: draft.day === base.day ? latest.day : draft.day,
    title: draft.title === base.title ? latest.title : draft.title };
}
export type RouteRequest = <T>(path: string, options: {
  method?: "POST"; signal?: AbortSignal; timeoutMs?: number; body?: unknown;
}) => Promise<T>;
export type RouteDateProps = {
  type: "date"; label: string; min: string; max: string; value: string;
  onChange: (value: string) => void; required: boolean; disabled: boolean;
};
export type ItineraryProps = {
  trip: { id: string; startDate: string; endDate: string };
  label: (tr: string, en: string, sq: string, ro: string) => string;
  dateText: (day: string) => string;
};
type Props = ItineraryProps & {
  request: RouteRequest;
  DateField: ComponentType<RouteDateProps>;
  heading?: string;
  active?: boolean;
};
const endpoint = "/api/trip-collaboration/itinerary";
const statusOf = (error: unknown) => (error as { status?: number } | null)?.status;

export function ItineraryEditor({ request, DateField, trip, label, dateText, heading, active = true }: Props) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<{route: Route; request: RouteRequest; tripId: string} | null>(null);
  const route = loaded?.request === request && loaded.tripId === trip.id ? loaded.route : null;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<"read" | {unconfirmed: number} | "conflict" | "access" | null>(null);
  const activeRead = useRef<AbortController | null>(null);
  const activeRefresh = useRef<(() => void) | null>(null);
  const writing = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    if (document.visibilityState !== "visible" || activeRead.current || writing.current) return;
    if (navigator.onLine === false) { setProblem(current => current || "read"); return; }
    const read = new AbortController();
    activeRead.current = read;
    try {
      const { data } = await request<{ data: Route }>(endpoint + "?tripId=" + encodeURIComponent(trip.id), {
        signal: read.signal, timeoutMs: 10000,
      });
      if (read.signal.aborted) return;
      setDraft(current => updateDraft(current, data));
      setLoaded(current => current?.request === request && current.tripId === trip.id &&
        (current.route.revision > data.revision || (current.route.revision === data.revision && current.route.role === data.role))
        ? current : {route: data, request, tripId: trip.id});
      setProblem(current => current === "read" || current === "access" ||
        (current && typeof current === "object" && data.revision > current.unconfirmed) ? null : current);
    } catch (error) {
      if (read.signal.aborted) return;
      if (statusOf(error) === 403 || statusOf(error) === 401) {
        setLoaded(null); setDraft(null); setProblem("access");
      } else setProblem(current => current || "read");
    } finally {
      if (activeRead.current === read) activeRead.current = null;
    }
  }, [trip.id, request]);
  useEffect(() => {
    if (!open || !active) {
      // Retain only the local draft. Reopening must confirm current access and
      // the latest revision before showing a teammate's stops or edit controls.
      setLoaded(null);
      return;
    }
    const syncAccess = () => {
      if (document.visibilityState !== "visible" || navigator.onLine === false) {
        // Returning from another app or an outage must not expose stale
        // editing rights, even when an old read or save is still in flight.
        activeRead.current?.abort(); activeRead.current = null;
        activeRefresh.current = null;
        setLoaded(null);
        if (navigator.onLine === false) setProblem(current => current || "read");
        return;
      }
      activeRefresh.current ??= () => void refresh();
      activeRefresh.current();
    };
    syncAccess();
    const timer = window.setInterval(refresh, 8000);
    window.addEventListener("online", syncAccess);
    window.addEventListener("offline", syncAccess);
    document.addEventListener("visibilitychange", syncAccess);
    return () => {
      activeRefresh.current = null;
      window.clearInterval(timer);
      window.removeEventListener("online", syncAccess);
      window.removeEventListener("offline", syncAccess);
      document.removeEventListener("visibilitychange", syncAccess);
      activeRead.current?.abort(); activeRead.current = null;
    };
  }, [open, active, refresh]);

  const newerRoute = !!(draft && route && route.revision > draft.revision);
  const conflict = draft && route && (draft.revision !== route.revision || draft.review || problem === "conflict");
  const latestStop = newerRoute && draft?.id ? route?.stops.find(stop => stop.id === draft.id) : undefined;

  function continueDraft() {
    if (!draft || !route || !newerRoute || saving || route.role === "viewer") return;
    if (!latestStop && route.stops.length >= 80) return;
    // Keep teammates' changes to fields this editor never touched. A removed
    // stop can only become a fresh draft, never an update to the old ID.
    setDraft({
      id: latestStop?.id ?? "",
      original: latestStop,
      revision: route.revision,
      title: latestStop && draft.title === draft.original?.title ? latestStop.title : draft.title,
      day: latestStop && draft.day === draft.original?.day ? latestStop.day : draft.day,
    });
    setProblem(null);
  }
  const write = async (stops: Stop[], attempt?: Attempt) => {
    const startedIn = activeRefresh.current;
    if (!startedIn || !route || writing.current || conflict || route.role === "viewer") return;
    writing.current = true;
    activeRead.current?.abort(); activeRead.current = null;
    setSaving(true); setProblem(null);
    let reload = false;
    try {
      const { data } = await request<{ data: Route }>(endpoint, {
        method: "POST",
        body: { tripId: trip.id, action: route.revision ? "replace" : "create", revision: route.revision, stops },
      });
      if (mounted.current) {
        if (activeRefresh.current === startedIn) setLoaded({route: data, request, tripId: trip.id});
        setDraft(null);
      }
    } catch (error) {
      if (!mounted.current) return;
      const status = statusOf(error);
      reload = status === 409 || status === 403 || status === 401;
      if (status === 401 || status === 403) { setLoaded(null); setDraft(null); }
      if (status === 409) setDraft(current => current && { ...current, review: true });
      if (!reload && attempt) setDraft(current => current && { ...current, attempt });
      // An immediate retry can conflict with the author's own committed POST.
      // Keep it locked for review until a new revision reconciles that ID.
      if (status === 401 || status === 403) setProblem("access");
      else if (status === 409 && !draft?.attempt) setProblem("conflict");
      else setProblem({unconfirmed: route.revision});
    } finally {
      writing.current = false;
      if (mounted.current) {
        setSaving(false);
        // A save can outlive a tab change. A newly reopened panel skipped its
        // initial read while the save was pending, so recheck its access now.
        if (reload || activeRefresh.current !== startedIn) activeRefresh.current?.();
      }
    }
  };

  function submitStop() {
    if (!draft || !route) return;
    const next = { id: draft.id || draft.attempt?.id || createId(), day: draft.day, title: draft.title.trim() };
    const stops = draft.id ? route.stops.map(stop => stop.id === draft.id ? next : stop) : [...route.stops, next];
    void write(stops.sort((a, b) => a.day.localeCompare(b.day)), next);
  }
  function move(index: number, target: number) {
    if (!route || route.stops[index].day !== route.stops[target]?.day) return;
    const stops = route.stops.slice();
    [stops[index], stops[target]] = [stops[target], stops[index]];
    void write(stops);
  }
  const editable = route?.role === "owner" || route?.role === "editor";
  const add = label("Durak ekle", "Add stop", "Shto ndalesë", "Adaugă oprire");
  const edit = label("Düzenle", "Edit", "Ndrysho", "Modifică");
  const remove = label("Durağı kaldır", "Remove stop", "Hiq ndalesën", "Elimină oprirea");
  const cancel = label("Vazgeç", "Cancel", "Anulo", "Renunță");
  const reload = label("Yenile", "Refresh", "Rifresko", "Reîncarcă");
  return <section className="shared-itinerary">
    <button type="button" className="secondary-wide" aria-expanded={open} onClick={() => setOpen(!open)}>
      {heading ?? label("Ortak rota", "Shared route", "Itinerari i përbashkët", "Traseu comun")} {open ? "−" : "+"}
    </button>
    {open && <>
      <div className="shared-route-meta"><small>{label("Ekipteki herkes görür.", "Visible to your team.", "E sheh gjithë ekipi.", "Vizibil echipei.")}</small>
        <button type="button" disabled={saving} onClick={refresh}>{reload}</button>
      </div>
      {route && <details><summary>{label("Kim ne görebilir?", "Who sees what?", "Kush sheh çfarë?", "Cine vede ce?")}</summary>
        <p>{label("Ortak rotadaki durak adlarını, tarihleri ve sıralamayı ekip görür. Sahibi ve düzenleyiciler değiştirebilir. Bu form konumunu, fotoğraflarını veya kişisel notlarını göndermez.",
          "The team sees stop names, dates and order. Owners and editors can change them. This form does not send your location, photos or personal notes.",
          "Ekipi sheh emrat, datat dhe rendin e ndalesave. Pronari dhe redaktorët mund t’i ndryshojnë. Ky formular nuk dërgon vendndodhjen, fotot ose shënimet personale.",
          "Echipa vede numele, datele și ordinea opririlor. Proprietarul și editorii le pot modifica. Formularul nu trimite locația, pozele sau notițele personale.")}</p>
      </details>}
      {(problem || conflict) && <p role="alert" className="trip-workspace-note">{conflict || problem === "conflict"
        ? label("Rota değişti. Yeni listeyi kontrol et. Değişikliklerin kaydedilmedi.", "Route changed. Check the latest list. Your changes weren’t saved.", "Itinerari ndryshoi. Kontrollo listën. Ndryshimet nuk u ruajtën.", "Traseul s-a schimbat. Verifică lista. Modificările nu s-au salvat.")
        : problem === "access" ? label("Erişimini kontrol et.", "Check your access.", "Kontrollo qasjen.", "Verifică accesul.")
        : problem && typeof problem === "object" ? label("Kaydı doğrulayamadık. Yenileyip kontrol et.", "Couldn’t confirm the save. Refresh to check.", "Ruajtja nuk u konfirmua. Rifresko për të kontrolluar.", "Salvare neconfirmată. Reîncarcă pentru verificare.")
        : label("Rota yüklenemedi. Tekrar dene.", "Couldn’t load route. Try again.", "Itinerari nuk u ngarkua. Provo përsëri.", "Traseul nu s-a încărcat. Reîncearcă.")}</p>}
      {!route && !problem && <span className="button-loader dark" role="status" />}
      {route?.revision === 0 && (route.role === "owner"
        ? <button type="button" className="primary-wide" disabled={saving} onClick={() => void write([])}>{label("Boş ortak rota oluştur", "Create empty shared route", "Krijo itinerar të përbashkët bosh", "Creează traseu comun gol")}</button>
        : <p className="trip-workspace-note">{label("Seyahat sahibi henüz rota oluşturmadı.", "The owner hasn’t created a route yet.", "Pronari ende nuk ka krijuar itinerar.", "Proprietarul nu a creat încă un traseu.")}</p>)}
      {route && route.revision > 0 && <>
        {route.stops.length === 0 && <small>{label("Henüz durak yok.", "No stops yet.", "Ende pa ndalesa.", "Nicio oprire încă.")}</small>}
        {route.stops.map((stop, index) => <div key={stop.id}>
          {route.stops[index-1]?.day !== stop.day && <h4>{dateText(stop.day)}</h4>}
          <div className="shared-route-stop">
            <span>{stop.title}</span>
            {editable && !draft && <>
              {route.stops[index-1]?.day === stop.day && <button type="button" disabled={saving} onClick={() => move(index,index-1)} aria-label={label("Yukarı taşı", "Move up", "Lëviz lart", "Mută sus") + " " + stop.title}>↑</button>}
              {route.stops[index+1]?.day === stop.day && <button type="button" disabled={saving} onClick={() => move(index,index+1)} aria-label={label("Aşağı taşı", "Move down", "Lëviz poshtë", "Mută jos") + " " + stop.title}>↓</button>}
              <button type="button" disabled={saving} aria-label={edit + " " + stop.title} onClick={() => { setProblem(null); setDraft({ ...stop, original: stop, revision: route.revision }); }}>{edit}</button>
            </>}
          </div>
        </div>)}
        {editable && !draft && route.stops.length < 80 && <button type="button" className="secondary-wide" disabled={saving} onClick={() => { setProblem(null); setDraft({ id: "", title: "", day: trip.startDate, revision: route.revision }); }}>{add}</button>}
        {editable && draft && <form className="shared-stop-form" onSubmit={event => { event.preventDefault(); submitStop(); }}>
          {draft.merged && !conflict && <small role="status">{label("Ekip değişiklikleri taslağına eklendi. Kontrol edip kaydet.",
            "Team changes merged into your draft. Review and save.", "Ndryshimet e ekipit u bashkuan me draftin. Kontrollo dhe ruaj.",
            "Modificările echipei au fost incluse în ciornă. Verifică și salvează.")}</small>}
          {newerRoute && draft.id && <small>{latestStop
            ? [label("Güncel durak", "Current stop", "Ndalesa aktuale", "Oprirea actuală"), latestStop.title, dateText(latestStop.day)].join(" · ")
            : label("Bu durak kaldırıldı.", "This stop was removed.", "Kjo ndalesë u hoq.", "Această oprire a fost eliminată.")}</small>}
          <DateField type="date" label={label("Gün", "Day", "Dita", "Ziua")} min={trip.startDate} max={trip.endDate} value={draft.day} onChange={day => setDraft({ ...draft, day })} required disabled={saving || !!conflict} />
          <label>{label("Durak adı", "Stop name", "Emri i ndalesës", "Numele opririi")}
            <input required maxLength={100} readOnly={saving || !!conflict} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} />
          </label>
          {!conflict && <button className="primary-wide" type="submit" disabled={saving || !draft.title.trim() || !isCalendarDate(draft.day) || draft.day < trip.startDate || draft.day > trip.endDate}>{label("Rotaya kaydet", "Save to route", "Ruaj në itinerar", "Salvează în traseu")}</button>}
          {newerRoute && (latestStop || route.stops.length < 80
            ? <button type="button" className="primary-wide" disabled={saving} onClick={continueDraft}>{draft.id && !latestStop
              ? label("Yeni durak olarak düzenle", "Edit as a new stop", "Ndrysho si ndalesë të re", "Editează ca oprire nouă")
              : label("Taslağı düzenlemeye devam et", "Continue editing draft", "Vazhdo të ndryshosh draftin", "Continuă editarea schiței")}</button>
            : <small>{label("Rotada 80 durak var. Yeni durak için yer aç.", "80 stops reached. Make room for a new stop.", "Ka 80 ndalesa. Liro vend për një tjetër.", "Ai 80 de opriri. Fă loc pentru una nouă.")}</small>)}
          {draft.id && !conflict && <button type="button" className="danger-wide" disabled={saving} onClick={() => window.confirm(remove + " · " + draft.title + "?") &&
            void write(route.stops.filter(stop => stop.id !== draft.id), {id: draft.id, day: draft.day, title: draft.title.trim(), removing: true})}>{remove}</button>}
          <button type="button" className="secondary-wide" disabled={saving} onClick={() => { setDraft(null); setProblem(null); }}>{cancel}</button>
        </form>}
      </>}
    </>}
  </section>;
}
