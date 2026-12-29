import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AirportField } from "./AirportField";
import { CountryPicker } from "./CountryPicker";
import { DateTimeField } from "./DateTimeField";
import { Sheet } from "./Sheet";
import { COUNTRY_LIST } from "../data/countries";
import { alpha2FromAlpha3 } from "../data/countryIso";
import { cockpitEditForm, cockpitEditInput, cockpitEditTimeZone, personalOnlyLegacyFlight, rebaseCockpitEditForm } from "../lib/cockpitEdit";
import { flightTimes, normalizeFlightNumber, normalizePnr, revealRejectedTripDate } from "../lib/cockpitForm";
import { airportZoneOptions } from "../../../lib/airport-time-zones";
import { localIsoDate } from "../lib/dates";
import { useI18n } from "../lib/i18n";
import { localTimeZoneLabel } from "../lib/localeFormatting";
import type { CockpitTrip, UpdateCockpitTripInput } from "../lib/supabaseData";
import "./cockpit-trip-editor.css";

export function CockpitTripEditor({ trip, busy, error, conflict, onReload, onSave, onClose }: {
  trip: CockpitTrip; busy: boolean; error: string; conflict?: boolean;
  onReload?: (trip: CockpitTrip) => Promise<CockpitTrip | null>;
  onSave: (trip: CockpitTrip, update: UpdateCockpitTripInput) => Promise<boolean>;
  onClose: () => void;
}) {
  const { copy, countryName, locale } = useI18n();
  const [form, setForm] = useState(() => cockpitEditForm(trip));
  const [validation, setValidation] = useState<{ message: string } | null>(null);
  const [review, setReview] = useState(false);
  const [baseline, setBaseline] = useState(form);
  const [editZones, setEditZones] = useState(false);
  const pending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const reloadRef = useRef<HTMLButtonElement>(null);
  const reviewRef = useRef<HTMLParagraphElement>(null);

  // The keyboard can reduce the visible area after the browser has already
  // scrolled the field into view. Also handle rotation while a field is active.
  useLayoutEffect(() => {
    const editor = formRef.current;
    const body = editor?.closest(".sheet-body");
    if (!editor || !body || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const field = document.activeElement;
      if (!field || !editor.contains(field) || !field.matches("input, select, textarea")) return;
      const { top, bottom } = body.getBoundingClientRect();
      const rect = field.getBoundingClientRect();
      if (rect.top < top || rect.bottom > bottom) field.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, []);

  // A failed save must reveal the next action even from the bottom of a long
  // flight form. After a reload, start at the refreshed fields for review.
  useLayoutEffect(() => {
    if (busy) return;
    const target = reloadRef.current || alertRef.current || reviewRef.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    const body = target.closest(".sheet-body");
    if (body && (conflict || review)) body.scrollTop = 0;
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [validation, error, conflict, review, busy]);

  // Editing PNR or airline text changes neither the DST candidates nor the
  // hundreds of zone options. Only rebuild them for relevant field changes.
  const manualFlight = form.mode === "flight" && !trip.flightLookupManaged;
  const scheduleRequired = manualFlight && !personalOnlyLegacyFlight(baseline, form);
  const ambiguities = useMemo(() => manualFlight ? flightTimes({
    ...form, departureUtc: undefined, arrivalUtc: undefined,
  }) : null, [manualFlight, form.originAirport, form.airport, form.startDate, form.departureTime, form.arrivalDate, form.arrivalTime]);
  const setTimeZone = useCallback((key: "originAirport" | "airport", zone: string) => {
    setEditZones(true);
    setForm(current => cockpitEditTimeZone(trip, baseline, current, key, zone));
  }, [trip, baseline]);
  const missingZone = Boolean((form.originAirport && !form.originAirport.timeZone) || (form.airport && !form.airport.timeZone));
  const showZones = editZones || missingZone;
  const zoneSummary = useMemo(() => {
    if (!manualFlight || (!form.originAirport && !form.airport) || missingZone) return null;
    return (["originAirport", "airport"] as const).map(key => {
      const airport = form[key];
      return airport?.timeZone && <span key={key}><b>{airport.iata}</b> {localTimeZoneLabel(airport.timeZone, locale, airport.city)}</span>;
    });
  }, [manualFlight, missingZone, form.originAirport, form.airport, locale]);
  const zoneOptions = useMemo(() => {
    if (!manualFlight || !showZones) return null;
    const zones = airportZoneOptions();
    const options = (airport: typeof form.airport) => airport && [...new Set([airport.timeZone, ...zones])]
      .filter((zone): zone is string => Boolean(zone))
      .map(zone => <option key={zone} value={zone}>{localTimeZoneLabel(zone, locale, zone === airport.timeZone ? airport.city : undefined)}</option>);
    return { originAirport: options(form.originAirport), airport: options(form.airport) };
  }, [manualFlight, showZones, form.originAirport, form.airport, locale]);
  const zoneFields = useMemo(() => zoneOptions && (["originAirport", "airport"] as const).map(key => {
    const airport = form[key];
    if (!airport) return null;
    return <label key={key}>{key === "originAirport" ? copy("Kalkış saat dilimi", "Departure time zone", "Zona kohore e nisjes") : copy("Varış saat dilimi", "Arrival time zone", "Zona kohore e mbërritjes")}
      <select disabled={busy} value={airport.timeZone || ""} onChange={event => setTimeZone(key, event.target.value)}>
        <option value="">{copy("Saat dilimi seç", "Select time zone", "Zgjidh zonën kohore")}</option>
        {zoneOptions[key]}
      </select>
    </label>;
  }), [zoneOptions, form.originAirport, form.airport, busy, setTimeZone, copy]);
  const countries = useMemo(() => form.mode === "flight" ? [] : COUNTRY_LIST.map(country => ({
    code: country.alpha3, flagCode: alpha2FromAlpha3(country.alpha3), name: countryName(country.alpha3, country.name),
  })), [form.mode, countryName]);

  const message = validation?.message || error;
  const alert = message && <p ref={alertRef} tabIndex={-1} role="alert" className="inline-error">{message}</p>;
  return <Sheet open className={trip.flightLookupManaged ? "cockpit-edit-sheet cockpit-edit-managed" : "cockpit-edit-sheet"} title={copy("Seyahati düzenle", "Edit trip", "Ndrysho udhëtimin")} onClose={onClose} dismissible={!busy}>
    <form ref={formRef} className="cockpit-ticket-import cockpit-edit-form" onChange={() => { if (validation && !error) setValidation(null); }} onSubmit={async event => {
      event.preventDefault();
      if (pending.current || busy || conflict) return;
      if (revealRejectedTripDate(event.currentTarget)) return;
      const result = cockpitEditInput(trip, form, locale);
      setReview(false);
      setValidation(result.error ? { message: result.error } : null);
      if (!result.update) return;
      pending.current = true;
      try { if (await onSave(trip, result.update)) onClose(); } finally { pending.current = false; }
    }}>
      {conflict && onReload && <div className="info-box"><p>{copy("Bu seyahat başka bir yerde değişti. Güncel kaydı yükle; yazdıkların korunacak. Değişiklikleri inceleyip yeniden kaydetmen gerekecek.", "This trip changed elsewhere. Reload the latest record; your edits will be kept. Review the changes before saving again.", "Ky udhëtim ndryshoi diku tjetër. Ngarko regjistrimin e fundit; ndryshimet e tua do të ruhen. Kontrolloji para se të ruash përsëri.")}</p><button ref={reloadRef} type="button" className="secondary-wide" disabled={busy} onClick={async () => {
        if (pending.current || busy) return;
        pending.current = true;
        try {
          const latest = await onReload(trip);
          if (!latest) return;
          const next = cockpitEditForm(latest);
          setForm(current => rebaseCockpitEditForm(baseline, current, next));
          setBaseline(next); setValidation(null); setReview(true);
        } finally { pending.current = false; }
      }}>{copy("Güncel kaydı yükle", "Reload latest record", "Ngarko regjistrimin e fundit")}</button></div>}
      {conflict && alert}
      {review && !conflict && <p ref={reviewRef} tabIndex={-1} role="status">{copy("Güncel kayıt yüklendi. Değiştirmediğin alanlar sunucudan yenilendi; kendi değişikliklerin korundu. Aşağıdaki alanları kontrol edip kaydet.", "Latest record loaded. Untouched fields were refreshed; your own edits were kept. Review the fields below, then save.", "Regjistrimi i fundit u ngarkua. Fushat e paprekura u rifreskuan; ndryshimet e tua u ruajtën. Kontrollo fushat më poshtë, pastaj ruaj.")}</p>}
      {trip.flightLookupManaged ? <p>{copy("Uçuş bilgileri sağlayıcıdan gelir. Bitiş tarihini ve kendi rezervasyon kodunu düzenleyebilirsin.", "Flight details come from the provider. You can edit the end date and your booking code.", "Të dhënat e fluturimit vijnë nga ofruesi. Mund të ndryshosh datën e përfundimit dhe kodin e rezervimit.")}</p> : <>
        {form.mode === "flight" ? <fieldset className="cockpit-edit-airports" disabled={busy}>
          <AirportField label={copy("Kalkış havalimanı", "Departure airport", "Aeroporti i nisjes")} value={form.originAirport} onChange={originAirport => setForm(current => ({ ...current, originAirport, departureUtc: undefined }))}/>
          <AirportField label={copy("Varış havalimanı", "Arrival airport", "Aeroporti i mbërritjes")} value={form.airport} onChange={airport => setForm(current => ({ ...current, airport, destinationCountry: airport?.country || "", destinationCode: airport?.countryCode || "", destinationCity: airport?.city || "", arrivalUtc: undefined }))}/>
        </fieldset> : <>
          <CountryPicker label={copy("Ülke", "Country", "Shteti")} placeholder={copy("Ülke seç", "Choose a country", "Zgjidh shtetin")} disabled={busy} value={form.countryAlpha3} options={countries} onChange={code => {
            const country = COUNTRY_LIST.find(item => item.alpha3 === code);
            setForm(current => ({ ...current, countryAlpha3: code, destinationCountry: country ? countryName(code, country.name) : "", destinationCode: alpha2FromAlpha3(code) }));
          }}/>
          <label>{copy("Şehir", "City", "Qyteti")}<input value={form.destinationCity} maxLength={100} disabled={busy} onChange={event => setForm(current => ({ ...current, destinationCity: event.target.value }))}/></label>
        </>}
        <DateTimeField type="date" label={copy("Başlangıç", "Start date", "Data e fillimit")} value={form.startDate} max={localIsoDate(730)} required disabled={busy} onChange={startDate => setForm(current => ({ ...current, startDate, departureUtc: undefined }))}/>
        {form.mode === "flight" && <>
          <DateTimeField type="time" label={copy("Kalkış · yerel saat", "Departure · local time", "Nisja · ora lokale")} value={form.departureTime} required={scheduleRequired} disabled={busy} onChange={departureTime => setForm(current => ({ ...current, departureTime, departureUtc: undefined }))}/>
          <DateTimeField type="date" label={copy("Varış tarihi", "Arrival date", "Data e mbërritjes")} value={form.arrivalDate} max={localIsoDate(730)} required={scheduleRequired} disabled={busy} onChange={arrivalDate => setForm(current => ({ ...current, arrivalDate, arrivalUtc: undefined }))}/>
          <DateTimeField type="time" label={copy("Varış · yerel saat", "Arrival · local time", "Mbërritja · ora lokale")} value={form.arrivalTime} required={scheduleRequired} disabled={busy} onChange={arrivalTime => setForm(current => ({ ...current, arrivalTime, arrivalUtc: undefined }))}/>
          {zoneSummary && <button type="button" className="cockpit-edit-zones" disabled={busy} aria-expanded={showZones} onClick={() => setEditZones(value => !value)}>
            <strong>{copy("Saat dilimleri", "Time zones", "Zonat kohore")}</strong>
            {!showZones && zoneSummary}
          </button>}
          {zoneFields}
          {ambiguities && (["departure", "arrival"] as const).map(key => {
            const result = ambiguities[key];
            if (result.ok !== false || result.reason !== "ambiguous") return null;
            const leg = key === "departure" ? copy("Kalkış", "Departure", "Nisja") : copy("Varış", "Arrival", "Mbërritja");
            const field = key === "departure" ? "departureUtc" : "arrivalUtc";
            return <label key={key}>{leg + " · " + copy("Biletindeki UTC saati", "UTC time on your ticket", "Ora UTC në biletën tënde")}
              <select value={form[field] || ""} disabled={busy} onChange={event => setForm(current => ({ ...current, [field]: event.target.value }))}>
                <option value="">{copy("Seç", "Choose", "Zgjidh")}</option>
                {result.candidates?.map(instant => <option key={instant} value={instant}>{instant.slice(0, 10)} · {instant.slice(11, 16)} UTC</option>)}
              </select>
            </label>;
          })}
          <label>{copy("Uçuş numarası", "Flight number", "Numri i fluturimit")}<input value={form.flightNumber} maxLength={8} disabled={busy} onChange={event => setForm(current => ({ ...current, flightNumber: normalizeFlightNumber(event.target.value) }))}/></label>
          <label>{copy("Havayolu", "Airline", "Kompania ajrore")}<input value={form.airline} maxLength={80} disabled={busy} onChange={event => setForm(current => ({ ...current, airline: event.target.value }))}/></label>
        </>}
      </>}
      <DateTimeField type="date" label={copy("Seyahat bitişi", "Trip end date", "Përfundimi i udhëtimit")} value={form.endDate} min={form.startDate} max={localIsoDate(730)} required disabled={busy} onChange={endDate => setForm(current => ({ ...current, endDate }))}/>
      <label>{copy("PNR · rezervasyon kodu", "PNR · booking code", "PNR · kodi i rezervimit")}<input value={form.flightPnr} maxLength={20} disabled={busy} onChange={event => setForm(current => ({ ...current, flightPnr: normalizePnr(event.target.value) }))}/></label>
      {!conflict && alert ? alert : <p>{copy("Hazırlık listen ve eklediğin etkinlikler korunur.", "Your checklist and attached events are kept.", "Lista e përgatitjeve dhe aktivitetet e shtuara ruhen.")}</p>}
      <button type="submit" className="primary-wide" disabled={busy || conflict}>{busy ? copy("Kaydediliyor…", "Saving…", "Po ruhet…") : copy("Değişiklikleri kaydet", "Save changes", "Ruaj ndryshimet")}</button>
    </form>
  </Sheet>;
}
