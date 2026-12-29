import { formatAppDate } from "../lib/localeFormatting";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DateTimeField } from "./DateTimeField";

import { isJournalStorageKey, readJournal, writeJournal, validJournalDraft, type JournalEntry } from "../lib/travelJournal";
import { travelRecap, readSafetyTrips, saveSafetyTrips, type SafetyTrip } from "../lib/journeyTools";
import { CountryFlag } from "./CountryFlag";
import { Icon, type IconName } from "./Icon";
import { TravelToolArtwork, type TravelToolArtworkKind } from "./TravelToolArtwork";
import { Sheet } from "./Sheet";
import { alpha2FromAlpha3 } from "../data/countryIso";
import { COUNTRY_LIST } from "../data/countries";
import "./travel-assistant.css";
import "./feature-entry-artwork.css";
import type { AirportOption } from "../lib/airports";
import { useActiveTripContext } from "../lib/activeTripContext";
import { isCalendarDate, localIsoDate } from "../lib/dates";
import { createId } from "../lib/id";
import { useI18n } from "../lib/i18n";
import { shareContent } from "../lib/native";
import { selectTravelCountry } from "../lib/travelSelection";
import { getVisitedCountries } from "../lib/storage";
import { listCockpitTrips } from "../lib/supabaseData";
import type { AuthUser, ViewId } from "../types";
import type { JourneyToolId } from "../lib/appTools";

const PassportWorldMap = lazy(() => import("./PassportWorldMap").then((module) => ({ default: module.PassportWorldMap })));
const AirportField = lazy(() => import("./AirportField").then((module) => ({ default: module.AirportField })));
const TravelAssistant = lazy(() => import("./TravelAssistant").then((module) => ({ default: module.TravelAssistant })));
const TravelStory = lazy(() => import("./TravelStory"));

type ToolId = JourneyToolId;

const tools: Array<{ id: ToolId; artwork: TravelToolArtworkKind; tr: string; en: string; detailTr: string; detailEn: string }> = [
  { id: "journal", artwork: "guide", tr: "Seyahat günlüğüm", en: "Travel journal", detailTr: "Anılarını ve notlarını sakla", detailEn: "Save memories and notes" },
  { id: "map", artwork: "globe", tr: "Dünya haritam", en: "My world map", detailTr: "Gezdiğin ülkeleri tek haritada gör", detailEn: "See visited countries on one map" },
  { id: "airport", artwork: "flight", tr: "Aktarma yardımcısı", en: "Transfer assistant", detailTr: "Süreni ve aktarma adımlarını kontrol et", detailEn: "Check timing and transfer steps" },
  { id: "safety", artwork: "safety", tr: "Güvenli seyahat", en: "Travel safety", detailTr: "Acil numaralar ve çevrimdışı plan", detailEn: "Emergency numbers and offline plan" },
  { id: "summary", artwork: "league", tr: "Yıllık seyahat özetim", en: "Year in travel", detailTr: "Bu yılın rotalarını ve anılarını gör", detailEn: "Review this year's routes and memories" },
];

// Keep the stored values compatible with existing local and synced entries.
const journalMoods: Array<{ value: string; icon: IconName; tr: string; en: string; sq: string }> = [
  { value: "✨", icon: "sparkles", tr: "İlham dolu", en: "Inspired", sq: "I frymëzuar" },
  { value: "😍", icon: "smile", tr: "Mutlu", en: "Happy", sq: "I lumtur" },
  { value: "🌍", icon: "globe", tr: "Keşif dolu", en: "Exploring", sq: "Në zbulim" },
  { value: "😌", icon: "leaf", tr: "Huzurlu", en: "Relaxed", sq: "I qetë" },
  { value: "🔥", icon: "flame", tr: "Enerjik", en: "Energetic", sq: "Energjik" },
];

function JournalMood({ value }: { value?: string; locale: string }) {
  const { copy } = useI18n();
  const presentation = journalMoods.find((item) => item.value === value);
  const label = presentation
    ? copy(presentation.tr, presentation.en, ({Inspired:"I frymëzuar",Happy:"I lumtur",Exploring:"Në zbulim",Relaxed:"I qetë",Energetic:"Energjik"} as Record<string,string>)[presentation.en])
    : copy("Seyahat anısı", "Travel memory", "Kujtim udhëtimi");
  return <span className="journey-mood" role="img" aria-label={label} title={label}><Icon name={presentation?.icon ?? "book"} size={22} /></span>;
}


function tripLabel(trip: SafetyTrip) {
  return [trip.destinationCity, trip.destinationCountry].filter(Boolean).join(", ");
}

type JournalReadState = { entries: JournalEntry[]; readError: boolean };
function readJournalState(ownerId?: string | null): JournalReadState {
  try { return { entries: readJournal(ownerId).entries, readError: false }; }
  catch { return { entries: [], readError: true }; }
}

export function JourneyToolsHub({ initialTool, toolRequestId = 0, user, ownerId, accessToken, onNavigate, onNotice, onOpenAccount, onEditVisitedCountries, tripOptions, hideOverview = false, initialAirport, arrivalUpdate }: {
  initialTool?: ToolId;
  toolRequestId?: number;
  user: AuthUser | null;
  ownerId?: string | null;
  accessToken: string;
  onOpenAccount: () => void;
  onEditVisitedCountries?: () => void;
  tripOptions?: readonly SafetyTrip[];
  hideOverview?: boolean;
  initialAirport?: AirportOption;
  arrivalUpdate?: { airport: string; minutes: number; updatedAt: string; actual: boolean } | null;
  onNavigate: (view: ViewId) => void;
  onNotice: (message: string) => void;
}) {
  const { copy, locale, countryName, dateLocale } = useI18n();
  const activeTrip = useActiveTripContext(ownerId);
  const [active, setActive] = useState<ToolId | null>(initialTool || null);
  useEffect(() => { if (initialTool) setActive(initialTool); }, [initialTool, toolRequestId]);
  const [trips, setTrips] = useState<SafetyTrip[]>(() => readSafetyTrips(ownerId));
  const [journalState, setJournalState] = useState(() => readJournalState(ownerId));
  const journal = journalState.entries;
  const [busy, setBusy] = useState("");
  const [journalTitle, setJournalTitle] = useState("");
  const [journalNote, setJournalNote] = useState("");
  const [journalDate, setJournalDate] = useState(() => localIsoDate(0));
  const [journalTripId, setJournalTripId] = useState("");
  const [mood, setMood] = useState("✨");
  const [selectedMapCountry, setSelectedMapCountry] = useState<string | null>(null);
  const [transferAirport, setTransferAirport] = useState<AirportOption | null>(initialAirport ?? null);
  const [transferMinutes, setTransferMinutes] = useState("120");
  const [manualDelay, setManualDelay] = useState<string | null>(null);
  const [connectionMinimum, setConnectionMinimum] = useState("");
  const [checkedBag, setCheckedBag] = useState(false);
  const [separateTickets, setSeparateTickets] = useState(false);
  const [terminalChange, setTerminalChange] = useState(false);
  const [safetyTripId, setSafetyTripId] = useState("");
  // A guide already holds the chosen airport. Carry it across offline, with
  // no second search that could race a manual change in this sheet.
  useEffect(() => {
    if (initialTool !== "airport") return;
    setTransferAirport(initialAirport ?? null);
    setManualDelay(null);
    setConnectionMinimum("");
  }, [initialTool, initialAirport, toolRequestId]);
  const visited = useMemo(() => getVisitedCountries(ownerId), [ownerId, active]);
  const visitedCodes = useMemo(() => new Set(visited.map((item) => item.alpha3)), [visited]);

  const reloadJournal = useCallback(() => {
    const next = readJournalState(ownerId);
    setJournalState(previous => next.readError ? { ...previous, readError: true } : next);
  }, [ownerId]);
  useEffect(() => {
    reloadJournal();
    const changedInAnotherTab = (event: StorageEvent) => {
      if (isJournalStorageKey(event.key, ownerId)) reloadJournal();
    };
    window.addEventListener("l2t:journal-change", reloadJournal);
    window.addEventListener("storage", changedInAnotherTab);
    return () => {
      window.removeEventListener("l2t:journal-change", reloadJournal);
      window.removeEventListener("storage", changedInAnotherTab);
    };
  }, [reloadJournal, ownerId]);

  useEffect(() => {
    let live = true;
    if (tripOptions) {
      setTrips([...tripOptions]);
      return () => { live = false; };
    }
    setTrips(readSafetyTrips(ownerId));
    if (!user || !accessToken) {
      setTrips(readSafetyTrips(ownerId));
      return () => { live = false; };
    }
    void listCockpitTrips(user.id, accessToken, true)
      .then((nextTrips) => { if (live) { setTrips(nextTrips); saveSafetyTrips(ownerId,nextTrips); } })
      .catch(() => { if (live) onNotice(copy("Seyahat kayıtları şu an alınamadı; araçları cihazındaki verilerle kullanabilirsin.", "Trip records are unavailable right now; you can still use the tools with on-device data.")); });
    return () => { live = false; };
  }, [accessToken, copy, onNotice, user, ownerId, tripOptions]);

  const selectedJournalTrip = trips.find((trip) => trip.id === journalTripId);
  const safetyTrip = trips.find((trip) => trip.id === safetyTripId) || trips.find((trip) => trip.id === activeTrip?.tripId) || trips.find((trip) => trip.status === "active") || trips.find((trip) => trip.status !== "cancelled" && trip.endDate >= localIsoDate()) || trips[0];
  const safetyCode = safetyTrip?.destinationCode || "";
  const year = new Date().getFullYear();
  const recap = travelRecap(trips, year);
  const yearTrips = recap.trips;
  const today = localIsoDate();
  const yearJournal = journal.filter((entry) => isCalendarDate(entry.entryDate) && entry.entryDate <= today && Number(entry.entryDate.slice(0,4)) === year);
  const yearCountries = new Set(yearTrips.map((trip) => trip.destinationCode).filter(Boolean));
  const travelDays = recap.days;

  const addJournal = async (event: FormEvent) => {
    event.preventDefault();
    const title = journalTitle.trim();
    const note = journalNote.trim();
    if (!validJournalDraft(title,note,journalDate) || busy) { onNotice(copy("Başlık, not ve geçerli bir tarih gir.", "Enter a title, note and valid date.")); return; }
    const entry: JournalEntry = { id: `journal:${createId()}`,title,note,entryDate:journalDate,mood,
      place: selectedJournalTrip ? tripLabel(selectedJournalTrip) : "", countryCode:selectedJournalTrip?.destinationCode || "" };
    setBusy("journal");
    try {
      const current = readJournal(ownerId);
      writeJournal(ownerId,{ ...current,entries:[entry,...current.entries] });
      setJournalTitle(""); setJournalNote("");
      onNotice(user && accessToken ? copy("Anın cihazına kaydedildi; hesabınla eşitleniyor.", "Saved on this device; syncing to your account.") : copy("Anın bu cihazdaki günlüğüne kaydedildi.", "Saved to the journal on this device."));
    } catch { onNotice(copy("Kayıt yapılamadı. Yazdıkların alanda duruyor; saklama alanını kontrol edip yeniden dene.", "Could not save. Your draft is still here; check device storage and retry.")); }
    finally { setBusy(""); }
  };

  const removeJournal = async (entry: JournalEntry) => {
    if (busy || !window.confirm(copy("Bu anıyı silmek istiyor musun?", "Delete this memory?"))) return;
    try {
      const current = readJournal(ownerId);
      const latest = current.entries.find(item => item.id === entry.id);
      if (!latest) { reloadJournal(); return; }
      writeJournal(ownerId,{entries:current.entries.filter(item => item.id !== entry.id),deleted:[...current.deleted.filter(item => item.id !== entry.id),{id:entry.id,remoteId:latest.remoteId}]});
      onNotice(copy("Anı silindi; hesap değişikliği bağlantıda tamamlanır.", "Memory deleted; the account change completes when connected."));
    } catch { onNotice(copy("Silme kaydedilemedi; anın korundu.", "Deletion could not be saved; your memory was kept.")); }
  };

  const transferText = (tr: string, en: string, sq: string, ro: string) => locale === "ro" ? ro : copy(tr, en, sq);
  const planned = Number(transferMinutes);
  const latestArrival = arrivalUpdate && transferAirport?.iata === arrivalUpdate.airport ? arrivalUpdate : null;
  const arrivalDelay = manualDelay ?? (latestArrival ? String(latestArrival.minutes) : initialAirport ? "" : "0");
  const delay = Number(arrivalDelay);
  const minimum = connectionMinimum ? Number(connectionMinimum) : null;
  const validTiming = Number.isInteger(planned) && planned >= 1 && planned <= 1440
    && (minimum === null || (Number.isInteger(minimum) && minimum >= 1 && minimum <= 1440))
    && arrivalDelay !== "" && Number.isInteger(delay) && delay >= 0 && delay <= 1440;
  const transfer = Math.max(0, planned - delay);
  const extraTransferSteps = checkedBag || separateTickets || terminalChange;
  const planningBuffer = extraTransferSteps ? 120 : 75;
  const transferLevel = transfer < Math.max(planningBuffer, minimum ?? 0) ? "risk" : "tight";
  const margin = minimum === null ? null : planned - delay - minimum;
  const waitingForDelay = Boolean(initialAirport && !latestArrival && manualDelay === null);
  const selectedMapName = selectedMapCountry ? countryName(selectedMapCountry, COUNTRY_LIST.find((item) => item.alpha3 === selectedMapCountry)?.name || selectedMapCountry) : "";

  const shareYear = async () => {
    if (journalState.readError) return;
    const text = copy(`${year} seyahat özetim: ${yearCountries.size} ülke, ${yearTrips.length} seyahat, ${travelDays} gün ve ${yearJournal.length} anı.`, `My ${year} travel recap: ${yearCountries.size} countries, ${yearTrips.length} trips, ${travelDays} days and ${yearJournal.length} memories.`, `Përmbledhja ime e udhëtimeve për ${year}: ${yearCountries.size} shtete, ${yearTrips.length} udhëtime, ${travelDays} ditë dhe ${yearJournal.length} kujtime.`);
    const shared = await shareContent({ title: copy("LetsGo2Travel yıllık özetim", "My LetsGo2Travel year"), text, url: "https://www.letsgo2travel.com.tr" });
    onNotice(shared ? copy("Yıllık özetin paylaşmaya hazır.", "Your yearly recap is ready to share.") : copy("Paylaşım açılamadı.", "Sharing could not be opened."));
  };

  const journalReadWarning = journalState.readError && <div className="info-box" role="alert"><div><p>{copy("Günlük okunamadı; mevcut kayıtlar değiştirilmedi.", "Journal storage could not be read; existing data was preserved.", "Ditari nuk u lexua nga ruajtja; të dhënat ekzistuese u ruajtën.")}</p><button type="button" className="secondary-wide" onClick={reloadJournal}>{copy("Yeniden oku", "Read again", "Lexo përsëri")}</button></div></div>;

  return <section className="journey-tools" aria-labelledby={hideOverview ? undefined : "journey-tools-title"} aria-label={hideOverview ? copy("Aktarma yardımcısı", "Transfer assistant", "Ndihmësi i tranzitit") : undefined}>
    {!hideOverview && <><div className="journey-tools-heading"><div><small>{copy("YENİ · SEYAHATİNİN TAMAMI", "NEW · YOUR WHOLE JOURNEY")}</small><h2 id="journey-tools-title">{copy("Seyahat araçlarım", "My travel tools")}</h2><p>{copy("Anından güvenliğine kadar her şey tek yerde; aramana gerek yok.", "Everything from memories to safety in one place—no hunting around.")}</p></div><span><Icon name="sparkles" size={22} /></span></div>
    <div className="journey-tool-grid">{tools.map((tool) => <button type="button" key={tool.id} onClick={() => setActive(tool.id)}><span className="journey-feature-art"><TravelToolArtwork kind={tool.artwork} size={72} /></span><strong>{copy(tool.tr, tool.en, ({journal:"Ditari i udhëtimeve",map:"Harta ime e botës",airport:"Ndihmësi i tranzitit",safety:"Siguria në udhëtim",summary:"Viti im në udhëtim"})[tool.id])}</strong><small>{copy(tool.detailTr, tool.detailEn, ({journal:"Ruaj kujtimet dhe shënimet",map:"Shiko shtetet e vizituara në një hartë",airport:"Kontrollo kohën dhe hapat e tranzitit",safety:"Numrat e urgjencës dhe plani pa internet",summary:"Shiko rrugët dhe kujtimet e këtij viti"})[tool.id])}</small><Icon name="chevron" size={15} /></button>)}</div></>}

    <Sheet open={active === "journal"} title={copy("Seyahat günlüğüm", "Travel journal")} size="large" onClose={() => setActive(null)}>
      <div className="journey-sheet-intro journey-artwork-intro"><span><TravelToolArtwork kind="guide" size={64} /></span><div><small>{copy("ANILARIN SENİNLE KALSIN", "KEEP YOUR MEMORIES")}</small><h3>{copy("Bugünden bir şey yaz", "Write something from today")}</h3><p>{copy("Giriş yaptıysan kayıtların hesabınla eşitlenir.", "When signed in, entries sync with your account.")}</p></div></div>
      {journalReadWarning}
      <form className="journey-journal-form" onSubmit={addJournal}>
        <div className="journey-form-row"><DateTimeField type="date" label={copy("Tarih", "Date")} required value={journalDate} max={localIsoDate(0)} onChange={setJournalDate} /><label>{copy("Hissettiğin", "Mood")}<select value={mood} onChange={(event) => setMood(event.target.value)}>{journalMoods.map((item) => <option key={item.value} value={item.value}>{copy(item.tr, item.en, item.sq)}</option>)}</select></label></div>
        {trips.length > 0 && <label>{copy("Seyahat", "Trip")}<select value={journalTripId} onChange={(event) => setJournalTripId(event.target.value)}><option value="">{copy("Seyahat seçmeden kaydet", "Save without choosing a trip")}</option>{trips.map((trip) => <option key={trip.id} value={trip.id}>{tripLabel(trip)}</option>)}</select></label>}
        <label>{copy("Anı başlığı", "Memory title")}<input value={journalTitle} maxLength={120} onChange={(event) => setJournalTitle(event.target.value)} placeholder={copy("Örn. Tiran'daki ilk sabah", "E.g. First morning in Tirana")} /></label>
        <label>{copy("Neyi hatırlamak istiyorsun?", "What do you want to remember?")}<textarea value={journalNote} maxLength={1200} onChange={(event) => setJournalNote(event.target.value)} placeholder={copy("Gördüklerini, hissettiklerini ve küçük ayrıntıları yaz…", "Write what you saw, felt and the little details…")} /></label>
        <button type="submit" disabled={Boolean(busy) || !validJournalDraft(journalTitle,journalNote,journalDate)}>{busy === "journal" ? <span className="button-loader dark" /> : <Icon name="plus" size={17} />} {copy("Günlüğe ekle", "Add to journal")}</button>
      </form>
      <div className="journey-journal-list">{journal.map((entry) => <article key={entry.id}><JournalMood value={entry.mood} locale={locale} /><div><small>{isCalendarDate(entry.entryDate) ? formatAppDate(new Date(`${entry.entryDate}T12:00:00`), dateLocale, { day: "2-digit", month: "short", year: "numeric" }) : copy("Tarih belirtilmedi", "Date not set")}{entry.place ? ` · ${entry.place}` : ""}</small><strong>{entry.title}</strong><p>{entry.note}</p>{user && entry.remoteId === undefined && <small>{copy("Eşitleme bekliyor", "Waiting to sync")}</small>}</div><button type="button" disabled={Boolean(busy)} onClick={() => void removeJournal(entry)} aria-label={copy("Anıyı sil", "Delete memory")}><Icon name="trash" size={16} /></button></article>)}{!journal.length && !journalState.readError && <p className="journey-empty">{copy("Henüz bir anı eklemedin. İlk seyahat notun burada görünecek.", "No memories yet. Your first travel note will appear here.")}</p>}</div>
    </Sheet>

    <Sheet open={active === "map"} title={copy("Dünya haritam", "My world map")} size="large" onClose={() => setActive(null)}>
      <div className="journey-map-summary"><span><strong>{visited.length}</strong><small>{copy("ülke", "countries")}</small></span><div><h3>{copy("Ayak izlerin dünyada", "Your footprints around the world")}</h3><p>{copy("Yeşil ülkeler ziyaret ettiklerin. Haritaya dokunup ayrıntıyı gör.", "Green countries are places you've visited. Tap the map for details.")}</p></div></div>
      <Suspense fallback={<div className="journey-map-loading" role="status"><span className="button-loader dark" /> {copy("Harita hazırlanıyor", "Preparing map")}</div>}>
        <PassportWorldMap visitedMap statusFor={(alpha3) => alpha3 && visitedCodes.has(alpha3) ? "free" : "unknown"} isHighlighted={(alpha3) => Boolean(alpha3 && visitedCodes.has(alpha3))} selectedAlpha3={selectedMapCountry} onSelectCountry={setSelectedMapCountry} />
      </Suspense>
      {selectedMapCountry && <div className="journey-map-selected"><CountryFlag code={selectedMapCountry === "XKK" ? "XK" : alpha2FromAlpha3(selectedMapCountry)} label={selectedMapName} /><div><small>{visitedCodes.has(selectedMapCountry) ? copy("ZİYARET EDİLDİ", "VISITED") : copy("HENÜZ EKLENMEDİ", "NOT ADDED YET")}</small><strong>{selectedMapName}</strong></div></div>}
      <button className="secondary-wide" type="button" onClick={() => { setActive(null); if (onEditVisitedCountries) onEditVisitedCountries(); else onNavigate("profile"); }}><Icon name="plus" size={17} /> {copy("Gezdiğim ülkeleri düzenle", "Edit visited countries")}</button>
      {active==="map" && !!visitedCodes.size && <Suspense fallback={null}><TravelStory key={ownerId} primary source={{kind:'world', codes:[...visitedCodes]}}/></Suspense>}
    </Sheet>

    <Sheet open={active === "airport"} title={copy("Havalimanı ve aktarma yardımcısı", "Airport & transfer assistant")} size="large" onClose={() => setActive(null)}>
      <div className="journey-sheet-intro journey-artwork-intro"><span><TravelToolArtwork kind="flight" size={64} /></span><div><small>{copy("AKTARMANI KAÇIRMA", "MAKE YOUR CONNECTION")}</small><h3>{copy("Aktarma planını kontrol et", "Check your connection plan")}</h3><p>{copy("Son terminal ve kapı bilgisini her zaman havayolundan doğrula.", "Always verify the latest terminal and gate with your airline.")}</p></div></div>
      <div className="transfer-form">
        <Suspense fallback={<div className="journey-inline-loading" role="status"><span className="button-loader dark" /> {copy("Havalimanları hazırlanıyor", "Preparing airports")}</div>}>
          <AirportField label={copy("Aktarma havalimanı", "Transfer airport")} value={transferAirport} onChange={airport => { setTransferAirport(airport); setManualDelay(null); setConnectionMinimum(""); }} />
        </Suspense>
        <div className="journey-form-row transfer-timing">
          <label>{transferText("Planlanan aktarma (dk)", "Planned layover (min)", "Tranziti i planifikuar (min)", "Escală planificată (min)")}
            <input type="number" inputMode="numeric" min="1" max="1440" value={transferMinutes} onChange={event => setTransferMinutes(event.target.value)} />
          </label>
          <label>{transferText("Varış gecikmesi (dk)", "Arrival delay (min)", "Vonesa në mbërritje (min)", "Întârziere la sosire (min)")}
            <input type="number" inputMode="numeric" min="0" max="1440" value={arrivalDelay} onChange={event => setManualDelay(event.target.value)} />
          </label>
        </div>
        {latestArrival && manualDelay === null ? <small role="status">
          {latestArrival.actual ? transferText("Gerçek varış", "Actual arrival", "Mbërritja reale", "Sosire efectivă")
            : transferText("Tahmini varış", "Estimated arrival", "Mbërritja e parashikuar", "Sosire estimată")}
          {" · AeroDataBox · "}<time dateTime={latestArrival.updatedAt}>{formatAppDate(new Date(latestArrival.updatedAt), dateLocale, {hour:"2-digit",minute:"2-digit",timeZone:"UTC"})} UTC</time>
        </small> : <>
          <small>{initialAirport && !latestArrival
            ? transferText("Güncel varış verisi yok. Gecikmeyi kendin gir.", "No current arrival data. Enter the delay manually.", "Nuk ka të dhëna të fundit për mbërritjen. Shkruaj vonesën.", "Nu există date actualizate despre sosire. Introdu întârzierea manual.")
            : transferText("Gecikmeyi kendin gir.", "Enter the delay manually.", "Shkruaj vonesën.", "Introdu manual întârzierea.")}</small>
          {latestArrival && <button type="button" className="secondary-wide" onClick={()=>setManualDelay(null)}>
            {transferText("Uçuş verisini kullan", "Use flight data", "Përdor të dhënat e fluturimit", "Folosește datele zborului")}
          </button>}
        </>}
        <small>{transferText("Sonraki uçuşun planlandığı saatte kalkacağı varsayılır.", "The next flight is assumed to leave on schedule.", "Fluturimi tjetër supozohet të niset në orar.", "Se presupune că următorul zbor pleacă la timp.")}</small>
        <label>{transferText("Havayolunun bildirdiği en kısa aktarma (dk, isteğe bağlı)", "Airline minimum connection time (min, optional)", "Koha minimale sipas linjës (min, opsionale)", "Timp minim indicat de companie (min, opțional)")}
          <input type="number" name="connectionMinimum" inputMode="numeric" min="1" max="1440" value={connectionMinimum} onChange={event => setConnectionMinimum(event.target.value)} />
        </label>
        <label className="journey-toggle"><span>{copy("Bagajı yeniden vereceğim", "I must recheck baggage")}</span><input type="checkbox" checked={checkedBag} onChange={(event) => setCheckedBag(event.target.checked)} /></label>
        <label className="journey-toggle"><span>{copy("Biletlerim ayrı rezervasyonlarda", "My flights are on separate bookings")}</span><input type="checkbox" checked={separateTickets} onChange={event => setSeparateTickets(event.target.checked)} /></label>
        <label className="journey-toggle"><span>{copy("Terminal değiştireceğim", "I must change terminals")}</span><input type="checkbox" checked={terminalChange} onChange={event => setTerminalChange(event.target.checked)} /></label>
      </div>
      <div className="transfer-summary" role="status" aria-atomic="true">
        <p><strong>{waitingForDelay
          ? transferText("Kalan süreyi görmek için varış gecikmesini gir. Gecikme yoksa 0 yaz.", "Enter the arrival delay to see the time left. Enter 0 for an on-time flight.", "Shkruaj vonesën në mbërritje për të parë kohën e mbetur. Nëse nuk ka vonesë, shkruaj 0.", "Introdu întârzierea la sosire pentru a vedea timpul rămas. Dacă zborul e la timp, scrie 0.")
          : validTiming
          ? transferText("Kalan süre (dk)", "Time left (min)", "Koha e mbetur (min)", "Timp rămas (min)") + ": " + transfer
          : transferText("Süreleri tam dakika olarak gir. En fazla 24 saat.", "Enter whole minutes, up to 24 hours.", "Shkruaj minuta të plota, deri në 24 orë.", "Introdu minute întregi, până la 24 de ore.")}</strong></p>
        {validTiming && <div className={`transfer-result ${transferLevel}`}>
          <span><Icon name={transferLevel === "risk" ? "alert" : "clock"} size={24} /></span>
          <div>{transferAirport && <small>{[transferAirport.iata, transferAirport.city].filter(Boolean).join(" · ")}</small>}
            {margin === 0 ? <strong>{transferText("Tam asgari süren kadar zamanın var.", "Exactly at your minimum", "Saktësisht në kufirin minimal", "Exact la limita minimă")}</strong>
              : margin !== null && <strong>{margin < 0
              ? transferText("Girdiğin asgari süreye göre eksik (dk)", "Short of your minimum (min)", "Mungojnë për minimumin tënd (min)", "Sub minimul introdus (min)")
              : transferText("Girdiğin asgari sürenin üzerinde (dk)", "Beyond your minimum (min)", "Mbi minimumin tënd (min)", "Peste minimul introdus (min)")} · {Math.abs(margin)}</strong>}
            <small>{transferText("Planlama için uyarı eşiği (dk)", "Planning warning threshold (min)", "Pragu paralajmërues për planifikim (min)", "Prag de avertizare pentru planificare (min)")} · {Math.max(planningBuffer, minimum ?? 0)}</small>
            <h3>{transfer === 0 ? transferText("Aktarma süren kalmadı", "No connection time left", "Nuk ka mbetur kohë për tranzitin", "Nu mai ai timp de transfer") : transferLevel === "risk" ? copy("Aktarma riski yüksek", "High connection risk") : copy("Aktarma koşullarını doğrula", "Confirm your connection requirements")}</h3>
            <p>{transferLevel === "risk" ? copy("Terminal değişimi, güvenlik ve bagaj için süre yetmeyebilir. Havayoluyla görüş.", "There may not be enough time for terminals, security and baggage. Contact the airline.") : copy("Bu kontrol listesi havalimanının minimum aktarma süresini hesaplamaz. Bilet, terminal, bagaj ve pasaport koşullarını havayolunla doğrula.", "This checklist does not calculate the airport’s minimum connection time. Confirm ticket, terminal, baggage and immigration requirements with your airline.")}</p>
          </div>
        </div>}
      </div>
      <ol className="transfer-steps"><li><span>1</span><div><strong>{copy("Uçaktan iner inmez ekranı kontrol et", "Check displays after landing")}</strong><small>{copy("Yeni uçuşunun kapısını ve terminalini doğrula.", "Confirm your next gate and terminal.")}</small></div></li><li><span>2</span><div><strong>{copy("Transfer tabelalarını takip et", "Follow transfer signs")}</strong><small>{copy("Gerekmiyorsa bagaj teslim alanına çıkma.", "Avoid baggage claim unless required.")}</small></div></li><li><span>3</span><div><strong>{copy("Güvenlik ve pasaport süresini hesaba kat", "Allow for security and immigration")}</strong><small>{copy("Uluslararası aktarmalarda ek kontrol olabilir.", "International connections may require extra checks.")}</small></div></li><li><span>4</span><div><strong>{copy("Kapıya erken git", "Reach the gate early")}</strong><small>{copy("Kapı kapanış saati kalkış saatinden erkendir.", "Gate closing time is earlier than departure.")}</small></div></li></ol>
    </Sheet>

    <Sheet open={active === "safety"} title={copy("Güvenli seyahat merkezi", "Travel safety centre")} size="large" onClose={() => setActive(null)}>
      <div className="journey-sheet-intro safety journey-artwork-intro"><span><TravelToolArtwork kind="safety" size={64} /></span><div><small>{copy("ÇEVRİMDIŞI DA YANINDA", "READY OFFLINE")}</small><h3>{copy("Acil durumda önce doğru numara", "The right number in an emergency")}</h3><p>{copy("Hayati tehlikede bulunduğun ülkenin resmî acil hattını ara.", "In immediate danger, call the official local emergency service.")}</p></div></div>
      {trips.length > 0 && <label className="safety-trip-select">{copy("Seyahat seç", "Choose trip")}<select value={safetyTrip?.id || ""} onChange={(event) => { setSafetyTripId(event.target.value); }}>{trips.map((trip) => <option key={trip.id} value={trip.id}>{tripLabel(trip)}</option>)}</select></label>}
      <Suspense fallback={<p role="status">{copy("Asistan açılıyor…", "Opening assistant…")}</p>}>
        <TravelAssistant initialTool="safety" accessToken={accessToken} onSignIn={onOpenAccount} key={safetyCode} initialCountry={safetyCode} onNotice={onNotice} onNavigate={onNavigate} onPhrases={country => { selectTravelCountry(country); setActive(null); onNavigate("phrases"); }} />
      </Suspense>
    </Sheet>

    <Sheet open={active === "summary"} title={copy(`${year} seyahat özetim`, `My ${year} travel recap`, `Përmbledhja ime e udhëtimeve për ${year}`)} size="large" onClose={() => setActive(null)}>
      <div className="year-recap-hero"><small>LETSGO2TRAVEL · {year}</small><h3>{copy("Bu yıl dünyada bıraktığın iz", "Your footprint around the world")}</h3><p>{copy("Başlamış ve tamamlanmış seyahatlerin ile anıların. Ortak günler bir kez sayılır.", "Started and completed trips and memories. Overlapping days count once.")}</p></div>
      <div className="year-recap-stats"><article><strong>{yearCountries.size}</strong><small>{copy("Ülke", "Countries")}</small></article><article><strong>{yearTrips.length}</strong><small>{copy("Seyahat", "Trips")}</small></article><article><strong>{travelDays}</strong><small>{copy("Gün", "Days")}</small></article><article><strong>{yearTrips.filter((trip) => trip.originIata && trip.destinationIata).length}</strong><small>{copy("Uçuş", "Flights")}</small></article></div>
      {journalState.readError ? journalReadWarning : <div className="year-recap-memory"><JournalMood value={yearJournal[0]?.mood} locale={locale} /><div><small>{copy(`${yearJournal.length} GÜNLÜK ANI`, `${yearJournal.length} JOURNAL MEMORIES`, `${yearJournal.length} KUJTIME NË DITAR`)}</small><strong>{yearJournal[0]?.title || copy("İlk anını eklemeye hazır", "Ready for your first memory")}</strong><p>{yearJournal[0]?.note || copy("Seyahat günlüğüne yazdıkların burada özetlenecek.", "Your journal entries will be highlighted here.")}</p></div></div>}
      {yearTrips.length > 0 && <div className="year-route-list">{yearTrips.slice(0, 6).map((trip) => <article key={trip.id}><CountryFlag code={trip.destinationCode} label={trip.destinationCountry} /><div><strong>{tripLabel(trip)}</strong><small>{formatAppDate(new Date(`${trip.startDate}T12:00:00`), dateLocale, { day: "2-digit", month: "short" })} · {recap.daysForTrip(trip)} {copy("gün", "days")}</small></div></article>)}</div>}
      <button className="primary-wide" type="button" disabled={journalState.readError} onClick={() => void shareYear()}><Icon name="share" size={18} /> {copy("Özetimi paylaş", "Share my recap")}</button>
      {active==="summary" && !journalState.readError && !!(yearTrips.length || yearJournal.length) && <Suspense fallback={null}>
        <TravelStory key={ownerId} source={{kind:'year',stats:{year,trips:yearTrips.length,days:travelDays,entries:yearJournal.length,stops:0,stamps:0}}}/>
      </Suspense>}
    </Sheet>
  </section>;
}
