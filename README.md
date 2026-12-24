# 📊 MeridianTech: KOBİ'ler için Tahsilat ve Nakit Takibi

MeridianTech; vadeli satış yapan küçük işletmelerin **bu hafta kimi araması gerektiğini** ve **kasasına ne girebileceğini** gösteren, açık kaynaklı ve ücretsiz bir web uygulamasıdır. Fatura listenizi ve banka ekstrenizi okur, ödeme sözlerini takip eder, önünüzdeki 13 haftanın nakit tahminini çıkarır.

Hesap açmadan, örnek bir şirketle birkaç dakikada deneyebilirsiniz. Arayüz Türkçe ve İngilizcedir.

![Komuta Merkezi](docs/ekranlar/komuta-merkezi.png)

---

## 🚀 Proje Mimarisi ve Teknoloji Yığını

### 💻 Web Uygulaması (`web/`)

- **Dil / Framework:** TypeScript, Next.js 16, React 19
- **Stil ve Grafik:** Tailwind CSS 4, Recharts
- **Dosya Okuma:** Excel, CSV, PDF, e-Fatura XML ve fotoğraf (Tesseract OCR)
- **Test:** Vitest, Playwright, PGlite

### 🗄️ Veritabanı ve Güvenlik (`supabase/`)

- **Veritabanı:** PostgreSQL (Supabase)
- **Kimlik Doğrulama:** Supabase Auth, iki adımlı giriş ve kurtarma kodları
- **Şirket Ayrımı:** Her şirketin kaydı veritabanı seviyesinde ayrılır (Row Level Security)
- **Yetki ve İz:** Rol bazlı erişim, işlem kaydı

### 🤖 Yapay Zekâ ve Analiz (isteğe bağlı)

- **Dil Modeli:** Ollama (kendi bilgisayarınızda, ücretsiz) ya da Anthropic Claude (ücretli)
- **Tahmin Servisi (`ml/`):** Python, FastAPI, pandas, scikit-learn

---

## 🔑 Öne Çıkan Özellikler

1. **Tahsilat Listesi:**
   - Önce kimin aranacağını, nedenini puan puan göstererek sıralar.
   - Ödeme sözü, itiraz ve görüşme kaydı tutar. Tutulmayan söz müşteriyi yukarı taşır.
   - Hatırlatma metnini hazırlar, siz onaylamadan göndermez.
2. **13 Haftalık Nakit Tahmini:**
   - Faturaları, müşterinin gecikme alışkanlığını, borçları ve düzenli ödemeleri hesaba katar.
   - "Satış düşerse?", "Müşteri geç öderse?" gibi senaryoları dener.
3. **Dosya ve Belge Okuma:**
   - Fatura listesini ve banka ekstresini içe aktarır, hatalı ve tekrar eden satırı nedeniyle söyler.
   - e-Fatura XML, PDF ve fotoğraftaki faturayı okur. Kayıt, siz onaylayınca oluşur.
4. **Risk Uyarıları:**
   - Nakit açığı, tek müşteriye bağımlılık, olağan dışı gider gibi durumları dayandığı kayıtla gösterir.
5. **7 Finans Ajanı:**
   - CFO, Likidite, Tahsilat, Risk, Tahmin, Finansal Analist ve Senaryo.
   - Rakamları sabit kurallar hesaplar. Yapay zekâ bağlanırsa yalnızca hesaplanmış rakamı anlatır. Ajanlar para ya da mesaj göndermez.
6. **Raporlar:**
   - Haftalık, aylık, nakit, alacak, risk ve yönetim kurulu raporu. Tarayıcıdan PDF olarak kaydedilir.

| Tahsilat | Nakit tahmini |
|---|---|
| ![Tahsilat ekranı](docs/ekranlar/tahsilat.png) | ![Nakit tahmini](docs/ekranlar/nakit-tahmini.png) |
| **Riskler** | **Finans ajanları** |
| ![Risk ekranı](docs/ekranlar/riskler.png) | ![Finans ajanları](docs/ekranlar/ajanlar.png) |

*Ekranlardaki şirket ve rakamlar kurgudur.*

---

## ⚙️ Kurulum ve Çalıştırma

### Gereksinimler

- Node.js 24 ve npm
- Git

### Örnek şirketle deneme (hesap gerekmez)

```bash
git clone https://github.com/bilgekaan-alici/MeridianTech.git
cd MeridianTech/web
npm ci
npm run dev
```

Tarayıcıda <http://localhost:3000> adresini açıp **Demoya bak** düğmesine basın. Kendi listenizi üyeliksiz denemek için **Kendi dosyanla dene** sayfasını kullanın, dosya bilgisayarınızdan çıkmaz. Örnek dosyalar [`samples/`](samples) klasöründedir.

### Kendi verinizi kaydetmek için

Ücretsiz bir Supabase projesi gerekir. Adımlar: [Kurulum rehberi](docs/KURULUM.md)

### Testler

```bash
cd web
npm test        # birim ve veritabanı testleri
npm run e2e     # örnek şirketle tarayıcı testleri
```

---

## 📁 Klasörler

| Klasör | İçerik |
|---|---|
| `web/` | Uygulama, hesaplama motoru ve testler |
| `supabase/migrations/` | Veritabanı şeması ve güvenlik kuralları |
| `ml/` | İsteğe bağlı Python analiz servisi |
| `samples/` | Kurgusal örnek dosyalar |
| `docs/` | Kurulum ve teknik belgeler |

**Teknik belgeler:** [Finansal hesaplar](docs/FINANCIAL_CALCULATIONS.md) · [Tahsilat puanı](docs/COLLECTION_INTELLIGENCE.md) · [Ödeme sözü](docs/PROMISE_TO_PAY.md) · [Tahmin karşılaştırması](docs/FORECAST_EVALUATION.md) · [Yapay zekâ](docs/AI_ARCHITECTURE.md) · [Bağlantılar](docs/INTEGRATIONS.md) · [Ayarlar](docs/ENVIRONMENT_VARIABLES.md)

---

## ⚠️ Bilmeniz Gerekenler

- Kurgusal verilerle geliştirildi ve test edildi. Henüz gerçek bir şirkette kullanılmadı, Paraşüt ya da Logo'dan alınmış gerçek bir dosyayla denenmedi.
- Bankalara ve muhasebe programlarına canlı bağlantı yoktur, dosyayla çalışır.
- Tahmin bir plan aracıdır. Müşteriler ödemeyi bırakırsa fazla iyimser kalır ([ölçüm](docs/FORECAST_EVALUATION.md)).
- Yatırım, vergi ya da hukuk danışmanlığı değildir. Gerçek müşteri verisi girmeden önce KVKK yükümlülükleriniz size aittir.

## 🤝 Katkı

Hata bildirimi, öneri ve kod katkısı için: [CONTRIBUTING.md](CONTRIBUTING.md). Güvenlik açığı için: [SECURITY.md](SECURITY.md)

## 📄 Lisans

[MIT](LICENSE). Ücretsiz kullanabilir, değiştirebilir ve paylaşabilirsiniz.

Geliştiren: **Bilge Kaan Alıcı**

---

**In English:** MeridianTech is a free, open-source collections and cash-flow app for small businesses that sell on credit. It ranks which customers to call, tracks payment promises and projects 13 weeks of cash. Run `npm ci && npm run dev` in `web/` to try it with a fictional company, no account needed. The interface is available in English and Turkish.
