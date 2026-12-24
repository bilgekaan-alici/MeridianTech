# Bağlantılar

Tarih: 22 Aralık 2026. Sağlayıcı bilgileri bu tarihte kendi sayfalarından okundu. Başvurudan önce yeniden bakılmalı.

**Bugün hiçbir programa ya da bankaya canlı bağlantı yok.** MeridianTech dosya okur. Veri Aktarımı sayfasındaki tablo da kullanıcıya bunu söyler.

## Ne çalışıyor, ne gerekir

| Program | Bugün | Canlı bağlantı için | Kaynak |
|---|---|---|---|
| Paraşüt | Excel/CSV listesi | Herkese açık arayüz (v4, OAuth2) var. Başvuru ve onay gerekiyor. İstek sınırı yazmıyor | [devhub.parasut.com](https://devhub.parasut.com/) |
| Mikro | Excel/CSV listesi | Müşteri, iş ortağı ve geliştiriciler için arayüz var. Başvuru formu gerekiyor | [apidocs.mikro.com.tr](https://apidocs.mikro.com.tr/) |
| KolayBi | Excel/CSV listesi | Herkese açık arayüz ve deneme ortamı var. Fatura listesi ödenen ve kalan tutarı veriyor | [developer.kolaybi.com](https://developer.kolaybi.com/docs/invoices/list) |
| Logo İşbaşı | Excel/CSV listesi | Sitede geliştirici bağlantısı var, herkese açık belge bulunamadı | [isbasi.com](https://isbasi.com/) |
| Bizim Hesap | Excel/CSV listesi | Arayüzden söz edilmiyor | [bizimhesap.com](https://bizimhesap.com/) |
| e-Fatura entegratörleri | e-Fatura XML dosyası | Araştırılmadı | |
| Pazaryeri ödemeleri | Desteklenmiyor | Araştırılmadı | |
| Bankalar | Ekstre dosyası | Aşağıya bak | |

Dosya okuma örnek dosyalarla denendi. **Gerçek bir Paraşüt ya da Logo dosyasıyla henüz denenmedi.**

## Banka verisi ve mevzuat

- Birden çok bankadaki hesap bilgisini toplayıp sunmak TCMB faaliyet izni ister. Ayrıca BKM teknik uyumu gerekir ([TCMB rehberi, 30 Nisan 2023](https://www.tcmb.gov.tr/wps/wcm/connect/d60cc679-ce04-4941-b310-b3788b6f3540/Odeme+Hizmetlerinde+Veri+Paylasim+Servislerine+Iliskin+Rehber.pdf?MOD=AJPERES)).
- Rehberdeki bir örnek izin gerektirmiyor: müşteri şirket kendi bankasıyla web servis sözleşmesi imzalar ve yazılım firmasının IP adresine yetki verir. Bunun MeridianTech'e uyup uymadığını **hukukçu söylemeli**.
- İkinci yol lisanslı bir ortakla çalışmak. Hiçbir ortağın lisansı doğrulanmadı ve kimseyle görüşülmedi.
- **Banka şifresi istenmez, saklanmaz, ekran kazıma yapılmaz.**

## Hazır olan altyapı

[sync.ts](../web/src/lib/connectors/sync.ts), ilk canlı bağlantının uyacağı kurallardır. Yalnızca uydurma bir sağlayıcıyla test edildi, uygulamada henüz kullanılmıyor.

| Konu | Kural | Durum |
|---|---|---|
| Ortak kayıt biçimi | Her fatura aynı biçime çevrilir ve denetlenir | Yazıldı, test edildi |
| Çift kayıt | Aynı sağlayıcı ve kayıt numarası bir kez yazılır | Yazıldı. Tablo ilk bağlantıyla kurulacak |
| Hata | Geçici hatada 3 deneme. Yarım kalırsa kaldığı yerden sürer | Yazıldı, test edildi |
| İzin bitmesi | Durur, kullanıcıdan yeniden izin ister | Yazıldı, test edildi |
| Çalışma özeti | Okunan, eklenen, değişen, hatalı sayısı. İsim ve tutar yazılmaz | Yazıldı, test edildi |
| Erişim anahtarı saklama | Şifreli, yalnız sunucu okur, dışa aktarmaya girmez, silinebilir | **Yalnızca tasarım** |
| Eşitleme geçmişi ekranı | Son çalışma, durum, hata | **Yalnızca tasarım** |

Dosya aktarımında geçmiş, çift kayıt ayıklama ve denetim kaydı zaten çalışıyor.

## İlk bağlantı hangisi olmalı

Kullanıcıların en çok istediği program. Belgesi ve deneme ortamı açık olduğu için KolayBi ve Paraşüt daha kolay görünüyor.
