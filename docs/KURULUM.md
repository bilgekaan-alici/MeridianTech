# Kurulum rehberi

Örnek şirketi görmek için yalnızca [README](../README.md) yeterlidir. Bu sayfa kendi verinizi kaydetmek isteyenler içindir.

## 1. Veritabanı

1. [supabase.com](https://supabase.com) üzerinde yeni bir proje açın. Ücretsiz planda yedek yoktur ve proje bir hafta kullanılmazsa durur.
2. `supabase/migrations` klasöründeki dosyaları **ad sırasıyla, tek tek** SQL Editor'de çalıştırın. Bilgisayarınızda `psql` varsa hepsini sırayla çalıştırabilirsiniz (Git Bash, macOS, Linux):

   ```bash
   for f in supabase/migrations/*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f" || break; done
   ```

3. **Authentication → URL Configuration** bölümünde Site URL olarak `http://localhost:3000`, Redirect URL olarak `http://localhost:3000/auth/callback` yazın. İnternette yayınlarsanız kendi adresinizi de ekleyin.

## 2. Uygulama

1. `web/.env.example` dosyasını `web/.env.local` adıyla kopyalayın.
2. Supabase'deki proje adresini `NEXT_PUBLIC_SUPABASE_URL`, herkese açık anahtarı `NEXT_PUBLIC_SUPABASE_ANON_KEY` satırına yazın. **Gizli anahtarı buraya yazmayın.**
3. `web` klasöründe `npm run dev` çalıştırın, hesap oluşturun ve gelen e-postayı onaylayın.

Diğer bütün ayarlar isteğe bağlıdır: [Ayarlar](ENVIRONMENT_VARIABLES.md).

## 3. İsteğe bağlı parçalar

- **Yerel yapay zekâ:** [Ollama](https://ollama.com) kurun, bir model indirin (örneğin `ollama pull qwen3:8b`) ve `OLLAMA_MODEL=qwen3:8b` yazın. Sonra uygulamanın Ayarlar sayfasından izin verin.
- **E-posta:** Hatırlatma ve davet için kendi SMTP bilgilerinizi girin.
- **Python servisi:** Python 3.11 ile `ml` klasöründe:

  ```bash
  python -m venv .venv
  .venv/Scripts/pip install -r requirements.txt        # macOS ve Linux: .venv/bin/pip
  .venv/Scripts/uvicorn app.main:app --port 8000
  ```

  Ardından `web/.env.local` içine `ML_SERVICE_URL=http://localhost:8000` yazın.

## 4. İnternette yayınlama

Next.js çalıştırabilen bir yer yeterlidir. Vercel'de kök klasörü `web` seçin, iki Supabase ayarını ve `APP_URL` değerini girin. Vercel'in ücretsiz planı ticari kullanıma kapalıdır. Python servisi için `render.yaml` hazırdır, ama ücretli bir plan seçer; açmadan önce bakın.

## 5. Yedek

```bash
cd web
npm run backup -- ../yedekler
npm run backup:check -- ../yedekler/<dosya>.mbk
```

`DATABASE_URL`, `BACKUP_PASSWORD` ve Supabase için `BACKUP_CA_FILE` (Database → SSL sayfasından inen sertifika) ortam değişkenleri gerekir. Yüklenen belgeler için `BACKUP_STORAGE_URL` ile `BACKUP_STORAGE_KEY` de gerekir, yoksa yedeğe girmez. Yedekte bütün kayıtlar bulunur, depoya koymayın. Parola kaybolursa yedek açılamaz.

## 6. Şirket silme isteği

Uygulamadaki silme isteği 30 gün bekler ve kendiliğinden silmez. Süre dolunca yönetici veritabanında `select private.complete_deletion_request('<istek numarası>');` çalıştırır. **Bu işlem geri alınamaz.**

## Testler

`npm test` ve `npm run e2e` hiçbir ayar istemez. Oturum açılan testler (`npm run e2e:signed-in`) kayıt yazdığı için **ayrı bir Supabase test projesi** ister:

1. Test projesinde bütün migration dosyalarını çalıştırın.
2. Uzun, rastgele bir metin belirleyin. SHA-256 değerini `supabase/test-project/e2e_setup.sql` içindeki işaretli yerlere yazıp dosyayı yalnızca test projesinde çalıştırın.
3. `web/.env.e2e` dosyasına `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY` ve `E2E_SETUP_SECRET` (metnin kendisi) yazın. Bu dosyayı depoya koymayın.
