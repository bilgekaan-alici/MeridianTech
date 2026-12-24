/**
 * What became of each promise to pay. Pure and reproducible: the result is calculated from the recorded payments every
 * time, so a payment that arrives late in the books, or is reversed, corrects it. Nothing here changes a record.
 */
import { addDays, diffDays } from "../finance/dates";
import { paymentsOf } from "../finance/engine";
import type { Invoice, ISODate, PaymentPromise, Workspace } from "../finance/types";

/** A payment up to this many days after the promised date still keeps the promise (bank and weekend delays). Same as private.promise_grace(). */
export const PROMISE_GRACE_DAYS = 3;
/** Below this many finished promises (or paid invoices) no rate is derived from them. */
export const MIN_HISTORY = 3;

export type PromiseStatus = "pending" | "partial" | "fulfilled" | "missed" | "awaiting_data" | "cancelled" | "rescheduled";
export interface PromiseView {
  promise: PaymentPromise;
  invoice: Invoice;
  status: PromiseStatus;
  /** Still counted on: not kept yet, not cancelled, and the date (with grace) has not passed. */
  inForce: boolean;
  /** The date passed and the full amount did not come. */
  broken: boolean;
  /** Paid towards this promise in time. */
  appliedMinor: number;
  remainingMinor: number;
  /** Day on which the promised amount was complete, in time or late. */
  completedOn: ISODate | null;
}

/** The latest day the books say anything about: newest bank line or payment. Silence after it proves nothing. */
export function dataThrough(ws: Workspace): ISODate | null {
  let m: ISODate | null = null;
  for (const t of ws.transactions) if (t.bookedOn <= ws.asOf && (m === null || t.bookedOn > m)) m = t.bookedOn;
  for (const p of ws.payments) if (p.paidOn <= ws.asOf && (m === null || p.paidOn > m)) m = p.paidOn;
  return m;
}

export function evaluatePromises(ws: Workspace): PromiseView[] {
  const promises = ws.collections?.promises ?? [];
  if (!promises.length) return [];
  const invoices = new Map(ws.invoices.map((i) => [i.id, i]));
  const through = dataThrough(ws);
  const byInvoice = new Map<string, PaymentPromise[]>();
  for (const p of promises) if (p.recordedOn <= ws.asOf) byInvoice.set(p.invoiceId, [...(byInvoice.get(p.invoiceId) ?? []), p]);

  const out: PromiseView[] = [];
  for (const [id, ps] of byInvoice) {
    const invoice = invoices.get(id);
    if (!invoice) continue;
    const pays = paymentsOf(ws.payments, id).filter((x) => x.paidOn <= ws.asOf).sort((a, b) => a.paidOn.localeCompare(b.paidOn));
    const paidBy = (d: ISODate) => pays.reduce((s, x) => s + (x.paidOn <= d ? x.amountMinor : 0), 0);
    let used = 0; // how far along the invoice's payments earlier promises reach: one payment never keeps two promises
    for (const p of [...ps].sort((a, b) => a.promisedOn.localeCompare(b.promisedOn) || a.createdAt.localeCompare(b.createdAt))) {
      if (p.cancelledAt || p.supersededAt || invoice.status === "void") {
        out.push({ promise: p, invoice, status: p.supersededAt ? "rescheduled" : "cancelled", inForce: false, broken: false, appliedMinor: 0, remainingMinor: p.amountMinor, completedOn: null });
        continue;
      }
      const limit = addDays(p.promisedOn, PROMISE_GRACE_DAYS), start = Math.max(p.paidBeforeMinor, used);
      const applied = Math.min(p.amountMinor, Math.max(0, paidBy(limit) - start));
      used = start + applied;
      let sum = 0, completedOn: ISODate | null = null;
      for (const x of pays) { sum += x.amountMinor; if (sum >= start + p.amountMinor) { completedOn = x.paidOn; break; } }
      const kept = applied >= p.amountMinor, over = ws.asOf > limit;
      const known = (through !== null && through >= limit) || p.checkedUnpaidOn !== null;
      const status: PromiseStatus = kept ? "fulfilled" : over && !known ? "awaiting_data" : applied > 0 ? "partial" : over || p.checkedUnpaidOn ? "missed" : "pending";
      const broken = !kept && ((over && known) || p.checkedUnpaidOn !== null);
      out.push({ promise: p, invoice, status, inForce: !kept && !over && !broken, broken, appliedMinor: applied, remainingMinor: p.amountMinor - applied, completedOn });
    }
  }
  return out.sort((a, b) => a.promise.promisedOn.localeCompare(b.promise.promisedOn) || a.promise.id.localeCompare(b.promise.id));
}

export interface PromiseRecord { kept: number; broken: number; finished: number; keptShare: number | null; /** Average days from the promised day to the full payment; null below MIN_HISTORY completed promises. */ avgSlipDays: number | null }
/** How a customer kept their finished promises. Rates only with enough of them; the counts are always there. */
export function promiseRecord(views: PromiseView[], customerId: string): PromiseRecord {
  const mine = views.filter((v) => v.promise.customerId === customerId);
  const kept = mine.filter((v) => v.status === "fulfilled").length, broken = mine.filter((v) => v.broken).length, finished = kept + broken;
  const slips = mine.filter((v) => v.completedOn && (v.status === "fulfilled" || v.broken)).map((v) => Math.max(0, diffDays(v.completedOn!, v.promise.promisedOn)));
  return { kept, broken, finished, keptShare: finished >= MIN_HISTORY ? kept / finished : null, avgSlipDays: slips.length >= MIN_HISTORY ? Math.round(slips.reduce((a, b) => a + b, 0) / slips.length) : null };
}

/** Invoices that need no reminder now: a promise in force covers them, or they are disputed. */
export function coveredInvoices(ws: Workspace, views = evaluatePromises(ws)): { promised: Map<string, PromiseView>; disputed: Set<string> } {
  const promised = new Map<string, PromiseView>();
  for (const v of views) if (v.inForce && !promised.has(v.invoice.id)) promised.set(v.invoice.id, v);
  return { promised, disputed: new Set((ws.collections?.disputes ?? []).filter((d) => !d.closedAt).map((d) => d.invoiceId)) };
}
