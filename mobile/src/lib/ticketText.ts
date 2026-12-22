import { isCalendarDate } from "./dates";

export type TicketFields = { flightNumber: string; departureDate: string; flightPnr: string; originIata: string; destinationIata: string; departureTime: string; arrivalDate: string; arrivalTime: string };
export const EMPTY_TICKET: TicketFields = { flightNumber: "", departureDate: "", flightPnr: "", originIata: "", destinationIata: "", departureTime: "", arrivalDate: "", arrivalTime: "" };
const months = ["jan|january|oca|ocak|janar|ian|ianuarie", "feb|february|sub|subat|shk|shkurt|februarie", "mar|march|mart|mars|martie", "apr|april|nis|nisan|pri|prill|aprilie", "may|mayis|maj|mai", "jun|june|haz|haziran|qer|qershor|iun|iunie", "jul|july|tem|temmuz|kor|korrik|iul|iulie", "aug|august|agu|agustos|gus|gusht", "sep|sept|september|eyl|eylul|sht|shtator|septembrie", "oct|october|eki|ekim|tet|tetor|octombrie", "nov|november|kas|kasim|nen|nentor|noi|noiembrie", "dec|december|ara|aralik|dhj|dhjetor|decembrie"];
const clean = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i");

const flightHeader = /^[ \t]*(?:flight(?:[ \t]*(?:number|no\.?))?|ucus(?:[ \t]*(?:no\.?|numarasi))?|zbor(?:ul)?|numarul[ \t]+zborului|fluturimi|numri[ \t]+i[ \t]+fluturimit)[ \t]*[:#-]?[ \t]*(?:\n[ \t]*)?([A-Z0-9]{2,3}[ \t]*\d{1,4}[A-Z]?)\b/gim;

/** Only offer separate legs for complete, flight-first blocks. In column-based
 * extracts, never pair a flight number with a route from a different row. */
export function parseTicketItinerary(input: string, uncertainLines?: unknown, scanned = false) {
  const fallback = () => [parseTicketText(input, uncertainLines, scanned)];
  const text = input.slice(0, 24000).replace(/\r/g, "");
  const normalized = clean(text);
  const headers = [...normalized.matchAll(flightHeader)];
  if (headers.length < 2 || headers.length > 8) return fallback();
  const lines = text.split("\n");
  const starts: number[] = [];
  let line = 0, cursor = 0;
  for (const match of headers) {
    while (cursor < match.index) if (normalized[cursor++] === "\n") line++;
    starts.push(line);
  }
  const weak = Array.isArray(uncertainLines) ? uncertainLines.filter(Number.isSafeInteger) : [];
  const section = (from: number, to: number) => parseTicketText(lines.slice(from, to).join("\n"),
    weak.filter(i => i >= from && i < to).map(i => i - from), scanned);
  const header = section(0, starts[0]);
  if (header.fields.originIata || header.fields.destinationIata || header.fields.flightNumber) return fallback();
  const legs = starts.map((start, i) => section(start, starts[i + 1] ?? lines.length));
  const labels = new Set<string>();
  for (const { fields } of legs) {
    if (!fields.flightNumber || !fields.originIata || !fields.destinationIata) return fallback();
    labels.add([fields.flightNumber, fields.originIata, fields.destinationIata, fields.departureDate].join("/"));
  }
  if (labels.size !== legs.length) return fallback();
  // Only a reliable booking reference above the first flight can be shared.
  if (legs.every(leg => !leg.fields.flightPnr && !leg.ambiguous.includes("flightPnr"))) {
    for (const leg of legs) {
      leg.fields.flightPnr = header.fields.flightPnr;
      if (header.ambiguous.includes("flightPnr")) leg.ambiguous.push("flightPnr");
    }
  }
  return legs;
}

/** Conservative suggestions from user-provided text. No date, route or time is guessed. */
export function parseTicketText(value: unknown, uncertainLines?: unknown, scanned = false) {
  // A dotless i at the end of Arrival appeared in a local OCR sample. Repair
  // that label only. Never autocorrect a passenger's codes or numbers.
  const input = scanned && typeof value === "string"
    ? value.slice(0, 24000).replace(/^([ \t]*)Arriva[ıi](?=[ \t]*:[ \t]*\d)/gim, "$1Arrival") : value;
  const result = parseCandidates(input);
  if (scanned && typeof input === "string") {
    // Vision may read O as 0 even on a clean ticket. Neither is predictable
    // from a booking reference. Ask for re-entry instead of choosing one.
    if (/[0O]/.test(result.fields.flightPnr)) {
      result.fields.flightPnr = "";
      result.ambiguous.push("flightPnr");
    }
    const missing = (key: keyof TicketFields, pattern: RegExp) => {
      if (!result.fields[key] && !result.ambiguous.includes(key) && pattern.test(input)) result.ambiguous.push(key);
    };
    missing("originIata", /^\s*(?:from|origin|nereden|nga|origine)\s*:/im);
    missing("destinationIata", /^\s*(?:to|destination|nereye|destinacioni|destina[țt]ie)\s*:/im);
  }
  if (typeof input !== "string" || !Array.isArray(uncertainLines) || !uncertainLines.length) return result;
  // Native Vision returns zero-based line numbers. A marker instead of a blank
  // keeps a label from consuming another row when a low-confidence value is hidden.
  const weak = new Set(uncertainLines.filter(Number.isSafeInteger));
  const trusted = parseCandidates(input.slice(0, 24000).split("\n").map((line, index) => weak.has(index) ? "|" : line).join("\n"));
  for (const key of Object.keys(EMPTY_TICKET) as Array<keyof TicketFields>) {
    if (result.fields[key] && result.fields[key] !== trusted.fields[key]) {
      result.fields[key] = "";
      result.ambiguous.push(key);
    }
  }
  return result;
}

function parseCandidates(value: unknown): { fields: TicketFields; ambiguous: Array<keyof TicketFields> } {
  const fields = { ...EMPTY_TICKET }, ambiguous: Array<keyof TicketFields> = [];
  if (typeof value !== "string") return { fields, ambiguous };
  // PDFKit and HTML tables can put a field's value in the next cell/line.
  // Join only a known label followed by a plausible value, never two labels.
  const text = clean(value.slice(0, 24000)).replace(/\r/g, "")
    .replace(/[ \t|]+(?=(?:to|destination|nereye|destinatie|destinacioni)[ \t]*:[ \t]*[A-Z]{3}\b)/gi, "\n")
    .replace(/[ \t|]+(?=(?:arrival|arrive|varis|sosire|mberritja|mberritje)\b[ \t]*(?:[:\d]|time|date|saat|tarih))/gi, "\n")
    .replace(/^[ \t]*(departure|arrival|kalkis|varis|plecare|sosire|nisja|mberritja)[ \t]*:?[ \t]*\n[ \t]*(?=\d)/gim, "$1: ")
    .replace(/^[ \t]*(from|to|origin|destination|nereden|nereye|nga|destinacioni|destinatie)(?:[ \t]*:)?\s+([A-Z]{3})[ \t]*$/gim, "$1: $2")
    .replace(/^[ \t]*(PNR|booking reference|rezervasyon kodu|cod de rezervare|kodi i rezervimit)(?:[ \t]*:)?\s+(?!flight|departure|arrival|destination|origin|from|kalkis|varis)([A-Z0-9-]{3,20})[ \t]*$/gim, "$1: $2");
  const choose = (key: keyof TicketFields, values: string[]) => {
    const unique = [...new Set(values.filter(Boolean))];
    if (unique.length === 1) fields[key] = unique[0];
    else if (unique.length > 1) ambiguous.push(key);
  };
  const captures = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].map(match => match[1]);
  const dates = (source: string) => {
    const values = captures(source, /\b(20\d{2}-\d{2}-\d{2})\b/g);
    for (const match of source.matchAll(/\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/g)) values.push(`${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`);
    for (const match of source.matchAll(/\b(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})\b/g)) {
      const month = months.findIndex(value => new RegExp(`^(?:${value})$`, "i").test(match[2]));
      if (month >= 0) values.push(`${match[3]}-${String(month + 1).padStart(2, "0")}-${match[1].padStart(2, "0")}`);
    }
    return values.filter(isCalendarDate);
  };
  const departure = text.split("\n").filter(line => /^\s*(?:departure|depart(?:ure)? date|depart(?:ure)? time|kalkis|gidis|plecare|(?:data|ora)\s+plecarii|nisja|nisje|(?:data|ora)\s+(?:e\s+)?nisjes)\b/i.test(line)).join("\n");
  const arrival = text.split("\n").filter(line => /^\s*(?:arrival|arrive|varis|sosire|(?:data|ora)\s+sosirii|mberritja|mberritje|(?:data|ora)\s+(?:e\s+)?mberritjes)\b/i.test(line)).join("\n");
  const labeledFlights = captures(text, flightHeader);
  const unlabeled = text.split("\n").filter(line => !/^\s*(?:pnr|booking|reservat|rezervasyon|cod(?:ul)?\b|kodi\b|referenca\b|issued\b|(?:date of )?issue\b|ticket issued\b|ticket date\b|duzenlenme\b|biletleme\b|satin alma\b|data emiterii\b|data e leshimit\b)/i.test(line)).join("\n");
  choose("flightNumber", (labeledFlights.length ? labeledFlights : captures(unlabeled, /\b((?:[A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])[ \t]*\d{1,4}[A-Z]?)\b/g))
    .map(v => v.replace(/\s/g, "").toUpperCase()).filter(v => /[A-Z]/.test(v)));
  const departSource = departure || (arrival ? "" : unlabeled);
  choose("departureDate", dates(departSource));
  choose("arrivalDate", dates(arrival));
  for (const [key, source] of [["departureDate", departSource], ["arrivalDate", arrival]] as const) {
    if (/\b\d{1,2}\/\d{1,2}\/20\d{2}\b/.test(source) && !ambiguous.includes(key)) {
      fields[key] = "";
      ambiguous.push(key);
    }
  }
  for (const [key, source] of [["departureTime", departure], ["arrivalTime", arrival]] as const) {
    const times: string[] = [];
    for (const match of source.matchAll(/\b(\d{1,2}):([0-5]\d)(?:[ \t]*([ap])\.?m\.?)?(?!\w)/gi)) {
      let hour = Number(match[1]);
      if (match[3]) {
        if (hour < 1 || hour > 12) { ambiguous.push(key); break; }
        hour = hour % 12 + (match[3].toLowerCase() === "p" ? 12 : 0);
      } else if (hour > 23) { ambiguous.push(key); break; }
      times.push(String(hour).padStart(2, "0") + ":" + match[2]);
    }
    if (!ambiguous.includes(key)) choose(key, times);
  }
  choose("flightPnr", captures(text, /(?:^|\n)\s*(?:PNR|booking\s*(?:reference|code)|reservation\s*(?:reference|code)|rezervasyon\s*kodu|cod(?:ul)?\s+(?:de\s+)?rezervare|kodi\s+i\s+rezervimit|referenca\s+e\s+rezervimit)\s*[:#-][ \t]*([A-Z0-9-]{3,20})\b(?![ \t]*:)/gim).map(v => v.toUpperCase()));
  // Keep the destination available as the next origin in IST → OTP → LHR.
  const routes = [...unlabeled.matchAll(/\b([A-Z]{3})\s*(?:→|->|–|—|-)\s*(?=([A-Z]{3})\b)/g)];
  choose("originIata", [...routes.map(m => m[1]), ...captures(text, /(?:^|\n)\s*(?:from|origin|kalkis havalimani|nereden|aeroport\s+de\s+plecare|nga|aeroporti\s+i\s+nisjes)\s*:\s*([A-Z]{3})\b(?![ \t]*:)/gim).map(v => v.toUpperCase())]);
  choose("destinationIata", [...routes.map(m => m[2]), ...captures(text, /(?:^|\n)\s*(?:to|destination|varis havalimani|nereye|destinatie|aeroport\s+de\s+sosire|destinacioni|aeroporti\s+i\s+mberritjes)\s*:\s*([A-Z]{3})\b(?![ \t]*:)/gim).map(v => v.toUpperCase())]);
  if (fields.originIata && fields.originIata === fields.destinationIata) { fields.originIata = ""; fields.destinationIata = ""; ambiguous.push("originIata", "destinationIata"); }
  // In incomplete multileg extracts, two unrelated times can otherwise
  // appear to describe one flight even when the flight number is blank.
  if (ambiguous.includes("flightNumber") || (routes.length > 1 && (ambiguous.includes("originIata") || ambiguous.includes("destinationIata")))) {
    for (const key of Object.keys(fields) as Array<keyof TicketFields>) {
      if (key === "flightPnr" || !fields[key]) continue;
      fields[key] = "";
      ambiguous.push(key);
    }
  }
  return { fields, ambiguous };
}
