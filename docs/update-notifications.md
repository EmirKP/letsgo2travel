# Güncelleme duyuruları

## Kullanıcı izni

Giriş yapmış kullanıcı, **Profil → Tercihler ve gizlilik → Bildirimler → Bu cihaz** altında önce telefon bildirimlerini, ardından **Güncelleme duyuruları** seçeneğini açar. İkinci seçenek başlangıçta kapalıdır. Telefon izni, fiyat alarmı veya başka bir cihazdaki tercih bu izni vermez. Mevcut 1.4.3 sürümünde bu seçenek yoktur.

Kullanıcı tercihini aynı yerden kaldırabilir. Kayıtlı cihazın sistem bildirim izni sonradan kapatılsa da duyuru izni kaldırılabilir. Sunucuya ulaşılmazsa kullanıcıya yeniden kontrol seçeneği gösterilir. Sunucuda cihaz kaydı kapatılınca, hesap değişince veya eski bir paket sürüm bilgisiz kayıt yapınca duyuru izni sıfırlanır. Sunucu cihazın en son bildirdiği dil ve sürümü kullanır.

## Yayına hazırlık

1. Web projesinin yerel derlemesinde Next.js 16.4.3 için çıkan güvenlik uyarısını yayın öncesinde değerlendir ve güvenlik düzeltmesini doğrula.
2. Önce test ortamında, mevcut `push_devices` tablosunun üzerine `supabase/migrations/20261217210000_update_notifications.sql` geçişini uygula. Ardından sunucu ve yönetim paneli değişikliklerini aynı sürümde yayımla. Cihaz kayıt uç noktası yeni sütunları kullanır. Geçiş tek başına gönderim başlatmaz.
3. iOS için mevcut APNs yapılandırmasını ve production ortamını, Android için Firebase içeren paketi ve FCM sunucu yapılandırmasını doğrula. Yerel testlerde bunların yerine örnek yanıtlar kullanılır.
4. Yeni mobil pakette gerçek sürüm numarasıyla iki ayrı test cihazı kaydet. Yalnızca birinde duyuruları aç. İzole test ortamında önizlemede doğru sayıyı, bildirime dokununca doğru uygulama mağazasını ve izin kaldırılınca alıcı listesinden çıkıldığını doğrula. Üretim kullanıcılarına deneme gönderme.
5. Sunucu ve uygulama paketi yayımlandıktan sonra yalnız izin veren cihazlar, kurdukları sürümden sonraki güncellemeler için hedeflenebilir. Canlıya alma işlemi bu geliştirme çalışmasına dahil edilmedi.

## Yönetim panelinden gönderme

**Yönetim merkezi → Güncelleme duyuruları** sayfası yalnızca `super_admin` rolüne açıktır. iOS ve Android için ayrı işlem yapılır.

- Güncellemenin ilgili mağazada indirilebilir olduğunu doğrula. Bu kontrolü yönetici yapar.
- Platformu ve yayımlanan sürümü seçip **Önizle** düğmesine bas. Dil önizlemelerini ve **Kalan** cihaz sayısını kontrol et. Önizleme 15 dakika geçerlidir. Önizleme sonrası yeni izin veren cihazlar ancak yeni bir önizlemeye dahil olabilir.
- Onay kutusunu işaretledikten sonra **Duyuruyu gönder** düğmesine bas. Panel açıkken her seferinde en fazla 10 cihaz işlenir. Durdurma isteği mevcut gruptan sonra uygulanır. Devam etmek için yeniden önizle.
- Her grup gönderilmeden hemen önce izin, hesap bağlamı ve son bildirilen sürüm denetlenir. Sağlayıcıya iletilmiş mesaj geri alınamaz. Aynı cihaz kaydı ve sürüm için tek deneme yapılır. Yanıt alınamadığında yinelenen bildirim riskini önlemek için otomatik tekrar yapılmaz.
- Sayaçlar platform ve sürüm bazında önceki denemeleri de içerir. **Sağlayıcı kabul etti** teslim veya okunma onayı vermez. **Sonucu belirsiz** satırı, işlemi süren veya kesin yanıtı alınamayan kayıtları içerir.

## Yerel kontroller

`node --test tests/update-notifications-db.mjs tests/update-notifications-api.mjs tests/mobile-release-push.mjs` komutu geçici veritabanı ve benzetilmiş cihazlarla çalışır. Yönetici ekranının tarayıcı testi `node --test tests/admin-update-page.mjs` ile çalışır. Bu test için Playwright ve Chromium gerekir. Harici Playwright kurulumunun yolu `PLAYWRIGHT_MODULE` ile verilebilir.
