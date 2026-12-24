# Katkı

Hata ve öneriler için GitHub'da **Issues** sekmesinden kayıt açabilirsiniz. **Gerçek müşteri, fatura ya da banka bilgisi paylaşmayın**, örnekleri uydurma veriyle verin.

Kod göndermeden önce `web/` klasöründe şunlar hatasız geçmeli:

```bash
npx tsc --noEmit
npx eslint src e2e test scripts --max-warnings=0
npm test
npm run e2e
```

## Kurallar

- Para tutarları tam sayı olarak, en küçük birimde (kuruş, cent) tutulur.
- Rakamı kod hesaplar. Yapay zekâ rakam üretmez, kayıt değiştirmez, mesaj göndermez.
- Veritabanı değişikliği yeni bir migration dosyasıyla yapılır, eski dosyalar değiştirilmez.
- Arayüz metinleri Türkçe ve İngilizce birlikte eklenir.
- `.env.local` gibi ayar dosyaları ve şifreler gönderilmez.
