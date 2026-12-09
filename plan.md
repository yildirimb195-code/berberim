# Kuaför — Uygulama Planı

## Amaç ve akış

Kuaför uygulaması iPhone ve Android'de Expo/React Native ile çalışır. Herhangi bir kullanıcı Manus OAuth ile giriş yaptıktan sonra **Kuaför ol / salon aç** akışıyla bir veya daha fazla salon oluşturabilir. Müşteriler salonları harita görselindeki seçilebilir işaretler ve isimli listeyle bulur, bir salonu seçerek adres, açıklama ve düzenlenebilir fiyat/hizmet listesini açar. Müşteri hizmeti seçip çalışma saatlerinden uygun aralığı talep eder; takvimde dolu aralıklar seçilemez. Salon sahibi talebi kabul veya reddeder; ret halinde müşteriye gerekçe ve alternatif zaman/iletişim mesajı yollar. Talep, karar ve mesajlar her iki tarafta sohbet/randevu kutusunda görünür; yeni talep salon sahibine, karar/mesaj müşteriye uygulama içi bildirim ve desteklenen cihazlarda push bildirim olarak iletilir. Google Maps yön tarifi, seçilen salonun adresini açar.

## Hizmet kataloğu

- **Beyler → Saç:** kesim, yıkama, fön ve şekillendirme.
- **Beyler → Sakal:** sakal kesimi, şekillendirme, tıraş ve bakım.
- **Beyler → Bakım:** yüz maskesi, cilt bakımı, kaş düzeltme, manikür, pedikür; ayrıca müşteri metin girişiyle “Diğer hizmet”.
- **Hanımlar → Saç:** kesim, fön, boya, röfle/balyaj, ombre, keratin/botoks bakımı, gelin saçı ve saç şekillendirme.
- **Hanımlar → Bakım:** manikür, pedikür, tırnak kesim/tasarım, kalıcı oje, protez tırnak, cilt bakımı, kaş-kirpik uygulamaları, lazer epilasyon; ayrıca müşteri metin girişiyle “Diğer hizmet”.
- Hizmetler için kuaför panelinde ad, süre ve fiyat alanları düzenlenebilir; salon sahibi listeden hizmet ekleyip çıkarabilir. Lazer ve benzeri uygulamalar isteğe bağlı katalog girdileridir; salonun sunduğu varsayılmaz.

## Uygulama yapısı ve veri

Sabit Expo Router/React Native/TypeScript starter'ı korunur; React Native bileşenleri ve mevcut NativeWind/Drizzle/tRPC altyapısı kullanılır. Ana modüller: `app/` ekranlar ve navigasyon; `components/` ortak kartlar/alanlar; `lib/` istemci ve tema; `server/` API ve sahiplik kontrolü; `drizzle/` kullanıcı, salon, hizmet, haftalık saat, randevu, sohbet/mesaj ve cihaz push-token kayıtları. Harita için ayrı kullanıcı anahtarı istemeyen platform Google Maps proxy'si kullanılır; salon adresi sunucu tarafında koordinata çevrilir, harita görseli marker'ları ve isim listesini gösterir, seçilen salonun adres/koordinatı Google Maps yol tarifine aktarılır. Proxy/upstream kullanım sınırı veya ücret durumu sağlayıcıya bağlı olduğundan sıfır ücret garantisi verilmez.

Kalıcı hesap, salon, hizmet/fiyat, çalışma saati, abonelik, randevu, mesaj, bildirim ve push-token kayıtları mobil starter'ın sağladığı sunucu/veritabanında tutulur. Salon sahipliği sunucuda doğrulanır; kullanıcı mobil arayüzdeki rol seçiciyi kullanarak kuaför yetkisi kazanamaz. Abonelikler ilk sürümde plan/hak/kalan kullanım takibidir; ödeme entegrasyonu yoktur. Randevu durumu beklemede/kabul edildi/reddedildi/iptal/tamamlandı değerlerini izler.

## Tasarım

Üç yön: **Akdeniz Minimal** (0,07): açık taş ve zeytin; **Gece Berberi** (0,06): koyu tonlar ve pirinç; **Kobalt Kulüp** (0,05): kobalt ve kırık beyaz. Seçilen yön: **Akdeniz Minimal**.

- **Tasarım hareketi:** Akdeniz modernizmi; doğal malzeme ve sakin salon hissi.
- **İlkeler:** kadın/erkek alanı anında anlaşılır; tek elle kullanılabilir dikey akış; fiyat/süre görünür; üyelik ve randevu durumu belirgin.
- **Renk:** kırık taş zemin, koyu zeytin eylem rengi, sıcak nötr yüzeyler; durumlar için erişilebilir yeşil/kehribar/kırmızı.
- **Yerleşim:** yukarıdan aşağı adım adım seçim; büyük Beyler/Hanımlar kartları, yatay kaydırmalı filtre yerine dikey hizmet listeleri; alt sabit randevu özeti/eylem.
- **İmza öğeleri:** ince zeytin ayraçlar; hizmet süresi/fiyatını taşıyan kapsül etiketler; üyelik kalan hak göstergesi.
- **Etkileşim/animasyon:** seçimlerde hafif basma ve 150–220 ms geçiş; aşırı hareket yok; büyük dokunma hedefleri.
- **Tipografi:** Manrope; ekran başlığı belirgin, açıklamalar rahat okunur, fiyatlar güçlü ağırlıkta.
- **Marka:** zozuq.com logosu uygulama başlığında ve marka alanında kullanılır; alt bilgide © 2026 zozuq.com · Tüm hakları saklıdır notu gösterilir. “Salon deneyimini ve üyeliğini tek yerde yöneten kuaför asistanı”; modern, özenli, erişilebilir.
- **Ses tonu:** kısa, nazik ve doğrudan. Örnek: “Bugün kendin için bir saat ayır.” / “Randevu talebin kuaföre iletildi.”
- **Logo fikri:** iki yumuşak kemerin oluşturduğu stilize K harfi, koyu zeytin daire içinde.
- **İmza renk:** koyu zeytin `#596B50`.

## Ekranlar

1. Salon keşfet: statik harita görselindeki seçilebilir salon işaretleri ve isimli listesi; salonda adres, açıklama, hizmet ve fiyat listesi, Google Maps yol tarifi.
2. Beyler/Hanımlar → kategori ve hizmet → müsait gün/saat seçimi → randevu talebi.
3. Müşteri alanı: abonelik/kalan haklar, yaklaşan ve geçmiş randevular, salonla mesajlar ve bildirimler.
4. Kuaför alanı: salon açma/düzenleme, harita konumu, açıklama/hizmet/fiyat ve çalışma saatleri; talep onay/red ve gerekçeli alternatif mesaj.

## Kapsam sınırları

Abonelik takibi ve yönetimi dahildir; gerçek ödeme alma, SMS/e-posta sağlayıcısı ve App Store/Play Store yayını dahil değildir. Push bildirim için işletme sahibinin cihaz izni/Expo push kurulumu gerekir; web önizlemede uygulama içi bildirim akışı gösterilir. Harita servisinin upstream fiyat/limitleri platform proxy koşullarına tabidir.
