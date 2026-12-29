import Link from "next/link";
import { Mail } from "lucide-react";
import { siteSettings } from "@/lib/affiliate";
import styles from "./Footer.module.css";
import BrandLogo from "./BrandLogo";

const productLinks = [
  ["Pasaport Gücü", "/pasaport-gucu"],
  ["Rota Asistanı", "/rota-asistani"],
  ["Vize Randevu Asistanı", "/vize-randevu"],
  ["Destinasyon Keşfi", "/ulke-rehberi"],
  ["Gezgin Topluluğu", "/forum"],
  ["Ülke Rehberleri", "/ulke-rehberi"],
  ["Seyahat Blogu", "/blog"],
  ["Bütçe Hesapla", "/butce-hesapla"],
  ["Seyahat Panom", "/planlarim"],
];

const legalLinks = [
  ["Gizlilik Politikası", "/gizlilik-politikasi"],
  ["Kullanım Şartları", "/kullanim-sartlari"],
  ["KVKK Aydınlatma", "/kvkk-aydinlatma-metni"],
  ["Veri Silme Talebi", "/veri-silme-ve-hak-talebi"],
  ["Hakkımızda", "/hakkimizda"],
];

export default function Footer() {
  return (
    <footer className={styles.footer}>
      <div className={styles.main}>
        <div className={styles.brandBlock}>
          <Link href="/" className={styles.brand}>
            <BrandLogo />
          </Link>
          <p>Pasaport gücü, rota planlama, seyahat bütçesi ve gerçek gezgin deneyimleri tek seyahat platformunda.</p>
          <a href={`mailto:${siteSettings.supportEmail}`}><Mail size={16} /> {siteSettings.supportEmail}</a>
        </div>
        <div className={styles.column}>
          <h3>Keşfet</h3>
          {productLinks.map(([label, href]) => <Link href={href} key={`${href}:${label}`}>{label}</Link>)}
        </div>
        <div className={styles.column}>
          <h3>Yasal</h3>
          {legalLinks.map(([label, href]) => <Link href={href} key={href}>{label}</Link>)}
        </div>
        <div className={styles.column}>
          <h3>Seyahate hazırlık</h3>
          <Link href="/oteller">Konaklama rehberi</Link>
          <Link href="/esim">eSIM rehberi</Link>
          <Link href="/turlar">Tur ve müze rehberi</Link>
        </div>
      </div>
      <div className={styles.bottom}>
        <span>© {new Date().getFullYear()} LetsGo2Travel</span>
        <span>Fiyat ve vize bilgilerini seyahat öncesinde resmi kaynaklardan doğrulayın.</span>
      </div>
    </footer>
  );
}
