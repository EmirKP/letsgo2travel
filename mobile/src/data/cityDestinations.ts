import type { AppLocale } from "../lib/locale";
import type { RouteSuggestion } from "../types";
import { routeByDestinationCode } from "./routes";
import { homeDraftByCode } from "./homeDestinations";
import { EXTRA_CITY_DESTINATIONS } from "./cityDestinationExtras";
import type { BudgetCityPhoto } from "./budgetCityPhotos";
import paris from "../assets/home-reference/paris-eiffel-v3.webp";
import bali from "../assets/home-reference/bali-beach-v5.webp";
import tokyo from "../assets/home-reference/tokyo-temple-v5.webp";
import rome from "../assets/destination-artwork/rome.webp";
import kelingking from "../assets/home-reference/bali.webp";
import shibuya from "../assets/destination-artwork/tokyo.webp";
import louvre from "../assets/city-destinations/louvre.webp";
import uluwatu from "../assets/city-destinations/uluwatu.webp";
import trevi from "../assets/city-destinations/trevi.webp";
import romeHero from "../assets/city-destinations/rome-hero.webp";
import pantheon from "../assets/city-destinations/rome-pantheon.webp";
import vaticanMuseums from "../assets/city-destinations/rome-vatican-museums.webp";
import trastevere from "../assets/city-destinations/rome-trastevere.webp";
import villaBorghese from "../assets/city-destinations/rome-villa-borghese.webp";
import romePhotoCredits from "../assets/city-destinations/rome-photo-credits.json";

import coverBRU from "../assets/city-essentials/bru-atomium.webp";
import coverGVA from "../assets/city-essentials/gva-jet-deau.webp";
import coverPRG from "../assets/city-essentials/prg-charles-bridge.webp";
import coverBER from "../assets/city-essentials/ber-brandenburg-gate.webp";
import coverHAM from "../assets/city-essentials/ham-speicherstadt.webp";
import coverCPH from "../assets/city-essentials/cph-nyhavn.webp";
import coverBCN from "../assets/city-essentials/bcn-sagrada-familia.webp";
import coverHEL from "../assets/city-essentials/hel-helsinki-cathedral.webp";
import coverLYS from "../assets/city-essentials/lys-fourviere-basilica.webp";
import coverBFS from "../assets/city-essentials/bfs-belfast-city-hall.webp";
import coverCWL from "../assets/city-essentials/cwl-cardiff-castle.webp";
import coverEDI from "../assets/city-essentials/edi-edinburgh-castle.webp";
import coverZAG from "../assets/city-essentials/zag-zagreb-st-mark.webp";
import coverBUD from "../assets/city-essentials/bud-hungarian-parliament.webp";
import coverVCE from "../assets/city-essentials/vce-rialto-bridge.webp";
import coverRIX from "../assets/city-essentials/rix-house-of-blackheads.webp";
import coverOSL from "../assets/city-essentials/osl-oslo-opera-house.webp";
import coverWAW from "../assets/city-essentials/waw-warsaw-royal-castle.webp";
import coverLIS from "../assets/city-essentials/lis-belem-tower.webp";
import coverOTP from "../assets/city-essentials/otp-romanian-athenaeum.webp";
import coverBTS from "../assets/city-essentials/bts-bratislava-castle.webp";

// Card covers use landmarks. Keep the panorama metadata intact for destination details.
const covers: Partial<Record<string, BudgetCityPhoto>> = {
  BRU: { src: coverBRU, credit: {"title":"The Atomium during civil twilight (DSCF1135)","author":"Trougnouf (Benoit Brummer)","source":"https://commons.wikimedia.org/wiki/File:The_Atomium_during_civil_twilight_(DSCF1135).jpg","license":"CC BY 4.0","licenseUrl":"https://creativecommons.org/licenses/by/4.0"} },
  GVA: { src: coverGVA, credit: {"title":"Jet d'eau de Genève (swiss)","author":"Wikibusters","source":"https://commons.wikimedia.org/wiki/File:Jet_d%27eau_de_Gen%C3%A8ve_(swiss).jpg","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0"} },
  PRG: { src: coverPRG, credit: {"title":"North view of Charles Bridge from Mánesův most, Prague 20160808 1","author":"DXR","source":"https://commons.wikimedia.org/wiki/File:North_view_of_Charles_Bridge_from_M%C3%A1nes%C5%AFv_most,_Prague_20160808_1.jpg","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0"} },
  BER: { src: coverBER, credit: {"title":"Brandenburger Tor abends","author":"Thomas Wolf, www.foto-tw.de","source":"https://commons.wikimedia.org/wiki/File:Brandenburger_Tor_abends.jpg","license":"CC BY-SA 3.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/3.0"} },
  HAM: { src: coverHAM, credit: {"title":"Speicherstadt abends","author":"Thomas Wolf, www.foto-tw.de","source":"https://commons.wikimedia.org/wiki/File:Speicherstadt_abends.jpg","license":"CC BY-SA 3.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/3.0"} },
  CPH: { src: coverCPH, credit: {"title":"The Nyhavn Canal 3","author":"European Commission","source":"https://commons.wikimedia.org/wiki/File:The_Nyhavn_Canal_3.jpg","license":"CC BY 4.0","licenseUrl":"https://creativecommons.org/licenses/by/4.0"} },
  BCN: { src: coverBCN, credit: {"title":"SF maig 2 cropped","author":"Canaan","source":"https://commons.wikimedia.org/wiki/File:SF_maig_2_cropped.jpg","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0"} },
  HEL: { src: coverHEL, credit: {"title":"Kirkko3","author":"Manster323","source":"https://commons.wikimedia.org/wiki/File:Kirkko3.png","license":"CC0","licenseUrl":"https://creativecommons.org/publicdomain/zero/1.0/deed.en"} },
  LYS: { src: coverLYS, credit: {"title":"Fourviere Lyon","author":"Elwood j blues","source":"https://commons.wikimedia.org/wiki/File:Fourviere_Lyon.jpg","license":"CC BY-SA 3.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/3.0"} },
  BFS: { src: coverBFS, credit: {"title":"Belfast City Hall - Belfast, Northern Ireland, UK - August 13, 2017 - 01","author":"Giorgio Galeotti","source":"https://commons.wikimedia.org/wiki/File:Belfast_City_Hall_-_Belfast,_Northern_Ireland,_UK_-_August_13,_2017_-_01.jpg","license":"CC BY 4.0","licenseUrl":"https://creativecommons.org/licenses/by/4.0"} },
  CWL: { src: coverCWL, credit: {"title":"Aerial view of Cardiff Castle","author":"Clint Budd","source":"https://commons.wikimedia.org/wiki/File:Aerial_view_of_Cardiff_Castle.jpg","license":"CC BY 2.0","licenseUrl":"https://creativecommons.org/licenses/by/2.0"} },
  EDI: { src: coverEDI, credit: {"title":"Edinburgh Castle from Esplanade 20211019","author":"Daniel Kraft","source":"https://commons.wikimedia.org/wiki/File:Edinburgh_Castle_from_Esplanade_20211019.jpg","license":"CC BY-SA 3.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/3.0"} },
  ZAG: { src: coverZAG, credit: {"title":"Zagreb Church of St. Mark (34411766366)","author":"Jorge Franganillo","source":"https://commons.wikimedia.org/wiki/File:Zagreb_Church_of_St._Mark_(34411766366).jpg","license":"CC BY 2.0","licenseUrl":"https://creativecommons.org/licenses/by/2.0"} },
  BUD: { src: coverBUD, credit: {"title":"Hungarian Parliament Building from across the Danube, 2025-01-11","author":"Kilyann Le Hen","source":"https://commons.wikimedia.org/wiki/File:Hungarian_Parliament_Building_from_across_the_Danube,_2025-01-11.jpg","license":"CC BY 4.0","licenseUrl":"https://creativecommons.org/licenses/by/4.0"} },
  VCE: { src: coverVCE, credit: {"title":"Rialto 2025 4","author":"kallerna","source":"https://commons.wikimedia.org/wiki/File:Rialto_2025_4.jpg","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0"} },
  RIX: { src: coverRIX, credit: {"title":"House of Blackheads at Dusk 3, Riga, Latvia - Diliff","author":"Diliff","source":"https://commons.wikimedia.org/wiki/File:House_of_Blackheads_at_Dusk_3,_Riga,_Latvia_-_Diliff.jpg","license":"CC BY-SA 3.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/3.0"} },
  OSL: { src: coverOSL, credit: {"title":"Oslo Opera House - 2025","author":"Pierre Blaché","source":"https://commons.wikimedia.org/wiki/File:Oslo_Opera_House_-_2025.jpg","license":"CC0","licenseUrl":"https://creativecommons.org/publicdomain/zero/1.0/deed.en"} },
  WAW: { src: coverWAW, credit: {"title":"Royal Castle in Warsaw, Poland, 2022, 03","author":"Chris Olszewski","source":"https://commons.wikimedia.org/wiki/File:Royal_Castle_in_Warsaw,_Poland,_2022,_03.jpg","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0"} },
  LIS: { src: coverLIS, credit: {"title":"Torre Belém April 2009-4a","author":"Alvesgaspar","source":"https://commons.wikimedia.org/wiki/File:Torre_Bel%C3%A9m_April_2009-4a.jpg","license":"CC BY-SA 3.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/3.0"} },
  OTP: { src: coverOTP, credit: {"title":"Romanian Atheneum, Bucharest","author":"Alex Siro","source":"https://commons.wikimedia.org/wiki/File:Romanian_Atheneum,_Bucharest.jpg","license":"CC BY-SA 3.0 RO","licenseUrl":"https://creativecommons.org/licenses/by-sa/3.0/ro/deed.en"} },
  BTS: { src: coverBTS, credit: {"title":"Bratislava - Burg (b)","author":"C.Stadler/Bwag","source":"https://commons.wikimedia.org/wiki/File:Bratislava_-_Burg_(b).JPG","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0"} },
};

export type CityDestination = {
  code: string;
  name: string;
  country: string;
  countryCode: string;
  alpha3: string;
  photo: string;
  heroPhoto?: string;
  photoCredit?: BudgetCityPhoto["credit"];
  budgetBenchmarkId?: string;
  center: { latitude: number; longitude: number };
  route: RouteSuggestion | null;
  highlights: Array<{
    id: string; name: string; photo: string; latitude: number; longitude: number;
    photoCredit?: BudgetCityPhoto["credit"];
  }>;
};

type Labels = Record<AppLocale, string>;
type Highlight = Omit<CityDestination["highlights"][number], "name"> & { name: Labels };
type Destination = Omit<CityDestination, "name" | "country" | "route" | "highlights"> & {
  name: Labels;
  country: Labels;
  highlights: Highlight[];
};

// Airport codes identify existing app destinations. Map centres identify the
// city/region itself, never its airport. Bali includes neighbouring Nusa Penida.
// These are editorial landmarks, with no live prices, ratings or entry claims.
const DESTINATIONS: Destination[] = [
  {
    code: "CDG", name: { tr: "Paris", en: "Paris", sq: "Parisi", ro: "Paris" },
    country: { tr: "Fransa", en: "France", sq: "Francë", ro: "Franța" },
    countryCode: "FR", alpha3: "FRA", photo: paris, budgetBenchmarkId: "FR-paris",
    center: { latitude: 48.8566, longitude: 2.3522 },
    highlights: [
      { id: "eiffel-tower", name: { tr: "Eyfel Kulesi", en: "Eiffel Tower", sq: "Kulla Eifel", ro: "Turnul Eiffel" }, photo: paris, latitude: 48.85837, longitude: 2.29448 },
      { id: "louvre", name: { tr: "Louvre Müzesi", en: "Louvre Museum", sq: "Muzeu i Luvrit", ro: "Muzeul Luvru" }, photo: louvre, latitude: 48.8606, longitude: 2.3376 },
    ],
  },
  {
    code: "DPS", name: { tr: "Bali", en: "Bali", sq: "Bali", ro: "Bali" },
    country: { tr: "Endonezya", en: "Indonesia", sq: "Indonezi", ro: "Indonezia" },
    countryCode: "ID", alpha3: "IDN", photo: bali,
    center: { latitude: -8.4095, longitude: 115.1889 },
    highlights: [
      { id: "kelingking-beach", name: { tr: "Kelingking Plajı", en: "Kelingking Beach", sq: "Plazhi Kelingking", ro: "Plaja Kelingking" }, photo: kelingking, latitude: -8.7506, longitude: 115.4739 },
      { id: "uluwatu-temple", name: { tr: "Uluwatu Tapınağı", en: "Uluwatu Temple", sq: "Tempulli Uluwatu", ro: "Templul Uluwatu" }, photo: uluwatu, latitude: -8.8291, longitude: 115.0849 },
    ],
  },
  {
    code: "HND", name: { tr: "Tokyo", en: "Tokyo", sq: "Tokio", ro: "Tokyo" },
    country: { tr: "Japonya", en: "Japan", sq: "Japoni", ro: "Japonia" },
    countryCode: "JP", alpha3: "JPN", photo: tokyo,
    center: { latitude: 35.6762, longitude: 139.6503 },
    highlights: [
      { id: "senso-ji", name: { tr: "Sensō-ji Tapınağı", en: "Sensō-ji Temple", sq: "Tempulli Sensō-ji", ro: "Templul Sensō-ji" }, photo: tokyo, latitude: 35.714765, longitude: 139.796655 },
      { id: "shibuya-crossing", name: { tr: "Shibuya Kavşağı", en: "Shibuya Crossing", sq: "Kryqëzimi Shibuya", ro: "Intersecția Shibuya" }, photo: shibuya, latitude: 35.6595, longitude: 139.7005 },
    ],
  },
  {
    code: "FCO", name: { tr: "Roma", en: "Rome", sq: "Romë", ro: "Roma" },
    country: { tr: "İtalya", en: "Italy", sq: "Itali", ro: "Italia" },
    countryCode: "IT", alpha3: "ITA", photo: rome, heroPhoto: romeHero, budgetBenchmarkId: "IT-rome",
    center: { latitude: 41.9028, longitude: 12.4964 },
    highlights: [
      { id: "colosseum", name: { tr: "Kolezyum", en: "Colosseum", sq: "Koloseu", ro: "Colosseum" }, photo: rome, latitude: 41.89021, longitude: 12.49223 },
      { id: "trevi-fountain", name: { tr: "Trevi Çeşmesi", en: "Trevi Fountain", sq: "Shatërvani i Trevit", ro: "Fontana di Trevi" }, photo: trevi, latitude: 41.90094, longitude: 12.48331 },
      { id: "pantheon", name: { tr: "Pantheon", en: "Pantheon", sq: "Panteoni", ro: "Panteonul" }, photo: pantheon,
        latitude: 41.898996, longitude: 12.476993, photoCredit: romePhotoCredits["rome-pantheon.webp"].credit },
      // The visitor entrance on Viale Vaticano, not the separate museum exit.
      { id: "vatican-museums", name: { tr: "Vatikan Müzeleri", en: "Vatican Museums", sq: "Muzetë e Vatikanit", ro: "Muzeele Vaticanului" }, photo: vaticanMuseums,
        latitude: 41.9068876, longitude: 12.4538569, photoCredit: romePhotoCredits["rome-vatican-museums.webp"].credit },
      // A named square in the neighbourhood and a point inside the park.
      { id: "trastevere", name: { tr: "Trastevere", en: "Trastevere", sq: "Trastevere", ro: "Trastevere" }, photo: trastevere,
        latitude: 41.8893784, longitude: 12.4701817, photoCredit: romePhotoCredits["rome-trastevere.webp"].credit },
      { id: "villa-borghese", name: { tr: "Villa Borghese", en: "Villa Borghese", sq: "Villa Borghese", ro: "Villa Borghese" }, photo: villaBorghese,
        latitude: 41.91369219970958, longitude: 12.48712778418498, photoCredit: romePhotoCredits["rome-villa-borghese.webp"].credit },
    ],
  },
  ...EXTRA_CITY_DESTINATIONS,
];

// Eurostat tour_occ_ninc, 2025. Annual nights in tourist accommodation,
// all guests (TOTAL), absolute counts (NR), NACE I551-I553. City boundaries
// include greater cities where defined by Eurostat. Never treat gaps as zero.
// https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/tour_occ_ninc?lang=EN&time=2025
const accommodationNights: Partial<Record<string, number>> = {
  CDG: 72_316_557, // FR001C Paris (greater city)
  FCO: 50_383_357, // IT001C Roma
  MAD: 33_969_574, // ES001C Madrid (greater city)
  BCN: 31_532_448, // ES002C Barcelona (greater city)
  BER: 29_238_702, // DE001C Berlin
  AMS: 23_365_788, // NL001C Amsterdam (greater city)
  LIS: 19_963_957, // PT001C Lisboa (greater city)
  VIE: 19_500_454, // AT001C Wien (greater city)
  PRG: 18_993_211, // CZ001C Praha
  HAM: 16_389_473, // DE002C Hamburg
  CPH: 13_596_094, // DK001C København (greater city)
  VCE: 12_925_741, // IT011C Venezia
  ARN: 12_214_912, // SE001C Stockholm (greater city)
  BUD: 11_719_895, // HU001C Budapest (greater city)
  FLR: 11_515_398, // IT007C Firenze
  ATH: 10_325_921, // EL001C Athina (greater city)
  OPO: 8_914_371, // PT002C Porto (greater city)
  WAW: 8_728_750, // PL001C Warszawa
  BRU: 7_423_076, // BE001C Bruxelles/Brussel (greater city)
  KRK: 7_166_777, // PL003C Kraków
  OSL: 6_929_404, // NO001C Oslo (greater city)
  LYS: 6_326_024, // FR002C Lyon (greater city)
  NCE: 6_279_946, // FR008C Nice (greater city)
  HEL: 4_927_419, // FI001C Helsinki/Helsingfors
  OTP: 4_147_853, // RO001C București
  GVA: 3_774_317, // CH003C Geneva (greater city)
  SXB: 3_712_820, // FR009C Strasbourg (greater city)
  GDN: 3_648_646, // PL006C Gdańsk
  TLL: 3_442_896, // EE001C Tallinn
  SZG: 3_243_866, // AT004C Salzburg
  VNO: 2_866_064, // LT001C Vilnius
  LJU: 2_844_129, // SI001C Ljubljana
  RIX: 2_782_912, // LV001C Rīga
  ZAG: 2_721_617, // HR001C Zagreb
  BTS: 2_385_154, // SK001C Bratislava (greater city)
  OST: 2_136_870, // BE006C Brugge
  LUX: 1_295_803, // LU001C Luxembourg (greater city)
};

/** A separate selection. The complete directory and default order remain intact. */
export function popularCities(cities: CityDestination[]) {
  return cities.filter(city => Object.hasOwn(accommodationNights, city.code))
    .sort((a,b) => accommodationNights[b.code]! - accommodationNights[a.code]!);
}

/** A saved itinerary can use any supported language, even after a locale change. */
export function cityNameIndex() {
  return DESTINATIONS.map(({ name, countryCode, center }) => ({
    names: Object.values(name), countryCode, center: { ...center },
  }));
}

function directoryEntry(destination: Destination, locale: AppLocale, withCovers = false) {
  const cover = withCovers ? covers[destination.code] : undefined;
  const credit = cover?.credit || destination.photoCredit;
  return {
    code: destination.code,
    name: destination.name[locale],
    country: destination.country[locale],
    countryCode: destination.countryCode,
    photo: cover?.src || destination.photo,
    ...(credit ? { photoCredit: { ...credit } } : {}),
  };
}

/** Browsing or matching translated names does not need routes or landmark details. */
export function cityDirectory(locale: AppLocale, withCovers = false) {
  return DESTINATIONS.map(destination => directoryEntry(destination, locale, withCovers));
}

/** Each caller receives independent map/highlight data and the existing route. */
function presentCity(destination: Destination, locale: AppLocale, withCovers = false): CityDestination {
  return {
    ...directoryEntry(destination, locale, withCovers),
    alpha3: destination.alpha3,
    ...(destination.heroPhoto ? { heroPhoto: destination.heroPhoto } : {}),
    ...(destination.budgetBenchmarkId ? { budgetBenchmarkId: destination.budgetBenchmarkId } : {}),
    center: { ...destination.center },
    route: routeByDestinationCode(destination.code, locale)
      ?? homeDraftByCode(destination.code, locale),
    highlights: destination.highlights.map(highlight => ({
      ...highlight, name: highlight.name[locale],
      ...(highlight.photoCredit ? { photoCredit: { ...highlight.photoCredit } } : {}),
    })),
  };
}

export function cityDestinations(locale: AppLocale, withCovers = false): CityDestination[] {
  return DESTINATIONS.map(destination => presentCity(destination, locale, withCovers));
}

/** Resolve only canonical destination codes; unknown links have no fallback city. */
export function cityDestination(code: string, locale: AppLocale): CityDestination | null {
  const canonical = code.trim().toUpperCase();
  const destination = DESTINATIONS.find(item => item.code === canonical);
  return destination ? presentCity(destination, locale) : null;
}
