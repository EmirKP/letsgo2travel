import type { Metadata } from "next";
import TravelServiceGuide from "@/app/components/TravelServiceGuide";

export const metadata: Metadata = {
  title: "Yurt Dışı eSIM",
  description: "eSIM paketlerini kapsama, veri miktarı ve geçerlilik süresine göre karşılaştır.",
  alternates: { canonical: "/esim" },
};

export default function EsimPage() {
  return (
    <TravelServiceGuide
      placement="web-partners-airalo"
      category="Yurt dışı internet"
      title="Seyahatin için eSIM seç"
      intro="eSIM ile fiziksel kart takmadan mobil internete bağlanabilirsin. Haritayı açmak, mesajlaşmak ve yol boyunca çevrimiçi kalmak için ne kadar veriye ihtiyacın olacağını düşün."
      tips={[
        ["Telefonunu kontrol et", "Cihazının eSIM desteklediğini ve farklı bir operatörle kullanılabildiğini doğrula."],
        ["Paketleri karşılaştır", "Gideceğin ülkeleri, veri miktarını ve geçerlilik süresini kontrol et. Fiyatı kendi operatörünün yurt dışı paketiyle karşılaştır."],
        ["Kurulum zamanını seç", "Paketin süresi kurulumda mı, ilk bağlantıda mı başlıyor? Sağlayıcının talimatlarını okuyup QR kodunu veya uygulamasını hazırla."],
      ]}
      next={["/seyahat-kokpiti", "Seyahat hazırlıklarını kontrol et"]}
    />
  );
}
