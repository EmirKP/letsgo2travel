import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";
import TravelOffer from "@/app/components/TravelOffer";
import styles from "@/app/components/travel-offer.module.css";

export const metadata: Metadata = {
  title: "Seyahat Partnerleri",
  description: "Konaklama, eSIM ve aktiviteler için bağımsız sağlayıcılar ve seyahat rehberleri.",
  alternates: { canonical: "/partnerler" },
};

export default function PartnersPage() {
  return (
    <section className={`l2t-container ${styles.service}`}>
      <div className={styles.intro}>
        <p className={styles.kicker}><Compass aria-hidden size={18} /> Bağımsız sağlayıcılar</p>
        <h1>Seyahat partnerleri</h1>
        <p>Otelini, internet paketini veya turunu seçtiğinde sağlayıcının sitesi yeni sekmede açılır. Fiyat, ödeme ve iptal koşullarını sağlayıcı belirler.</p>
        <p>LetsGo2Travel ödeme almaz ve bilet düzenlemez. Komisyon alabileceğimiz bağlantıları “Bu reklam hakkında” bölümünde belirtiyoruz.</p>
      </div>
      <div className={styles.grid}>
        <TravelOffer placement="web-partners-booking" directory />
        <TravelOffer placement="web-partners-airalo" directory />
        <TravelOffer placement="web-partners-getyourguide" directory />
      </div>
      <nav className={styles.links} aria-label="Seyahat rehberleri">
        <Link href="/"><ArrowLeft aria-hidden size={17} />Ana sayfaya dön</Link>
        <Link href="/oteller">Konaklama rehberi</Link>
        <Link href="/esim">eSIM rehberi</Link>
        <Link href="/turlar">Tur ve müze rehberi</Link>
      </nav>
    </section>
  );
}
