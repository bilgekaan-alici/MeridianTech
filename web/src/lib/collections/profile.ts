/** How one customer pays: figures from their own records, each with the number of records behind it. */
import { diffDays } from "../finance/dates";
import { customerPaymentBehavior, openItems, paymentsOf, type Ctx } from "../finance/engine";
import type { EvidenceRef, ISODate } from "../finance/types";
import { paymentStatus, type PaymentStatus } from "./payment-status";
import { MIN_HISTORY, promiseRecord, type PromiseRecord, type PromiseView } from "./promises";

export interface ScorePart { code: "late_share" | "avg_delay" | "broken_promises"; points: number; max: number }
export interface CustomerProfile {
  customerId: string;
  outstandingBaseMinor: number; overdueBaseMinor: number; overdueCount: number; withoutRate: number;
  /** Every invoice by what is known about its payment. */
  status: PaymentStatus;
  /** Fully paid invoices: the history behind the averages. */
  paidInvoices: number;
  /** Of paid invoices, as observed. `onTimeShare` also knows the unpaid ones past their due date: they are late already. */
  avgDelayDays: number | null; onTimeShare: number | null; avgDaysToPay: number | null;
  lastPaymentOn: ISODate | null;
  /** Share of all open receivables. */
  concentration: number | null;
  promises: PromiseRecord;
  /** 0–100, 100 = always on time. Null with fewer than MIN_HISTORY paid invoices. */
  score: number | null;
  /** Points taken off 100, so the score can be recalculated by hand. */
  parts: ScorePart[];
  evidence: EvidenceRef[];
}

/**
 * v2 (2026-12-22): invoices that are overdue and still unpaid count as late, with the days waited so far. In v1 only paid
 * invoices counted, so a customer who stopped paying kept the score of better days. Without overdue invoices v2 equals v1.
 */
export const SCORE_METHOD = "payment-score-v2";

/**
 * Score = 100 − 40 × share of late invoices − 1 per day of average delay so far (max 30) − 30 × share of finished promises
 * broken. The promise part counts only with MIN_HISTORY finished promises. No model, no weights learned from data.
 */
export function customerProfile(ctx: Ctx, customerId: string, views: PromiseView[], open = openItems(ctx, "receivable")): CustomerProfile {
  const { ws } = ctx, b = customerPaymentBehavior(ctx, customerId), status = paymentStatus(ctx, customerId), lateShare = status.judged ? status.late / status.judged : 0, mine = open.filter((x) => x.invoice.customerId === customerId), late = mine.filter((x) => x.daysOverdue > 0);
  const sum = (xs: typeof mine) => xs.reduce((s, x) => s + (x.outstandingBaseMinor ?? 0), 0);
  const total = sum(open), days: number[] = [];
  let last: ISODate | null = null;
  for (const i of ws.invoices) {
    if (i.customerId !== customerId || i.kind !== "receivable" || i.status === "void") continue;
    const ps = paymentsOf(ws.payments, i.id).filter((p) => p.paidOn <= ws.asOf);
    if (!ps.length) continue;
    const newest = ps.reduce((m, p) => (p.paidOn > m ? p.paidOn : m), ps[0].paidOn);
    if (last === null || newest > last) last = newest;
    if (ps.reduce((s, p) => s + p.amountMinor, 0) >= i.totalMinor) days.push(diffDays(newest, i.issueDate));
  }
  const promises = promiseRecord(views, customerId), enough = b.paidInvoices >= MIN_HISTORY;
  const parts: ScorePart[] = enough ? [
    { code: "late_share", points: Math.round(40 * lateShare), max: 40 },
    { code: "avg_delay", points: Math.min(30, Math.max(0, Math.round(status.delayAtLeastDays ?? 0))), max: 30 },
    ...(promises.keptShare === null ? [] : [{ code: "broken_promises" as const, points: Math.round(30 * (1 - promises.keptShare)), max: 30 }]),
  ] : [];
  return {
    customerId, outstandingBaseMinor: sum(mine), overdueBaseMinor: sum(late), overdueCount: late.length, withoutRate: mine.filter((x) => x.outstandingBaseMinor === null).length,
    status, paidInvoices: b.paidInvoices, avgDelayDays: enough ? b.avgDelayDays : null, onTimeShare: enough ? 1 - lateShare : null,
    avgDaysToPay: enough ? Math.round((days.reduce((s, d) => s + d, 0) / days.length) * 10) / 10 : null,
    lastPaymentOn: last, concentration: total > 0 ? sum(mine) / total : null, promises,
    score: enough ? Math.max(0, 100 - parts.reduce((s, p) => s + p.points, 0)) : null, parts, evidence: b.evidence,
  };
}
