/**
 * When each open receivable is expected to be paid, and why. One place for the forecast, the worklist and the scorecard.
 * No probabilities are invented: an expectation carries the rule it came from and how much history supports it.
 */
import { addDays } from "./dates";
import { customerPaymentBehavior, openItems, toBase, makeCtx, type Ctx, type OpenItem } from "./engine";
import { evaluatePromises, MIN_HISTORY, promiseRecord } from "../collections/promises";
import { paymentStatus } from "../collections/payment-status";
import { reconcile } from "../reconciliation/matcher";
import { PROMISE_METHOD } from "./provenance";
import type { Currency, ISODate, Workspace } from "./types";
import { BASELINE, project, type Projection, type ScenarioAssumptions } from "./twin";

/** promise: the customer named the day. usual_delay: due date + the customer's own average delay. due_date: no history, or none late.
 * overdue_assumed: past that day and counted as arriving now (due date rule). uncertain: no day can be supported; not in the forecast. */
export type Basis = "promise" | "usual_delay" | "due_date" | "overdue_assumed" | "uncertain";
export type Uncertainty = "overdue" | "broken_promise" | "disputed" | "awaiting_data" | "maybe_in_bank" | "assumed_missed" | "assumed_partial";
/** strong / mixed / weak come from the share of finished promises kept or invoices paid on time; insufficient: fewer than 3 of them. */
export type Support = "strong" | "mixed" | "weak" | "insufficient";
export interface Expectation {
  invoiceId: string; number: string; customerId: string; currency: Currency;
  amountMinor: number;
  /** In the base currency at today's rate; null without a rate. */
  baseMinor: number | null;
  dueDate: ISODate; expectedOn: ISODate | null; basis: Basis;
  why?: Uncertainty; promiseId?: string; promisedOn?: ISODate;
  support: Support; /** Finished promises or paid invoices behind `support`. */ history: number;
}

interface Usual { days: number; n: number; onTime: number | null }
/** `days` is the mean delay of paid invoices. `onTime` also counts unpaid overdue invoices as late, so support is not better than the facts. */
const usualDelay = (ctx: Ctx, cache: Map<string, Usual>, id: string): Usual => {
  let u = cache.get(id);
  if (!u) {
    const b = customerPaymentBehavior(ctx, id), s = paymentStatus(ctx, id);
    cache.set(id, u = { days: Math.max(0, Math.round(b.avgDelayDays ?? 0)), n: b.paidInvoices, onTime: b.lateShare === null || !s.judged ? null : 1 - s.late / s.judged });
  }
  return u;
};
const level = (share: number | null, n: number): Support => (n < MIN_HISTORY || share === null ? "insufficient" : share >= 0.8 ? "strong" : share >= 0.5 ? "mixed" : "weak");
const head = (it: OpenItem) => ({ invoiceId: it.invoice.id, number: it.invoice.number, customerId: it.invoice.customerId!, currency: it.invoice.currency, dueDate: it.invoice.dueDate });

/** Rule since v2: due date + the customer's usual delay; anything already past that arrives in week 1. */
export function dueDateExpectations(ctx: Ctx, a: Pick<ScenarioAssumptions, "customerDelayDays" | "delayedCustomerIds">): Expectation[] {
  const asOf = ctx.ws.asOf, cache = new Map();
  return openItems(ctx, "receivable").map((it) => {
    const cid = it.invoice.customerId!, d = usualDelay(ctx, cache, cid);
    const extra = a.customerDelayDays && (a.delayedCustomerIds.length === 0 || a.delayedCustomerIds.includes(cid)) ? a.customerDelayDays : 0;
    const usual = addDays(it.invoice.dueDate, d.days);
    return { ...head(it), amountMinor: it.outstandingMinor, baseMinor: it.outstandingBaseMinor,
      expectedOn: addDays(extra && usual < asOf ? asOf : usual, extra), // extra days count from today when it is already late
      basis: usual < asOf ? "overdue_assumed" as const : d.days ? "usual_delay" as const : "due_date" as const, support: level(d.onTime, d.n), history: d.n };
  });
}

export interface PromiseOptions {
  /** Promised payments arrive this many days late, and so does every other expected payment. */
  delayDays: number;
  /** Share of each promise that is paid; the rest becomes uncertain. 0 = every promise is missed. */
  promisePaidPct: number;
}
export const AS_PROMISED: PromiseOptions = { delayDays: 0, promisePaidPct: 100 };

/** Bank inflows that look like a payment of an open invoice but are not matched yet: the money is already in the cash balance. */
export function likelyInBank(ws: Workspace): Map<string, number> {
  const linked = new Set(ws.payments.map((p) => p.transactionId).filter(Boolean)), since = addDays(ws.asOf, -120);
  const transactions = ws.transactions.filter((t) => t.direction === "inflow" && t.bookedOn >= since && t.bookedOn <= ws.asOf && !linked.has(t.id));
  const out = new Map<string, number>();
  if (!transactions.length) return out;
  // Invoices paid recently stay in, so that their bank line is recognised as theirs and not offered to another invoice.
  const recent = new Set(ws.payments.filter((p) => p.paidOn >= addDays(since, -5)).map((p) => p.invoiceId));
  const invoices = ws.invoices.filter((i) => i.kind === "receivable" && (i.status === "open" || i.status === "partially_paid" || recent.has(i.id)));
  for (const p of reconcile({ ...ws, transactions, invoices }).proposals) if (p.action === "create_payment") out.set(p.invoiceId, (out.get(p.invoiceId) ?? 0) + p.amountMinor);
  return out;
}

/**
 * Rule since v3. Each open amount is counted once, in this order: already in the bank but unmatched → disputed → promised → the rest
 * by due date and usual delay. What has no supportable day is "uncertain" and stays outside the forecast, shown separately.
 */
export function promiseExpectations(ctx: Ctx, opt: PromiseOptions = AS_PROMISED, inBank = likelyInBank(ctx.ws)): Expectation[] {
  const { ws } = ctx, asOf = ws.asOf, cache = new Map(), views = evaluatePromises(ws);
  const disputes = new Map((ws.collections?.disputes ?? []).filter((d) => !d.closedAt).map((d) => [d.invoiceId, d]));
  const latest = (d: ISODate) => (d < asOf ? asOf : d);
  const out: Expectation[] = [];
  for (const it of openItems(ctx, "receivable")) {
    const cid = it.invoice.customerId!, d = usualDelay(ctx, cache, cid), mine = views.filter((v) => v.invoice.id === it.invoice.id), base = { support: level(d.onTime, d.n), history: d.n };
    let left = it.outstandingMinor;
    const take = (amount: number, x: Pick<Expectation, "expectedOn" | "basis"> & Partial<Expectation>) => {
      const v = Math.min(left, Math.max(0, Math.round(amount)));
      if (!v) return;
      left -= v;
      out.push({ ...head(it), ...base, amountMinor: v, baseMinor: toBase(ctx, v, it.invoice.currency, asOf, it.invoice.id), ...x });
    };
    const uncertain = (amount: number, why: Uncertainty, x: Partial<Expectation> = {}) => take(amount, { expectedOn: null, basis: "uncertain", why, ...x });

    uncertain(inBank.get(it.invoice.id) ?? 0, "maybe_in_bank");
    const dispute = disputes.get(it.invoice.id);
    if (dispute) uncertain(dispute.amountMinor ?? left, "disputed");
    const record = promiseRecord(views, cid);
    for (const v of mine.filter((x) => x.inForce)) {
      const p = v.promise, share = Math.round((v.remainingMinor * opt.promisePaidPct) / 100), ref = { promiseId: p.id, promisedOn: p.promisedOn, support: level(record.keptShare, record.finished), history: record.finished };
      const amount = Math.min(left, v.remainingMinor);
      take(Math.min(share, amount), { ...ref, basis: "promise", expectedOn: addDays(latest(addDays(p.promisedOn, record.avgSlipDays ?? 0)), opt.delayDays) });
      uncertain(amount - Math.min(share, amount), opt.promisePaidPct === 0 ? "assumed_missed" : "assumed_partial", ref);
    }
    for (const v of mine.filter((x) => x.status === "awaiting_data")) uncertain(v.remainingMinor, "awaiting_data", { promiseId: v.promise.id, promisedOn: v.promise.promisedOn });
    const usual = addDays(it.invoice.dueDate, d.days);
    const broken = mine.filter((x) => x.broken).at(-1);
    if (broken) uncertain(left, "broken_promise", { promiseId: broken.promise.id, promisedOn: broken.promise.promisedOn });
    else if (usual < asOf) uncertain(left, "overdue");
    else take(left, { basis: d.days ? "usual_delay" : "due_date", expectedOn: addDays(usual, opt.delayDays) });
  }
  return out;
}

/** `inBank`: likelyInBank of the same workspace, when several projections share it. */
export const projectWithPromises = (ws: Workspace, opt: PromiseOptions = AS_PROMISED, a: ScenarioAssumptions = BASELINE, inBank = likelyInBank(ws)): Projection =>
  project(ws, a, undefined, { items: promiseExpectations(makeCtx(ws), opt, inBank), method: PROMISE_METHOD });

export type CompareKey = "current" | "promises" | "delayed" | "partial" | "worst";
export interface Compared { key: CompareKey; projection: Projection; expectedMinor: number; uncertainMinor: number }
/** The same projection under different treatment of open receivables. Everything else in it is identical. */
export function compareForecasts(ws: Workspace, user: { delayDays: number; partialPct: number }): Compared[] {
  const row = (key: CompareKey, projection: Projection): Compared => {
    const sum = (f: (e: Expectation) => boolean) => projection.expectations.filter(f).reduce((s, e) => s + (e.baseMinor ?? 0), 0);
    return { key, projection, expectedMinor: projection.weeks.reduce((s, w) => s + w.scheduledAR, 0), uncertainMinor: sum((e) => e.expectedOn === null) };
  };
  const inBank = likelyInBank(ws), withPromises = (opt: PromiseOptions) => projectWithPromises(ws, opt, BASELINE, inBank);
  return [
    row("current", project(ws)),
    row("promises", withPromises(AS_PROMISED)),
    row("delayed", withPromises({ delayDays: user.delayDays, promisePaidPct: 100 })),
    row("partial", withPromises({ delayDays: 0, promisePaidPct: user.partialPct })),
    row("worst", withPromises({ delayDays: user.delayDays, promisePaidPct: 0 })),
  ];
}
