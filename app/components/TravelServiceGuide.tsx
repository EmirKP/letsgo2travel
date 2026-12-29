import Link from "next/link";
import { ArrowRight, Compass } from "lucide-react";
import type { TravelOfferPlacement } from "@/lib/travelOffers";
import TravelOffer from "./TravelOffer";
import styles from "./travel-offer.module.css";

type Props = {
  placement: Extract<TravelOfferPlacement, `web-partners-${string}`>;
  category: string;
  title: string;
  intro: string;
  tips: readonly [string, string][];
  next: [href: string, label: string];
};

export default function TravelServiceGuide({ placement, category, title, intro, tips, next }: Props) {
  return (
    <section className={`l2t-container ${styles.service}`}>
      <div className={styles.intro}>
        <p className={styles.kicker}><Compass aria-hidden size={18} /> {category}</p>
        <h1>{title}</h1>
        <p>{intro}</p>
      </div>
      <ol className={styles.tips}>
        {tips.map(([heading, text], index) => (
          <li key={heading}>
            <h2><span aria-hidden>0{index + 1}</span>{heading}</h2>
            <p>{text}</p>
          </li>
        ))}
      </ol>
      <TravelOffer placement={placement} returnFocusId="service-next-link" />
      <nav className={styles.links} aria-label="Seyahat hazırlığı">
        <Link id="service-next-link" href={next[0]}>{next[1]} <ArrowRight aria-hidden size={17} /></Link>
        <Link href="/partnerler">Tüm partnerler</Link>
      </nav>
    </section>
  );
}
