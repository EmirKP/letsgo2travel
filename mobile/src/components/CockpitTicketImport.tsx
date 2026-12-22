import { useEffect, useRef, useState } from "react";
import { isNativePlatform, plugin } from "../lib/capacitor";
import { useI18n } from "../lib/i18n";
import { formatCalendarDate } from "../lib/localeFormatting";
import { EMPTY_TICKET, parseTicketItinerary, type TicketFields } from "../lib/ticketText";
import { readReservationText } from "../lib/reservationEmail";
import { normalizeFlightNumber, normalizePnr } from "../lib/cockpitForm";
import { DateTimeField } from "./DateTimeField";
import { Sheet } from "./Sheet";
import { Icon } from "./Icon";

type Props = { onConfirm: (fields: TicketFields) => Promise<void> | void; disabled?: boolean };
export function CockpitTicketImport({ onConfirm, disabled = false }: Props) {
  const { copy, locale } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false), [review, setReview] = useState(false), [busy, setBusy] = useState(false);
  const [text, setText] = useState(""), [notice, setNotice] = useState("");
  const [fields, setFields] = useState<TicketFields>({ ...EMPTY_TICKET });
  const [legs, setLegs] = useState<ReturnType<typeof parseTicketItinerary>>([]);
  const [partial, setPartial] = useState(false);
  const [uncertain, setUncertain] = useState<Array<keyof TicketFields>>([]);
  const label = (key: keyof TicketFields, title: string) => uncertain.includes(key) && !fields[key]
    ? title + " · " + copy("Kontrol et", "Check", "Kontrollo")
    : title;
  const generation = useRef(0), pending = useRef(false);
  const reader = isNativePlatform() ? plugin("TicketImport")?.pickAndRead : undefined;
  useEffect(() => () => { generation.current++; }, []);
  const reset = () => { setText(""); setFields({ ...EMPTY_TICKET }); setUncertain([]); setReview(false); setNotice(""); };
  const restart = () => { reset(); setLegs([]); setPartial(false); };
  const close = () => { generation.current++; pending.current = false; setOpen(false); restart(); setBusy(false); };
  const reviewLeg = (result: ReturnType<typeof parseTicketItinerary>[number], truncated: boolean) => {
    setUncertain(result.ambiguous);
    setFields(result.fields); setText(""); setReview(true);
    setNotice(truncated ? copy("Belgenin bir kısmı okunabildi. Alanları biletinle karşılaştır.", "Only part of the document was read. Compare these fields with your ticket.")
      : result.ambiguous.length ? copy("Net okunmayan veya çelişen alanları boş bıraktık. İşaretli bilgileri biletinden kontrol et.", "Unclear or conflicting fields are blank. Check the marked details on your ticket.", "Fushat e paqarta ose me të dhëna të ndryshme mbetën bosh. Kontrolloji në biletë.")
      : copy("Okunan bilgileri biletinle karşılaştır. Onaylamadan hiçbir alan kullanılmaz.", "Compare these details with your ticket. Nothing is used until you confirm."));
  };
  const inspect = (value: string, truncated = false, uncertainLines?: unknown, scanned = false) => {
    const options = parseTicketItinerary(value, uncertainLines, scanned);
    if (options.length === 1) return reviewLeg(options[0], truncated);
    reset();
    setPartial(truncated);
    setLegs(options);
  };
  async function readTicket(source: "photos" | "files") {
    if (!reader || pending.current) return;
    pending.current = true;
    const id = ++generation.current; setBusy(true); setNotice("");
    try {
      const result = await reader.call(plugin("TicketImport"), { source }) as { text?: unknown; cancelled?: boolean; truncated?: boolean; scanned?: boolean; uncertainLines?: unknown };
      if (id !== generation.current || result.cancelled) return;
      if (typeof result.text !== "string" || !result.text.trim()) { setNotice(copy("Belgede okunabilir metin bulunamadı. Metni yapıştırabilir veya bilgileri kendin girebilirsin.", "No readable text was found. Paste the text or enter the details yourself.")); return; }
      inspect(result.text, result.truncated || result.text.length > 24000, result.uncertainLines, source === "photos" || result.scanned === true);
    } catch { if (id === generation.current) setNotice(copy("Belge okunamadı. Metni yapıştırarak devam edebilirsin.", "The document could not be read. You can paste its text instead.")); }
    finally { if (id === generation.current) { pending.current = false; setBusy(false); } }
  }
  async function readEmail(file?: File) {
    if (!file || pending.current || disabled || !open || review) return;
    pending.current = true;
    const id = ++generation.current;
    setBusy(true); setNotice("");
    try {
      const value = await readReservationText(file, true);
      if (id === generation.current) inspect(value);
    } catch {
      if (id === generation.current) setNotice(
        locale==="ro" ? "Alege un mesaj sau fișier HTML de cel mult 1 MB sau lipește textul rezervării." :
        copy("En fazla 1 MB boyutunda e-posta veya HTML dosyası seç ya da rezervasyon metnini yapıştır.", "Choose an email or HTML file up to 1 MB or paste the booking text.", "Zgjidh një email ose skedar HTML deri në 1 MB ose ngjit tekstin e rezervimit."));
    } finally {
      if (id === generation.current) { pending.current = false; setBusy(false); }
    }
  }
  async function confirm() {
    if (pending.current || !Object.values(fields).some(Boolean)) return;
    pending.current = true;
    const id = ++generation.current; setBusy(true);
    try { await onConfirm({ ...fields }); if (id === generation.current) close(); }
    catch { if (id === generation.current) setNotice(copy("Bilgiler aktarılamadı. Tekrar dene.", "The details could not be applied. Try again.")); }
    finally { if (id === generation.current) { pending.current = false; setBusy(false); } }
  }
  return <>
    <button type="button" className="cockpit-ticket-open" disabled={disabled} onClick={() => setOpen(true)}><Icon name="passport" size={18}/>{copy("Biletimden doldur", "Fill from my ticket")}</button>
    <Sheet open={open} title={copy("Bilet bilgilerini al", "Import ticket details")} onClose={close} size="large"
      step={review ? "review" : legs.length ? "choose" : "input"}>
      <div className="cockpit-ticket-import">
        {notice && <p role="status">{notice}</p>}
        {!review && legs.length > 0 ? <>
          <strong role="status">{copy("Aktarmak istediğin uçuşu seç", "Choose the flight to import", "Zgjidh fluturimin për importim")}</strong>
          {legs.map((leg, index) => {
            const { flightNumber, originIata, destinationIata, departureDate, departureTime } = leg.fields;
            const date = formatCalendarDate(departureDate, locale);
            return <button key={index} type="button" className="secondary-wide ticket-leg-choice" disabled={busy}
              onClick={() => reviewLeg(leg, partial)}>
              <strong>{originIata} → {destinationIata}</strong>
              <span>{[flightNumber, date, departureTime].filter(Boolean).join(" · ")}</span>
            </button>;
          })}
          <button type="button" className="text-button" onClick={restart}>{copy("Başka bilet oku", "Read another ticket")}</button>
        </> : !review ? <>
          <p>{copy("Biletin cihazında okunur. Dosya ve metin sunucuya gönderilmez; belge kalıcı olarak saklanmaz.", "Your ticket is read on your device. The file and text are not sent to a server; the document is not kept permanently.", "Bileta lexohet në pajisjen tënde. Skedari dhe teksti nuk dërgohen në server; dokumenti nuk ruhet përgjithmonë.")}</p>
          {reader && <div className="form-grid two stack-narrow"><button className="primary-wide" type="button" disabled={busy} onClick={() => void readTicket("photos")}>{copy("Fotoğraf seç", "Choose photo")}</button><button className="secondary-wide" type="button" disabled={busy} onClick={() => void readTicket("files")}>{copy("PDF veya dosya seç", "Choose PDF or file")}</button></div>}{busy && <p role="status">{copy("Okunuyor…", "Reading…")}</p>}
          <input type="file" hidden ref={fileInput} accept=".eml,message/rfc822,.txt,text/plain,.htm,.html,text/html" disabled={busy}
            onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void readEmail(file); }}/>
          <button type="button" className="secondary-wide" disabled={busy} onClick={() => fileInput.current?.click()}>
            {locale==="ro" ? "Alege e-mailul rezervării" : copy("Rezervasyon e-postası seç", "Choose booking email", "Zgjidh emailin e rezervimit")} · .eml / .txt / .html
          </button>
          <label>{copy("Bilet / e-posta metni", "Ticket / email text")}<textarea value={text} maxLength={24000} rows={8} disabled={busy} onChange={event => setText(event.target.value)} placeholder={copy("Biletinden kopyaladığın metni yapıştır", "Paste text copied from your ticket")}/></label>
          <button className="secondary-wide" type="button" disabled={busy || !text.trim()} onClick={() => inspect(text)}>{copy("Bilgileri incele", "Review details")}</button>
        </> : <>
          <div className="form-grid two stack-narrow">
            <label>{label("flightNumber", copy("Uçuş numarası", "Flight number"))}<input value={fields.flightNumber} maxLength={8} onChange={e => setFields({ ...fields, flightNumber: normalizeFlightNumber(e.target.value) })}/></label>
            <DateTimeField type="date" label={label("departureDate", copy("Kalkış tarihi", "Departure date"))} value={fields.departureDate} onChange={departureDate => setFields({ ...fields, departureDate })}/>
            <label>{label("originIata", copy("Kalkış kodu · biletteki 3 harf", "Departure code · 3 letters on ticket"))}<input value={fields.originIata} maxLength={3} onChange={e => setFields({ ...fields, originIata: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })}/></label>
            <label>{label("destinationIata", copy("Varış kodu · biletteki 3 harf", "Arrival code · 3 letters on ticket"))}<input value={fields.destinationIata} maxLength={3} onChange={e => setFields({ ...fields, destinationIata: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })}/></label>
            <DateTimeField type="time" label={label("departureTime", copy("Kalkış · yerel saat", "Departure · local time"))} value={fields.departureTime} onChange={departureTime => setFields({ ...fields, departureTime })}/>
            <DateTimeField type="date" label={label("arrivalDate", copy("Varış tarihi", "Arrival date"))} value={fields.arrivalDate} onChange={arrivalDate => setFields({ ...fields, arrivalDate })}/>
            <DateTimeField type="time" label={label("arrivalTime", copy("Varış · yerel saat", "Arrival · local time"))} value={fields.arrivalTime} onChange={arrivalTime => setFields({ ...fields, arrivalTime })}/>
            <label>{label("flightPnr", "PNR")}<input value={fields.flightPnr} maxLength={20} onChange={e => setFields({ ...fields, flightPnr: normalizePnr(e.target.value) })}/></label>
          </div>
          <p>{copy("Yalnız doğruladığın alanlar aktarılır. Eksikleri sonraki adımda tamamlayabilirsin.", "Only the fields you confirm are applied. Complete anything missing in the next step.")}</p>
          <button className="primary-wide" type="button" disabled={busy || !Object.values(fields).some(Boolean)} onClick={() => void confirm()}>{busy ? copy("Aktarılıyor…", "Applying…") : copy("Bu bilgileri onayla ve kullan", "Confirm and use these details")}</button>
          {legs.length > 0 && <button type="button" className="secondary-wide" disabled={busy} onClick={reset}>{copy("Başka uçuş seç", "Choose another flight", "Zgjidh një fluturim tjetër")}</button>}
          <button type="button" className="text-button" disabled={busy} onClick={restart}>{copy("Başka bilet oku", "Read another ticket")}</button>
        </>}
      </div>
    </Sheet>
  </>;
}
