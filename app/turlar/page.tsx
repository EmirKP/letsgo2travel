import type { Metadata } from "next";
import TravelServiceGuide from "@/app/components/TravelServiceGuide";

export const metadata: Metadata = {
  title: "Turlar ve Aktiviteler",
  description: "Şehir turlarını, müze biletlerini ve günlük aktiviteleri gezi programına göre karşılaştır.",
  alternates: { canonical: "/turlar" },
};

export default function ToursPage() {
  return (
    <TravelServiceGuide
      placement="web-partners-getyourguide"
      category="Turlar ve aktiviteler"
      title="Gezi programına bir tur ekle"
      intro="İlk gün bir yürüyüş turuyla semti tanıyabilir, sonraki günlerde sevdiğin müzelere veya yerel lezzetlere daha çok zaman ayırabilirsin."
      tips={[
        ["Saati planla", "Buluşma noktasına ulaşmak için gereken süreyi hesapla. Turun bitiş yeriyle sonraki durağın arasında pay bırak."],
        ["Bileti incele", "Müze girişi, ulaşım ve rehberlik ücrete dahil mi? Turun dilini ve mobil biletin geçerli olup olmadığını kontrol et."],
        ["Koşullara bak", "Son yorumlarda turun temposuna dair deneyimleri oku. Programın değişirse hangi tarihe kadar iptal edebileceğine bak."],
      ]}
      next={["/rota-asistani", "Günlük rotanı hazırla"]}
    />
  );
}
