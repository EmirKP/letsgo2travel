# Seyahat reklam alanları

Uygulama ve web, içeriği sayfadaki sabit konuma göre seçer. Reklamı kişiye göre seçmek için gezi, şehir adı, arama, konum veya hesap bilgisi kullanılmaz. Yeni kartlar görüntülenirken sağlayıcıya istek gitmez. Bağlantı ancak kullanıcı sağlayıcının düğmesini seçince açılır. Bu düzen gelir, üyelik veya reklam ağı onayı sağlamaz.

| Alan | Sağlayıcı | Herkese açık derleme ayarı |
| --- | --- | --- |
| Mobil Keşfet | Airalo | `VITE_AIRALO_OFFER_URL` |
| Mobil şehir ayrıntısı | GetYourGuide | `VITE_GYG_OFFER_URL` |
| Web ana sayfa ve otel rehberi | Booking.com | `NEXT_PUBLIC_BOOKING_AFFILIATE_URL` |
| Web ülke ve tur rehberi | GetYourGuide | `NEXT_PUBLIC_GYG_AFFILIATE_URL` |
| Web eSIM rehberi | Airalo | `NEXT_PUBLIC_AIRALO_AFFILIATE_URL` |

Ana sayfada aktif gezi, yükleme, bağlantı sorunu veya başarısız gezi sorgusu varken mobil reklam gösterilmez. İnternet kesilince hem uygulamada hem sitede bağlamsal reklam kartları gizlenir. İsteğe bağlı hizmet dizini ayrı kalır. Alt bilgideki bağlantılar site içi rehberlere gider.

Bir alan kapatıldığında cihaz yalnızca o alanın yedi gün sonraki bitiş zamanını saklar. Mobil ana sayfa ile şehir ayrıntısı ayrı tercihlerdir. Webde bir ülke rehberindeki tercih tüm ülke rehberleri için geçerlidir. Depolama engelliyse veya doluysa tercih aynı oturumda ekranlar arasında geçiş yaparken korunur. Bu durumda sayfa yeniden yüklendiğinde veya uygulama tamamen kapatıldığında tercih kaybolabilir. Bağlantı veya görünürlük değiştiğinde kartın durumu yeniden kontrol edilir.

## Devreye alma kontrolü

1. Boş ayarlarda genel sağlayıcı sayfası açılır. Tek alan grubunu kapatmak için ilgili ayara `off` yazılır. Bu ayar yalnız tablodaki yeni kartlar ve dizin bağlantıları içindir. Kokpitin önceki eSIM ve transfer ayarları ayrı değerlendirilir.
2. Yalnız hesabın onaylı ve herkese açık kampanya bağlantısını kullan. Desteklenen HTTPS alan adları booking.com, airalo.com ve getyourguide.com ile bunların www biçimleridir. Sağlayıcıyla alan adı eşleşmelidir. Anahtar, e-posta, konum veya kişiye özel değer ekleme. Mobilde kabul edilen sabit parametreler `partner_id`, `affiliate_id`, `aid`, `cmp`, `utm_source`, `utm_campaign`, `utm_medium` ve `ref`. Webde bunlara ek olarak `label` desteklenir.
3. Node 24 ile derleme sürecinde kullanılacak ortamdan `node scripts/check-travel-offers.mjs` çalıştır. Denetim ağ isteği yapmaz, dosyadan ayar okumaz ve URL yazdırmaz. Geçersiz ayarda hata koduyla döner. Özel bağlantı sonucu, kampanyanın onaylandığını veya gelir getirdiğini kanıtlamaz.
4. `node --test tests/travel-offers.mjs tests/mobile-travel-offer.mjs tests/web-travel-offer.mjs tests/mobile-public-config.test.mjs` ile kontrolleri çalıştır. Ayarlar derleme sırasında sabitlenir. Değişiklik sonrası yeni derleme gerekir.
5. Yayımdan önce ödeme ve iptal koşullarının sağlayıcıya ait olduğu açıklamasını, etiketleri, gerçek cihazda geri dönüşü ve onaylı hedefleri kontrol et. Testlerde gerçek satış veya reklam tıklaması üretme.
