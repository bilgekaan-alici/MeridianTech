/**
 * Deterministic financial calculation engine.
 * Pure functions over a Workspace. Every figure is derived from records;
 * conversions that cannot be made are counted, never guessed.
 */
import { addDays, diffDays, monthKey, weekStart, addMonths } from "./dates";
import { FxTable } from "./fx";
import { ownTransfers } from "./transfers";
import type { Currency, EvidenceRef, Invoice, ISODate, Transaction, Workspace } from "./types";

export interface Ctx {
  ws: Workspace;
  fx: FxTable;
  base: Currency;
  /** records skipped because no dated FX rate existed */
  unconverted: Set<string>;
  simulatedFx: boolean;
}

export function makeCtx(ws: Workspace): Ctx {
  return { ws, fx: new FxTable(ws.rates), base: ws.organization.baseCurrency, unconverted: new Set(), simulatedFx: false };
}

/** Convert to base currency at the rate valid on `on`; null if unavailable. */
export function toBase(ctx: Ctx, amountMinor: number, currency: Currency, on: ISODate, recordId: string): number | null {
  const c = ctx.fx.convert(amountMinor, currency, ctx.base, on);
  if (!c.ok) { ctx.unconverted.add(recordId); return null; }
  if (c.simulated) ctx.simulatedFx = true;
  return c.amountMinor;
}

export const signed = (t: Transaction) => (t.direction === "inflow" ? t.amountMinor : -t.amountMinor);

// ------------------------------------------------------------------ cash

export interface AccountBalance { accountId: string; name: string; currency: Currency; balanceMinor: number; baseMinor: number | null }

/** Balance per account in its own currency, valued in base at `asOf` rate. */
export function accountBalances(ctx: Ctx, asOf: ISODate = ctx.ws.asOf): AccountBalance[] {
  return ctx.ws.accounts.map((a) => {
    let bal = a.openingBalanceMinor;
    for (const t of ctx.ws.transactions) {
      if (t.accountId === a.id && t.bookedOn >= a.openingBalanceDate && t.bookedOn <= asOf) {
        // a transaction booked in a different currency than the account is converted at its own date
        if (t.currency === a.currency) bal += signed(t);
        else {
          const c = ctx.fx.convert(signed(t), t.currency, a.currency, t.bookedOn);
          if (c.ok) bal += c.amountMinor; else ctx.unconverted.add(t.id);
        }
      }
    }
    return { accountId: a.id, name: a.name, currency: a.currency, balanceMinor: bal, baseMinor: toBase(ctx, bal, a.currency, asOf, a.id) };
  });
}

export function cashPosition(ctx: Ctx, asOf: ISODate = ctx.ws.asOf): number {
  return accountBalances(ctx, asOf).reduce((s, a) => s + (a.baseMinor ?? 0), 0);
}

// ------------------------------------------------------------------ invoices

/** Rows grouped by a key, built once per list: scanning every payment for every invoice took seconds on a large company. */
function groupedBy<T extends object>(key: (x: T) => string | null) {
  const cache = new WeakMap<readonly T[], { size: number; map: Map<string, T[]> }>();
  return (rows: readonly T[], id: string): readonly T[] => {
    let hit = cache.get(rows);
    if (!hit || hit.size !== rows.length) {
      const map = new Map<string, T[]>();
      for (const x of rows) { const k = key(x); if (k === null) continue; const g = map.get(k); if (g) g.push(x); else map.set(k, [x]); }
      cache.set(rows, hit = { size: rows.length, map });
    }
    return hit.map.get(id) ?? [];
  };
}
export const paymentsOf = groupedBy<Workspace["payments"][number]>((p) => p.invoiceId);
export const invoicesOfCustomer = groupedBy<Invoice>((i) => i.customerId);

export function paidOn(ctx: Ctx, inv: Invoice, asOf: ISODate = ctx.ws.asOf): number {
  return paymentsOf(ctx.ws.payments, inv.id).filter((p) => p.paidOn <= asOf).reduce((s, p) => s + p.amountMinor, 0);
}

export function outstanding(ctx: Ctx, inv: Invoice, asOf: ISODate = ctx.ws.asOf): number {
  if (inv.status === "void" || inv.status === "draft") return 0;
  return Math.max(0, inv.totalMinor - paidOn(ctx, inv, asOf));
}

export interface OpenItem {
  invoice: Invoice;
  outstandingMinor: number;
  outstandingBaseMinor: number | null;
  daysOverdue: number; // <=0 means not yet due
}

export function openItems(ctx: Ctx, kind: Invoice["kind"], asOf: ISODate = ctx.ws.asOf): OpenItem[] {
  return ctx.ws.invoices
    .filter((i) => i.kind === kind && i.issueDate <= asOf)
    .map((invoice) => {
      const o = outstanding(ctx, invoice, asOf);
      return { invoice, outstandingMinor: o, outstandingBaseMinor: o > 0 ? toBase(ctx, o, invoice.currency, asOf, invoice.id) : 0, daysOverdue: diffDays(asOf, invoice.dueDate) };
    })
    .filter((x) => x.outstandingMinor > 0);
}

export const AGING_BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export function agingBucket(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return "current";
  if (daysOverdue <= 30) return "1-30";
  if (daysOverdue <= 60) return "31-60";
  if (daysOverdue <= 90) return "61-90";
  return "90+";
}

export function aging(ctx: Ctx, kind: Invoice["kind"]): Record<AgingBucket, number> {
  const out = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucket, number>;
  for (const it of openItems(ctx, kind)) out[agingBucket(it.daysOverdue)] += it.outstandingBaseMinor ?? 0;
  return out;
}

// ------------------------------------------------------------------ customer behavior

/** Paid invoices only. For what unpaid ones already show, see collections/payment-status.ts. */
export interface PaymentBehavior {
  partyId: string;
  paidInvoices: number;
  avgDelayDays: number | null; // payment date (last payment) - due date
  maxDelayDays: number | null;
  lateShare: number | null;
  evidence: EvidenceRef[];
}

export function customerPaymentBehavior(ctx: Ctx, customerId: string): PaymentBehavior {
  const delays: number[] = [];
  const evidence: EvidenceRef[] = [];
  for (const inv of invoicesOfCustomer(ctx.ws.invoices, customerId)) {
    if (inv.kind !== "receivable" || inv.customerId !== customerId) continue;
    const ps = paymentsOf(ctx.ws.payments, inv.id).filter((p) => p.paidOn <= ctx.ws.asOf);
    const paid = ps.reduce((s, p) => s + p.amountMinor, 0);
    if (paid < inv.totalMinor || ps.length === 0) continue;
    const last = ps.reduce((m, p) => (p.paidOn > m ? p.paidOn : m), ps[0].paidOn);
    const d = diffDays(last, inv.dueDate);
    delays.push(d);
    evidence.push({ table: "invoices", id: inv.id, label: inv.number, detail: `due ${inv.dueDate}, paid ${last} (${d >= 0 ? "+" : ""}${d}d)` });
  }
  if (!delays.length) return { partyId: customerId, paidInvoices: 0, avgDelayDays: null, maxDelayDays: null, lateShare: null, evidence };
  return {
    partyId: customerId,
    paidInvoices: delays.length,
    avgDelayDays: Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 10) / 10,
    maxDelayDays: Math.max(...delays),
    lateShare: delays.filter((d) => d > 0).length / delays.length,
    evidence,
  };
}

// ------------------------------------------------------------------ monthly flows

export interface MonthFlow { month: string; inflowMinor: number; outflowMinor: number; netMinor: number }

/** Without transfers between own accounts: they are neither income nor cost. */
export function monthlyFlows(ctx: Ctx, months: number, asOf: ISODate = ctx.ws.asOf): MonthFlow[] {
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i--) keys.push(monthKey(addMonths(asOf, -i)));
  const map = new Map(keys.map((k) => [k, { month: k, inflowMinor: 0, outflowMinor: 0, netMinor: 0 }]));
  const own = ownTransfers(ctx.ws);
  for (const t of ctx.ws.transactions) {
    if (t.bookedOn > asOf || own.has(t.id)) continue;
    const m = map.get(monthKey(t.bookedOn));
    if (!m) continue;
    const v = toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id);
    if (v === null) continue;
    if (t.direction === "inflow") m.inflowMinor += v; else m.outflowMinor += v;
    m.netMinor = m.inflowMinor - m.outflowMinor;
  }
  return [...map.values()];
}

/** The last n months that are over, oldest first. The running month is never one of them. */
export function completeMonths(ctx: Ctx, n: number): MonthFlow[] {
  const { asOf, dayOver } = ctx.ws;
  return dayOver && monthKey(addDays(asOf, 1)) !== monthKey(asOf) ? monthlyFlows(ctx, n) : monthlyFlows(ctx, n + 1).slice(0, n);
}

/**
 * Net burn = average monthly net outflow over the last N COMPLETE months.
 * Positive value means cash is being consumed. 0 when cash-flow positive.
 * Months before the first recorded transaction are unknown, not zero, so they
 * are left out; `months` is empty when there is nothing to average.
 */
export function burnRate(ctx: Ctx, n = 3): { netBurnMinor: number; grossBurnMinor: number; months: MonthFlow[] } {
  const first = ctx.ws.transactions.reduce<string | null>((m, t) => (m === null || t.bookedOn < m ? t.bookedOn : m), null);
  const complete = first === null ? [] : completeMonths(ctx, n).filter((m) => m.month >= monthKey(first));
  const count = complete.length || 1;
  const net = complete.reduce((s, m) => s + m.netMinor, 0) / count;
  const gross = complete.reduce((s, m) => s + m.outflowMinor, 0) / count;
  return { netBurnMinor: Math.max(0, Math.round(-net)), grossBurnMinor: Math.round(gross), months: complete };
}

/** Months of runway; null = not burning (infinite). */
export function runwayMonths(cashMinor: number, netBurnMinor: number): number | null {
  if (netBurnMinor <= 0) return null;
  return Math.max(0, Math.round((cashMinor / netBurnMinor) * 10) / 10);
}

// ------------------------------------------------------------------ recurring detection

export interface RecurringPattern {
  key: string;
  counterparty: string;
  direction: Transaction["direction"];
  currency: Currency;
  avgAmountMinor: number;
  intervalDays: number;
  lastDate: ISODate;
  occurrences: number;
  transactionIds: string[];
}

/** Same counterparty+direction+currency, >=3 hits, ~monthly cadence, amount CV < 15%. */
export function detectRecurring(txns: Transaction[]): RecurringPattern[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of txns) {
    if (!t.counterparty) continue;
    const k = `${t.counterparty.toLowerCase()}|${t.direction}|${t.currency}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(t);
  }
  const out: RecurringPattern[] = [];
  for (const [key, list] of groups) {
    if (list.length < 3) continue;
    list.sort((a, b) => (a.bookedOn < b.bookedOn ? -1 : 1));
    const gaps = list.slice(1).map((t, i) => diffDays(t.bookedOn, list[i].bookedOn));
    const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    if (avgGap < 25 || avgGap > 35 || gaps.some((g) => g < 20 || g > 40)) continue;
    const amts = list.map((t) => t.amountMinor);
    const mean = amts.reduce((a, b) => a + b, 0) / amts.length;
    const sd = Math.sqrt(amts.reduce((s, a) => s + (a - mean) ** 2, 0) / amts.length);
    if (mean === 0 || sd / mean > 0.15) continue;
    out.push({
      key, counterparty: list[0].counterparty!, direction: list[0].direction, currency: list[0].currency,
      avgAmountMinor: Math.round(mean), intervalDays: Math.round(avgGap), lastDate: list[list.length - 1].bookedOn,
      occurrences: list.length, transactionIds: list.map((t) => t.id),
    });
  }
  return out;
}

// ------------------------------------------------------------------ KPIs

export interface Kpis {
  cashMinor: number;
  arOutstandingMinor: number;
  apOutstandingMinor: number;
  overdueArMinor: number;
  overdueArCount: number;
  netBurnMinor: number;
  grossBurnMinor: number;
  /** Complete months behind the burn average; 0 = burn and runway are unknown. */
  burnMonths: number;
  runwayMonths: number | null;
  expectedIn30Minor: number;
  expectedOut30Minor: number;
  revenueThisMonthMinor: number;
  revenueLastMonthMinor: number;
  unconvertedRecords: number;
  simulatedFx: boolean;
}

export function computeKpis(ctx: Ctx): Kpis {
  const asOf = ctx.ws.asOf;
  const cash = cashPosition(ctx);
  const ar = openItems(ctx, "receivable");
  const ap = openItems(ctx, "payable");
  const sum = (xs: OpenItem[]) => xs.reduce((s, x) => s + (x.outstandingBaseMinor ?? 0), 0);
  const in30 = (x: OpenItem) => x.invoice.dueDate <= addDays(asOf, 30);
  const burn = burnRate(ctx);
  const months = monthlyFlows(ctx, 2);
  return {
    cashMinor: cash,
    arOutstandingMinor: sum(ar),
    apOutstandingMinor: sum(ap),
    overdueArMinor: sum(ar.filter((x) => x.daysOverdue > 0)),
    overdueArCount: ar.filter((x) => x.daysOverdue > 0).length,
    netBurnMinor: burn.netBurnMinor,
    grossBurnMinor: burn.grossBurnMinor,
    burnMonths: burn.months.length,
    runwayMonths: runwayMonths(cash, burn.netBurnMinor),
    expectedIn30Minor: sum(ar.filter(in30)),
    expectedOut30Minor: sum(ap.filter(in30)),
    revenueThisMonthMinor: months[1]?.inflowMinor ?? 0,
    revenueLastMonthMinor: months[0]?.inflowMinor ?? 0,
    unconvertedRecords: ctx.unconverted.size,
    simulatedFx: ctx.simulatedFx,
  };
}

export { weekStart };
