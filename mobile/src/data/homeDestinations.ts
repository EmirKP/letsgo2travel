import { translateCopy, translateBundledCopy } from "../lib/locale";
import type { RouteSuggestion } from "../types";
import { routeByDestinationCode } from "./routes";

type Locale = "tr" | "en" | "sq" | "ro";
type DestinationDraft = {
  code: string;
  country: [string, string];
  name: [string, string];
  why: [string, string];
  days: number;
  bestFor: [string, string];
  dailyPlan: [string[], string[]];
  visaSourceUrl: string;
};

// Editorial starting points, not live availability, personalised rankings or
// entry eligibility. Locations checked against the official tourism pages:
// https://www.visitgreece.gr/en/islands/cyclades/santorini
// https://goturkiye.com/cappadocia
// https://www.indonesia.travel/gb/en/destination/bali-nusa-tenggara/bali
const DRAFTS: DestinationDraft[] = [
  {
    code: "JTR", name: ["Santorini", "Santorini"], country: ["Yunanistan", "Greece"], days: 3,
    why: ["Kaldera manzarası, ada yerleşimleri ve sahil molaları etrafında şekillendirebileceğin bir başlangıç rotası.", "A starting route to shape around caldera views, island villages and time by the coast."],
    bestFor: ["Ada keşfi, manzara ve fotoğraf", "Island exploring, scenery and photography"],
    dailyPlan: [
      ["1. Gün: Fira çevresini keşfet; kaldera manzaralı bir yürüyüşe zaman ayır.", "2. Gün: Oia sokakları ve köy çevresinde sakin bir keşif planla.", "3. Gün: Hava ve ulaşım koşullarına göre bir sahil molası; dönüş için esnek zaman bırak."],
      ["Day 1: Explore Fira and allow time for a walk with caldera views.", "Day 2: Plan a relaxed visit to Oia's streets and surroundings.", "Day 3: Choose a coastal stop according to weather and transport; leave flexible time for your return."],
    ],
    visaSourceUrl: "https://www.mfa.gr/en/service-category/visas/",
  },
  {
    code: "NAV", name: ["Kapadokya", "Cappadocia"], country: ["Türkiye", "Türkiye"], days: 3,
    why: ["Göreme çevresinden başlayıp vadiler ve yerleşimler arasında kendi tempona göre düzenleyebileceğin bir rota.", "A route starting around Göreme that you can adapt to your pace across valleys and nearby towns."],
    bestFor: ["Doğa, yerel kültür ve fotoğraf", "Nature, local culture and photography"],
    dailyPlan: [
      ["1. Gün: Göreme çevresi ve açık hava müzesi için bir keşif günü ayır.", "2. Gün: Uçhisar ve seçtiğin bir vadide, koşullara uygun kısa bir yürüyüş planla.", "3. Gün: Avanos çevresini keşfet; dönüş transferini programına ekle."],
      ["Day 1: Allow a day for Göreme and its open-air museum.", "Day 2: Visit Uçhisar and choose a short valley walk suited to the conditions.", "Day 3: Explore Avanos and include time for your return transfer."],
    ],
    visaSourceUrl: "https://www.mfa.gov.tr/visa-information-for-foreigners.en.mfa",
  },
  {
    code: "DPS", name: ["Bali", "Bali"], country: ["Endonezya", "Indonesia"], days: 5,
    why: ["Ubud çevresi ve Sanur kıyısını ayrı günlere dağıtarak kişiselleştirebileceğin bir ada rotası.", "An island route you can personalise by giving the Ubud area and Sanur coast their own days."],
    bestFor: ["Ada yaşamı, kültür ve sahil", "Island life, culture and the coast"],
    dailyPlan: [
      ["1. Gün: Konaklamaya yerleş; transfer ve dinlenmeye zaman ayır.", "2. Gün: Ubud merkezini ve ilgini çeken kültür duraklarını keşfet.", "3. Gün: Ubud çevresindeki manzara ve yerleşimler için esnek bir gün planla.", "4. Gün: Sanur sahilinde kendi tempona göre zaman geçir.", "5. Gün: Serbest keşif ve dönüş; havaalanı transferine geniş zaman bırak."],
      ["Day 1: Settle in and allow time for your transfer and rest.", "Day 2: Explore central Ubud and cultural stops that interest you.", "Day 3: Keep a flexible day for scenery and villages around Ubud.", "Day 4: Spend time on the Sanur coast at your own pace.", "Day 5: Free time and departure; leave plenty of time for the airport transfer."],
    ],
    visaSourceUrl: "https://evisa.imigrasi.go.id/",
  },
];

// Search-chip starting routes. Landmark locations checked against the official
// tourist offices; no opening hours, admission prices or entry eligibility implied.
// https://parisjetaime.com/eng/discover-paris/paris-in-1-2-or-3-days-i126
// https://business.nyctourism.com/press-media/press-releases/nyc-company-invites-visitors-to-see-manhattan-like-a-new-yorker
const SEARCH_DRAFTS: DestinationDraft[] = [
  {
    code: "IST", name: ["İstanbul", "Istanbul"], country: ["Türkiye", "Türkiye"], days: 3,
    why: ["Tarihi yarımada, Beyoğlu ve Kadıköy için ayrı günler ayırarak kendi ilgi alanlarına göre düzenleyebileceğin bir başlangıç planı.", "An editable starting plan with separate days for the historic peninsula, Beyoğlu and Kadıköy."],
    bestFor: ["Şehir keşfi, kültür ve sahil yürüyüşleri", "City exploring, culture and waterfront walks"],
    dailyPlan: [
      ["1. Gün: Sultanahmet çevresini keşfet; ziyaret etmek istediğin yerlerin giriş ve rezervasyon koşullarını kontrol et.", "2. Gün: Galata ve Beyoğlu çevresine zaman ayır; yürüyüş ve mola sürelerini kendi tempona göre ayarla.", "3. Gün: Kadıköy ve Moda çevresini keşfet; ulaşım ve dönüş için esnek zaman bırak."],
      ["Day 1: Explore Sultanahmet and check entry and booking requirements for places you want to visit.", "Day 2: Allow time for Galata and Beyoğlu, adapting walks and breaks to your pace.", "Day 3: Explore Kadıköy and Moda; leave flexible time for transport and your return."],
    ],
    visaSourceUrl: "https://www.mfa.gov.tr/visa-information-for-foreigners.en.mfa",
  },
  {
    code: "CDG", name: ["Paris", "Paris"], country: ["Fransa", "France"], days: 3,
    why: ["Seine kıyısı, müze çevresi ve Montmartre'ı ayrı günlere ayırarak düzenleyebileceğin bir şehir rotası.", "A city route you can adapt with separate days for the Seine, the museum district and Montmartre."],
    bestFor: ["Şehir yürüyüşleri, sanat ve mimari", "City walks, art and architecture"],
    dailyPlan: [
      ["1. Gün: Eyfel Kulesi çevresi ve Seine kıyısında kendi tempona göre bir yürüyüş planla.", "2. Gün: Louvre çevresine zaman ayır; müzeyi ziyaret edeceksen rezervasyon ve ziyaret koşullarını kontrol et.", "3. Gün: Montmartre sokaklarını keşfet; dönüş transferi için esnek zaman bırak."],
      ["Day 1: Plan a walk around the Eiffel Tower and along the Seine at your own pace.", "Day 2: Allow time for the Louvre area; check reservations and visitor requirements if entering the museum.", "Day 3: Explore the streets of Montmartre and leave flexible time for your return transfer."],
    ],
    visaSourceUrl: "https://france-visas.gouv.fr/en/",
  },
  {
    code: "JFK", name: ["New York", "New York"], country: ["Amerika Birleşik Devletleri", "United States"], days: 3,
    why: ["Midtown, Central Park ve Brooklyn Köprüsü çevresini kendi ilgi alanlarına göre birleştirebileceğin bir başlangıç planı.", "A starting plan to adapt around Midtown, Central Park and the Brooklyn Bridge area."],
    bestFor: ["Şehir keşfi, parklar ve mimari", "City exploring, parks and architecture"],
    dailyPlan: [
      ["1. Gün: Midtown çevresini ve Grand Central Terminal'i keşfet; ulaşım ve dinlenmeye zaman ayır.", "2. Gün: Central Park'ta koşullara uygun bir yürüyüş planla; kalan zamanı ilgini çeken bir mahalleye ayır.", "3. Gün: Lower Manhattan ve Brooklyn Köprüsü çevresini keşfet; dönüş transferine geniş zaman bırak."],
      ["Day 1: Explore Midtown and Grand Central Terminal; allow time for transport and rest.", "Day 2: Plan a walk in Central Park suited to the conditions, then explore a neighbourhood that interests you.", "Day 3: Explore Lower Manhattan and the Brooklyn Bridge area; leave plenty of time for your return transfer."],
    ],
    visaSourceUrl: "https://travel.state.gov/content/travel/en/us-visas/tourism-visit.html",
  },
];

const DRAFTS_SQ: Record<string, { name: string; country: string; why: string; bestFor: string; dailyPlan: string[] }> = {
  IST: { name: 'Stamboll', country: 'Turqia', why: 'Një plan fillestar i ndryshueshëm me ditë të veçanta për gadishullin historik, Beyoğlu dhe Kadıköy.', bestFor: 'Eksplorim qyteti, kulturë dhe shëtitje buzë ujit', dailyPlan: ['Dita 1: Eksploro Sultanahmetin dhe kontrollo kushtet e hyrjes e rezervimit për vendet që dëshiron të vizitosh.', 'Dita 2: Lër kohë për Galatën dhe Beyoğlun; përshtat ecjen dhe pushimet me ritmin tënd.', 'Dita 3: Eksploro Kadıköyn dhe Modën; lër kohë të lirë për transportin dhe kthimin.'] },
  JTR: { name: 'Santorini', country: 'Greqia', why: 'Një itinerar fillestar që mund ta përshtatësh me pamje nga kaldera, fshatra ishullorë dhe pushime buzë detit.', bestFor: 'Eksplorim ishulli, peizazhe dhe fotografi', dailyPlan: ['Dita 1: Eksploro Firën dhe lër kohë për një shëtitje me pamje nga kaldera.', 'Dita 2: Planifiko një vizitë të qetë në rrugicat e Oias dhe rrethinat e saj.', 'Dita 3: Zgjidh një ndalesë buzë detit sipas motit dhe transportit; lër kohë të lirë për kthimin.'] },
  NAV: { name: 'Kapadokia', country: 'Turqia', why: 'Një itinerar që nis rreth Göremes dhe përshtatet me ritmin tënd mes luginave dhe qytezave pranë.', bestFor: 'Natyrë, kulturë vendase dhe fotografi', dailyPlan: ['Dita 1: Kushtoji një ditë Göremes dhe muzeut në natyrë.', 'Dita 2: Vizito Uçhisarin dhe zgjidh një shëtitje të shkurtër në luginë, sipas kushteve.', 'Dita 3: Eksploro Avanosin dhe përfshi kohën e transferimit për kthimin.'] },
  DPS: { name: 'Bali', country: 'Indonezia', why: 'Një itinerar ishullor që mund ta personalizosh duke i kushtuar ditë të veçanta Ubudit dhe bregdetit të Sanurit.', bestFor: 'Jetë ishullore, kulturë dhe bregdet', dailyPlan: ['Dita 1: Sistemo akomodimin dhe lër kohë për transferimin e pushimin.', 'Dita 2: Eksploro qendrën e Ubudit dhe vendet kulturore që të interesojnë.', 'Dita 3: Lër një ditë fleksibël për peizazhet dhe fshatrat rreth Ubudit.', 'Dita 4: Kalo kohë në bregdetin e Sanurit sipas ritmit tënd.', 'Dita 5: Kohë e lirë dhe kthim; lër mjaft kohë për transferimin në aeroport.'] },
  CDG: { name: 'Parisi', country: 'Franca', why: 'Një itinerar qytetar me ditë të veçanta për Senën, zonën e muzeve dhe Montmartrin.', bestFor: 'Shëtitje qytetare, art dhe arkitekturë', dailyPlan: ['Dita 1: Planifiko një shëtitje rreth Kullës Eifel dhe përgjatë Senës sipas ritmit tënd.', 'Dita 2: Lër kohë për zonën e Luvrit; nëse hyn në muze, kontrollo rezervimet dhe kushtet e vizitës.', 'Dita 3: Eksploro rrugicat e Montmartrit dhe lër kohë të lirë për transferimin e kthimit.'] },
  JFK: { name: 'Nju-Jorku', country: 'Shtetet e Bashkuara', why: 'Një plan fillestar që mund ta përshtatësh me Midtown, Central Park dhe zonën e Urës së Bruklinit.', bestFor: 'Eksplorim qyteti, parqe dhe arkitekturë', dailyPlan: ['Dita 1: Eksploro Midtown dhe Grand Central Terminal; lër kohë për transportin e pushimin.', 'Dita 2: Planifiko një shëtitje në Central Park sipas kushteve, pastaj eksploro një lagje që të intereson.', 'Dita 3: Eksploro Lower Manhattan dhe zonën e Urës së Bruklinit; lër mjaft kohë për transferimin e kthimit.'] },
};

function entryFields(locale: Locale, visaSourceUrl: string, domestic = false) {
  return {
    visaStatus: translateCopy(locale, "Giriş koşullarını kontrol et", "Check entry rules", 'Kontrollo kushtet e hyrjes'),
    verifiedEntryStatus: "unknown" as const,
    visaVerifiedAt: null,
    visaSourceUrl,
    visaNote: locale === 'sq' ? (domestic ? 'Për udhëtimet brenda Turqisë, kontrollo kërkesat e identifikimit të transportuesit. Nëse vjen nga jashtë, verifiko kushtet e hyrjes për pasaportën tënde te burimi zyrtar.' : 'Para rezervimit, verifiko te burimi zyrtar kushtet e hyrjes sipas pasaportës, shtetësisë dhe datave të udhëtimit.') : domestic
      ? translateCopy(locale, "Türkiye içi yolculukta taşıyıcının kimlik koşullarını kontrol et. Yurt dışından geliyorsan pasaportuna uygun giriş koşullarını resmî kaynaktan doğrula.", "For travel within Türkiye, check your carrier's identity requirements. If arriving from abroad, confirm entry rules for your passport with the official source.", "Türkiye içi yolculukta taşıyıcının kimlik koşullarını kontrol et. Yurt dışından geliyorsan pasaportuna uygun giriş koşullarını resmî kaynaktan doğrula.")
      : translateCopy(locale, "Rezervasyon öncesinde pasaportuna, uyruğuna ve seyahat tarihine uygun giriş koşullarını resmî kaynaktan doğrula.", "Confirm entry requirements for your passport, nationality and travel dates with the official source before booking.", "Rezervasyon öncesinde pasaportuna, uyruğuna ve seyahat tarihine uygun giriş koşullarını resmî kaynaktan doğrula."),
  };
}

function draftMetadata(locale: Locale) {
  return {
    estimatedBudget: translateCopy(locale, "Tarihe ve tercihlere bağlı", "Depends on dates and preferences", 'Varet nga datat dhe preferencat'),
    scores: { budget: 0, visaEase: 0, firstTime: 0, transport: 0, overall: 0 },
    warnings: [translateCopy(locale, "Başlangıç planı: ziyaret ve ulaşım saatlerini seyahat tarihin için kontrol et.", "Starting itinerary: check opening times and transport for your travel dates.", 'Plan fillestar: kontrollo oraret e hapjes dhe transportin për datat e udhëtimit.')],
  };
}

function buildDraft(draft: DestinationDraft, locale: Locale): RouteSuggestion {
  const index = locale === "tr" ? 0 : 1;
  const sq = locale === 'sq' ? DRAFTS_SQ[draft.code] : undefined;
  return translateBundledCopy(locale, {
    name: sq?.name || draft.name[index], country: sq?.country || draft.country[index], cityOrRegion: sq?.name || draft.name[index], destinationCode: draft.code,
    why: sq?.why || draft.why[index], ...entryFields(locale, draft.visaSourceUrl, draft.code === "NAV" || draft.code === "IST"),
    ...draftMetadata(locale), idealDuration: `${draft.days} ${translateCopy(locale, "gün", "days", 'ditë')}`,
    bestFor: sq?.bestFor || draft.bestFor[index], difficulty: translateCopy(locale, "Tempona göre düzenle", "Adapt to your pace", 'Përshtate me ritmin tënd'), firstTimeFriendly: false,
    transportEase: translateCopy(locale, "Yerel transferleri planla", "Plan local transfers", 'Planifiko transferimet lokale'),
    safetyNote: translateCopy(locale, "Açık hava etkinlikleri öncesinde yerel yönlendirmeleri ve hava durumunu kontrol et.", "Check local guidance and weather before outdoor activities.", 'Kontrollo udhëzimet lokale dhe motin para aktiviteteve në natyrë.'),
    dailyPlan: [...(sq?.dailyPlan || draft.dailyPlan[index])],
  });
}

/** Stable card order and correct destination identity for onBuildRoute(route).
 * scores=0 denotes unscored editorial drafts; do not display it as a match %.
 * Every call returns independent objects so saved/user-edited plans stay isolated. */
export function homeDestinations(locale: Locale = "tr"): RouteSuggestion[] {
  const routes = DRAFTS.map(draft => buildDraft(draft, locale));
  const rome = routeByDestinationCode("FCO", locale);
  if (rome) routes.push({ ...rome, ...entryFields(locale, "https://vistoperitalia.esteri.it/"), ...draftMetadata(locale) });
  return routes;
}

/** Build only the requested fallback after checking the curated route catalogue. */
export function homeDraftByCode(code: string, locale: Locale): RouteSuggestion | null {
  const draft = DRAFTS.find(item => item.code === code) ?? SEARCH_DRAFTS.find(item => item.code === code);
  return draft ? buildDraft(draft, locale) : null;
}

/** Additional search destinations do not alter the four featured Home cards. */
export function homeSearchDestinations(locale: Locale = "tr"): RouteSuggestion[] {
  return [...homeDestinations(locale), ...SEARCH_DRAFTS.map(draft => buildDraft(draft, locale))];
}
