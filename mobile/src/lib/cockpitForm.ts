// Kokpit formu saf yardımcıları (birim testlenebilir; ekran dosyasından ayrı).
import type { AirportOption } from "./airports";
import { isCalendarDate, isPastLocalDate, localIsoDate } from "./dates";
import { airportTimeZone } from "../../../lib/airport-time-zones";
import { wallTimeToUtc } from "../../../lib/zoned-time";
import { translateCopy, type AppLocale } from './locale';

export type TripFormState = {
  mode: "flight" | "other";
  /** Uçuşlu seyahatte KALKIŞ havalimanı (listeden seçilir). */
  originAirport: AirportOption | null;
  /** Uçuşlu seyahatte VARIŞ havalimanı (listeden seçilir). */
  airport: AirportOption | null;
  countryAlpha3: string;
  destinationCountry: string;
  destinationCode: string;
  destinationCity: string;
  startDate: string;
  endDate: string;
  departureTime: string;
  arrivalDate: string;
  arrivalTime: string;
  departureUtc?: string;
  arrivalUtc?: string;
  airline: string;
  flightNumber: string;
  flightPnr: string;
};

// A wheel picker can revert the DOM value on blur but leave its rejected
// draft visible as an error. Do not silently save the previous accepted day.
export function revealRejectedTripDate(form: HTMLFormElement) {
  const rejected = form?.querySelector<HTMLInputElement>('.date-time-field input[aria-invalid="true"]:enabled');
  if (!rejected) return false;
  rejected.focus({ preventScroll: true });
  (rejected.closest?.(".date-time-field") ?? rejected).scrollIntoView({ block: "center", inline: "nearest" });
  return true;
}

/** PNR'ı büyük harfe çevirir, boşlukları ve geçersiz karakterleri temizler. */
export function normalizePnr(value: string) {
  return value.toLocaleUpperCase("en-US").replace(/\s+/g, "").replace(/[^A-Z0-9-]/g, "").slice(0, 20);
}

/** Uçuş numarasını normalize eder: büyük harf, yalnız harf/rakam (örn. TK1979). */
export function normalizeFlightNumber(value: string) {
  return value.toLocaleUpperCase("en-US").replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

export function tripFormError(form: TripFormState, now: Date = new Date(), locale: AppLocale = "tr", options: { allowPast?: boolean } = {}) {
  const message = (tr: string, en: string) => translateCopy(locale, tr, en);
  if (form.mode === "flight") {
    if (!form.originAirport) return message("Kalkış havalimanını listeden seç.", "Choose the departure airport from the list.");
    if (!form.airport) return message("Varış havalimanını listeden seç (uçuşsuz seyahat için 'Uçuşsuz' sekmesini kullan).", "Choose the arrival airport from the list (use 'No flight' for other trips).");
    if (form.originAirport.iata === form.airport.iata) return message("Kalkış ve varış havalimanı aynı olamaz.", "Departure and arrival airports cannot be the same.");
  }
  if (form.destinationCountry.trim().length < 2 || !/^[A-Za-z]{2}$/.test(form.destinationCode.trim())) {
    return message("Gideceğin ülkeyi listeden seç.", "Choose your destination country from the list.");
  }
  if (!isCalendarDate(form.startDate) || !isCalendarDate(form.endDate)) return message("Başlangıç ve bitiş tarihlerini seç.", "Choose start and end dates.");
  if (!options.allowPast && form.mode !== "flight" && isPastLocalDate(form.startDate, now)) return message("Başlangıç tarihi geçmiş bir gün olamaz.", "The start date cannot be in the past.");
  if (form.startDate > localIsoDate(730, now) || form.endDate > localIsoDate(730, now)) return message("Seyahat tarihleri bugünden itibaren iki yıl içinde olmalı.", "Travel dates must be within two years from today.");
  if (form.endDate < form.startDate) return message("Bitiş tarihi başlangıçtan önce olamaz.", "The end date cannot be before the start date.");
  if (form.mode === "flight") {
    if (!/^\d{2}:\d{2}$/.test(form.departureTime)) return message("Kalkış saatini seç (Ada/hatırlatma geri sayımı için gerekli).", "Choose the departure time (needed for Live Activity and reminders).");
    if (!form.arrivalDate || !/^\d{2}:\d{2}$/.test(form.arrivalTime)) return message("Planlanan varış tarihini ve saatini seç (uçuşta kalan süre için gerekli).", "Choose the scheduled arrival date and time (needed for the in-flight countdown).");
    if (form.arrivalDate > form.endDate) return message("Planlanan varış tarihi seyahat bitişinden sonra olamaz.", "Scheduled arrival cannot be after the trip end date.");
    const times = flightTimes(form);
    if (times.departure.ok === false || times.arrival.ok === false) {
      const reason = times.departure.ok === false ? times.departure.reason : times.arrival.ok === false ? times.arrival.reason : "invalid";
      if (reason === "timezone") return message("Havalimanının saat dilimini seç.", "Select the airport time zone.");
      if (reason === "ambiguous") return message("Bu yerel saat, yaz saati değişiminde iki kez yaşanıyor. Alttaki seçeneklerden biletindeki UTC karşılığını seç.", "This local time occurs twice during the clock change. Select its UTC equivalent from your ticket below.");
      return message("Bu tarih ve saat geçersiz veya saat değişimi nedeniyle mevcut değil. Biletteki yerel saati kontrol et.", "This date/time is invalid or does not exist during the clock change. Check the local time on your ticket.");
    }
    const departureAt = Date.parse(times.departure.iso);
    const arrivalAt = Date.parse(times.arrival.iso);
    if (!options.allowPast && departureAt < now.getTime() - 48 * 3600000) return message("Kalkış tarihi çok geçmişte. Yaklaşan veya devam eden uçuşunun bilet bilgilerini gir.", "The departure date is too far in the past. Enter ticket details for an upcoming or ongoing flight.");
    if (!options.allowPast && departureAt <= now.getTime() && arrivalAt <= now.getTime()) return message("Bu uçuşun varış saati de geçmiş. Yaklaşan veya devam eden seyahatin için bilet saatlerini gir.", "The arrival time has also passed. Enter ticket times for an upcoming or ongoing trip.");
    if (!Number.isFinite(departureAt) || !Number.isFinite(arrivalAt) || arrivalAt <= departureAt) return message("Planlanan varış, kalkıştan sonra olmalı.", "Scheduled arrival must be after departure.");
  }
  if (form.flightPnr && !/^[A-Z0-9-]{3,20}$/.test(form.flightPnr.trim())) return message("PNR 3–20 harf, rakam veya tire içerebilir.", "PNR must contain 3–20 letters, numbers or hyphens.");
  if (form.flightNumber && !/^[A-Z0-9]{2,8}$/.test(form.flightNumber.trim())) return message("Uçuş numarası 2–8 harf/rakam olabilir (örn. TK1979).", "Flight number must contain 2–8 letters or numbers (e.g. TK1979).");
  if (form.airline.trim().length > 80) return message("Havayolu adı en fazla 80 karakter olabilir.", "Airline name can contain at most 80 characters.");
  return "";
}

export function flightTimes(form: TripFormState) {
  const resolve = (result: ReturnType<typeof wallTimeToUtc>, chosen?: string) => result.ok === false && result.reason === "ambiguous" && chosen && result.candidates?.includes(chosen) ? { ok: true as const, iso: chosen } : result;
  return {
    departure: resolve(wallTimeToUtc(form.startDate, form.departureTime, airportTimeZone(form.originAirport?.iata || "", form.originAirport?.timeZone)), form.departureUtc),
    arrival: resolve(wallTimeToUtc(form.arrivalDate, form.arrivalTime, airportTimeZone(form.airport?.iata || "", form.airport?.timeZone)), form.arrivalUtc),
  };
}
