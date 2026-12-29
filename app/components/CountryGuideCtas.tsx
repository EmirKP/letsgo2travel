import Link from "next/link";
import { Compass, Hotel, MapPinned, MessageCircle, ShieldCheck, Wifi } from "lucide-react";
import type { CountryGuide } from "@/lib/types";
import TravelOffer from "./TravelOffer";
import styles from "./travel-offer.module.css";

export default function CountryGuideCtas({ country }: { country: CountryGuide }) {
  const forumHref = `/forum/ulke/${country.slug}`;
  const askHref = `/forum/yeni?country=${encodeURIComponent(country.slug)}&countryName=${encodeURIComponent(country.country_name)}&kategori=ulke-bazli-sorunlar&title=${encodeURIComponent(`${country.country_name} hakkında soru sormak istiyorum`)}`;
  const verifyHref = `/profil/dogrulamalar?country=${encodeURIComponent(country.slug)}`;

  return <>
    <section className={`l2t-container l2t-country-action-panel ${styles.guidePanel}`} aria-labelledby="country-actions-title">
      <div className={`l2t-country-action-copy ${styles.introText}`}>
        <p className={styles.kicker}>Sıradaki adım</p>
        <h2 id="country-actions-title">{country.country_name} planını tamamla</h2>
        <p>Gezginlere sor, rotanı hazırla ve biletini aldığında uçuşunu Seyahat Kokpiti’ne ekle.</p>
      </div>

      <div className={`l2t-country-action-grid ${styles.guideGrid}`}>
        <Link className="l2t-country-action-card l2t-country-action-card-primary" href="/seyahat-kokpiti">
          <span className="l2t-country-action-icon"><Compass aria-hidden size={22} /></span>
          <strong>Bu ülke için plan oluştur</strong>
          <small>{country.country_name} seyahatini Seyahat Kokpiti’nde planla ve takip et.</small>
          <em>Plan oluştur →</em>
        </Link>
        <Link className="l2t-country-action-card l2t-country-action-card-community" href={forumHref}>
          <span className="l2t-country-action-icon"><MessageCircle aria-hidden size={22} /></span>
          <strong>Gezgin yorumlarını oku</strong>
          <small>{country.country_name} için gezginlerin sorularını ve yanıtlarını incele.</small>
          <em>Foruma git →</em>
        </Link>
        <Link className="l2t-country-action-card" href={verifyHref}>
          <span className="l2t-country-action-icon"><ShieldCheck aria-hidden size={22} /></span>
          <strong>Ben de gittim, doğrula</strong>
          <small>Ülkeyi doğrula, yorum yaz ve Kaşifler Ligi puanı kazan.</small>
          <em>Doğrulama başlat →</em>
        </Link>
      </div>

      <div className={`l2t-country-action-footer ${styles.guideFooter}`}>
        <Link href={askHref}><MessageCircle aria-hidden size={16} /> Bu ülke hakkında soru sor</Link>
        <Link href="/vizesiz-ulkeler"><MapPinned aria-hidden size={16} /> Benzer kolay rotaları gör</Link>
        <Link href="/oteller"><Hotel aria-hidden size={16} /> Konaklama rehberi</Link>
        <Link id="country-esim-link" href="/esim"><Wifi aria-hidden size={16} /> eSIM rehberi</Link>
      </div>
    </section>
    <TravelOffer placement="web-country" className={`l2t-container ${styles.guideOffer}`} returnFocusId="country-esim-link" />
  </>;
}
