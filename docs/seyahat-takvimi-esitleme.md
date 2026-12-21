# Hazırlık takvimi için iki yönlü eşitleme tasarımı

## Bugünkü davranış

`travelPrep.ts` hazırlık görevlerini tüm gün etkinliği olarak bir takvim dosyasına aktarıyor. Dışa aktarma tamamlandıktan sonra uygulama değişiklikleri izlemiyor. Mevcut dosyadaki gün ve görev türünden üretilen kimlik, aynı tarihte iki farklı yolculuğun görevlerini ayırmaya uygun değil. Eski etkinlikler otomatik olarak sahiplenilmeyecek.

## Kullanıcı ne görecek?

1. Varsayılan olarak yalnızca dosya paylaşımı sunulur. “Takvimle eşitle” seçilirse hangi yolculuğun hangi takvimde izleneceği, uygulamanın ne okuyacağı ve ne değiştireceği açıklanır. İzin reddedilirse dosya paylaşımı çalışmaya devam eder.
2. İlk eşitlemede kullanıcı tarihleri ve eklenecek görevleri önizler. Kayıtlar yeni bir LetsGo2Travel takvimine veya açıkça seçilen takvime eklenir. Kapsam yalnızca kullanıcının bağladığı hazırlık görevleridir. Kişiler, konum, bilet, rezervasyon kodu, dosyalar ve özel notlar aktarılmaz.
3. Bağlı bir görevin tarihi tek tarafta değiştiğinde diğer tarafta aynı görev güncellenir. Takvimdeki bir değişiklik seyahat veya uçuş tarihini değiştirmez. Seyahat tarihi değişince elle taşınmış görevler için yeniden onay gösterilir.
4. Bir görevi silerken “Yalnız bağlantıyı kaldır” ve “İki taraftan kaldır” ayrı seçeneklerdir. Takvimden kaldırılmış bir görevi uygulama kendiliğinden yeniden oluşturmaz. Yolculuk silme işlemi dış takvimde toplu silme başlatmaz.
5. Eşitlemeyi durdurmak yeni işlemleri ve bekleyen yazmaları durdurur. Oturum değiştirilince yeni hesap eski hesaptaki bağlara ulaşamaz. Takvimdeki kopyalar ancak açıkça seçilirse kaldırılır.

## Kayıt ve çakışma kuralları

Her hesap ve cihaz için yolculuk kimliği, kalıcı görev kimliği, takvim kimliği, olay kimliği, son ortak tarih ve iki tarafın sürümleri tutulur. İzin kaybı, takvim değişimi ve çevrimdışı okuma hatası “silindi” sayılmaz. Tarih yerel takvim günü olarak saklanır. Yaz saati değiştiğinde UTC dönüşümüyle gün kaydırılmaz.

| Uygulama | Takvim | Sonuç |
| --- | --- | --- |
| Aynı | Aynı | Yazma yok |
| Taşınmış | Aynı | Olayın kimliğini ve son sürümünü doğrula, yalnız günü değiştir |
| Aynı | Taşınmış | Yeni günü uygulamadaki göreve al |
| Aynı güne taşınmış | Aynı güne taşınmış | Ortak tarihi güncelle, ikinci olay üretme |
| Farklı günlere taşınmış | Farklı günlere taşınmış | İki tarihi göster, seçim yapılmadan yazma |
| Silinmiş | Taşınmış | Her iki sürümü göster, silmeye öncelik verme |
| Mevcut | Erişim kaybı veya belirsiz | Bağı koru, erişimi yeniden iste |
| İki tarafta silinmiş | Silinmiş | Bekleyen tekrarları iptal et, bağlantıyı kaldır |

Bekleyen işlem için aynı işlem kimliği korunur. Bağlantı geri geldiğinde önce iki taraf tekrar okunur. Hedef zaten aynı güne güncellendiyse tekrar yazılmaz. Farklı bir hesaba geçişte eski isteğin yanıtı atılır. Silinmiş olayın kimliği yeniden kullanılırsa uygulama sahipliği doğrulanmadan işlem yapılmaz.

## Açmadan önce

İki fiziksel platformda izin reddi, iptal, saat dilimi değişimi, iki seyahatin aynı güne denk gelmesi, yinelenen teslim, çevrimdışı düzenleme, hesap geçişi ve silme senaryoları denenmeli. Bu tasarım takvim erişimi istemez ve otomatik eşitlemeyi açmaz.
