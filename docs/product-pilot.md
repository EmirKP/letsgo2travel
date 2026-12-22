# LetsGo2Travel ürün pilotu

Bu araç, ana plandaki 21 göstergeyi bir dönem için yerel olarak değerlendirir. Girdi, izinli kullanıcıların önceden toplanmış sayılarından veya deneme sayılarından oluşur. Araç ağ çağrısı yapmaz, kullanıcı izlemez, ödeme almaz ve özellik açmaz.

**Bugünkü karar** için gerçek, izinli sayaçlar ve önceden seçilmiş hedefler gerekir. Bunlar gelene kadar ücretsiz plan kaydı, pasaport, albüm ve güvenlik bilgilerine erişim korunmalı. İlgi denemesinde rota kaydından sonra isteyen kişiye ek rota alternatifleri gösterilebilir. Bunun gönüllü ve ücretsiz bir deneme olduğu açıkça belirtilmeli. Bir düğmeye dokunmak ücretli üyeliğe geçiş sayılmaz.

## Bilgisayarda dene

Proje kökünde aşağıdaki PowerShell örneğini çalıştır. Tüm sayılar ve eşikler yapaydır. Karar hedefi veya ölçülmüş ürün sonucu olarak kullanılmamalıdır.

```powershell
@'
{
  "consentedAggregates": true,
  "currency": "EUR",
  "rates": {
    "return1d": {"hits": 30, "eligible": 100},
    "return7d": {"hits": 20, "eligible": 80},
    "return30d": {"hits": 0, "eligible": 0},
    "routeSave": {"hits": 40, "eligible": 60},
    "sessionCrash": {"hits": 1, "eligible": 1000}
  },
  "totals": {"dau": 46, "mau": 220, "sessionUsers": 40, "sumUserMeanSeconds": 3250},
  "pilotCriteria": {"minUsers": 40, "minSessions": 1000, "return1d": 30, "return7d": 25, "return30d": 20, "routeSave": 60, "sessionCrash": 0.1},
  "costs": {},
  "scenarios": []
}
'@ | node scripts/assess-product-pilot.mjs
```

Bu örnekte D7 %25, rota kaydı %66,67 ve kişi başına ortalama oturum 81,25 saniyedir. D30 için gözlem süresi dolmuş kimse yok. Bu yüzden D30 `null`, karar `insufficient` çıkar. [Tüm göstergeleri içeren örnek](../tests/product-pilot.mjs) için `full` nesnesine bak. Denetimleri `node --test tests/product-pilot.mjs` ile çalıştırabilirsin.

## Sonucu yorumla

- `percentages` içinde 14 oran yüzde olarak, `measures` içinde diğer 7 gösterge kendi biriminde döner. `missingMetrics` hesaplanamayanları listeler. Payda sıfırsa oran bilinmiyor. Ölçülmüş pay sıfır, payda pozitifse sonuç %0.
- `premiumPilot` yalnızca ücretsiz ilgi denemesini değerlendirmek içindir. `pilotCriteria` içinde D1, D7, D30 ve rota kaydı için kabul edilecek en düşük yüzdeleri, çökmeli oturum için en yüksek yüzdeyi **ölçmeden önce** belirle. Kullanıcı temelli dört göstergenin her birinin paydası en az `minUsers`, çökme paydası en az `minSessions` olmalı. Hesaplama ekranda yuvarlanan yüzdenin öncesindeki değeri kullanır.
- `insufficient` durumunda `absent` eksik ölçümleri veya hedefleri, `small` yetersiz örneklemleri gösterir. `hold` durumunda `missed` altındaki sorunları incele. `reviewFreePilot` sadece bu beş koşulun sağlandığını gösterir. Ticari karar için gerçek maliyet, talep, net gelir ve ayrıca onay gerekir. Üyelik veya reklam henüz yoksa o alanları boş bırak.
- `consentedAggregates`, `currency`, `rates`, `costs`, `scenarios` zorunlu. `totals` ve `pilotCriteria` isteğe bağlıdır. Eksik giderler `missing` içinde döner. Tüm hizmet giderleri bilinmeden dönem bakiyesi, pozitif birim katkı olmadan başa baş üye sayısı verilmez.

## 21 göstergenin ölçüm planı

Her çalıştırmada aynı rapor kapanış gününü, saat dilimini ve tek para birimini kullan. MAU için kapanış gününü içeren son 30 takvim gününü al. DAU bu aralığın son günüdür. İlgili gün ve dönem içinde kişiyi tekilleştir. Oranlarda tablo sırasıyla `rates` altındaki `hits` ve `eligible` alanlarını verir. Diğer girdiler `totals` altında yer alır. Tablodaki olaylar önerilen kayıt noktalarıdır.

| Gösterge ve alan | Ölçüm ve payda | Sonucu geliştirmek için dene |
|---|---|---|
| 1. Günlük aktif · `dau` | Son gün uygulamayı ön planda kullanan tekil kişi sayısı. Arka plan yenilemesini çıkar. | Yaklaşan geziyi doğrudan aç. |
| 2. Aylık aktif · `mau` | Son 30 günde en az bir gün aktif olan tekil kişiler. Günleri birbirine ekleme. | Kayıtlı planı sonraki oturumda görünür yap. |
| 3. D1 · `return1d` | İlk kullanımdan sonraki takvim gününde dönenler / 1. günü tam gözlenebilen yeni kişiler. | İlk rotayı daha az adımda kaydet. |
| 4. D7 · `return7d` | Tam 7. günde dönenler / 7. günü tam gözlenebilen yeni kişiler. | Haftalık hedefi uygulama içinde hatırlat. |
| 5. D30 · `return30d` | Tam 30. günde dönenler / 30. günü tam gözlenebilen yeni kişiler. | Gezi anısına tek dokunuşla dönüşü dene. |
| 6. Ortalama oturum · `meanSessionSeconds` | Kişi bazındaki ortalama ön plan saniyelerinin toplamı `sumUserMeanSeconds` / ölçülebilen kişi sayısı `sessionUsers`. | Uzun süren işlemlerde beklemeyi ayrıca incele. |
| 7. Rota oluşturma · `routeCreate` | Rota önizlemesi başarıyla oluşanlar / oluşturmayı başlatanlar. | Hatalı tarih girişini başta yakala. |
| 8. Rota kaydı · `routeSave` | Kalıcı kayıt onayı alanlar / önizleme açanlar. | Kaydet düğmesini önizlemede görünür tut. |
| 9. Gezi tamamlama · `tripComplete` | Tamamlanan gezi sayısı / başlatılmış ve planlanan bitişi geçmiş gezi sayısı. İki tarafta aynı gezileri izle. | Son gün bitirme seçeneğini göster. |
| 10. Dijital damga · `stamp` | Kaydı tamamlananlar / damga almayı başlatanlar. | Konum izni reddinde geçerli alternatifleri anlat. |
| 11. Kaşif Kartı · `share` | Tamamlandığı doğrulanan paylaşımları olanlar / paylaşımı başlatanlar. Sonuç bildirilmeyen platformları iki taraftan çıkar. | Önizlemede gizlenecek bilgileri göster. |
| 12. Topluluk · `community` | Soru, yanıt veya tepki gönderenler / topluluğu açanlar. | İlgili ülke konularını öne al. |
| 13. Güncelleme eğitimi · `tutorial` | Son adımı tamamlayanlar / aynı sürümün eğitimini başlatanlar. | Atlanan adımı kısalt. |
| 14. Webden uygulamaya · `webToApp` | Uygulamada hedef rota açılan aktarımlar / başlatılan tekil aktarımlar. Tekrar okutmayı çift sayma. | Hesap uyuşmazlığında yönlendirme göster. |
| 15. Premium dönüşüm · `premiumConversion` | İlk ücretli üyeliği doğrulananlar / aynı dönem başında ücretsiz ve teklife uygun kişiler. | Gönüllü ilgi denemesini ayrı değerlendir. |
| 16. Kazanım maliyeti · `cac` | Aynı kampanyadaki edinme gideri `acquisitionSpend` / kazanılan yeni kişiler `acquiredUsers`. | Kanalları aynı süre ve edinim tanımıyla kıyasla. |
| 17. Gerçekleşmiş yaşam boyu değer · `ltv` | Tamamı gözlenmiş grubun edinim gideri öncesi net katkısı `cohortContribution` / baştaki tüm kişiler `cohortUsers`. `cohortComplete` yalnız grup kapandıysa true. | Gelir getirmeyen üyeleri de say, değişken maliyeti incele. |
| 18. Kişi başı gelir · `arpu` | Dönemin aynı aktif kişilerden elde edilen net geliri `revenue` / MAU. | Gelir değişimini geri dönüşle birlikte değerlendir. |
| 19. Çökme · `sessionCrash` | En az bir çökme yaşayan oturumlar / ölçülebilen oturumlar. | Önce açılış çökmelerini düzelt. |
| 20. Reklam izleme · `adViewing` | Geçerli izleme başlangıçları `adViews` ve görünür izlenen toplam saniye `adWatchSeconds`. İzleme başına saniye de hesaplanır. | Süreyi artırırken plan tamamlamanın düşmediğini kontrol et. |
| 21. Reklamdan indirme · `adInstall` | Aynı kampanya ve süre içinde ilk indirmeye dönüşen tekil tıklamalar / ölçülebilir tekil tıklamalar. | Mağaza ekranında reklamın vaat ettiği işlevi göster. |

## İzin ve doğrulama

D1, D7 ve D30 için aynı ilk kullanım grubunu seç. Örneğin son 60 günde ilk kez kullananların her birini yalnızca ilgili günü tamamen geçtiğinde o günün paydasına al. Gözlem izni geri alınanları çıkar. D30 paydası D7’yi, D7 paydası D1’i aşamaz. Geri dönenlerin sayısı farklı günlerde artabilir. Bu takvim hesabını veriyi hazırlayan taraf yapar. Araç kişisel zaman çizelgesi okumaz.

Kullanıcı izin verirse cihazda yalnız gerekli eylem ve sonuç sayaçlarını tut. Bir eylemi başlatmak ve başarıyla bitirmek için ayrı işaretler kullan. İzin verilmemiş veya geri çekilmiş verileri dışarıda bırak. Web aktarımı veya reklam sonucunu ilişkilendirmek mümkün değilse ilgili oranı boş bırak. Küçük grupları raporlamadan önce birleştir veya dışarıda bırak.

Araca kimlik, konum, belge, bilet, rota içeriği, serbest metin, kullanıcı listesi veya ham olay satırı gönderme. `consentedAggregates` iznin alındığına dair girdi beyanıdır. Araç onayı, tekilleştirmeyi, olayların gerçekliğini ya da farklı kaynakların aynı döneme ait olduğunu bağımsız doğrulayamaz.
