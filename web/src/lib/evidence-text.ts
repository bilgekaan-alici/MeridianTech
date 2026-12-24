import { date } from "./format";

/** Evidence details are stored in one fixed English form. This shows them in the reader's language. */
export function evidenceText(detail: string, locale: string): string {
  const tr = locale === "tr", d = (s: string) => date(s, locale);
  let m: RegExpExecArray | null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(detail)) return d(detail);
  if ((m = /^due (\S+), paid (\S+) \(([+-]\d+)d\)$/.exec(detail))) return tr ? `vade ${d(m[1])}, ödendi ${d(m[2])} (${m[3]} gün)` : `due ${d(m[1])}, paid ${d(m[2])} (${m[3]} days)`;
  if ((m = /^expected (\d{4}-\d{2}-\d{2})$/.exec(detail))) return `${tr ? "beklenen tarih" : "expected"} ${d(m[1])}`;
  if ((m = /^promised (\d{4}-\d{2}-\d{2})$/.exec(detail))) return `${tr ? "söz verilen tarih" : "promised for"} ${d(m[1])}`;
  if ((m = /^(\d+)× every ~(\d+)d$/.exec(detail))) return tr ? `${m[1]} kez, yaklaşık ${m[2]} günde bir` : `${m[1]} times, about every ${m[2]} days`;
  if ((m = /^(\d+)d overdue$/.exec(detail))) return tr ? `${m[1]} gün gecikmiş` : `${m[1]} days overdue`;
  return detail;
}
export const evidenceLabel = (label: string, locale: string) => (locale === "tr" ? label.replace(/^Recurring: /, "Düzenli: ") : label);

/** Row problems found by the import checks, in Turkish. The checks themselves run in the browser and on the server. */
const TR: [RegExp, string][] = [
  [/^invalid date \(.*$/, "geçersiz tarih (2026-12-31 veya 31.12.2026 biçimini kullan)"], [/^ambiguous amount$/, "tutar iki türlü okunabiliyor; kuruşuyla yaz (12.500,00)"], [/^invalid amount$/, "geçersiz tutar"],
  [/^both debit and credit$/, "aynı satırda hem borç hem alacak var"], [/^unknown direction$/, "yön anlaşılamadı (giriş veya çıkış)"], [/^unsupported currency (.*)$/, "desteklenmeyen para birimi: $1"], [/^missing invoice number$/, "fatura numarası yok"],
  [/^missing customer\/supplier$/, "müşteri veya tedarikçi yok"], [/^invalid issue date.*$/, "geçersiz fatura tarihi"], [/^invalid due date$/, "geçersiz vade tarihi"], [/^due date is before issue date$/, "vade, fatura tarihinden önce"],
  [/^invalid total.*$/, "geçersiz toplam (sıfırdan büyük olmalı)"], [/^invalid tax$/, "geçersiz KDV"], [/^invalid paid amount.*$/, "geçersiz ödenen tutar (0 ile toplam arasında olmalı)"], [/^invalid payment date$/, "geçersiz ödeme tarihi"],
  [/^payment date required.*$/, "ödenen tutar varsa ödeme tarihi gerekli"],
  [/^same invoice number on several rows$/, "fatura birden çok satırda; yukarıdan nasıl okunacağını seç"], [/^invoice continues on rows without a number$/, "faturanın devamı numarasız satırlarda; numara her satırda olmalı"],
  [/^rows of this invoice contradict each other$/, "bu faturanın satırları birbiriyle çelişiyor"], [/^invalid remaining amount.*$/, "geçersiz kalan tutar (0 ile toplam arasında olmalı)"],
  [/^paid and remaining amounts.*$/, "ödenen ve kalan tutarın toplamı faturayı tutmuyor"], [/^cancelled invoice$/, "iptal edilmiş fatura, aktarılmaz"], [/^return invoice$/, "iade faturası, aktarılmaz; elle işle"],
  [/^currency and amount contradict.*$/, "tutarın yanındaki para birimi, para birimi sütunuyla uyuşmuyor"], [/^partly paid, but.*$/, "kısmen ödenmiş ama tutarı yok; ödenen veya kalan sütunu gerekli"],
  [/^ambiguous date$/, "tarih iki türlü okunabiliyor ve dosyadaki başka tarihlerde önce ay yazıyor; 2026-12-31 biçimini kullan"], [/^one name with two tax numbers$/, "bu ad dosyada iki farklı vergi numarasıyla geçiyor; adlara ayırt edici bir şey ekle"],
  [/^draft invoice$/, "taslak veya proforma, aktarılmaz"], [/^purchase invoice among sales invoices$/, "alış faturası; Borç faturaları bölümünden aktar"],
];
export function importErrorText(error: string, locale: string): string {
  if (locale !== "tr") return ({ "ambiguous amount": "the amount can be read in two ways; write the decimals (12,500.00)", "ambiguous date": "the date can be read in two ways, and other dates in the file put the month first; write it as 2026-12-31" } as Record<string, string>)[error] ?? error;
  for (const [re, text] of TR) if (re.test(error)) return error.replace(re, text);
  return `geçersiz değer (${error})`;
}
