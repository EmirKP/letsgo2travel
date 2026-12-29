import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["mobile/src/lib/ticketText.ts"], platform: "node", format: "esm", bundle: true, write: false,
});
const { parseTicketText, parseTicketItinerary } =
  await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

test("airport labels use explicit codes, never the first word in a city name", () => {
  for (const [from, to] of [["From", "To"], ["Nereden", "Nereye"], ["Nga", "Destinacioni"], ["Origin", "Destinație"]]) {
    const { fields } = parseTicketText(from + ": San Francisco (SFO) | " + to + ": Los Angeles (LAX)");
    assert.equal(fields.originIata, "SFO");
    assert.equal(fields.destinationIata, "LAX");
  }
  const { fields } = parseTicketText("From: NEW YORK (JFK)  To: London (LHR)");
  assert.equal(fields.originIata, "JFK");
  assert.equal(fields.destinationIata, "LHR");
});

test("incomplete labels stay editable instead of filling unrelated airport codes", () => {
  const { fields, ambiguous } = parseTicketText("From: New York\nTo: Los Angeles\nFlight: XX183");
  for (const key of ["originIata", "destinationIata"]) {
    assert.equal(fields[key], "");
    assert.ok(ambiguous.includes(key));
  }
  assert.equal(fields.flightNumber, "XX183");
  assert.equal(parseTicketText("From:\nTo: London (LHR)").fields.originIata, "");
  assert.equal(parseTicketText("From: New York (JFK) or Newark (EWR)").fields.originIata, "");
});

test("two city-name legs stay separate, including a low-confidence scanned row", () => {
  const roundTrip = "PNR: DEMO42\nFlight: XX183\nFrom: New York (JFK)\nTo: London (LHR)\n" +
    "Flight: XX184\nFrom: London (LHR)\nTo: New York (JFK)\nDeparture: 2027-06-08 16:40";
  const legs = parseTicketItinerary(roundTrip);
  assert.deepEqual(legs.map(({ fields }) => [fields.originIata, fields.destinationIata]), [["JFK","LHR"],["LHR","JFK"]]);
  const scanned = parseTicketText("From: New York (JFK)\nTo: London (LHR)", [0], true);
  assert.equal(scanned.fields.originIata, "");
  assert.ok(scanned.ambiguous.includes("originIata"));
  assert.equal(scanned.fields.destinationIata, "LHR");
});

test("offsets in ISO flight rows are not interpreted as departure and arrival times", () => {
  const { fields } = parseTicketText("Departure: 2027-05-13T09:35+03:00\nArrival: 2027-05-13T21:10:00-04:00");
  assert.equal(fields.departureTime, "09:35");
  assert.equal(fields.arrivalTime, "21:10");
  assert.equal(fields.departureDate, "2027-05-13");
  assert.equal(fields.arrivalDate, "2027-05-13");
});

test("airport-local clocks with UTC offsets retain their dates across midnight", () => {
  const { fields } = parseTicketText("Departure: 31 Dec 2027 11:30 PM (GMT+03:00)\nArrival: 1 Jan 2028 2:10 AM (UTC+05:30)");
  assert.equal(fields.departureTime, "23:30");
  assert.equal(fields.arrivalTime, "02:10");
  assert.equal(fields.departureDate, "2027-12-31");
  assert.equal(fields.arrivalDate, "2028-01-01");
  assert.equal(parseTicketText("Departure: UTC+03:00").fields.departureTime, "");
});

test("an explicitly UTC-only timestamp cannot silently become airport-local date or time", () => {
  const { fields, ambiguous } = parseTicketText("Departure: 13 May 2027 22:15 UTC\nArrival: 2027-05-14T01:20:00Z");
  for (const key of ["departureTime","arrivalTime","departureDate","arrivalDate"]) {
    assert.equal(fields[key], "");
    assert.ok(ambiguous.includes(key), key);
  }
});

test("English AT before a clock does not create a flight number or remove a return time", () => {
  const { fields } = parseTicketText("Departure: 12 OCT 2027 AT 7:45 PM\nArrival: 12 OCT 2027 AT 11:59 PM");
  assert.equal(fields.flightNumber, "");
  assert.equal(fields.departureDate, "2027-10-12");
  assert.equal(fields.departureTime, "19:45");
  assert.equal(fields.arrivalTime, "23:59");
  assert.equal(parseTicketText("AT 353\nDeparture: 7:45 PM").fields.flightNumber, "AT353");
});

test("Turkish day periods and spaced OCR AM/PM retain noon and midnight", () => {
  for (const [departure, arrival, start, end] of [
    ["1:45 ÖS","4:05 ÖS","13:45","16:05"], ["ÖS 12:45","ÖÖ 12:05","12:45","00:05"],
    ["9:30 P M","10:45 P. M.","21:30","22:45"], ["11:30 ÖÖ","ÖS 1:40","11:30","13:40"],
  ]) {
    const { fields } = parseTicketText("Kalkış: 3 Mayıs 2027 " + departure + "\nVarış: 3 Mayıs 2027 " + arrival);
    assert.equal(fields.departureTime, start);
    assert.equal(fields.arrivalTime, end);
  }
  assert.equal(parseTicketText("Kalkış: 17:35 ÖS").fields.departureTime, "");
  assert.equal(parseTicketText("Departure: 16:30 - 19:00").fields.departureTime, "");
});

test("overlapping labeled routes never splice two airports' clocks into a single leg", () => {
  const { fields, ambiguous } = parseTicketText("PNR: SAFE42\nFlight: XX183\nFrom: AAA\nTo: BBB\n" +
    "Departure: 10 May 2027 09:00\nFrom: CCC\nTo: DDD\nArrival: 12 May 2027 23:30");
  assert.equal(fields.flightPnr, "SAFE42");
  for (const key of ["originIata","destinationIata","departureDate","departureTime","arrivalDate","arrivalTime"]) {
    assert.equal(fields[key], "");
    assert.ok(ambiguous.includes(key), key);
  }
});

test("booking placeholders and missing PNR cannot consume other labels or passenger text", () => {
  for (const sample of ["PNR: Not available", "PNR: Not provided", "Booking reference: Not assigned", "PNR:\nFrom: JFK"]) {
    assert.equal(parseTicketText(sample).fields.flightPnr, "", sample);
  }
  assert.equal(parseTicketText("PNR: NOT42").fields.flightPnr, "NOT42");
});

test("repeated flight numbers in incomplete blocks do not borrow dates from another day", () => {
  const separate = "PNR: SAFE42\nFlight: XX183\nFrom: AAA\nTo: BBB\nDeparture: 10 May 2027 09:00\n" +
    "Flight: XX183\nArrival: 12 May 2027 23:30";
  const [review] = parseTicketItinerary(separate);
  assert.equal(review.fields.flightPnr, "SAFE42");
  for (const key of ["departureDate","departureTime","arrivalDate","arrivalTime"]) {
    assert.equal(review.fields[key], "");
    assert.ok(review.ambiguous.includes(key));
  }
  const full = "Flight: XX183\nFrom: AAA\nTo: BBB\nDeparture: 10 May 2027 09:00\nArrival: 10 May 2027 11:30";
  const [same] = parseTicketItinerary(full + "\n" + full);
  assert.deepEqual(same.fields, parseTicketText(full).fields);
});

test("flattened ticket labels do not hide departure details or expose the return as departure", () => {
  const { fields } = parseTicketText("Flight: XX183 | From: New York (JFK) | To: London (LHR) | " +
    "Departure: 12 Dec 2027 21:35 | Arrival: 13 Dec 2027 09:15 | PNR: TEST42");
  assert.deepEqual(fields, {
    flightNumber:"XX183", flightPnr:"TEST42", originIata:"JFK", destinationIata:"LHR",
    departureDate:"2027-12-12", departureTime:"21:35", arrivalDate:"2027-12-13", arrivalTime:"09:15",
  });
});

test("split table cells preserve parenthesized airport codes and ignore conflicting alternatives", () => {
  const { fields } = parseTicketText("From:\nSan Francisco (SFO)\nTo:\nLos Angeles (LAX)\nDeparture:\n16 Jul 2027 11:15");
  assert.equal(fields.originIata, "SFO");
  assert.equal(fields.destinationIata, "LAX");
  assert.equal(fields.departureTime, "11:15");
  const conflicting = parseTicketText("From: JFK (EWR)\nTo: LHR");
  assert.equal(conflicting.fields.originIata,"");
  assert.ok(conflicting.ambiguous.includes("originIata"));
});

test("airport-specific labels and terminal numbers are not mistaken for clock labels", () => {
  const ro = parseTicketText("Aeroport de plecare: OTP\nAeroport de sosire: IAS\nPlecare: 16:20\nSosire: 17:10");
  assert.equal(ro.fields.originIata, "OTP");
  assert.equal(ro.fields.destinationIata, "IAS");
  assert.equal(ro.fields.departureTime, "16:20");
  assert.equal(ro.fields.arrivalTime, "17:10");
  const labels = parseTicketText("Kalkış havalimanı: IST\nVarış havalimanı: BJV");
  assert.equal(labels.fields.originIata, "IST");
  assert.equal(labels.fields.destinationIata, "BJV");
});

test("large table padding does not change OCR row numbers or merge separate date labels", () => {
  const text = "Flight: XX183\nFrom:" + " ".repeat(11200) + "JFK\nTo: LHR\n" +
    "\n".repeat(12000)+"Departure: 2027-05-18T23:40-04:00\nArrival: 2027-05-19T10:10+01:00";
  const {fields, ambiguous} = parseTicketText(text,[1,12003],true);
  assert.equal(fields.originIata, "");
  assert.equal(fields.destinationIata, "LHR");
  assert.equal(fields.arrivalDate, "2027-05-19");
  assert.equal(fields.arrivalTime, "10:10");
  assert.equal(fields.departureTime, "");
  assert.ok(ambiguous.includes("originIata"));
  assert.ok(ambiguous.includes("departureTime"));
});
