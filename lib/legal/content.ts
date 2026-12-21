// Yasal metinlerin TEK kaynağı. Web sayfaları ve mobil uygulama içi
// görünüm (LegalSheet, /api/legal/[slug]) aynı içeriği buradan okur —
// metin iki yerde ayrı ayrı güncellenmez.

export type LegalBlock =
  | { type: "p"; text: string }
  | { type: "list"; items: string[] };

export type LegalSection = {
  heading?: string;
  blocks: LegalBlock[];
};

export type LegalDocument = {
  slug: "kullanim-sartlari" | "gizlilik-politikasi";
  title: string;
  updatedAt: string;
  sections: LegalSection[];
};

const KULLANIM_SARTLARI: LegalDocument = {
  slug: "kullanim-sartlari",
  title: "Kullanım Şartları",
  updatedAt: "Haziran 2026",
  sections: [
    {
      blocks: [
        { type: "p", text: "LetsGo2Travel platformunu kullanan herkes bu Kullanım Şartları'nı kabul etmiş sayılır." },
      ],
    },
    {
      heading: "1. Platformun Amacı",
      blocks: [
        { type: "p", text: "LetsGo2Travel; uçak bileti arama, seyahat rehberi, vize/pasaport bilgilendirmesi, şehir rehberi, topluluk yorumları ve doğrulanmış gezgin deneyimleri sunmayı amaçlayan bir seyahat platformudur." },
        { type: "p", text: "Platformda yer alan bazı bilgiler resmi kaynaklardan, bazı bilgiler kullanıcı deneyimlerinden oluşabilir." },
      ],
    },
    {
      heading: "2. Resmî Bilgi ve Kullanıcı Deneyimi Ayrımı",
      blocks: [
        { type: "p", text: "Platformdaki içerikler şu kategorilerle ayrılır:" },
        { type: "list", items: ["Resmî Bilgi", "Doğrulanmış Gezgin Deneyimi", "Topluluk Yorumu"] },
        { type: "p", text: "Kullanıcı deneyimleri resmi bilgi niteliği taşımaz." },
        { type: "p", text: "Vize, pasaport, ülkeye giriş şartları, güvenlik, sağlık ve hukuki konularda seyahat öncesinde ilgili ülkenin resmi kurumlarından, konsolosluklardan veya yetkili mercilerden güncel bilgi alınmalıdır." },
      ],
    },
    {
      heading: "3. Kullanıcı Sorumluluğu",
      blocks: [
        { type: "p", text: "Kullanıcı, LetsGo2Travel'da paylaştığı tüm yorum, bilgi, öneri, fiyat bilgisi, belge, görsel, seyahat deneyimi ve değerlendirmeden kendisinin sorumlu olduğunu kabul eder. Kullanıcı:" },
        { type: "list", items: [
          "Hakaret içeren içerik paylaşamaz",
          "İftira niteliğinde paylaşım yapamaz",
          "Kişilik haklarını ihlal edemez",
          "Ticari itibarı zedeleyici kesin suçlamalarda bulunamaz",
          "Başka kişilere ait kişisel verileri paylaşamaz",
          "Telif, marka veya üçüncü kişi haklarını ihlal edemez",
          "Yanlış veya yanıltıcı bilgi paylaşamaz",
          "Pasaport numarası, T.C. kimlik numarası, PNR, QR, barkod veya ödeme bilgisi gibi hassas verileri açık şekilde paylaşamaz",
        ] },
        { type: "p", text: "Kullanıcı, paylaştığı içerikten doğabilecek hukuki sorumluluğun kendisine ait olduğunu kabul eder." },
      ],
    },
    {
      heading: "4. LetsGo2Travel'ın Sorumluluğu",
      blocks: [
        { type: "p", text: "LetsGo2Travel, kullanıcılar tarafından paylaşılan içeriklerin doğruluğunu, güncelliğini, eksiksizliğini veya hukuka uygunluğunu garanti etmez." },
        { type: "p", text: "LetsGo2Travel, kullanıcı içeriklerini moderasyona alabilir, yayından kaldırabilir, görünürlüğünü azaltabilir, düzenleme talep edebilir veya hesabı kısıtlayabilir." },
      ],
    },
    {
      heading: "5. Yasaklı İçerikler",
      blocks: [
        { type: "p", text: "Aşağıdaki içerikler yasaktır:" },
        { type: "list", items: [
          "Hakaret", "İftira", "Tehdit", "Nefret söylemi", "Ayrımcılık",
          "Kişisel veri paylaşımı", "Telif veya marka hakkı ihlali", "Spam",
          "Sahte yorum", "Yanıltıcı bilgi",
          "İşletme veya kişi hakkında kesin suçlayıcı iddialar",
        ] },
      ],
    },
    {
      heading: "6. Hesap Kısıtlama ve İçerik Kaldırma",
      blocks: [
        { type: "p", text: "LetsGo2Travel, kuralları ihlal eden kullanıcıların içeriklerini kaldırabilir, hesaplarını geçici veya kalıcı olarak kısıtlayabilir." },
      ],
    },
    {
      heading: "7. Seyahat ve Vize Bilgilendirmesi",
      blocks: [
        { type: "p", text: "Platformdaki vize, pasaport, seyahat, güvenlik ve fiyat bilgileri bilgilendirme amaçlıdır. Kullanıcı, seyahat öncesinde resmi kurumlardan güncel bilgi almakla sorumludur." },
      ],
    },
  ],
};

const GIZLILIK_POLITIKASI: LegalDocument = {
  slug: "gizlilik-politikasi",
  title: "Gizlilik Politikası",
  updatedAt: "21 Aralık 2026",
  sections: [
    {
      blocks: [
        { type: "p", text: "LetsGo2Travel olarak kullanıcı gizliliğini önemseriz. Bu Gizlilik Politikası, platformu kullanırken hangi bilgilerin toplandığını, nasıl kullanıldığını, nasıl korunduğunu ve kullanıcıların hangi haklara sahip olduğunu açıklar." },
      ],
    },
    {
      heading: "1. Toplanan Bilgiler",
      blocks: [
        { type: "p", text: "Platformda aşağıdaki bilgiler işlenebilir:" },
        { type: "list", items: [
          "Üyelik bilgileri, e-posta adresi, ad, kullanıcı adı ve hesap kimliği",
          "Kullanıcının seçip yüklemeyi onayladığı profil fotoğrafı",
          "Fotoğraftan rehber için ayrıca onaylanarak gönderilen görsel; analiz kotası için hesap kimliği ve günlük kullanım sayısı",
          "Kaydedilen rota arama tercihleri, rota sonuçları, seyahat planları ve kontrol listeleri",
          "Seyahat günlüğü notları ve kullanıcının kendi bildirdiği ziyaret edilmiş ülke ve yer bilgileri",
          "Topluluk soruları, yanıtları, yararlı oyları, içerik şikâyetleri ve engelleme kayıtları",
          "Ortak seyahat üyelikleri, plan oyları, bütçe, masraf ve katılımcıların borç payları; bu özellikler kart veya banka hesabı bilgisi istemez",
          "Doğrulanmış gezgin başvuruları ve kullanıcının yüklediği görsel veya belge",
          "Hesap silme, diğer veri hakları ve destek talepleri ile işletme itiraz kayıtları",
          "Telefon bildirimi ve Live Activity için cihaz/kurulum tanımlayıcıları, bildirim adresleme tokenları ve teslim durumu veya hata kayıtları",
          "Teknik işlem güvenliği kayıtları",
          "Harita, yakın çevre önerileri ve isteğe bağlı ziyaret doğrulaması için konum bilgisi",
        ] },
        { type: "p", text: "Doğrulama belgeleri kalıcı olarak saklanmaz. Belge özel erişimli alanda yalnızca inceleme için geçici olarak tutulur; karar verilirken önce, karar verilmemişse yüklemeden itibaren en geç 30 gün içinde silinir." },
        { type: "p", text: "Hava durumu ve yakın çevre önerileri için yaklaşık konumunuz anlık olarak kullanılır ve LetsGo2Travel hesabınıza veya veri tabanına kaydedilmez. Dijital pasaportta ziyaretinizi doğrulamayı seçerseniz hangi bilgilerin kaydedileceği 7. bölümde açıklanmıştır." },
        { type: "p", text: "Anlık cihaz konumundan farklı olarak, profil veya günlükte kendiniz kaydettiğiniz ülke ve yer bilgileri hesabınıza bağlı seyahat geçmişinin parçası olabilir. Misafir kullanımında yalnız cihazda tutulan kayıtlar, hesapla eşitleme gerçekleşene kadar hesabınıza kaydedilmiş sayılmaz." },
      ],
    },
    {
      heading: "2. Bilgilerin Kullanım Amaçları",
      blocks: [
        { type: "p", text: "Bilgiler şu amaçlarla kullanılır:" },
        { type: "list", items: [
          "Platform üyeliğini yönetmek", "Kullanıcı deneyimini geliştirmek",
          "Rota önerisi üretmek, kaydedilen plan ve günlükleri hesaba eşitlemek",
          "Ortak seyahat, kontrol listesi, oylama ve masraf paylaşımı özelliklerini sunmak",
          "Kullanıcının etkinleştirdiği hatırlatma, telefon bildirimi ve Live Activity özelliklerini çalıştırmak; teslim hatalarını çözmek",
          "Ziyaretleri doğrulamak, lig katılımcılarının puanlarını hesaplamak ve izin verdiğiniz ülkelerin forumlarında rozetinizi göstermek",
          "Kullanıcının talebiyle anlık hava ve yakındaki aktivite önerisi sunmak",
          "Yorum ve içerik güvenliğini sağlamak", "Spam ve kötüye kullanımı önlemek",
          "İşletme itirazlarını değerlendirmek", "KVKK taleplerini yönetmek",
          "Hukuki yükümlülükleri yerine getirmek",
        ] },
      ],
    },
    {
      heading: "3. Çerezler ve Analitik",
      blocks: [
        { type: "p", text: "LetsGo2Travel, site performansını ölçmek ve kullanıcı deneyimini geliştirmek için çerezler veya analitik araçlar kullanabilir." },
        { type: "p", text: "Zorunlu olmayan çerezler için gerektiğinde ayrı rıza mekanizması uygulanır." },
      ],
    },
    {
      heading: "4. Üçüncü Taraf Hizmetler",
      blocks: [
        { type: "p", text: "Platform; sunucu barındırma için Vercel, hesap ve veri depolama için Supabase, uygulamanın işlem e-postaları için Resend ve iOS bildirimlerinin iletimi için Apple hizmetlerinden yararlanır." },
        { type: "p", text: "Yapay zekâ ile rota üretimi etkin olduğunda, rota formundaki seyahat tercihleri ve seçilen yere ilişkin mekân bilgileri öneri oluşturulması için Groq hizmetine gönderilir. Hesap başına günlük rota hakkı sunucuda takip edilir; başarısız rota üretimi günlük başarılı rota hakkını tüketmez. Fotoğraftan rehber etkin olduğunda, ayrıca onayladığın görsel konum metaverileri çıkarılarak Google Gemini hizmetine iletilir. Görsel ve analiz yanıtı uygulama hesabına veya veritabanına kaydedilmez; sağlayıcının kendi işleme ve saklama koşulları geçerlidir. Günlük analiz kotası için hesap kimliği ve kullanım sayısı tutulur. İki günden eski kota kayıtları sonraki kullanımda, hesaba bağlı kota kayıtları ise hesap silindiğinde temizlenir. Çevrimdışı çeviri metni cihazda işlenir; ilk dil paketi indirmesi internet gerektirir. Açıkça indirdiğin sokak haritası bölgesi cihazında saklanır ve uygulamadan silinebilir. Toplu taşıma aramalarında seçtiğin duraklar Transport for London hizmetine iletilir. Hava durumu isteğinde yaklaşık konum Open-Meteo hizmetine iletilir. Bu sağlayıcıların işlemleri ve saklama koşulları kendi hizmet koşulları ve gizlilik politikalarına da tabidir." },
        { type: "p", text: "Harita, rezervasyon veya seyahat ortağı bağlantısını açtığınızda ilgili hizmetin sayfasına geçersiniz. Bu hizmetlerde paylaştığınız bilgilere ilgili sağlayıcının politikası uygulanır. Web sitesindeki seyahat ortağı yönlendirmeleri tıklama ve teknik işlem kayıtları oluşturabilir." },
        { type: "p", text: "Mevcut mobil uygulama reklam kimliğiyle uygulamalar arası hedefli reklam takibi yapmaz. Bildirim ve Live Activity tanımlayıcıları, bildirimi ilgili cihaz ve seyahatle eşleştirmek için kullanılır." },
      ],
    },
    {
      heading: "5. Veri Güvenliği",
      blocks: [
        { type: "p", text: "Bağlantı kesildiğinde aynı rotayı yeniden alabilmeniz için AI rota sonucu hesabınıza özel bir kurtarma kaydıyla 24 saat erişilebilir tutulur. Süresi dolan sonuçlar sonraki rota başlatma işleminde temizlenir; işlem kimlikleri süre bitiminden yedi gün sonra, günlük kullanım kayıtları ise yedi günden eski olduğunda aynı temizlik sırasında kaldırılır. Bu hesaba bağlı kayıtlar hesap silindiğinde de silinir. Açıkça kaydettiğiniz seyahat planları bu geçici kurtarma kaydından ayrıdır." },
        { type: "p", text: "LetsGo2Travel; yetkisiz erişimi, veri kaybını ve kötüye kullanımı önlemek amacıyla teknik ve idari güvenlik önlemleri uygular." },
        { type: "p", text: "Ancak internet üzerinden yapılan hiçbir veri iletiminin tamamen risksiz olduğu garanti edilemez." },
      ],
    },
    {
      heading: "6. Kullanıcı Hakları",
      blocks: [
        { type: "p", text: "Kullanıcılar, kişisel verilerine ilişkin taleplerini web'de /veri-silme-ve-hak-talebi sayfasından, mobil uygulamada ise Hesabım → Hesap silme bölümünden iletebilir. Uygulama talebin durumunu ve sonuçlandırma süresini gösterir; sonuç hesaba kayıtlı e-posta adresine bildirilir. Apple ile bağlantılı hesaplarda silme sırasında Apple yetkilendirmesinin de kaldırılması için yeniden doğrulama istenebilir." },
        { type: "p", text: "Kamera, fotoğraf ve konum erişimleri ilgili özelliğin kullanımı sırasında istenir. Bu izinler cihaz ayarlarından yönetilebilir. Bildirimleri kapatmak veya hesaptan çıkmak, daha önce kaydedilmiş tüm hesap verilerinin silinmesi anlamına gelmez." },
        { type: "p", text: "Hesaba kaydedilen plan, günlük, profil ve topluluk kayıtları ilgili özellik veya hesap silme akışıyla yönetilir. Teknik güvenlik ve talep kayıtlarının saklanması, işleme amacı ve geçerli yükümlülükler kapsamında değerlendirilir. Veri hakları ve destek için hello@letsgo2travel.com.tr adresine veya /destek sayfasına başvurabilirsiniz." },
      ],
    },
    {
      heading: "7. Dijital Pasaport ve Konumla Ziyaret Doğrulaması",
      blocks: [
        { type: "p", text: "Ziyaretinizi konumla doğrulamak isteğe bağlıdır. “Yalnızca bu cihaza damga ekle” seçeneğiyle aldığınız damga cihazınızda kalır, hesabınıza gönderilmez ve lig puanınızı değiştirmez." },
        { type: "p", text: "“Ziyaretimi doğrula” seçeneğine dokunduğunuzda cihazınız konumunuzu bir kez ölçer. Cihazınız koordinatları iki ondalık basamağa yuvarlar ve bu yaklaşık konumu ülke kodu, ölçüm zamanı, doğruluk bilgisi ve saat dilimi farkıyla birlikte sunucuya gönderir. Sunucu, konumun ve internet bağlantınızın aynı ülkeyi gösterip göstermediğini kontrol eder. Bu işlem sürekli konum takibi başlatmaz." },
        { type: "p", text: "Doğrulama başarılı olursa ülke ve ziyaret tarihi hesabınıza kaydedilir. Ziyaret kaydında koordinatlar saklanmaz. Tekrarlanan istekleri sınırlamak için geçici bir doğrulama kodu, istek zamanı ve son başarılı doğrulamanın zamanı tutulur." },
        { type: "p", text: "Doğruladığınız ülkeler dijital pasaportunuza, profil haritanıza ve Kaşif Kartınıza yansır. Lige katıldıysanız her farklı doğrulanmış ülke için 10 puan kazanırsınız. Aynı ülkeyi hem belgeyle hem konumla doğrulamak ek puan kazandırmaz." },
        { type: "p", text: "Forum rozeti başlangıçta kapalıdır. “Ülke rozetlerim” bölümünde izin verdiğiniz her ülke için rozetiniz o ülkenin forumundaki soru ve yanıtlarınızda görünür. Rozet ziyaret tarihinizi göstermez. İstediğiniz zaman aynı bölümden rozetinizi gizleyebilirsiniz." },
        { type: "p", text: "“Doğrulamayı kaldır” seçeneğini onayladığınızda ilgili ülkenin konum damgası ve rozeti hesabınızdan silinir. Bu işlem lig puanınızı değiştirebilir. Aynı ülke için daha önce onaylanmış belgeyle yapılan doğrulama geçerliliğini korur." },
      ],
    },
  ],
};

export const LEGAL_DOCUMENTS: Record<string, LegalDocument> = {
  "kullanim-sartlari": KULLANIM_SARTLARI,
  "gizlilik-politikasi": GIZLILIK_POLITIKASI,
};

export function getLegalDocument(slug: string): LegalDocument | null {
  return LEGAL_DOCUMENTS[String(slug || "").toLowerCase()] || null;
}
