import Image from "next/image";
import { ArrowUpRight, Info } from "lucide-react";
import { siteSettings } from "@/lib/affiliate";
import { getTravelOffer, type TravelOfferPlacement } from "@/lib/travelOffers";
import TravelOfferFrame from "./TravelOfferFrame";
import styles from "./travel-offer.module.css";

const photos = {
  booking: "/destinations/italy/venice-hero-v26.jpg",
  airalo: "/design/coastal-traveler.webp",
  getyourguide: "/destinations/paris-louvre.jpg",
};

type Props = {
  placement: Extract<TravelOfferPlacement, `web-${string}`>;
  className?: string;
} & ({ directory: true; returnFocusId?: never } | { directory?: false; returnFocusId: string });

export default function TravelOffer({ placement, directory, className, returnFocusId }: Props) {
  const offer = getTravelOffer(placement, "tr", siteSettings);
  if (!offer) return null;

  const content = <>
    <div className={styles.photo} aria-hidden="true">
      <Image src={photos[offer.provider]} alt="" fill loading="lazy"
        className={offer.provider === "getyourguide" ? styles.skyline : undefined}
        sizes={directory ? "(max-width: 780px) 100vw, (max-width: 1240px) 33vw, 400px"
          : "(max-width: 660px) 100vw, (max-width: 1380px) 38vw, 520px"} />
    </div>
    <div className={styles.copy}>
      <div className={styles.byline}>
        <span>{offer.label}</span>
        <strong>{offer.brand}</strong>
      </div>
      <h2>{offer.headline}</h2>
      <p>{offer.description}</p>
      <div className={styles.actions}>
        <a href={offer.href} target="_blank" rel="sponsored nofollow noopener noreferrer"
           referrerPolicy="no-referrer">
          {offer.cta}<ArrowUpRight aria-hidden size={18} />
          <span className="l2t-sr-only"> {offer.brand} yeni sekmede açılır</span>
        </a>
        <details>
          <summary><Info size={16} aria-hidden />{offer.infoLabel}</summary>
          <p>{offer.disclosure}</p>
        </details>
      </div>
    </div>
  </>;
  const label = `${offer.label} · ${offer.brand}`;
  // The directory is a deliberately opened list of providers. It stays usable
  // even when the visitor has dismissed the contextual recommendation.
  if (directory) {
    return <article aria-label={label} className={`${styles.card} ${styles.tile}`}>{content}</article>;
  }
  return (
    <TravelOfferFrame key={placement} placement={placement} label={label} closeLabel={offer.closeLabel}
      className={`${styles.card} ${styles.banner} ${className || ""}`} returnFocusId={returnFocusId}>
      {content}
    </TravelOfferFrame>
  );
}
