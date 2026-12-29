// Node 24. Read only the five public build settings, never .env files or account data.
import { getTravelOffer } from "../lib/travelOffers.ts";
import { resolveMobilePublicConfig } from "./mobile-public-config.mjs";

const fields = [
  ["mobile-home", "VITE_AIRALO_OFFER_URL", "airaloAffiliateUrl"],
  ["mobile-city", "VITE_GYG_OFFER_URL", "getYourGuideAffiliateUrl"],
  ["web-home", "NEXT_PUBLIC_BOOKING_AFFILIATE_URL", "bookingAffiliateUrl"],
  ["web-country", "NEXT_PUBLIC_GYG_AFFILIATE_URL", "getYourGuideAffiliateUrl"],
  ["web-partners-booking", "NEXT_PUBLIC_BOOKING_AFFILIATE_URL", "bookingAffiliateUrl"],
  ["web-partners-airalo", "NEXT_PUBLIC_AIRALO_AFFILIATE_URL", "airaloAffiliateUrl"],
  ["web-partners-getyourguide", "NEXT_PUBLIC_GYG_AFFILIATE_URL", "getYourGuideAffiliateUrl"],
];

for (const [placement, field, key] of fields) {
  const direct = getTravelOffer(placement, "tr");
  const mobile = placement.startsWith("mobile-");
  const value = mobile ? process.env[field]?.trim() : process.env[field];
  let status;
  try {
    const options = mobile
      ? resolveMobilePublicConfig({ [field]: value }, { production: false }).travelOffers
      : value ? { [key]: value } : {};
    const active = getTravelOffer(placement, "tr", options);
    if (value === "off" && !active) status = "kapalı";
    else if (!active) throw new Error();
    else if (direct.href === active.href) status = "genel bağlantı";
    else status = "özel bağlantı, gelir doğrulanmadı";
  } catch {
    status = "geçersiz ayar (" + field + ")";
    process.exitCode = 1;
  }
  console.log([placement, direct.brand, status].join(" · "));
}
