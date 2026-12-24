/**
 * Collections prioritization — "which customers should we contact first?"
 *
 * Transparent points model (documented in the UI; not a statistical score):
 *   overdue age      1–30d: 20 · 31–60d: 35 · 61–90d: 45 · 90+d: 55
 *   amount share     share of total open receivables × 30 (max 30)
 *   payment history  +10 when the customer's own paid invoices averaged > 15 days late
 *                    (only when at least one fully paid invoice exists — never assumed)
 *   due soon         +10 when nothing is overdue but ≥ 10% of AR falls due within 7 days
 *   cash impact      +10 when the 13-week projection goes negative and this
 *                    customer's overdue amount would cover ≥ 25% of the shortfall
 *   broken promise   +10 for one on a still open invoice, +20 for more
 * Invoices under a promise in force or an open dispute give no age points: the next step there is to wait or to
 * solve the dispute, not to remind again.
 * Priority: ≥ 60 high · ≥ 35 medium · otherwise low.
 * Amounts are converted to the base currency with dated rates; when a rate is
 * missing the invoice is still listed in its own currency but excluded from shares.
 */
import { customerPaymentBehavior, makeCtx, openItems, type OpenItem } from "../finance/engine";
import type { Currency, ISODate, Workspace } from "../finance/types";
import { coveredInvoices, evaluatePromises } from "./promises";
import { stageOf, type Stage } from "./sequence";
import { openBroken } from "./today";

export type Priority = "high" | "medium" | "low";
export type NextAction = "check_bank" | "new_promise" | "wait_promise" | "solve_dispute" | "escalate" | "call" | "second_reminder" | "reminder" | "pre_due";
export interface CollectionReason { code: "overdue" | "share" | "history_late" | "history_none" | "due_soon" | "cash_impact" | "fx_missing" | "broken_promise" | "promised" | "disputed" | "awaiting_data"; points: number; params?: Record<string, string | number> }

export interface CollectionItem {
  customerId: string;
  customer: string;
  score: number;
  priority: Priority;
  action: NextAction;
  maxOverdueDays: number;
  outstandingBaseMinor: number;              // excludes invoices without a rate
  overdueBaseMinor: number;
  byCurrency: { currency: Currency; amountMinor: number }[];
  invoices: { id: string; number: string; dueDate: ISODate; currency: Currency; outstandingMinor: number; daysOverdue: number; cover: "promise" | "dispute" | null; promisedOn: ISODate | null }[];
  reasons: CollectionReason[];
  history: { paidInvoices: number; avgDelayDays: number | null };
}

/** v2 (2026-12-21): broken promises add points; invoices under a promise or dispute add none for age. Without either it equals v1. */
export const COLLECTIONS_METHOD = "collections-points-v2";

const ageBand = (d: number) => (d > 90 ? 55 : d > 60 ? 45 : d > 30 ? 35 : d > 0 ? 20 : 0);

export function prioritizeCollections(ws: Workspace, projectedMinBalanceMinor: number | null = null): CollectionItem[] {
  const ctx = makeCtx(ws);
  const views = evaluatePromises(ws), cover = coveredInvoices(ws, views), broken = openBroken(ws, views);
  const free = (i: OpenItem) => !cover.promised.has(i.invoice.id) && !cover.disputed.has(i.invoice.id);
  const items = openItems(ctx, "receivable").filter((i) => i.invoice.status !== "void" && i.invoice.status !== "draft");
  const totalAR = items.reduce((s, i) => s + (i.outstandingBaseMinor ?? 0), 0);
  const byCust = new Map<string, OpenItem[]>();
  for (const it of items) {
    const k = it.invoice.customerId ?? "";
    if (!k) continue;
    byCust.set(k, [...(byCust.get(k) ?? []), it]);
  }
  const shortfall = projectedMinBalanceMinor !== null && projectedMinBalanceMinor < 0 ? -projectedMinBalanceMinor : 0;
  const out: CollectionItem[] = [];

  for (const [cid, its] of byCust) {
    const name = ws.customers.find((c) => c.id === cid)?.name ?? "?";
    const maxOver = Math.max(...its.map((i) => i.daysOverdue));
    const maxFree = Math.max(0, ...its.filter(free).map((i) => i.daysOverdue));
    const dueSoon = its.filter((i) => free(i) && i.daysOverdue <= 0 && i.daysOverdue >= -7);
    const myPromises = its.flatMap((i) => cover.promised.get(i.invoice.id) ?? []), disputes = its.filter((i) => cover.disputed.has(i.invoice.id));
    if (maxOver <= 0 && !dueSoon.length && !myPromises.length && !disputes.length) continue; // nothing to chase yet
    const outBase = its.reduce((s, i) => s + (i.outstandingBaseMinor ?? 0), 0);
    const overBase = its.filter((i) => i.daysOverdue > 0).reduce((s, i) => s + (i.outstandingBaseMinor ?? 0), 0);
    const reasons: CollectionReason[] = [];
    let score = 0;

    if (maxOver > 0) { const p = ageBand(maxFree); score += p; reasons.push({ code: "overdue", points: p, params: { days: maxOver, count: its.filter((i) => i.daysOverdue > 0).length } }); }
    if (totalAR > 0) { const share = outBase / totalAR; const p = Math.round(Math.min(30, share * 30)); if (p > 0) { score += p; reasons.push({ code: "share", points: p, params: { pct: Math.round(share * 100) } }); } }
    const h = customerPaymentBehavior(ctx, cid);
    if (h.paidInvoices > 0 && (h.avgDelayDays ?? 0) > 15) { score += 10; reasons.push({ code: "history_late", points: 10, params: { avg: h.avgDelayDays ?? 0, n: h.paidInvoices } }); }
    else if (h.paidInvoices === 0) reasons.push({ code: "history_none", points: 0 });
    if (maxOver <= 0 && totalAR > 0) {
      const soonBase = dueSoon.reduce((s, i) => s + (i.outstandingBaseMinor ?? 0), 0);
      if (soonBase / totalAR >= 0.1) { score += 10; reasons.push({ code: "due_soon", points: 10, params: { count: dueSoon.length } }); }
    }
    const lost = broken.filter((v) => v.promise.customerId === cid), check = views.filter((v) => v.promise.customerId === cid && v.status === "awaiting_data");
    if (lost.length) { const p = lost.length > 1 ? 20 : 10; score += p; reasons.push({ code: "broken_promise", points: p, params: { count: lost.length, date: lost[lost.length - 1].promise.promisedOn } }); }
    if (check.length) reasons.push({ code: "awaiting_data", points: 0, params: { count: check.length, date: check[0].promise.promisedOn } });
    if (myPromises.length) reasons.push({ code: "promised", points: 0, params: { count: myPromises.length, date: myPromises[0].promise.promisedOn } });
    if (disputes.length) reasons.push({ code: "disputed", points: 0, params: { count: disputes.length } });
    if (shortfall > 0 && overBase / shortfall >= 0.25) { score += 10; reasons.push({ code: "cash_impact", points: 10, params: { pct: Math.min(999, Math.round((overBase / shortfall) * 100)) } }); }
    if (its.some((i) => i.outstandingBaseMinor === null)) reasons.push({ code: "fx_missing", points: 0 });

    const cur = new Map<Currency, number>();
    for (const i of its) cur.set(i.invoice.currency, (cur.get(i.invoice.currency) ?? 0) + i.outstandingMinor);
    const priority: Priority = score >= 60 ? "high" : score >= 35 ? "medium" : "low";
    const action: NextAction = check.length ? "check_bank" : lost.length ? "new_promise" : maxFree > 60 ? "escalate" : maxFree > 30 ? "call" : maxFree > 14 ? "second_reminder" : maxFree > 0 ? "reminder"
      : disputes.length ? "solve_dispute" : myPromises.length ? "wait_promise" : "pre_due";
    out.push({
      customerId: cid, customer: name, score, priority, action, maxOverdueDays: Math.max(0, maxOver), outstandingBaseMinor: outBase, overdueBaseMinor: overBase,
      byCurrency: [...cur].map(([currency, amountMinor]) => ({ currency, amountMinor })),
      invoices: its.sort((a, b) => b.daysOverdue - a.daysOverdue).map((i) => ({ id: i.invoice.id, number: i.invoice.number, dueDate: i.invoice.dueDate, currency: i.invoice.currency, outstandingMinor: i.outstandingMinor, daysOverdue: i.daysOverdue,
        cover: cover.disputed.has(i.invoice.id) ? "dispute" as const : cover.promised.has(i.invoice.id) ? "promise" as const : null, promisedOn: cover.promised.get(i.invoice.id)?.promise.promisedOn ?? null })),
      reasons, history: { paidInvoices: h.paidInvoices, avgDelayDays: h.avgDelayDays },
    });
  }
  return out.sort((a, b) => b.score - a.score || b.overdueBaseMinor - a.overdueBaseMinor);
}

/** The invoices a reminder may mention: not promised, not disputed; the overdue ones, or else those due within 7 days. */
export function remindable(item: CollectionItem) {
  const free = item.invoices.filter((i) => i.cover === null), late = free.filter((i) => i.daysOverdue > 0);
  return late.length ? late : free.filter((i) => i.daysOverdue >= -7);
}

/** Deterministic reminder draft about the invoices nothing else covers. A person edits, approves and sends it. */
export function collectionDraft(item: CollectionItem, company: string, locale: "en" | "tr", fmt: (minor: number, c: Currency) => string, fmtDate: (d: string) => string): { subject: string; body: string; stage: Stage; invoiceIds: string[] } {
  const invoices = remindable(item), maxDays = Math.max(-1, ...invoices.map((i) => i.daysOverdue)), stage = stageOf(invoices.length ? Math.max(...invoices.map((i) => i.daysOverdue)) : -1);
  const lines = invoices.map((i) => locale === "tr"
    ? `• ${i.number} — ${fmt(i.outstandingMinor, i.currency)} — vade ${fmtDate(i.dueDate)}${i.daysOverdue > 0 ? ` (${i.daysOverdue} gün gecikmiş)` : ""}`
    : `• ${i.number} — ${fmt(i.outstandingMinor, i.currency)} — due ${fmtDate(i.dueDate)}${i.daysOverdue > 0 ? ` (${i.daysOverdue} days overdue)` : ""}`).join("\n");
  const late = maxDays > 0, firm = maxDays > 30, today = maxDays === 0;
  const lost = item.reasons.find((r) => r.code === "broken_promise")?.params?.date;
  const meta = { stage, invoiceIds: invoices.map((i) => i.id) };
  if (locale === "tr") return { ...meta,
    subject: late ? `Vadesi geçmiş ödeme hatırlatması — ${company}` : today ? `Bugün vadesi gelen ödeme — ${company}` : `Yaklaşan ödeme hatırlatması — ${company}`,
    body: `Sayın ${item.customer} yetkilisi,\n\nKayıtlarımıza göre aşağıdaki fatura${invoices.length > 1 ? "lar" : ""} için ${late ? "ödeme henüz ulaşmamıştır" : today ? "ödeme vadesi bugündür" : "ödeme vadesi yaklaşmaktadır"}:\n\n${lines}\n\n${lost ? `Görüşmemizde ödemenin ${fmtDate(String(lost))} tarihinde yapılacağını iletmiştiniz. Yeni ödeme tarihini bildirmenizi rica ederiz.\n\n` : ""}${firm ? "Konuyu bu hafta içinde netleştirmek için sizinle kısa bir görüşme yapmak isteriz. Ödeme planı gerekiyorsa lütfen bize bildirin." : "Ödemeyi yaptıysanız bu mesajı dikkate almayınız; dekontu paylaşmanız kayıtlarımızı güncellememize yardımcı olur."}\n\nSaygılarımızla,\n${company}`,
  };
  return { ...meta,
    subject: late ? `Overdue payment reminder — ${company}` : today ? `Payment due today — ${company}` : `Upcoming payment reminder — ${company}`,
    body: `Dear ${item.customer} team,\n\nOur records show the following invoice${invoices.length > 1 ? "s" : ""} ${late ? "still open" : today ? "due today" : "falling due soon"}:\n\n${lines}\n\n${lost ? `You told us that the payment would be made on ${fmtDate(String(lost))}. Please let us know the new payment date.\n\n` : ""}${firm ? "We would like to schedule a short call this week to resolve this. Please let us know if a payment plan is needed." : "If you have already paid, please disregard this message — sharing the remittance helps us update our records."}\n\nKind regards,\n${company}`,
  };
}
