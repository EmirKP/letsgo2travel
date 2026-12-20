import { isNativePlatform, plugin } from "./capacitor";
import { DATE_LOCALES, type AppLocale } from "./locale";
import { formatJourneyTime, journeyDayStops, scheduleJourneyDay, validateMapJourney, type JourneyLeg, type MapJourney } from "./mapJourney";

/** A deliberately narrow export. Contact details, notes, reservations,
 * accommodations, budgets, credentials, GPS and progress never cross the bridge. */
export function printableJourney(journey: MapJourney, locale: AppLocale, legs: JourneyLeg[]) {
  if (!validateMapJourney(journey) || !journey.stops.length) throw new Error("empty-route");
  const clean = (value: string) => value.replace(/\s+/g, " ").trim();
  const dayName = (d: number) => ({ tr: d + ". gün", en: "Day " + d, sq: "Dita " + d, ro: "Ziua " + d })[locale];
  const stopName = { tr: "Durak", en: "Stop", sq: "Ndalesa", ro: "Oprire" }[locale];
  const unit = locale === "tr" ? "dk" : "min";
  const date = new Intl.DateTimeFormat(DATE_LOCALES[locale], { dateStyle: "medium", timeZone: "UTC" });
  const credits = [journey.stops.some(stop => stop.place.id.startsWith("apple/")) && "Apple Maps",
    journey.stops.some(stop => !stop.place.id.startsWith("apple/")) && "© OpenStreetMap contributors"].filter(Boolean).join(" · ");
  const days = Array.from({ length: journey.dayCount }, (_, i) => {
    const day = i + 1;
    const label = dayName(day) + (journey.startDate ? "   ·   " + date.format(Date.parse(journey.startDate) + i * 86400000) : "");
    const schedule = scheduleJourneyDay(journey, day, legs).stops;
    const stops = journeyDayStops(journey, day).map((stop, index) => {
      const timing = schedule[index];
      const time = stop.fixedTime ?? (timing?.startMinutes < 1440 ? "≈ " + formatJourneyTime(timing.startMinutes) : "");
      const name = clean(stop.place.name) || stopName;
      const title = (index + 1) + ".   " + name;
      const details = [time, stop.durationMinutes + " " + unit, clean(stop.place.address ?? "")].filter(Boolean).join("   ·   ");
      return { title, details };
    });
    return { label, stops };
  }).filter(day => day.stops.length);
  return { city: clean(journey.city), days, credits };
}

export async function exportJourneyPdf(journey: MapJourney, locale: AppLocale, legs: JourneyLeg[]) {
  const itinerary = printableJourney(journey, locale, legs);
  if (isNativePlatform()) {
    const pdf = plugin("JourneyPdf");
    if (!pdf?.share) throw new Error("native-pdf-unavailable");
    await pdf.share({ itinerary: JSON.stringify(itinerary) });
    return;
  }
  const frame = document.createElement("iframe");
  frame.title = "LetsGo2Travel PDF";
  frame.style.cssText = "position:fixed;inset:0;width:1px;height:1px;border:none;opacity:0;pointer-events:none";
  document.body.appendChild(frame);
  try {
    const win = frame.contentWindow, doc = frame.contentDocument;
    if (!win?.print || !doc) throw new Error("print-unavailable");
    const write = (parent: HTMLElement, tag: string, value: string) => {
      const node = doc.createElement(tag);
      node.textContent = value;
      parent.appendChild(node);
      return node;
    };
    doc.title = "LetsGo2Travel";
    doc.documentElement.lang = locale;
    write(doc.head, "style", `@page{margin:18mm}body{color:#132b4b;font:14px/1.55 system-ui;overflow-wrap:anywhere}
      section+section{break-before:page}h1{font-size:27px;line-height:1.2;margin:10px 0}
      h2{color:#145aca;font-size:17px}article{break-inside:avoid;border-top:1px solid #c4d3e5;padding:13px 0}
      p{margin:4px 0;color:#354e69}small{color:#1556b8;font-weight:700}`);
    for (const day of itinerary.days) {
      const group = write(doc.body, "section", "");
      write(group, "small", "LetsGo2Travel");
      write(group, "h1", itinerary.city);
      write(group, "h2", day.label);
      for (const stop of day.stops) {
        const block = write(group, "article", "");
        write(block, "b", stop.title);
        write(block, "p", stop.details);
      }
      write(group, "small", itinerary.credits);
    }
    win.addEventListener("afterprint", () => frame.remove(), { once: true });
    win.print();
    window.setTimeout(() => frame.remove(), 120000);
  } catch (error) {
    frame.remove();
    throw error;
  }
}
