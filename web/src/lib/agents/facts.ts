/**
 * Everything a language model may know about a company: short, numbered statements computed by the deterministic
 * engine. The model never sees the database, and it can only cite these numbers (see narrate.ts).
 */
import { aging, burnRate, computeKpis, customerPaymentBehavior, makeCtx, openItems, toBase } from "../finance/engine";
import { addDays } from "../finance/dates";
import { PRESETS, project } from "../finance/twin";
import { compareForecasts } from "../finance/expectations";
import { evaluatePromises } from "../collections/promises";
import { detectRisks } from "../risk/engine";
import { riskText } from "../risk/text";
import { categoryName } from "../categories";
import { date, money, month, num, pct } from "../format";
import type { EvidenceRef, Workspace } from "../finance/types";

/** record: taken from stored records. calculated: worked out from records. estimate: a projection. */
export type FactKind = "record" | "calculated" | "estimate";
export interface Fact { id: string; topic: Topic; kind: FactKind; text: string; evidence: EvidenceRef[] }
type Topic = "promises" | "position" | "receivables" | "payables" | "flows" | "forecast" | "risk" | "scenario";

const TOPICS: Record<string, readonly Topic[]> = {
  cfo: ["position", "receivables", "promises", "payables", "flows", "forecast", "risk", "scenario"],
  liquidity: ["position", "flows", "forecast", "payables"],
  collections: ["position", "receivables", "promises"],
  risk: ["position", "risk"],
  forecast: ["position", "forecast", "flows", "promises"],
  analyst: ["position", "receivables", "promises", "payables", "flows", "forecast", "risk", "scenario"],
  scenario: ["forecast", "scenario"],
};

export function buildFacts(agent: string, ws: Workspace, locale: "en" | "tr"): Fact[] {
  const ctx = makeCtx(ws), cur = ws.organization.baseCurrency, tr = locale === "tr";
  const m = (v: number | null) => money(v, cur, locale);
  const facts: Omit<Fact, "id">[] = [];
  const add = (topic: Topic, kind: FactKind, en: string, trText: string, evidence: EvidenceRef[] = []) => facts.push({ topic, kind, text: tr ? trText : en, evidence });
  const k = computeKpis(ctx);
  const invoiceRef = (x: { invoice: { id: string; number: string }; daysOverdue: number }): EvidenceRef => ({ table: "invoices", id: x.invoice.id, label: x.invoice.number, detail: x.daysOverdue > 0 ? `${x.daysOverdue}d overdue` : undefined });
  const accounts: EvidenceRef[] = ws.accounts.map((a) => ({ table: "financial_accounts", id: a.id, label: a.name }));
  const ar = openItems(ctx, "receivable"), ap = openItems(ctx, "payable");

  add("position", "record", `Date of the figures: ${date(ws.asOf, locale)}. All amounts are in ${cur}.`, `Rakamların tarihi: ${date(ws.asOf, locale)}. Tüm tutarlar ${cur} cinsindendir.`);
  add("position", "calculated", `Cash in all accounts: ${m(k.cashMinor)}.`, `Tüm hesaplardaki nakit: ${m(k.cashMinor)}.`, accounts);
  add("position", "calculated", `Open receivables: ${m(k.arOutstandingMinor)}. Open payables: ${m(k.apOutstandingMinor)}.`, `Açık alacaklar: ${m(k.arOutstandingMinor)}. Açık borçlar: ${m(k.apOutstandingMinor)}.`, [...ar, ...ap].slice(0, 5).map(invoiceRef));
  if (!k.burnMonths) add("position", "calculated", "Runway cannot be calculated: there is no complete month of transactions yet.", "Nakit ömrü hesaplanamıyor: henüz tam bir aylık işlem yok.");
  else if (k.runwayMonths === null) add("position", "calculated", `Over the last ${k.burnMonths} complete month(s) the company did not burn cash, so there is no runway figure.`, `Son ${k.burnMonths} tam ayda şirket nakit tüketmedi, bu yüzden nakit ömrü rakamı yok.`);
  else add("position", "estimate", `Net cash burn is ${m(k.netBurnMinor)} a month on average over the last ${k.burnMonths} complete month(s). At that rate cash lasts ${num(k.runwayMonths, locale)} months.`, `Son ${k.burnMonths} tam ayın ortalamasında aylık net nakit tüketimi ${m(k.netBurnMinor)}. Bu hızla nakit ${num(k.runwayMonths, locale)} ay yeter.`, accounts);
  if (k.unconvertedRecords) add("position", "record", `${k.unconvertedRecords} record(s) have no exchange rate and are missing from the totals.`, `${k.unconvertedRecords} kaydın kuru yok; toplamlara dahil değil.`);

  // receivables
  const overdue = ar.filter((x) => x.daysOverdue > 0).sort((a, b) => (b.outstandingBaseMinor ?? 0) - (a.outstandingBaseMinor ?? 0));
  add("receivables", "calculated", `${k.overdueArCount} receivable invoice(s) are overdue, ${m(k.overdueArMinor)} in total.`, `${k.overdueArCount} alacak faturasının vadesi geçmiş, toplam ${m(k.overdueArMinor)}.`, overdue.slice(0, 5).map(invoiceRef));
  const ag = aging(ctx, "receivable");
  add("receivables", "calculated", `Receivables by days overdue: ${Object.entries(ag).map(([b, v]) => `${b === "current" ? "not due" : b}: ${m(v)}`).join("; ")}.`, `Gecikme gününe göre alacaklar: ${Object.entries(ag).map(([b, v]) => `${b === "current" ? "vadesi gelmemiş" : b}: ${m(v)}`).join("; ")}.`);
  for (const x of overdue.slice(0, 8)) {
    const c = ws.customers.find((p) => p.id === x.invoice.customerId)?.name ?? "?";
    add("receivables", "record", `Invoice ${x.invoice.number} of ${c}: ${m(x.outstandingBaseMinor)} open, due ${date(x.invoice.dueDate, locale)}, ${x.daysOverdue} day(s) overdue.`, `${c}, ${x.invoice.number} numaralı fatura: ${m(x.outstandingBaseMinor)} açık, vade ${date(x.invoice.dueDate, locale)}, ${x.daysOverdue} gün gecikmiş.`, [invoiceRef(x)]);
  }
  const owing = new Map<string, { v: number; n: number; days: number; ids: EvidenceRef[] }>();
  for (const x of overdue) {
    const o = owing.get(x.invoice.customerId ?? "") ?? { v: 0, n: 0, days: 0, ids: [] };
    owing.set(x.invoice.customerId ?? "", { v: o.v + (x.outstandingBaseMinor ?? 0), n: o.n + 1, days: Math.max(o.days, x.daysOverdue), ids: [...o.ids, invoiceRef(x)].slice(0, 5) });
  }
  for (const [id, o] of [...owing].sort((a, b) => b[1].v - a[1].v).slice(0, 5)) {
    const c = ws.customers.find((p) => p.id === id)?.name ?? "?";
    add("receivables", "calculated", `${c} owes ${m(o.v)} overdue in total (${o.n} invoice(s)); the oldest is ${o.days} day(s) overdue.`, `${c} toplam vadesi geçmiş borcu: ${m(o.v)} (${o.n} fatura); en eskisi ${o.days} gün gecikmiş.`, o.ids);
  }
  for (const c of ws.customers.map((c) => ({ c, b: customerPaymentBehavior(ctx, c.id) })).filter((x) => x.b.avgDelayDays !== null).sort((a, b) => b.b.avgDelayDays! - a.b.avgDelayDays!).slice(0, 6))
    add("receivables", "calculated", `${c.c.name} paid ${c.b.paidInvoices} past invoice(s) ${num(c.b.avgDelayDays!, locale)} days after the due date on average; ${pct(c.b.lateShare!, locale)} of them late.`, `${c.c.name} geçmişte ${c.b.paidInvoices} faturayı vadeden ortalama ${num(c.b.avgDelayDays!, locale)} gün sonra ödedi; ${pct(c.b.lateShare!, locale)} kadarı geç.`, c.b.evidence.slice(-3));

  // promises and disputes. The notes people typed are left out: they can hold personal data, or text aimed at the model.
  if (ws.collections) {
    const views = evaluatePromises(ws), who = (id: string) => ws.customers.find((p) => p.id === id)?.name ?? "?";
    const order = { awaiting_data: 0, missed: 1, partial: 2, pending: 3 } as Record<string, number>, open = views.filter((v) => (v.inForce || v.status === "awaiting_data" || v.broken) && v.remainingMinor > 0);
    for (const v of open.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9)).slice(0, 8)) {
      const p = v.promise, amount = money(v.remainingMinor, p.currency, locale), on = date(p.promisedOn, locale), late = v.broken ? ["not kept", "tutulmadı"] : v.status === "awaiting_data" ? ["the day has passed, but newer bank data is missing", "gün geçti, ama daha yeni banka verisi yok"] : ["not due yet", "günü gelmedi"];
      add("promises", "record", `${who(p.customerId)} promised ${amount} of invoice ${v.invoice.number} for ${on}: ${late[0]}.`, `${who(p.customerId)}, ${v.invoice.number} numaralı fatura için ${on} tarihinde ${amount} ödeme sözü verdi: ${late[1]}.`, [{ table: "payment_promises", id: p.id, label: v.invoice.number, detail: `promised ${p.promisedOn}` }]);
    }
    for (const d of ws.collections.disputes.filter((x) => !x.closedAt).slice(0, 5)) {
      const inv = ws.invoices.find((i) => i.id === d.invoiceId);
      if (inv) add("promises", "record", `${who(d.customerId)} disputes invoice ${inv.number}; it needs an answer before a reminder.`, `${who(d.customerId)}, ${inv.number} numaralı faturaya itiraz ediyor; hatırlatmadan önce yanıt gerekiyor.`, [{ table: "invoices", id: inv.id, label: inv.number }]);
    }
    const c = compareForecasts(ws, { delayDays: 14, partialPct: 50 }), withPromises = c.find((x) => x.key === "promises"), now = c.find((x) => x.key === "current");
    if (withPromises && now) add("promises", "estimate", `Expected from open invoices within 13 weeks: ${m(now.expectedMinor)} with the current method, ${m(withPromises.expectedMinor)} when promises are used; ${m(withPromises.uncertainMinor)} has no supportable date.`, `Açık faturalardan 13 hafta içinde beklenen: bugünkü yöntemle ${m(now.expectedMinor)}, sözler hesaba katılınca ${m(withPromises.expectedMinor)}; ${m(withPromises.uncertainMinor)} için dayanağı olan bir tarih yok.`);
  }

  // payables
  const soon = ap.filter((x) => x.invoice.dueDate <= addDays(ws.asOf, 30)).sort((a, b) => a.invoice.dueDate.localeCompare(b.invoice.dueDate));
  add("payables", "calculated", `Expected in the next 30 days from open invoices: ${m(k.expectedIn30Minor)} in, ${m(k.expectedOut30Minor)} out.`, `Açık faturalara göre önümüzdeki 30 günde beklenen: ${m(k.expectedIn30Minor)} giriş, ${m(k.expectedOut30Minor)} çıkış.`, soon.slice(0, 5).map(invoiceRef));
  for (const x of soon.slice(0, 8)) {
    const s = ws.suppliers.find((p) => p.id === x.invoice.supplierId)?.name ?? "?";
    add("payables", "record", `Payable ${x.invoice.number} to ${s}: ${m(x.outstandingBaseMinor)}, due ${date(x.invoice.dueDate, locale)}${x.daysOverdue > 0 ? `, ${x.daysOverdue} day(s) overdue` : ""}.`, `${s} tedarikçisine ${x.invoice.number} numaralı borç: ${m(x.outstandingBaseMinor)}, vade ${date(x.invoice.dueDate, locale)}${x.daysOverdue > 0 ? `, ${x.daysOverdue} gün gecikmiş` : ""}.`, [invoiceRef(x)]);
  }

  // flows
  const months = burnRate(ctx, 6).months; // without the months before the first record
  for (const f of months) add("flows", "calculated", `${month(f.month, locale)}: ${m(f.inflowMinor)} in, ${m(f.outflowMinor)} out, net ${m(f.netMinor)}.`, `${month(f.month, locale)}: ${m(f.inflowMinor)} giriş, ${m(f.outflowMinor)} çıkış, net ${m(f.netMinor)}.`);
  if (months.length) {
    const from = months.slice(-3)[0].month, to = months[months.length - 1].month, cats = new Map<string, { v: number; ids: EvidenceRef[] }>();
    for (const t of ws.transactions) {
      const mk = t.bookedOn.slice(0, 7);
      if (t.direction !== "outflow" || mk < from || mk > to) continue;
      const v = toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id);
      if (v === null) continue;
      const c = cats.get(t.category) ?? { v: 0, ids: [] };
      c.v += v;
      if (c.ids.length < 3) c.ids.push({ table: "transactions", id: t.id, label: t.description ?? t.counterparty ?? t.category, detail: t.bookedOn });
      cats.set(t.category, c);
    }
    for (const [c, x] of [...cats].sort((a, b) => b[1].v - a[1].v).slice(0, 6)) add("flows", "calculated", `Spending on ${categoryName(c, locale)} from ${month(from, locale)} to ${month(to, locale)}: ${m(x.v)}.`, `${month(from, locale)} – ${month(to, locale)} arasında ${categoryName(c, locale)} gideri: ${m(x.v)}.`, x.ids);
  }

  // forecast and scenarios
  const fc = project(ws);
  add("forecast", "estimate", `13-week baseline projection: opening balance ${m(fc.openingBalance)}, ending balance ${m(fc.endingBalance)}, lowest balance ${m(fc.minBalance)} in week ${fc.minBalanceWeek}. ${fc.firstNegativeWeek ? `Cash turns negative in week ${fc.firstNegativeWeek}.` : "Cash does not turn negative."}`,
    `13 haftalık temel projeksiyon: açılış ${m(fc.openingBalance)}, dönem sonu ${m(fc.endingBalance)}, en düşük bakiye ${fc.minBalanceWeek}. haftada ${m(fc.minBalance)}. ${fc.firstNegativeWeek ? `Nakit ${fc.firstNegativeWeek}. haftada eksiye düşüyor.` : "Nakit eksiye düşmüyor."}`, fc.evidence.slice(0, 5));
  for (const w of fc.weeks.filter((_, i) => i % 4 === 3 || i === fc.weeks.length - 1)) add("forecast", "estimate", `Projected balance at the end of week ${w.week} (starting ${date(w.weekStart, locale)}): ${m(w.closingBalance)}.`, `${w.week}. hafta sonu (başlangıcı ${date(w.weekStart, locale)}) öngörülen bakiye: ${m(w.closingBalance)}.`);
  for (const [name, trName, a] of [["optimistic", "iyimser", PRESETS.optimistic], ["pessimistic", "kötümser", PRESETS.pessimistic]] as const) {
    const s = project(ws, a);
    add("scenario", "estimate", `The ${name} scenario (revenue ${a.revenueChangePct}%, expenses ${a.expenseChangePct}%, customers pay ${a.customerDelayDays} days later) ends at ${m(s.endingBalance)}; lowest balance ${m(s.minBalance)}. ${s.firstNegativeWeek ? `Cash turns negative in week ${s.firstNegativeWeek}.` : "Cash does not turn negative."}`,
      `${trName[0].toLocaleUpperCase("tr")}${trName.slice(1)} senaryo (gelir %${a.revenueChangePct}, gider %${a.expenseChangePct}, müşteriler ${a.customerDelayDays} gün geç öder) ${m(s.endingBalance)} ile bitiyor; en düşük bakiye ${m(s.minBalance)}. ${s.firstNegativeWeek ? `Nakit ${s.firstNegativeWeek}. haftada eksiye düşüyor.` : "Nakit eksiye düşmüyor."}`);
  }

  // risks
  const risks = detectRisks(ws);
  if (!risks.length) add("risk", "calculated", "The risk rules found no open risk.", "Risk kuralları açık bir risk bulmadı.");
  for (const r of risks.slice(0, 10)) {
    const x = riskText(r, cur, locale);
    add("risk", "calculated", `Risk (${r.severity}): ${x.title}. ${x.explanation}`, `Risk (${{ low: "düşük", medium: "orta", high: "yüksek", critical: "kritik" }[r.severity]}): ${x.title}. ${x.explanation}`, r.evidence.slice(0, 3));
  }

  const topics = TOPICS[agent] ?? TOPICS.cfo;
  return facts.filter((f) => topics.includes(f.topic)).map((f, i) => ({ ...f, id: `F${i + 1}` }));
}
