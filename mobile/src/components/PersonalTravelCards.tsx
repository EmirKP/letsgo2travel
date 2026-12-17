import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Icon } from "./Icon";
import { TravelToolArtwork } from "./TravelToolArtwork";
import { useI18n } from "../lib/i18n";
import { formatAppDate } from "../lib/localeFormatting";
import { MAX_PERSONAL_CARDS, PERSONAL_TRAVEL_CARDS_EVENT, readPersonalTravelCards, removePersonalTravelCard, restorePersonalTravelCard, savePersonalTravelCard, type PersonalCardDraft, type PersonalTravelCard } from "../lib/personalTravelCards";
import "./personal-travel-cards.css";

export type PersonalTravelCardTrip = { id: string; title: string; startDate?: string };
type PersonalTravelCardsProps = { ownerId?: string | null; tripId?: string; trips?: readonly PersonalTravelCardTrip[] };

export function PersonalTravelCards({ ownerId, tripId, trips = [] }: PersonalTravelCardsProps) {
  // Changing account also discards form/undo state before another account renders.
  return <PersonalCardsEditor key={`${ownerId || "guest"}:${tripId || "all"}`} ownerId={ownerId} tripId={tripId} trips={trips}/>;
}

type CardFocus = { selector: string; top?: number };

// A WebView can resize its visual viewport without resizing the document.
// Only move a field if the keyboard or a fixed toolbar actually covers it.
function revealCardField(container: HTMLElement) {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || !container.contains(field) || !field.matches("input, textarea, select")) return;
  const shell = container.closest(".app-shell");
  const viewport = window.visualViewport;
  const offset = viewport?.offsetTop || 0;
  const top = Math.max(offset, shell?.querySelector(".shared-topbar")?.getBoundingClientRect().bottom || 0) + 4;
  const bottom = Math.min(offset + (viewport?.height || window.innerHeight), shell?.querySelector(".bottom-nav")?.getBoundingClientRect().top ?? Infinity) - 4;
  const rect = field.getBoundingClientRect();
  const delta = rect.top < top ? rect.top - top : Math.max(0, rect.bottom - bottom);
  if (delta) window.scrollBy({ top: delta, behavior: "instant" });
}

function PersonalCardsEditor({ ownerId, tripId, trips = [] }: PersonalTravelCardsProps) {
  const { copy, dateLocale } = useI18n();
  const [stored, setStored] = useState(() => readPersonalTravelCards(ownerId));
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<PersonalCardDraft>({ title: "", hotelName: "", address: "", reservationNote: "", tripId: tripId || null });
  const [removed, setRemoved] = useState<PersonalTravelCard | null>(null);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState<{ text: string } | null>(null);
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<CardFocus | null>(null);
  const pendingFocus = useRef<CardFocus | null>(null);
  const fail = (text: string) => {
    pendingFocus.current = { selector: "p.ptc-error" };
    setFailure({ text });
  };
  // The list and form replace each other. Restore the invoker's position on
  // Cancel instead of leaving the reader several cards farther down the page.
  useLayoutEffect(() => {
    const request = pendingFocus.current;
    pendingFocus.current = null;
    if (!request || !panel.current) return;
    const target = panel.current.querySelector<HTMLElement>(request.selector) ?? panel.current.querySelector<HTMLElement>(".ptc-add");
    if (!target) return;
    target.focus({ preventScroll: true });
    if (request.top != null) {
      window.scrollBy({ top: target.getBoundingClientRect().top - request.top, behavior: "instant" });
    }
    target.scrollIntoView({ block: request.top != null ? "nearest" : "start", behavior: "instant" });
  }, [editing, removed, failure, message]);

  useEffect(() => {
    const root = panel.current;
    if (!editing || !root) return;
    let frame = 0;
    const resize = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        revealCardField(root);
      });
    };
    window.addEventListener("resize", resize);
    window.visualViewport?.addEventListener("resize", resize);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.visualViewport?.removeEventListener("resize", resize);
    };
  }, [editing]);
  const formId = useId();
  const reload = useCallback(() => {
    const next = readPersonalTravelCards(ownerId);
    setStored(previous => next.error ? { ...previous, error: next.error } : next);
  }, [ownerId]);
  useEffect(() => {
    window.addEventListener(PERSONAL_TRAVEL_CARDS_EVENT, reload);
    window.addEventListener("storage", reload);
    return () => { window.removeEventListener(PERSONAL_TRAVEL_CARDS_EVENT, reload); window.removeEventListener("storage", reload); };
  }, [reload]);
  const items = tripId ? stored.items.filter(item => item.tripId === tripId) : stored.items;
  const currentTripTitle = copy("Bu seyahat", "This trip", "Ky udhëtim");
  const tripOptions = useMemo(() => tripId && !trips.some(trip => trip.id === tripId)
    ? [{ id: tripId, title: currentTripTitle }, ...trips]
    : trips, [tripId, trips, currentTripTitle]);
  const tripLabel = useCallback((trip: PersonalTravelCardTrip) => {
    const date = trip.startDate && /^\d{4}-\d{2}-\d{2}$/.test(trip.startDate) ? new Date(`${trip.startDate}T12:00:00`) : null;
    return date && Number.isFinite(date.getTime())
      ? `${trip.title} · ${formatAppDate(date, dateLocale, { day: "numeric", month: "short", year: "numeric" })}`
      : trip.title;
  }, [dateLocale]);
  const options = useMemo(() => editing
    ? tripOptions.map(trip => <option key={trip.id} value={trip.id}>{tripLabel(trip)}</option>)
    : null, [tripOptions, tripLabel, editing]);
  const start = (button?: HTMLButtonElement, card?: PersonalTravelCard) => {
    opener.current = {
      selector: card ? `[data-card-id="${card.id}"] header button` : ".ptc-add",
      top: button?.getBoundingClientRect().top,
    };
    pendingFocus.current = { selector: ".ptc-form input" };
    setEditing(card?.id || "new");
    setDraft(card ? { title: card.title, hotelName: card.hotelName, address: card.address, reservationNote: card.reservationNote, tripId: card.tripId } : { title: "", hotelName: "", address: "", reservationNote: "", tripId: tripId || null });
    setFailure(null); setMessage("");
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const result = savePersonalTravelCard(ownerId, draft, editing === "new" ? undefined : editing || undefined);
    if (result.error) {
      fail(result.error === "limit" ? copy(`En fazla ${MAX_PERSONAL_CARDS} kart saklayabilirsin.`, `You can keep up to ${MAX_PERSONAL_CARDS} cards.`, `Mund të ruash deri në ${MAX_PERSONAL_CARDS} karta.`) : result.error === "invalid" ? copy("Bir başlık ve en az bir otel, adres veya not yaz.", "Add a title and at least one hotel, address or note.") : copy("Kart kaydedilemedi. Cihaz depolamasını kontrol et; yazdıkların formda duruyor.", "Could not save. Check device storage; your text is still in the form."));
      return;
    }
    pendingFocus.current = { selector: ".ptc-message" };
    setStored(result); setEditing(null); setFailure(null); setMessage(tripId && draft.tripId !== tripId
      ? copy("Kart bu seyahatten ayrıldı. Planlarındaki kişisel kartlarından açabilirsin.", "Card removed from this trip. You can open it in your personal cards under Plans.", "Karta u shkëput nga ky udhëtim. Mund ta hapësh te kartat personale në Planet.")
      : copy("Kart bu cihaza kaydedildi. İnternetsiz de açabilirsin.", "Card saved on this device. You can open it offline.", "Karta u ruajt në këtë pajisje. Mund ta hapësh edhe pa internet."));
  };
  const remove = (card: PersonalTravelCard) => {
    const result = removePersonalTravelCard(ownerId, card.id);
    if (result.error) { fail(copy("Kart kaldırılamadı; depolamayı kontrol et.", "Could not remove the card. Check device storage.")); return; }
    pendingFocus.current = { selector: ".ptc-undo button" };
    setStored(result); setRemoved(card); setMessage(""); setFailure(null);
  };
  const undo = () => {
    if (!removed) return;
    const result = restorePersonalTravelCard(ownerId, removed);
    if (result.error) { fail(copy("Kart geri alınamadı. Depolamayı kontrol edip yeniden dene.", "Could not restore the card. Check storage and retry.")); return; }
    pendingFocus.current = { selector: ".ptc-message" };
    setStored(result); setRemoved(null); setMessage(copy("Kart geri geldi.", "Card restored.")); setFailure(null);
  };
  return <section ref={panel} className="personal-travel-cards" aria-labelledby={`${formId}-title`}>
    <header><span className="ptc-artwork"><TravelToolArtwork kind="offline" size={64}/></span><div><small>{copy("İNTERNET GEREKTİRMEZ", "NO INTERNET NEEDED")}</small><h2 id={`${formId}-title`}>{copy("Kişisel seyahat kartın", "Your personal travel card")}</h2></div></header>
    <p className="ptc-intro">{copy("Otelini, adresini ve rezervasyon notunu kendin ekle. İhtiyacın olduğunda tek yerde bul.", "Add your hotel, address and reservation note. Keep them together for when you need them.")}</p>
    <p className="ptc-storage"><Icon name="lock" size={15}/>{ownerId ? copy("Yalnız bu cihazda, bu hesabın bölümünde saklanır. Başka cihazlara eşitlenmez.", "Stored only on this device, under this account. It does not sync to other devices.") : copy("Bu cihazın misafir bölümünde saklanır. Cihazı kullanan diğer misafirler görebilir.", "Saved in this device's guest area. Other guests using this device can see it.")}</p>
    {stored.error && <div className="ptc-error" role="alert"><p>{copy("Mevcut kartlar okunamadı. Kayıtların üzerine yazılmadı; cihaz depolamasını kontrol et.", "Existing cards could not be read. Nothing was overwritten; check device storage.")}</p><button type="button" className="secondary-wide" onClick={reload}>{copy("Yeniden oku", "Read again", "Lexo përsëri")}</button></div>}
    {failure && <p className="ptc-error" role="alert" tabIndex={-1}>{failure.text}</p>}
    {message && <p className="ptc-message" role="status" tabIndex={-1}>{message}</p>}
    {removed && <div className="ptc-undo" role="status"><span>{copy("Kart kaldırıldı.", "Card removed.")}</span><button type="button" onClick={undo}>{copy("Geri al", "Undo")}</button><button type="button" onClick={() => { pendingFocus.current = { selector: editing ? ".ptc-form input" : ".ptc-card header button" }; setRemoved(null); }} aria-label={copy("Geri almayı kapat", "Dismiss undo")}><Icon name="close" size={17}/></button></div>}
    {editing ? <form className="ptc-form" onSubmit={save}>
      <label htmlFor={`${formId}-name`}>{copy("Kartın adı", "Card title")}<input id={`${formId}-name`} required maxLength={80} value={draft.title} placeholder={copy("Roma hafta sonu", "Rome weekend")} onChange={event => setDraft(value => ({ ...value, title: event.target.value }))}/></label>
      <label htmlFor={`${formId}-trip`}>{copy("Bağlı seyahat", "Linked trip", "Udhëtimi i lidhur")}<select id={`${formId}-trip`} value={draft.tripId || ""} aria-describedby={`${formId}-trip-help`} onChange={event => setDraft(value => ({ ...value, tripId: event.target.value || null }))}>
        <option value="">{copy("Bir seyahate bağlı değil", "Not linked to a trip", "Nuk është lidhur me një udhëtim")}</option>
        {draft.tripId && !tripOptions.some(trip => trip.id === draft.tripId) && <option value={draft.tripId}>{copy("Kayıtlı seyahat (şu anda listede yok)", "Saved trip (currently unavailable)", "Udhëtim i ruajtur (aktualisht i padisponueshëm)")}</option>}
        {options}
      </select><small id={`${formId}-trip-help`} className="ptc-trip-help">{copy("Seçtiğin seyahatin içinde de görünür. Bağlantıyı kaldırmak kartını silmez.", "It also appears inside the selected trip. Unlinking does not delete your card.", "Shfaqet edhe brenda udhëtimit të zgjedhur. Shkëputja nuk e fshin kartën.")}</small></label>
      <label htmlFor={`${formId}-hotel`}>{copy("Otel / konaklama", "Hotel / accommodation")}<input id={`${formId}-hotel`} maxLength={120} value={draft.hotelName} onChange={event => setDraft(value => ({ ...value, hotelName: event.target.value }))}/></label>
      <label htmlFor={`${formId}-address`}>{copy("Adres", "Address")}<textarea id={`${formId}-address`} rows={2} maxLength={400} value={draft.address} onChange={event => setDraft(value => ({ ...value, address: event.target.value }))}/></label>
      <label htmlFor={`${formId}-note`}>{copy("Rezervasyon ve diğer notlar", "Reservation and other notes")}<textarea id={`${formId}-note`} rows={3} maxLength={1000} value={draft.reservationNote} placeholder={copy("Giriş saati, rezervasyon numarası, buluşma noktası…", "Check-in time, booking reference, meeting point…")} onChange={event => setDraft(value => ({ ...value, reservationNote: event.target.value }))}/></label>
      <div className="ptc-form-actions"><button type="submit" disabled={Boolean(stored.error)}>{copy("Cihaza kaydet", "Save on this device")}</button><button type="button" onClick={() => { pendingFocus.current = opener.current; setEditing(null); setFailure(null); }}>{copy("Vazgeç", "Cancel")}</button></div>
    </form> : <>
      {items.map(card => {
        const linkedTrip = tripOptions.find(trip => trip.id === card.tripId);
        return <article className="ptc-card" data-card-id={card.id} key={card.id}><header><h3>{card.title}</h3><button type="button" onClick={event => start(event?.currentTarget, card)} aria-label={copy(`${card.title} kartını düzenle`, `Edit ${card.title}`, `Ndrysho ${card.title}`)}>{copy("Düzenle", "Edit")}</button></header><p className="ptc-trip"><Icon name="calendar" size={15}/><span>{linkedTrip ? tripLabel(linkedTrip) : card.tripId ? copy("Bağlı seyahat şu anda listede yok", "Linked trip is currently unavailable", "Udhëtimi i lidhur është aktualisht i padisponueshëm") : copy("Bir seyahate bağlı değil", "Not linked to a trip", "Nuk është lidhur me një udhëtim")}</span></p><small className="ptc-updated">{copy("Son güncelleme:", "Last updated:", "Përditësimi i fundit:")} <time dateTime={card.updatedAt}>{formatAppDate(new Date(card.updatedAt), dateLocale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></small>{card.hotelName && <div><small>{copy("KONAKLAMA", "STAY")}</small><p>{card.hotelName}</p></div>}{card.address && <div><small>{copy("ADRES", "ADDRESS")}</small><p>{card.address}</p></div>}{card.reservationNote && <div><small>{copy("NOTUN", "YOUR NOTE")}</small><p>{card.reservationNote}</p></div>}<button type="button" className="ptc-remove" onClick={() => remove(card)} aria-label={copy(`${card.title} kartını kaldır`, `Remove ${card.title}`, `Hiq ${card.title}`)}><Icon name="trash" size={16}/>{copy("Kartı kaldır", "Remove card")}</button></article>;
      })}
      <button type="button" className="ptc-add" disabled={Boolean(stored.error) || stored.items.length >= MAX_PERSONAL_CARDS} onClick={event => start(event?.currentTarget)}><Icon name="plus" size={19}/>{items.length ? copy("Yeni kart ekle", "Add another card") : copy("Kişisel kartımı oluştur", "Create my personal card")}</button>
    </>}
  </section>;
}
