# Tahmin yöntemlerinin karşılaştırması

Tarih: 22 Aralık 2026.

**Karar: bugünkü yöntem (v4) kalıyor. v5 öne alınmadı.** Gerçek şirket verisi yok, uydurma veride de v5 her durumda daha iyi değil. Ama v4'ün iyimser olduğu ölçüldü ve ekranda artık açıkça yazıyor.

## Yöntemler

| | Gecikmiş alacağı ne yapar |
|---|---|
| v4, bugünkü | Bu hafta gelir sayar |
| v5, sözlerle | Müşteri söz verdiyse o güne koyar, vermediyse tahminin dışında bırakır |
| Temkinli | Gecikmişi hiç saymaz |
| Düz ortalama | Son 13 haftanın ortalaması. Diğerleri bunu geçemiyorsa işe yaramıyordur |

## Nasıl ölçülüyor

`web/src/lib/finance/evaluate.ts`. Geçmişteki pazar günlerine gidilir, her yöntem **yalnız o gün bilinenlerle** 13 hafta tahmin eder, sonra bankada olanla karşılaştırılır. Hepsi aynı haftalarda yarışır.

Sonradan gelen ödeme, fatura, iptal, söz, itiraz, geri alma ve kur o güne sızdırılmaz. Bunun testi var: geçmişten sonrasını tümüyle bozunca tahmin değişmiyor.

**Kalan sızıntı:** sonradan düzeltilen kayıtlar (örneğin elle değişen bir kategori) eski hâliyle saklanmıyor. Sonuç gerçekte olacağından biraz iyi çıkabilir.

- **Hata**: bir haftanın ortalama sapması. **Hata payı (WAPE)**: sapmaların toplamı ÷ gerçek hareketlerin toplamı. Hiç hareket yoksa gösterilmez, sıfıra bölünmez.
- **Yön**: artı ise fazla iyimser.
- **Eksiye düşen haftalar**: gerçekten eksiye düşen haftaların kaçı görüldü.
- 8 farklı haftadan azsa rakam gösterilmez.

## Uydurma şirketlerde sonuç

12 deneme günü, 26 farklı hafta. Tekrarlamak için `web` klasöründe:

```powershell
$env:SHOW_EVAL="1"; npx vitest run src/lib/finance/evaluate.test.ts -t printed --silent=false
```

| Müşteriler nasıl ödüyor | v4 | v5 | Temkinli | Düz ortalama |
|---|---|---|---|---|
| Zamanında | %50 | %50 | %50 | %85 |
| Geç ama ödüyor | **%68** | %70 | %70 | %89 |
| Üçte biri ödemeyi bırakıyor | %154 | **%101** | **%101** | %100 |
| Söz verip tutuyor | **%65** | %67 | %67 | %94 |
| Söz verip tutmuyor | **%71** | %89 | **%71** | %88 |

Rakamlar hata payıdır, küçük olan iyidir.

**Eksiye düşme:** üçte biri ödemeyi bırakan şirketin nakdi az olsaydı, eksiye düşen 62 hafta tahmininden v4 **hiçbirini** görmedi, v5 ve temkinli 15'ini, düz ortalama 31'ini gördü (2 boş alarmla).

Bundan çıkanlar:

- v4 müşteriler ödediği sürece iyi. Müşteriler ödemeyi bırakınca haftada ortalama 85 bin TL fazla iyimser ve tehlikeyi göstermiyor.
- v5 sözler tutulmayınca en kötüsü: 6 boş alarm verdi.
- 5 ila 13 hafta sonrası bütün yöntemlerde zayıf (%67 ile %129 arası).

**Bu şirketleri ben uydurdum.** Rakamlar yöntemin neye nasıl tepki verdiğini gösterir; gerçek şirketlerde ne kadar tutacağını göstermez. Dışarıya başarı oranı olarak söylenemez.

## v5 ne zaman öne alınır

Uygulama hepsini kendisi denetler ve eksik olanı yazar: gerçek kayıt, en az 26 farklı hafta, en az 10 söz, v4'ten en az %10 daha az hata, ilk 4 haftada daha kötü olmamak, daha iyimser olmamak, eksiye düşen haftaları daha az kaçırmamak, düz ortalamayı geçmek. Hepsi olsa bile yalnızca **öneri** çıkar. Değişiklik için üç gerçek şirkette aynı sonuç ve senin kararın gerekir.

## Ekranda ne değişti

- **Nakit İkizi**: "Bu para ne kadar kesin" tablosu. Bankadaki para, gecikmemiş fatura, alışılmış gecikme içindeki fatura, söz, alışılmıştan da geç fatura, geçmişten tahmin, senin varsayımın ve tahmin dışı alacak ayrı satırlarda.
- **Pano**: tahminin ne kadarının gecikmiş faturaya dayandığı yazıyor.
- **Sonuçlar**: "Yöntemleri karşılaştır" bağlantısı.

Ekrana bakarken bir hata yakalandı: vadesi geçmiş ama alışılmış gecikmesi dolmamış faturalar "gecikmemiş" satırındaydı. Ayrıldı, testi yazıldı.

## Sınırlar

- Karşılaştırma büyük şirkette birkaç saniye sürer, bu yüzden istenince çalışır.
- Kayıtlı tahminin tarihi veritabanında denetlenmiyor: yetkili bir kişi doğrudan istekle geçmiş tarihli tahmin kaydedebilir ve **kendi şirketinin** doğruluk rakamını bozabilir.
