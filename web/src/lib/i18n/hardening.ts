/** Texts of the hardening work: which company a document belongs to, and the history of a risk finding. */
export const hardeningEn = { hard: {
  party: {
    byTaxId: "Same tax number, so this belongs to the saved record:", noTaxId: "no tax number saved", ask: "A record with this name exists. Is it the same company?", similarTitle: "Similar names exist. Choose one only if it is the same company.", newTitle: "Which record does it belong to?",
    otherNumber: "Same name, different tax number, so probably another company:", create: "A new record", why: { same_name: "same name", similar: "similar name" },
  },
  risk: { commentOnly: "Only a comment", comment: "comment", history: "History: {n} decision(s) and comment(s), {v} version(s) of the finding", kept: "What the engine found and its evidence cannot be edited. Every version is kept." },
  check: {
    title: "File check", fileName: "file-check", private: "Nothing is saved yet. The downloads hold line numbers, column names and reasons, but no customer names or amounts.", more: "Details", csv: "Rows and reasons (Excel)", json: "Full report (JSON)",
    outcome: "Result", reason: "Why not", assumption: "Filled in by us", outcomes: { accepted: "rows will be imported", rejected: "rows refused", already_saved: "already saved", repeated: "repeated in the file", merged: "further lines of an invoice" },
    type: "File", contents: { text: "text", workbook: "workbook", html: "web table" }, separator: "separator", program: "Program", programSeen: { file_name: "{name} is in the file name", above_columns: "{name} is written above the table" }, programNone: "not written in the file",
    columns: "Columns", columnsKnown: "{n} of {of} column names are known", amounts: "Amounts", styles: { comma: "decimals with a comma (1.234,56)", dot: "decimals with a dot (1,234.56)", not_shown: "no amount shows how decimals are written" },
    ambiguous: "{n} can be read in two ways", unreadable: "{n} could not be read",
    orders: { written_out: "day and month are never mixed up", day_first_proven: "day comes first, other dates in the column prove it", day_first_assumed: "03/04 is read as 3 April; nothing in the column proves it", month_first_suspected: "some dates only exist with the month first, so unclear ones are refused" },
    cur: { column: "in its column", beside: "beside the amount", name: "in the column name", assumed: "not written, company currency used" }, taxIds: "{n} filled in, {bad} of them with wrong check digits", taxNone: "no such column",
    repeats: "Repeats", repeatsText: "{rows} fully equal rows, {numbers} invoice numbers on several rows", whyNot: "Why rows are refused", filledIn: "What we filled in", rows: "{n} rows", statuses: "Status words we do not know:", unused: "Columns not used:",
    assumptions: { due_date_filled: "no due date, 30 days after the invoice", currency_assumed: "no currency, company currency used", day_first_assumed: "date read with the day first", number_made: "no invoice number, one was made", issue_date_made: "no invoice date, 30 days before the due date",
      payment_date_made: "no payment date, due date used", tax_id_left_out: "wrong tax number, invoice imported without it", tax_id_missing: "no tax number, customer recognised by name only" },
    quality: "Data quality", qualityHow: "The weighted mean of these shares, rounded down. It measures the file, not your business.", weight: "weight {n}",
    measures: { rows_read: "rows that could be read", dates_clear: "rows whose dates leave no doubt", amounts_clear: "rows whose amounts are clear", currency_named: "rows that name a currency", party_named: "rows that name the other side", tax_ids_valid: "rows with a right tax number", no_equal_rows: "rows that are not a copy of another" },
    held: "Not imported, because a saved company with this name has another tax number:",
  },
  sure: {
    title: "How sure this money is", intro: "The same forecast, split by what each amount rests on. These are not equally likely, so no single figure stands for all of them.", kind: "What it rests on", main: "Current method", promises: "With promises",
    kinds: { confirmed: "In the bank today", contractual: "Invoices that are not late", late: "Late, but within this customer's usual delay", promised: "Promised by the customer", overdue: "Later than usual, assumed to come this week", estimated: "Estimated from the past", assumed: "Your own assumptions", outside: "Open, but no day can be supported" },
    help: { confirmed: "Known from your bank records.", contractual: "Due date plus this customer's usual delay. An invoice is a claim, not cash.", late: "The due date has passed, the customer's usual delay has not.", promised: "The customer named a day. Promises can be broken.", overdue: "Nothing says that it comes this week. The current method counts it anyway.", estimated: "Averages and repeating payments. No document behind them.", assumed: "Only what you typed into a scenario.", outside: "Not in this forecast." },
    dash: "{amount} of this comes from invoices later than the customer's usual delay. Nothing says that they are paid this week.", weak: "{pct} of the expected inflow rests on estimates and on invoices later than usual.", later: "Expected after the 13 weeks: {amount}.",
  },
  evaluate: {
    title: "Which method would have been closest?", intro: "Four methods, the same past Sundays, the same finished weeks. Each one sees only what was known on that Sunday.", run: "Compare the methods", method: "Method", few: "Only {n} different weeks can be compared. Error figures appear from {m}.",
    names: { v4: "Current method", v5: "With promises", conservative: "Late invoices left out", naive: "Average of the last 13 weeks" }, weeks: "Weeks", error: "Average error per week", share: "Error share", bias: "Bias", short: "Weeks below zero", shortText: "{a} of {n} foreseen, {f} false alarms", noShort: "none happened, {f} false alarms", noBalance: "no account balance",
    data: { fuller: "fuller records", thinner: "thin records" }, byData: "Error share by records", keep: "The current method stays.", propose: "On these records the method with promises did clearly better. It stays a proposal until three real companies show the same.",
    why: { invented_records: "The records are invented.", few_weeks: "Fewer than 26 different weeks.", few_promises: "Fewer than 10 promises or broken promises in these weeks.", not_clearly_better: "The method with promises is not at least 10% closer.", worse_near: "It is further off in the next 4 weeks.", more_optimistic: "It is too optimistic more often.", misses_shortfalls: "It foresees fewer weeks below zero.", loses_to_naive: "A plain average is closer." },
  },
} };
export const hardeningTr: typeof hardeningEn = { hard: {
  party: {
    byTaxId: "Vergi numarası aynı, bu yüzden şu kayda ait:", noTaxId: "kayıtlı vergi numarası yok", ask: "Bu adla bir kayıt var. Aynı firma mı?", similarTitle: "Benzer adlar var. Yalnızca aynı firmaysa birini seç.", newTitle: "Hangi kayda ait?",
    otherNumber: "Ad aynı, vergi numarası farklı; büyük olasılıkla başka bir firma:", create: "Yeni kayıt", why: { same_name: "aynı ad", similar: "benzer ad" },
  },
  risk: { commentOnly: "Yalnızca yorum", comment: "yorum", history: "Geçmiş: {n} karar ve yorum, bulgunun {v} sürümü", kept: "Motorun bulduğu şey ve kanıtları değiştirilemez. Her sürüm saklanır." },
  check: {
    title: "Dosya denetimi", fileName: "dosya-denetimi", private: "Henüz hiçbir şey kaydedilmedi. İndirilen raporlarda satır numarası, sütun adı ve neden yazar; müşteri adı ve tutar yazmaz.", more: "Ayrıntılar", csv: "Satırlar ve nedenleri (Excel)", json: "Tam rapor (JSON)",
    outcome: "Sonuç", reason: "Neden alınmadı", assumption: "Bizim doldurduğumuz", outcomes: { accepted: "satır aktarılacak", rejected: "satır reddedildi", already_saved: "zaten kayıtlı", repeated: "dosyada tekrar", merged: "bir faturanın devam satırı" },
    type: "Dosya", contents: { text: "metin", workbook: "çalışma kitabı", html: "web tablosu" }, separator: "ayırıcı", program: "Program", programSeen: { file_name: "dosya adında {name} geçiyor", above_columns: "tablonun üstünde {name} yazıyor" }, programNone: "dosyada yazmıyor",
    columns: "Sütunlar", columnsKnown: "{of} sütun adından {n} tanesi tanınıyor", amounts: "Tutarlar", styles: { comma: "kuruş virgülle (1.234,56)", dot: "kuruş noktayla (1,234.56)", not_shown: "kuruşun nasıl yazıldığını gösteren tutar yok" },
    ambiguous: "{n} tanesi iki türlü okunabiliyor", unreadable: "{n} tanesi okunamadı",
    orders: { written_out: "gün ile ay karışmıyor", day_first_proven: "önce gün geliyor, sütundaki başka tarihler bunu kanıtlıyor", day_first_assumed: "03/04, 3 Nisan okunuyor; sütunda bunu kanıtlayan bir tarih yok", month_first_suspected: "bazı tarihler ancak önce ay yazılırsa var olabiliyor, bu yüzden belirsiz olanlar reddedildi" },
    cur: { column: "kendi sütununda", beside: "tutarın yanında", name: "sütun adında", assumed: "yazmıyor, şirketin para birimi kullanıldı" }, taxIds: "{n} satırda dolu, {bad} tanesi hatalı numara", taxNone: "böyle bir sütun yok",
    repeats: "Tekrarlar", repeatsText: "{rows} satır başka bir satırın aynısı, {numbers} fatura numarası birden çok satırda", whyNot: "Satırlar neden reddedildi", filledIn: "Bizim doldurduklarımız", rows: "{n} satır", statuses: "Tanımadığımız durum sözleri:", unused: "Kullanılmayan sütunlar:",
    assumptions: { due_date_filled: "vade yok, faturadan 30 gün sonrası yazıldı", currency_assumed: "para birimi yok, şirketinki kullanıldı", day_first_assumed: "tarih, önce gün gelecek şekilde okundu", number_made: "fatura numarası yok, bir numara üretildi", issue_date_made: "fatura tarihi yok, vadeden 30 gün öncesi yazıldı",
      payment_date_made: "ödeme tarihi yok, vade tarihi kullanıldı", tax_id_left_out: "vergi numarası hatalı, fatura numarasız aktarılır", tax_id_missing: "vergi numarası yok, müşteri yalnız adıyla tanındı" },
    quality: "Veri kalitesi", qualityHow: "Aşağıdaki payların ağırlıklı ortalaması, aşağı yuvarlanır. Dosyayı ölçer, işini değil.", weight: "ağırlık {n}",
    measures: { rows_read: "okunabilen satır", dates_clear: "tarihinde şüphe olmayan satır", amounts_clear: "tutarı açık olan satır", currency_named: "para birimi yazan satır", party_named: "karşı tarafı yazan satır", tax_ids_valid: "vergi numarası doğru olan satır", no_equal_rows: "başka bir satırın kopyası olmayan satır" },
    held: "Şunlar aktarılmadı, çünkü bu adla kayıtlı firmanın vergi numarası farklı:",
  },
  sure: {
    title: "Bu para ne kadar kesin", intro: "Aynı tahmin, her tutarın neye dayandığına göre ayrılmış hâliyle. Hepsi aynı ölçüde kesin değil, bu yüzden tek bir rakam hepsinin yerine geçmez.", kind: "Neye dayanıyor", main: "Bugünkü yöntem", promises: "Sözlerle",
    kinds: { confirmed: "Bugün bankada", contractual: "Gecikmemiş faturalar", late: "Gecikmiş, ama bu müşterinin alışılmış günü dolmamış", promised: "Müşterinin söz verdiği", overdue: "Alışılmıştan da geç, bu hafta gelir sayılan", estimated: "Geçmişten tahmin edilen", assumed: "Senin varsayımların", outside: "Açık ama günü bilinmeyen" },
    help: { confirmed: "Banka kayıtlarından biliniyor.", contractual: "Vade ve bu müşterinin alışılmış gecikmesi. Fatura alacaktır, nakit değildir.", late: "Vade geçti, müşterinin alışılmış gecikmesi henüz dolmadı.", promised: "Müşteri gün söyledi. Söz tutulmayabilir.", overdue: "Bu hafta geleceğini gösteren bir şey yok. Bugünkü yöntem yine de sayar.", estimated: "Ortalamalar ve düzenli ödemeler. Arkasında belge yok.", assumed: "Yalnızca senaryoya senin yazdığın.", outside: "Bu tahminin içinde değil." },
    dash: "Bunun {amount} kadarı, müşterinin alışılmış gecikmesini de aşmış faturalardan. Bu hafta ödeneceklerini gösteren bir şey yok.", weak: "Beklenen girişin {pct} kadarı tahmine ve alışılmıştan geç faturalara dayanıyor.", later: "13 haftadan sonra beklenen: {amount}.",
  },
  evaluate: {
    title: "Hangi yöntem daha yakın çıkardı?", intro: "Dört yöntem, aynı geçmiş pazar günleri, aynı biten haftalar. Her biri yalnızca o pazar günü bilinenleri görür.", run: "Yöntemleri karşılaştır", method: "Yöntem", few: "Yalnızca {n} farklı hafta karşılaştırılabiliyor. Hata rakamları {m} haftadan sonra görünür.",
    names: { v4: "Bugünkü yöntem", v5: "Sözlerle", conservative: "Gecikmiş faturalar sayılmadan", naive: "Son 13 haftanın ortalaması" }, weeks: "Hafta", error: "Haftalık ortalama hata", share: "Hata payı", bias: "Yön", short: "Eksiye düşen haftalar", shortText: "{n} haftanın {a} tanesi görüldü, {f} boş alarm", noShort: "hiç olmadı, {f} boş alarm", noBalance: "hesap bakiyesi yok",
    data: { fuller: "dolu kayıt", thinner: "eksik kayıt" }, byData: "Kayda göre hata payı", keep: "Bugünkü yöntem kalıyor.", propose: "Bu kayıtlarda sözleri bilen yöntem açıkça daha yakın çıktı. Üç gerçek şirket aynısını gösterene kadar yalnızca bir öneridir.",
    why: { invented_records: "Kayıtlar uydurma.", few_weeks: "26 farklı haftadan az.", few_promises: "Bu haftalarda 10'dan az söz var.", not_clearly_better: "Sözleri bilen yöntem en az %10 daha yakın değil.", worse_near: "Gelecek 4 haftada daha çok şaşıyor.", more_optimistic: "Daha iyimser.", misses_shortfalls: "Eksiye düşen haftaların daha azını görüyor.", loses_to_naive: "Düz ortalama daha yakın." },
  },
} };
