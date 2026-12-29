import type { Metadata } from "next";
import TravelServiceGuide from "@/app/components/TravelServiceGuide";

export const metadata: Metadata = {
  title: "Otel Bul",
  description: "Seyahat rotana göre otel ve konaklama seçeneklerini karşılaştır.",
  alternates: { canonical: "/oteller" },
};

export default function HotelsPage() {
  return (
    <TravelServiceGuide
      placement="web-partners-booking"
      category="Konaklama"
      title="Rotana uygun oteli bul"
      intro="Konaklayacağın semti seçerken günün ilk ve son duraklarını haritada bul. Ulaşım süresini ve masrafını da hesaba katarak seçenekleri karşılaştır."
      tips={[
        ["Semti incele", "En yakın durağa yürüme süresine ve akşam dönüşünde kullanabileceğin ulaşım seçeneklerine bak."],
        ["Son yorumları oku", "Konaklayacağın oda tipini seçip yakın tarihli yorumlarda temizlik, gürültü ve giriş saatiyle ilgili deneyimleri incele."],
        ["Toplamı kontrol et", "Vergi ve ek ücretlerle birlikte tüm gecelerin toplamına bak. Ücretsiz iptal varsa son tarihi ve yerel saati not et."],
      ]}
      next={["/butce-hesapla", "Seyahat bütçeni hesapla"]}
    />
  );
}
