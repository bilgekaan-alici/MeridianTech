/** Reader-facing risk text, rendered from the facts computed by the rules engine. */
import { categoryName } from "../categories";
import { phrase } from "../format";
import type { Currency } from "../finance/types";
import { dictionaries, fill, type Locale } from "../i18n/dictionaries";
import type { Risk } from "./engine";

type Text = { explanation: string; extra?: string; mitigation: string };
const en: Record<string, Text> = {
  cash_shortage: { explanation: "The 13-week baseline projection reaches its lowest balance, {minMinor}, in week {minWeek}.", extra: "The balance turns negative in week {negWeek}.", mitigation: "Prioritise overdue receivables, review the timing of large payables and test financing options in the Scenario Simulator." },
  late_payment: { explanation: "{count} invoice(s) are overdue, the oldest by {days} days. They make up {sharePct} of open receivables.", extra: "Average delay on {paidInvoices} past paid invoices: {avgDelayNum} days.", mitigation: "Contact the customer's accounts payable team, confirm a payment date and consider pausing further credit until settled." },
  broken_promise: { explanation: "{customer} promised to pay by {promisedDate}, but {missingMinor} did not arrive. Broken so far: {broken} of {finished} finished promises.", mitigation: "Call the customer, ask for a new date in writing, and leave the amount out of cash plans until then." },
  concentration: { explanation: "{customer} accounts for {sharePct} of collections over the last 12 months.", mitigation: "Diversify revenue; review contract renewal dates and termination clauses." },
  expense_anomaly: { explanation: "Spending on {category} was {currentMinor} in {targetMonth}, against an average of {averageMinor} over the previous {months} months.", mitigation: "Check the source transactions for one-off or erroneous charges and confirm approval with the budget owner." },
  fx_exposure: { explanation: "The net open {currency} position is about {netMinor}. A 5% adverse move would change cash by about {shockMinor}.", mitigation: "Match the currency of inflows and outflows where possible and discuss hedging with your bank. MeridianTech does not execute currency trades." },
  ap_overdue: { explanation: "{count} supplier invoice(s) totalling {totalMinor} are past due, the oldest by {days} days.", mitigation: "Agree revised payment dates with suppliers to protect the relationship and avoid late fees." },
  supplier_dependency: { explanation: "{supplier} accounts for {sharePct} of supplier invoices issued in the last 12 months ({invoices} invoices, {suppliers} suppliers).", mitigation: "Identify an alternative supplier for critical inputs and review contract terms, notice periods and price clauses." },
  revenue_volatility: { explanation: "Monthly inflows over the last {months} complete months vary by {cvPct}. The lowest month was {lowMonth} with {lowMinor}, against an average of {averageMinor}.", mitigation: "Keep a larger cash buffer, align fixed costs with the low months and plan collections around volatile customers." },
};
const tr: typeof en = {
  cash_shortage: { explanation: "13 haftalık temel projeksiyonda en düşük bakiye {minWeek}. haftada görülüyor: {minMinor}.", extra: "Bakiye {negWeek}. haftada eksiye düşüyor.", mitigation: "Vadesi geçmiş alacaklara öncelik verin, büyük ödemelerin zamanlamasını gözden geçirin ve finansman seçeneklerini Senaryo Simülatörü'nde deneyin." },
  late_payment: { explanation: "{count} faturanın vadesi geçmiş, en eskisi {days} gün gecikmiş. Bu tutar açık alacakların {sharePct} kadarı.", extra: "Önceden ödenen {paidInvoices} faturada ortalama gecikme: {avgDelayNum} gün.", mitigation: "Müşterinin ödeme birimiyle görüşün, ödeme tarihini netleştirin ve borç kapanana kadar yeni vadeli satışı durdurmayı değerlendirin." },
  broken_promise: { explanation: "{customer}, {promisedDate} tarihine kadar ödeme sözü verdi ama {missingMinor} gelmedi. Bugüne kadar sonuçlanan {finished} sözden {broken} tanesi tutulmadı.", mitigation: "Müşteriyi arayın, yeni tarihi yazılı isteyin ve o zamana kadar bu tutarı nakit planına katmayın." },
  concentration: { explanation: "Son 12 aydaki tahsilatların {sharePct} kadarı tek müşteriden geliyor: {customer}.", mitigation: "Geliri çeşitlendirin; sözleşme yenileme tarihlerini ve fesih maddelerini gözden geçirin." },
  expense_anomaly: { explanation: "{category} harcaması {targetMonth} döneminde {currentMinor} oldu; önceki {months} ayın ortalaması {averageMinor} idi.", mitigation: "Kaynak işlemlerde tek seferlik veya hatalı kayıt olup olmadığını kontrol edin ve bütçe sorumlusunun onayını doğrulayın." },
  fx_exposure: { explanation: "Net açık {currency} pozisyonu yaklaşık {netMinor}. Aleyhte %5'lik bir kur hareketi nakdi yaklaşık {shockMinor} etkiler.", mitigation: "Mümkünse giriş ve çıkışların para birimini eşleştirin, korunma yöntemlerini bankanızla görüşün. MeridianTech döviz işlemi yapmaz." },
  ap_overdue: { explanation: "Toplam {totalMinor} tutarındaki {count} tedarikçi faturasının vadesi geçmiş; en eskisi {days} gün gecikmiş.", mitigation: "İlişkiyi korumak ve gecikme bedelinden kaçınmak için tedarikçilerle yeni ödeme tarihleri belirleyin." },
  supplier_dependency: { explanation: "Son 12 ayda kesilen tedarikçi faturalarının {sharePct} kadarı tek tedarikçiden: {supplier} ({invoices} fatura, {suppliers} tedarikçi).", mitigation: "Kritik girdiler için alternatif tedarikçi belirleyin; sözleşme koşullarını, ihbar sürelerini ve fiyat maddelerini gözden geçirin." },
  revenue_volatility: { explanation: "Son {months} tam ayda aylık girişler {cvPct} oranında dalgalandı. En düşük ay {lowMonth}: {lowMinor}; ortalama {averageMinor}.", mitigation: "Daha yüksek nakit tamponu tutun, sabit giderleri düşük aylara göre ayarlayın ve tahsilatı dalgalı müşterilere göre planlayın." },
};
const TEXT: Record<Locale, typeof en> = { en, tr };
const BASIS: Record<Locale, string> = { en: "share of {paidInvoices} past invoices paid late", tr: "geçmişteki {paidInvoices} faturanın geç ödenme oranı" };

export function riskTitle(titleKey: string, params: Record<string, string | number>, locale: Locale): string {
  const dict = dictionaries[locale].risk as Record<string, string>;
  const p = typeof params.category === "string" ? { ...params, category: categoryName(params.category, locale) } : params;
  return fill(dict[titleKey.split(".")[1]] ?? titleKey, p);
}

export function riskText(r: Risk, currency: Currency, locale: Locale) {
  const t = TEXT[locale][r.ruleKey];
  const f = typeof r.facts.category === "string" ? { ...r.facts, category: categoryName(r.facts.category, locale) } : r.facts;
  // The optional sentence needs its own fact: a first negative week, or a payment history.
  const extra = t?.extra && (r.facts.negWeek ?? r.facts.avgDelayNum ?? null) !== null ? ` ${t.extra}` : "";
  return {
    title: riskTitle(r.titleKey, r.titleParams, locale),
    explanation: t ? phrase(t.explanation + extra, f, currency, locale) : r.explanation,
    mitigation: t?.mitigation ?? r.mitigation,
    confidenceBasis: r.confidence === null ? null : phrase(BASIS[locale], f, currency, locale),
  };
}

/** How a finding was reached, stored in one English form (also on recorded risks), shown in the reader's language. */
const METHOD_TR: [RegExp, string][] = [
  [/^deterministic-13w-(v\d+).*$/, "13 haftalık hesap, $1: planlı tahsilat ve ödemeler + tekrarlayan kalemler + son 13 haftanın olağan seyri"],
  [/^rule: overdue receivables grouped by customer.*$/, "kural: vadesi geçmiş alacaklar müşteriye göre gruplanır; önem derecesi gecikme süresine ve alacak payına göre belirlenir"],
  [/^rule: a promise to pay whose date.*$/, "kural: tarihi ve 3 günlük tolerans geçmiş, tutarı tam gelmemiş ve faturası hâlâ açık olan ödeme sözü"],
  [/^rule: customer share of trailing-12m collections ≥ (\d+)%$/, "kural: müşterinin son 12 aylık tahsilattaki payı ≥ %$1"],
  [/^statistical: z-score of monthly category spend vs (\d+) prior.*$/, "istatistik: aylık kategori harcamasının önceki $1 aya göre z puanı (en az 2 ay; z ≥ 2,5 ve +%30)"],
  [/^rule: \|net open non-base position\|.*$/, "kural: net açık döviz pozisyonu nakdin en az %10'u; etki = %5 kur hareketi"],
  [/^rule: payables past due date.*$/, "kural: vadesi geçmiş ve bakiyesi kalan tedarikçi faturaları"],
  [/^rule: largest supplier share.*$/, "kural: en büyük tedarikçinin fatura tutarındaki payı (ana para birimi, son 12 ay, en az 3 fatura) ≥ %40"],
  [/^statistical: coefficient of variation.*$/, "istatistik: aylık girişlerin değişim katsayısı (en az 4 tam ay) ≥ %35; etki = ortalama − en düşük ay"],
];
export function methodText(method: string, locale: string): string {
  const hit = locale === "tr" ? METHOD_TR.find(([re]) => re.test(method)) : undefined;
  return hit ? method.replace(hit[0], hit[1]) : method;
}
