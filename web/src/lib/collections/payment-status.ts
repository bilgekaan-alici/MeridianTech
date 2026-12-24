/**
 * What is known about how a customer pays, invoice by invoice. A payment that has not come is not missing from history:
 * its delay is already "at least so many days". Leaving such invoices out makes a customer who stopped paying look like
 * a good payer, because only the paid ones are left. Every invoice is in exactly one state.
 */
import { diffDays } from "../finance/dates";
import { invoicesOfCustomer, paymentsOf, type Ctx } from "../finance/engine";
import type { ISODate, Workspace } from "../finance/types";
import { dataThrough, MIN_HISTORY } from "./promises";

/**
 * settled: paid in full, the delay is a fact. overdue / partial: (partly) unpaid, the delay so far is a minimum.
 * not_due: nothing to say yet. disputed: waiting has another reason. unverified: marked as paid without the payments, or
 * due after the newest bank line or payment, so nobody can know.
 */
export type PaymentState = "settled" | "overdue" | "partial" | "not_due" | "disputed" | "unverified";
export interface InvoiceState { invoiceId: string; number: string; state: PaymentState; /** Days from the due date: to the last payment (settled), or known to be unpaid so far. Negative: before the due date. */ days: number | null }

/** The newest day with a bank line or payment, worked out once per set of records. */
const newest = new WeakMap<object, { asOf: ISODate; payments: object; day: ISODate | null }>();
function through(ws: Workspace): ISODate | null {
  const hit = newest.get(ws.transactions);
  if (hit && hit.asOf === ws.asOf && hit.payments === ws.payments) return hit.day;
  const day = dataThrough(ws);
  newest.set(ws.transactions, { asOf: ws.asOf, payments: ws.payments, day });
  return day;
}

export function invoiceStates(ctx: Ctx, customerId: string): InvoiceState[] {
  const { ws } = ctx, known = through(ws), disputed = new Set((ws.collections?.disputes ?? []).filter((d) => !d.closedAt).map((d) => d.invoiceId));
  const out: InvoiceState[] = [];
  for (const i of invoicesOfCustomer(ws.invoices, customerId)) {
    if (i.kind !== "receivable" || i.status === "void" || i.status === "draft" || i.issueDate > ws.asOf) continue;
    const pays = paymentsOf(ws.payments, i.id).filter((p) => p.paidOn <= ws.asOf), paid = pays.reduce((s, p) => s + p.amountMinor, 0);
    const row = (state: PaymentState, days: number | null) => out.push({ invoiceId: i.id, number: i.number, state, days });
    if (pays.length && paid >= i.totalMinor) row("settled", diffDays(pays.reduce((m, p) => (p.paidOn > m ? p.paidOn : m), pays[0].paidOn), i.dueDate));
    else if (disputed.has(i.id)) row("disputed", null);
    else if (i.status === "paid") row("unverified", null);
    else if (ws.asOf <= i.dueDate) row(paid > 0 ? "partial" : "not_due", known === null ? null : diffDays(known, i.dueDate));
    else if (known === null || known <= i.dueDate) row("unverified", null);
    else row(paid > 0 ? "partial" : "overdue", diffDays(known, i.dueDate));
  }
  return out;
}

export interface PaymentStatus {
  counts: Record<PaymentState, number>;
  /** Mean delay of paid invoices: observed, but only of those that were paid. */
  observedDelayDays: number | null;
  /** Invoices whose lateness is certain, paid late or still unpaid after the due date, out of all with a known result. */
  late: number; judged: number;
  /** Mean delay when unpaid overdue invoices count with the days waited so far. The true mean cannot be lower. */
  delayAtLeastDays: number | null;
  /**
   * An estimate, never a fact: the day by which half of the invoices are paid (Kaplan-Meier, unpaid ones as "not yet").
   * `days` is null when fewer than half have been paid by any day; then it is more than `moreThan`.
   */
  typical: { days: number | null; moreThan: number | null; paid: number; waiting: number } | null;
  longestWaitDays: number | null;
}

const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

/** Kaplan-Meier median. An unpaid invoice counts as "at risk" up to the day it is known to be unpaid, and then drops out. */
export function medianDelay(paid: number[], waiting: number[]): { days: number | null; moreThan: number | null } {
  const all = [...paid.map((d) => ({ d, paid: true })), ...waiting.map((d) => ({ d, paid: false }))].sort((a, b) => a.d - b.d);
  let left = all.length, unpaidShare = 1;
  for (let i = 0; i < all.length;) {
    const d = all[i].d;
    let events = 0, here = 0;
    for (; i < all.length && all[i].d === d; i++) { here++; if (all[i].paid) events++; }
    unpaidShare *= 1 - events / left;
    left -= here;
    if (unpaidShare <= 0.5 + 1e-9) return { days: d, moreThan: null };
  }
  return { days: null, moreThan: all.length ? all[all.length - 1].d : null };
}

export function paymentStatus(ctx: Ctx, customerId: string): PaymentStatus {
  const rows = invoiceStates(ctx, customerId), counts: PaymentStatus["counts"] = { settled: 0, overdue: 0, partial: 0, not_due: 0, disputed: 0, unverified: 0 };
  for (const r of rows) counts[r.state]++;
  const settled = rows.filter((r) => r.state === "settled").map((r) => r.days!), waiting = rows.filter((r) => ["overdue", "partial", "not_due"].includes(r.state) && r.days !== null).map((r) => r.days!);
  const unpaidLate = waiting.filter((d) => d > 0);
  return {
    counts, observedDelayDays: mean(settled), late: settled.filter((d) => d > 0).length + unpaidLate.length, judged: settled.length + unpaidLate.length,
    delayAtLeastDays: settled.length ? mean([...settled, ...unpaidLate]) : null,
    typical: settled.length >= MIN_HISTORY ? { ...medianDelay(settled, waiting), paid: settled.length, waiting: waiting.length } : null,
    longestWaitDays: unpaidLate.length ? Math.max(...unpaidLate) : null,
  };
}
