import { useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { lookupResultDeadline, parseFlightSelection, type FlightSelection } from "../lib/flightSelection";
import { config } from "../lib/config";
import { useI18n } from "../lib/i18n";
import { localIsoDate, validPickerValue } from "../lib/dates";
import { normalizeFlightNumber } from "../lib/cockpitForm";
import { DateTimeField } from "./DateTimeField";
import { formatCalendarDate } from "../lib/localeFormatting";
import { Icon } from "./Icon";
import { TravelToolArtwork } from "./TravelToolArtwork";
import { CockpitFlightDetails } from "./CockpitFlightDetails";
import "./cockpit-flight-lookup.css";
import "./feature-entry-artwork.css";

type Props = { accessToken: string; flightNumber: string; date: string;
  onQueryChange: (number: string, date: string) => void; onSelect: (flight: FlightSelection, mode: "trial" | "commercial") => void; onManual: () => void;
  manual?: boolean; compact?: boolean; onExpand?: () => void };

function revealFlightControl(control: HTMLElement, block: ScrollLogicalPosition = "nearest") {
  control.focus({ preventScroll: true });
  const anchor = control.closest(".cockpit-query-summary") ?? control;
  anchor.scrollIntoView({ block, behavior: "instant" });
}

// Only the provider's accepted search window is UTC-based. The selected
// calendar date always stays the departure airport's date, without conversion.
function searchDateLimit(days: number) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

export function CockpitFlightLookup({ accessToken, flightNumber, date, onQueryChange, onSelect, onManual, manual = false, compact = false, onExpand }: Props) {
  const { copy, locale } = useI18n();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(0);
  const [mode, setMode] = useState<"trial" | "commercial">("trial");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ id: number; flights: FlightSelection[] } | null>(null);
  const flights = results?.flights ?? [];
  const [message, setMessage] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  // A date may already be present when someone starts typing in manual mode.
  // Keep the editor mounted when the first character completes the query.
  const [editingManual, setEditingManual] = useState(false);
  const [invalidDate, setInvalidDate] = useState(false);
  const summary = compact && !(manual && editingManual);
  const numberInput = useRef<HTMLInputElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const expiredMessage = copy("Uçuş bilgisinin süresi doldu. Yeniden ara.", "Flight details have expired. Search again.");
  const invalidMessage = copy("Uçuş numarasını (ör. TK1979) ve kalkış tarihini kontrol et.", "Check the flight number (e.g. TK1979) and departure date.");
  const failedMessage = copy("Bağlantı kurulamadı veya arama zaman aşımına uğradı. Tekrar dene ya da elle devam et.", "The connection failed or the search timed out. Retry or continue manually.");
  const endpoint = `${config.apiBaseUrl}/api/cockpit/flight-lookup`;
  const pastDepartureMessage = copy(
    "Planlanan kalkış saati geçti ve devam eden uçuş bilgisi doğrulanamadı. Biletindeki bilgilerle elle devam edebilirsin.",
    "The scheduled departure time has passed and ongoing flight details could not be verified. You can continue manually with your ticket.",
  );

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    if (!accessToken) { setAvailable(false); return; }
    const timer = setTimeout(() => {
      active = false;
      controller.abort();
      setAvailable(false);
    }, 6000);
    setAvailable(null);
    void fetch(endpoint, { headers: { Authorization: `Bearer ${accessToken}`, "X-Flight-Lookup-Version": "3" }, signal: controller.signal, cache: "no-store" })
      .then(async response => response.ok ? response.json() : null)
      .then(value => { if (active) { setAvailable(value?.protocol === 3 && value.available === true && ["trial", "commercial"].includes(value.mode)); setMode(value?.mode === "commercial" ? "commercial" : "trial"); } })
      .catch(() => { if (active) setAvailable(false); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [endpoint, checking, accessToken]);

  useLayoutEffect(() => {
    generation.current++;
    pending.current?.abort();
    pending.current = null;
    setBusy(false); setResults(null); setMessage("");
    return () => { generation.current++; pending.current?.abort(); pending.current = null; };
  }, [flightNumber, date, accessToken, locale, manual, compact, invalidDate]);

  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    const target = summary ? changeButton.current : numberInput.current;
    if (target) revealFlightControl(target, summary ? "start" : "center");
  }, [summary, manual]);

  useLayoutEffect(() => {
    // A delayed reply must not pull someone back from a different control.
    const button = searchButton.current;
    if (!button || busy || document.activeElement !== button) return;
    const target = feedback.current?.querySelector<HTMLElement>(".flight-lookup-result, .flight-lookup-message");
    if (!target) return;
    const rect = button.getBoundingClientRect();
    if (!button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) return;
    // Tall result cards cannot fit between the two fixed navigation bars in landscape.
    const style = window.getComputedStyle(target);
    const room = window.innerHeight - parseFloat(style.scrollMarginTop) - parseFloat(style.scrollMarginBottom);
    revealFlightControl(target, target.offsetHeight > room ? "start" : "nearest");
  }, [busy, flights.length, message]);

  function updateQuery(number: string, departure: string) {
    if (manual) setEditingManual(true);
    onQueryChange(number, departure);
  }

  function checkDateDraft(event: SyntheticEvent<HTMLDivElement>) {
    // The picker deliberately keeps an invalid intermediate date in the DOM
    // and only commits valid dates. Do not offer results for the old day.
    const field = event.target;
    if (field instanceof HTMLInputElement && field.getAttribute("type") === "date") {
      setInvalidDate(field.validity.badInput || !validPickerValue(field.value, "date", field.min, field.max));
    }
  }

  function expand() {
    moveFocus.current = true;
    setEditingManual(false);
    onExpand?.();
  }

  function enterManually() {
    generation.current++;
    pending.current?.abort(); pending.current = null;
    setBusy(false); setResults(null); setMessage(""); setInvalidDate(false);
    moveFocus.current = true;
    onManual();
  }

  async function search() {
    if (busy || pending.current || !available || !accessToken || invalidDate) return;
    if (!flightNumber || !date) { setMessage(copy("Uçuş numarasını ve kalkış tarihini gir.", "Enter the flight number and departure date.")); return; }
    if (searchButton.current) revealFlightControl(searchButton.current);
    // Match the lookup API before spending a search. Manual tickets accept
    // other identifiers and do not go through this provider-only check.
    const day = Date.parse(date + "T00:00:00Z");
    if (!/^(?:[A-Z][A-Z0-9]|[0-9][A-Z]|[A-Z]{3})[0-9]{1,4}[A-Z]?$/.test(flightNumber)
      || !Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) {
      setMessage(invalidMessage);
      return;
    }
    const id = ++generation.current;
    const controller = new AbortController(); pending.current = controller;
    // Some transports resolve after abort, even during response.json().
    // Invalidate that request and release the retry action immediately.
    const timer = setTimeout(() => {
      if (id !== generation.current) return;
      generation.current++;
      pending.current = null;
      controller.abort();
      setBusy(false); setMessage(failedMessage);
    }, 22000);
    controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    setBusy(true); setResults(null); setMessage("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}`, "X-Flight-Lookup-Version": "3" },
        body: JSON.stringify({ flightNumber, date }), signal: controller.signal, cache: "no-store" });
      if (id !== generation.current) return;
      if (!response.ok) {
        setMessage(response.status === 429 ? copy("Arama sınırına ulaşıldı. Biletindeki bilgilerle devam edebilirsin.", "Search limit reached. You can continue with the details on your ticket.")
          : response.status === 400 ? invalidMessage
          : response.status === 401 ? copy("Oturumunu yenileyip tekrar dene.", "Sign in again and retry.")
          : copy("Uçuş bilgisi şu anda alınamıyor. Elle devam edebilirsin.", "Flight information is unavailable right now. You can continue manually."));
        return;
      }
      const body = await response.json();
      if (id !== generation.current) return;
      if (body.protocol !== 3 || !Array.isArray(body.flights) || body.flights.length > 12) throw new Error("invalid-response");
      const parsed: FlightSelection[] = [];
      for (const row of body.flights) {
        const flight = parseFlightSelection(row, flightNumber, date);
        if (!flight || mode === "trial" && flight.maySave || parsed.some(other => other.id === flight.id)) throw new Error("invalid-response");
        parsed.push(flight);
      }
      const received = Date.now();
      setClock(received);
      if (!parsed.length) {
        const messages: Record<string, string> = {
          "past-departure": pastDepartureMessage,
          incomplete: copy("Bu uçuşu otomatik doldurmak için yeterli bilgi alınamadı. Biletindeki bilgilerle elle devam edebilirsin.", "There is not enough information to fill this flight automatically. You can enter the details from your ticket manually."),
          "not-found": copy("Bu uçuş numarası ve tarihte kayıt bulunamadı. Numara ve kalkış tarihini kontrol et.", "No flight was found for this number and date. Check the flight number and departure date."),
          "status-unavailable": copy("Bu uçuş için otomatik eklemeye uygun bilgi bulunamadı. Biletindeki bilgileri kontrol ederek elle devam et.", "This flight cannot be added automatically with the available information. Check your ticket and continue manually."),
        };
        setMessage(typeof body.reason === "string" && Object.hasOwn(messages, body.reason) ? messages[body.reason] : messages.incomplete);
      } else {
        const current = parsed.filter(flight => lookupResultDeadline(flight, received) > received);
        if (current.length) setResults({ id, flights: current });
        else setMessage(expiredMessage);
      }
    } catch {
      if (id === generation.current) setMessage(failedMessage);
    } finally { clearTimeout(timer); if (pending.current === controller) pending.current = null; if (id === generation.current) setBusy(false); }
  }

  useEffect(() => {
    if (!results) return;
    const expire = () => {
      if (generation.current !== results.id) return;
      const now = Date.now();
      setClock(now);
      const current = results.flights.filter(flight => lookupResultDeadline(flight, now) > now);
      if (current.length === results.flights.length) return;
      if (current.length) setResults({ id: results.id, flights: current });
      else { setResults(null); setMessage(expiredMessage); }
    };
    const next = Math.min(...results.flights.flatMap(flight => [lookupResultDeadline(flight, clock), Date.parse(flight.progress?.freshUntil || "")]).filter(value => Number.isFinite(value) && value > clock));
    const timer = Number.isFinite(next) ? setTimeout(expire, Math.max(0, Math.min(next - Date.now(), 2147483647))) : undefined;
    document.addEventListener("visibilitychange", expire);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", expire); };
  }, [results, clock, expiredMessage]);

  if (summary) return <div className="cockpit-query-summary"><span><small>{copy("Uçuş", "Flight")}</small><strong>{flightNumber || copy("Bilet bilgileri", "Ticket details")}</strong><small>{formatCalendarDate(date, locale)}</small></span><button ref={changeButton} type="button" onClick={expand}>{copy("Uçuşu değiştir", "Change flight")}</button></div>;

  const ready = available === true && !invalidDate && Boolean(flightNumber && date);
  const waiting = available === null || busy;
  const actionLabel = copy("Uçuş bilgilerini getir", "Find flight details");
  const retryLabel = copy("Tekrar kontrol et", "Check again");
  const busyLabel = copy("Uçuş aranıyor…", "Finding flight…");
  const checkingLabel = copy("Uçuş arama kontrol ediliyor…", "Checking flight search…");
  return <section className="cockpit-flight-lookup" aria-label={copy("Uçuşunu bul", "Find your flight")}>
    {!manual && <header><span className="flight-lookup-icon cockpit-feature-artwork"><TravelToolArtwork kind="flight" size={56}/></span><div><h3>{copy("Uçuşunu bul", "Find your flight")}</h3><p>{copy("Yaklaşan veya devam eden uçuşunla başla.", "Start with an upcoming or ongoing flight.")}</p></div></header>}
    <div className="form-grid two stack-narrow" onInputCapture={checkDateDraft} onChangeCapture={checkDateDraft} onBlurCapture={checkDateDraft}>
      <label>{copy("Uçuş numarası", "Flight number")}<input ref={numberInput} value={flightNumber} maxLength={16} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="TK1979" enterKeyHint={ready && !manual ? "search" : "next"}
        onChange={event => updateQuery(normalizeFlightNumber(event.target.value), date)}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (event.repeat) return;
          if (ready && !manual) void search();
          else if (flightNumber && date && !invalidDate && !manual && searchButton.current) revealFlightControl(searchButton.current);
          else if (flightNumber) {
            const picker = event.currentTarget.closest(".form-grid")?.querySelector<HTMLInputElement>('input[type="date"]');
            if (picker) revealFlightControl(picker, "center");
          }
        }}/></label>
      <DateTimeField type="date" required label={copy("Kalkış tarihi", "Departure date")} value={date}
        min={manual ? localIsoDate(-1) : searchDateLimit(-1)} max={manual ? localIsoDate(730) : searchDateLimit(730)}
        onChange={value => updateQuery(flightNumber, value)}/>
    </div>
    <p className="form-hint">{copy("Uçuş numarası PNR'dan farklıdır. Kalkış havalimanının yerel tarihini kullan.", "The flight number differs from the PNR. Use the departure airport's local date.")}</p>
    {manual ? <button className="flight-manual-button" type="button" onClick={expand}>{copy("Uçuşu değiştir", "Change flight")}</button> : <>
      <button type="button" className="primary-wide" ref={searchButton}
        aria-busy={waiting} aria-disabled={waiting || (available === true && !ready)}
        onClick={() => {
          if (waiting) return;
          if (available === false) { setAvailable(null); setChecking(value => value + 1); }
          else if (ready) void search();
        }}>
        <span className="flight-action-label" aria-live="polite" data-action={actionLabel} data-checking={checkingLabel}>
          <span>
            {waiting ? <span className="button-loader"/> : <Icon name="search" size={18}/>}
            {busy ? busyLabel : available === null ? checkingLabel : available ? actionLabel : retryLabel}
          </span>
        </span>
      </button>
      <button className="flight-manual-button" type="button" onClick={enterManually}>{copy("Bilgileri kendim gireceğim", "I'll enter the details myself")}</button>
      {available === false && <p className="flight-lookup-availability" role="status">{copy("Otomatik uçuş bilgisi henüz kullanıma açık değil. Biletindeki bilgilerle devam edebilirsin.", "Automatic flight details are not available yet. You can continue with the details on your ticket.")}</p>}
      {available && mode === "trial" && <p className="form-hint">{copy("Uçuş arama denemesi: sonuçları inceleyebilirsin; bu denemede seyahat kaydı oluşturulmaz.", "Flight lookup trial: view results without creating a saved trip.", "Provë kërkimi fluturimi: shiko rezultatet pa krijuar udhëtim të ruajtur.")}</p>}
      {(message || flights.length > 0) && <div ref={feedback} className="flight-lookup-feedback">
        {message && <p className="flight-lookup-message" role="status" tabIndex={-1}>{message}</p>}
        {flights.length > 0 && <div className="flight-lookup-results"><p>{copy("Biletindeki rotayı seç. Saatler havalimanlarının yerel saatidir.", "Choose the route on your ticket. Times are local to each airport.")}</p>{flights.map(flight => <button className="flight-lookup-result" type="button" key={flight.id} onClick={() => {
          if (results?.id !== generation.current) return;
          generation.current++;
          setResults(null);
          const now = Date.now();
          if (!flight.progress && Date.parse(flight.departureAt) <= now) { setMessage(pastDepartureMessage); return; }
          if (lookupResultDeadline(flight, now) <= now) { setMessage(expiredMessage); return; }
          moveFocus.current = true;
          onSelect(flight, mode); setMessage("");
        }}>
          <span><strong>{flight.origin.iata} <span aria-hidden="true">→</span> {flight.destination.iata}</strong><b>{flight.flightNumber}</b></span>
          <CockpitFlightDetails flight={flight} now={clock} compact/>
          <small>{flight.airline} · {copy("Ayrıntıları göster", "View details")}</small>
        </button>)}</div>}
        {flights.length > 0 && <a href="https://aerodatabox.com/" target="_blank" rel="noopener">{copy("Uçuş verisi: AeroDataBox", "Flight data: AeroDataBox")}</a>}
      </div>}
    </>}
  </section>;
}
