// The placement alone determines the creative. Never pass a trip, country,
// search, account, location, advertising ID or visitor identifier here.
type Locale = "tr" | "en" | "sq" | "ro";
type Provider = "booking" | "airalo" | "getyourguide";
type Copy = Record<Locale, readonly [headline: string, description: string, cta: string]>;
type OfferSettings = {
  bookingAffiliateUrl?: string;
  airaloAffiliateUrl?: string;
  getYourGuideAffiliateUrl?: string;
};

const placements = {
  "mobile-home": "airalo",
  "mobile-city": "getyourguide",
  "web-home": "booking",
  "web-country": "getyourguide",
  "web-partners-booking": "booking",
  "web-partners-airalo": "airalo",
  "web-partners-getyourguide": "getyourguide",
} as const;
export type TravelOfferPlacement = keyof typeof placements;
export type TravelOffer = {
  id: string; provider: Provider; brand: string; headline: string; description: string;
  cta: string; href: string; label: string; disclosure: string; closeLabel: string; infoLabel: string;
};

type Creative = {brand:string; setting:keyof OfferSettings; url:string; text:Copy};
const offers: Record<Provider,Creative> = {
  airalo: {
    brand: "Airalo", setting: "airaloAffiliateUrl", url: "https://www.airalo.com/",
    text: {
      tr: ["İnternetin yola hazır mı?", "Seyahatin için eSIM paketlerini ve kapsama alanını karşılaştır.", "Paketleri incele"],
      en: ["Connected on arrival", "Compare eSIM plans and coverage for your trip.", "Explore plans"],
      sq: ["Internet sapo të mbërrish", "Krahaso paketat eSIM dhe mbulimin për udhëtimin tënd.", "Shiko paketat"],
      ro: ["Internet de la sosire", "Compară pachetele eSIM și acoperirea pentru călătorie.", "Vezi pachetele"],
    },
  },
  getyourguide: {
    brand: "GetYourGuide", setting: "getYourGuideAffiliateUrl", url: "https://www.getyourguide.com/",
    text: {
      tr: ["Şehri bir rehberle keşfet", "Yürüyüş turlarını ve müze biletlerini incele.", "Turlara göz at"],
      en: ["Explore with a local guide", "Browse walking tours and museum tickets.", "Explore tours"],
      sq: ["Zbulo qytetin me një guidë", "Shiko ture në këmbë dhe bileta për muze.", "Shiko turet"],
      ro: ["Descoperă orașul cu un ghid", "Vezi tururi pe jos și bilete la muzee.", "Vezi tururile"],
    },
  },
  booking: {
    brand: "Booking.com", setting: "bookingAffiliateUrl", url: "https://www.booking.com/index.tr.html",
    text: {
      tr: ["Nerede kalmak istersin?", "Konaklama seçeneklerini haritadaki konumuna, fiyatına ve iptal koşullarına göre karşılaştır.", "Konaklama ara"],
      en: ["Where will you stay?", "Compare stays by location, price and cancellation terms.", "Find a stay"],
      sq: ["Ku do të qëndrosh?", "Krahaso çmimet, vendndodhjen dhe kushtet e anulimit.", "Gjej akomodim"],
      ro: ["Unde vrei să stai?", "Compară cazările după locație, preț și condițiile de anulare.", "Caută cazare"],
    },
  },
};

const ui:Record<Locale, readonly string[]> = {
  tr: ["Reklam","Reklamı 7 gün gizle","Bu reklam hakkında","Bağlantı sağlayıcının sitesini açar. Fiyatı, ödemeyi ve iptal koşullarını sağlayıcı yönetir. Bu alan sayfaya göre seçilir.","Bu bağlantı üzerinden yapılan alışverişten komisyon alabiliriz."],
  en: ["Ad","Hide ad for 7 days","About this ad","This opens the provider’s site. The provider handles pricing, payments and cancellations. The ad is chosen by page.","We may earn a commission on purchases through this link."],
  sq: ["Reklamë","Fshihe reklamën për 7 ditë","Rreth reklamës","Hapet faqja e ofruesit. Ofruesi menaxhon çmimet, pagesat dhe anulimet. Reklama zgjidhet sipas faqes.","Mund të marrim komision nga blerjet përmes kësaj lidhjeje."],
  ro: ["Reclamă","Ascunde reclama 7 zile","Despre această reclamă","Se deschide site-ul furnizorului. Acesta gestionează prețurile, plățile și anulările. Reclama este aleasă în funcție de pagină.","Putem primi un comision pentru cumpărăturile prin acest link."],
};

function providerLink(value:string, creative:Creative) {
  if(typeof value!=="string" || value.length>2048 || !/^https:\/\/[a-z\d.-]+(?:[/?]|$)/i.test(value) ||
    /[\s\\#]/.test(value) || Array.from(value).some(ch=>ch.charCodeAt(0)<32))return null;
  try {
    const parsed=new URL(value);
    const host=new URL(creative.url).hostname;
    if(parsed.protocol!=="https:" || parsed.username || parsed.password || parsed.port ||
      (parsed.hostname!==host && parsed.hostname!==host.slice(4)))return null;
    // Only public storefront paths and static campaign identifiers. Reject
    // unknown or repeated parameters instead of forwarding them to a partner.
    if (!/^\/(?:[\w-]+\/)*[\w-]*(?:\.html|\.tr\.html)?$/.test(parsed.pathname)) return null;
    const allowed = new Set(["partner_id","affiliate_id","aid","cmp","utm_source","utm_campaign","utm_medium","ref","label"]);
    for (const [name,token] of parsed.searchParams) {
      if (!allowed.delete(name) || !/^[\w-]{1,80}$/.test(token)) return null;
    }
    return parsed.href;
  } catch { return null; }
}

export function getTravelOffer(placement:TravelOfferPlacement, locale:Locale, settings:OfferSettings={}):TravelOffer|null {
  if(!Object.hasOwn(placements,placement)||!Object.hasOwn(ui,locale))return null;
  const provider=placements[placement];
  const creative=offers[provider];
  const value=settings[creative.setting];
  const href=providerLink(value===undefined ? creative.url : value,creative);
  if(!href)return null;
  const [headline,description,cta]=creative.text[locale];
  const [label,closeLabel,infoLabel,detail,commission]=ui[locale];
  return {id:placement,provider,brand:creative.brand,headline,description,cta,href,label,
    disclosure:href===creative.url ? detail : detail+" "+commission,closeLabel,infoLabel};
}

const hideFor=7*86400000;
const key=(id:string)=>"l2t.offer.hidden.v1:"+id;
// Only used when a site cannot persist the preference. Entries are bounded
// by the fixed set of placements and die with this document.
const temporaryDismissals = new Map<string,number>();

function activeUntil(until:number) {
  const now=Date.now();
  return Number.isSafeInteger(until)&&until>now&&until<=now+hideFor;
}

// A timestamp per placement is a device preference, never an impression or user log.
export function isOfferHidden(id:string) {
  if(!Object.hasOwn(placements,id))return false;
  try {
    return activeUntil(Number(localStorage.getItem(key(id))));
  } catch { return false; }
}

export function isOfferDismissed(id:string) {
  return activeUntil(temporaryDismissals.get(id) ?? 0) || isOfferHidden(id);
}

export function hideOffer(id:string) {
  if(!Object.hasOwn(placements,id))return;
  const until=Date.now()+hideFor;
  try {
    localStorage.setItem(key(id),String(until));
    if(localStorage.getItem(key(id))===String(until)){
      temporaryDismissals.delete(id);
      return;
    }
  } catch { /* Blocked storage or quota. Keep the choice during navigation. */ }
  temporaryDismissals.set(id,until);
}
